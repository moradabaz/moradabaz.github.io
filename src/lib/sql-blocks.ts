export type Column = { name: string; type: string };
export const windowDescriptions: Record<string, string> = {
  SUM: 'SUM adds the non-null values in each frame. Use it for running revenue or moving totals.',
  AVG: 'AVG averages the non-null values in each frame. Use it to smooth prices or attendance over a moving window.',
  COUNT: 'COUNT(*) counts rows; COUNT(column) counts non-null values. Use it for running event or purchase counts.',
  ROW_NUMBER: 'ROW_NUMBER gives each row a consecutive position within its partition. Use a deterministic order to select the first or latest record.',
  RANK: 'RANK assigns the same position to tied values and leaves gaps after ties. Use it for rankings that keep joint winners.',
  LAG: 'LAG reads a value from a preceding row in window order. Use it to compare a purchase with the previous purchase or measure inactivity gaps.',
  LEAD: 'LEAD reads a value from a following row in window order. Use it to find the next event or the end of a validity period.',
};
export const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const numericColumn = (column: Column) => /^(?:U?(?:TINY|SMALL|BIG|HUGE)?INT(?:EGER)?|FLOAT|DOUBLE|REAL|DECIMAL|NUMERIC)/i.test(column.type);
export type BlockState = { table: string; sample: boolean; fn: string; value: string; columns: string[]; partition: string; order: string; direction: string; frame: string; offset: number; filter: string; limit?: number | null };
export function blockSQL(state: BlockState, schema: Column[]): string {
  if (!windowDescriptions[state.fn]) throw new Error('Choose a supported window function.');
  const valid = new Set(schema.map(column => column.name));
  for (const name of [...state.columns, state.partition, state.order, state.value === '*' ? '' : state.value].filter(Boolean)) {
    if (!valid.has(name)) throw new Error(`Unknown column: ${name}`);
  }
  if (['SUM','AVG'].includes(state.fn) && !schema.some(column => column.name === state.value && numericColumn(column))) throw new Error('SUM and AVG need a numeric value column.');
  const ranking = ['RANK','ROW_NUMBER'].includes(state.fn), offset = ['LAG','LEAD'].includes(state.fn);
  if ((ranking || offset) && !state.order) throw new Error(`${state.fn} needs ORDER BY in this builder. Add the order block.`);
  if (!Number.isInteger(state.offset) || state.offset < 0 || state.offset > 60) throw new Error('Offset must be an integer between 0 and 60.');
  const clauses: string[] = [];
  if (state.partition) clauses.push(`PARTITION BY ${quoteIdentifier(state.partition)}`);
  const sort = state.order ? [`${quoteIdentifier(state.order)} ${state.direction === 'DESC' ? 'DESC' : 'ASC'}`] : [];
  // Preserve peers for RANGE/RANK; position-based functions need a stable order.
  if (state.order && (offset || state.fn === 'ROW_NUMBER' || (!ranking && ['rows','moving'].includes(state.frame)))) {
    sort.push(...schema.filter(c => c.name !== state.order).map(c => quoteIdentifier(c.name)));
  }
  if (sort.length) clauses.push(`ORDER BY ${sort.join(', ')}`);
  if (!ranking && !offset && state.order) {
    if (state.frame === 'rows') clauses.push('ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW');
    if (state.frame === 'moving') clauses.push('ROWS BETWEEN 1 PRECEDING AND CURRENT ROW');
    if (state.frame === 'full') clauses.push('ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING');
  }
  const args = ranking ? '' : state.value === '*' ? '*' : quoteIdentifier(state.value);
  const projection = [...new Set(state.columns)].map(quoteIdentifier);
  const expression = `${state.fn}(${args}${offset ? `, ${state.offset}` : ''}) OVER (${clauses.length ? '\n    ' + clauses.join('\n    ') + '\n  ' : ''}) AS window_value`;
  // Always display in stable source order, independently of window ordering.
  const limit = state.limit === undefined ? 10 : state.limit;
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('Invalid output limit.');
  return `SELECT ${projection.length ? projection.join(', ') + ',\n  ' : ''}${expression}\nFROM ${quoteIdentifier(state.sample ? 'lab_sample_' + state.table : state.table)}${state.filter.trim() ? '\nWHERE ' + state.filter.trim() : ''}\nORDER BY ${schema.map(c => quoteIdentifier(c.name)).join(', ')}${limit === null ? '' : `\nLIMIT ${limit}`};`;
}
