// Deliberately narrow recognizer. DuckDB executes other SELECT/CTE queries too,
// but they must not be given an invented row-level visualization.
type Token = { text: string; start: number; end: number; depth: number };
function tokens(sql: string): Token[] {
  const pattern = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|[a-zA-Z_][\w$]*|\d+(?:\.\d+)?|[^\s]/g;
  const result: Token[] = []; let depth = 0;
  for (const match of sql.matchAll(pattern)) {
    const text = match[0];
    if (text.startsWith('--') || text.startsWith('/*')) continue;
    if (text === ')') depth--;
    result.push({ text, start: match.index!, end: match.index! + text.length, depth });
    if (text === '(') depth++;
  }
  return result;
}
export type Projection = { key: string; expression: string; refs: string[]; wildcard: boolean; window: boolean };
// Only actual identifier tokens can be dependencies, never text inside strings,
// function names, qualification prefixes, aliases or CAST type names.
function references(items: Token[]): string[] {
  const keywords = new Set('CASE WHEN THEN ELSE END NULL TRUE FALSE AND OR NOT AS ASC DESC NULLS FIRST LAST PARTITION BY ORDER INTERVAL DATE TIMESTAMP CURRENT ROW UNBOUNDED PRECEDING FOLLOWING'.split(' '));
  return [...new Set(items.filter((item, i) => {
    if (!/^(?:[a-zA-Z_][\w$]*|"(?:""|[^"])+")$/.test(item.text)) return false;
    if (items[i + 1]?.text === '.' || items[i + 1]?.text === '(' || items[i - 1]?.text.toUpperCase() === 'AS') return false;
    return item.text.startsWith('"') || !keywords.has(item.text.toUpperCase());
  }).map(item => item.text.replace(/^"|"$/g, '').replaceAll('""','"')))];
}
export type VisualQuery = { sql: string; matrixSql: string; checkSql: string; inputRelation: string; cteInput: boolean; fn: string; resultColumn: string; offset: number; ordered: boolean; aggregate: boolean; argument: string | null; countStar: boolean; frameKind: 'partition' | 'rows' | 'range'; frameClause: string; projections: Projection[]; roles: {value: string[]; partition: string[]; order: string[]} };
export function visualQuery(source: string, cteInput = false): VisualQuery | null {
  const sql = source.trim().replace(/;+\s*$/, '');
  const ts = tokens(sql), upper = (i: number) => ts[i]?.text.toUpperCase();
  if (upper(0) === 'WITH') {
    // CTE internals are DuckDB's responsibility. Instrument only the outer
    // SELECT, preserving its complete upstream relation and every window input.
    const final = ts.find(t => t.depth === 0 && t.text.toUpperCase() === 'SELECT');
    if (!final || ts.some(t => /^__lab/i.test(t.text.replaceAll('"','')) || t.text === ';')) return null;
    const plan = visualQuery(sql.slice(final.start), true);
    if (!plan) return null;
    const prefix = sql.slice(0, final.start);
    return {...plan, sql:prefix + plan.sql, matrixSql:prefix + plan.matrixSql, checkSql:prefix + plan.checkSql};
  }
  const identifier = (s: string) => /^(?:[a-zA-Z_][\w$]*|"(?:""|[^"])+")$/.test(s);
  if (upper(0) !== 'SELECT' || ts.some(t => /^__lab/i.test(t.text.replaceAll('"', '')))) return null;
  if (ts.some(t => ['SELECT','JOIN','GROUP','HAVING','QUALIFY','UNION','INTERSECT','EXCEPT','DISTINCT','WINDOW','OFFSET'].includes(t.text.toUpperCase()) && t !== ts[0])) return null;
  const from = ts.findIndex(t => t.depth === 0 && t.text.toUpperCase() === 'FROM');
  if (from < 0 || !identifier(ts[from + 1]?.text ?? '')) return null;
  let tableEnd = from + 2;
  while (ts[tableEnd]?.text === '.' && identifier(ts[tableEnd + 1]?.text ?? '')) tableEnd += 2;
  const table = sql.slice(ts[from + 1].start, ts[tableEnd - 1].end);
  let alias = ts[tableEnd - 1].text;
  if (upper(tableEnd) === 'AS') { if (!identifier(ts[tableEnd + 1]?.text ?? '')) return null; alias = ts[tableEnd + 1].text; tableEnd += 2; }
  else if (ts[tableEnd] && !['WHERE','ORDER','LIMIT',';'].includes(upper(tableEnd)) && identifier(ts[tableEnd].text)) { alias = ts[tableEnd].text; tableEnd++; }
  if (ts[tableEnd] && !['WHERE','ORDER','LIMIT'].includes(upper(tableEnd))) return null;
  if (ts.filter(t => t.text.toUpperCase() === 'OVER').length !== 1) return null;
  const over = ts.findIndex(t => t.text.toUpperCase() === 'OVER');
  if (ts[over - 1]?.text !== ')' || ts[over + 1]?.text !== '(') return null;
  let open = over - 2;
  while (open > 0 && !(ts[open].text === '(' && ts[open].depth === ts[over - 1].depth)) open--;
  const fn = upper(open - 1);
  if (!['SUM','AVG','COUNT','ROW_NUMBER','RANK','LAG','LEAD'].includes(fn)) return null;
  // Window must be a standalone projected expression with an explicit result alias.
  if (!['SELECT', ','].includes(upper(open - 2))) return null;
  let close = over + 2;
  while (close < ts.length && !(ts[close].text === ')' && ts[close].depth === ts[over + 1].depth)) close++;
  if (upper(close + 1) !== 'AS' || !identifier(ts[close + 2]?.text ?? '') || ![',','FROM'].includes(upper(close + 3))) return null;
  const bodyTokens = ts.slice(over + 2, close);
  if (bodyTokens.some(t => ['EXCLUDE','IGNORE','RESPECT','GROUPS'].includes(t.text.toUpperCase()))) return null;
  const body = sql.slice(ts[over + 1].end, ts[close].start);
  const frameStart = bodyTokens.find(t => ['ROWS','RANGE'].includes(t.text.toUpperCase()));
  const ordering = frameStart ? sql.slice(ts[over + 1].end, frameStart.start) : body;
  const orderStart = bodyTokens.find(t => t.text.toUpperCase() === 'ORDER');
  const partition = orderStart ? sql.slice(ts[over + 1].end, orderStart.start) : ordering;
  let members = body, offset = 1;
  if (['LAG','LEAD'].includes(fn)) {
    const args = sql.slice(ts[open].end, ts[over - 1].start).split(',').map(s => s.trim());
    if (args.length > 3 || (args.length > 1 && !/^\d+$/.test(args[1])) || !orderStart) return null;
    offset = args.length > 1 ? Number(args[1]) : 1;
    members = `${ordering} ROWS BETWEEN ${offset} ${fn === 'LAG' ? 'PRECEDING' : 'FOLLOWING'} AND ${offset} ${fn === 'LAG' ? 'PRECEDING' : 'FOLLOWING'}`;
  } else if (fn === 'ROW_NUMBER') members = `${ordering} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`;
  else if (fn === 'RANK') members = `${ordering}${orderStart ? ' RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW' : ''}`;
  const aggregate = ['SUM','AVG','COUNT'].includes(fn);
  const rawArgument = sql.slice(ts[open].end, ts[over - 1].start).trim();
  const countStar = fn === 'COUNT' && rawArgument === '*';
  const argument = aggregate ? (countStar ? null : rawArgument) : ['LAG','LEAD'].includes(fn) ? rawArgument.split(',')[0].trim() : null;
  const projections: Projection[] = [];
  let start = 1;
  for (let i = 1; i <= from; i++) {
    if (i !== from && !(ts[i].text === ',' && ts[i].depth === 0)) continue;
    const part = ts.slice(start, i); start = i + 1;
    const window = part.some(t => t.start === ts[over].start);
    const as = part.findIndex(t => t.depth === 0 && t.text.toUpperCase() === 'AS');
    let expressionTokens = as >= 0 ? part.slice(0, as) : part;
    // SQL also permits implicit aliases: column alias, expression(...) alias.
    if (!window && as < 0 && part.length > 1 && identifier(part.at(-1)!.text) && !['END','NULL','TRUE','FALSE'].includes(part.at(-1)!.text.toUpperCase()) && part.at(-2)!.text !== '.' && (identifier(part.at(-2)!.text) || part.at(-2)!.text === ')' || /^\d+$/.test(part.at(-2)!.text))) expressionTokens = part.slice(0, -1);
    const expression = sql.slice(expressionTokens[0].start, expressionTokens.at(-1)!.end);
    const wildcard = expressionTokens.length === 1 && expression === '*' || expressionTokens.length === 3 && expressionTokens[1].text === '.' && expressionTokens[2].text === '*';
    projections.push({key:`p${projections.length}`, expression, refs: window ? [] : references(expressionTokens), wildcard, window});
  }
  const valueTokens = argument ? tokens(argument) : [];
  const partTokens = bodyTokens.filter(t => t.start < (orderStart?.start ?? frameStart?.start ?? ts[close].start));
  const orderTokens = orderStart ? bodyTokens.filter(t => t.start > orderStart.start && t.start < (frameStart?.start ?? ts[close].start)) : [];
  const roles = {value: references(valueTokens), partition: references(partTokens), order: references(orderTokens)};
  const orderExpressions: string[] = [];
  if (orderStart) {
    const items = orderTokens.slice(1); // skip BY
    let begin = 0;
    for (let i = 0; i <= items.length; i++) {
      if (i !== items.length && !(items[i].text === ',' && items[i].depth === orderStart.depth)) continue;
      const expression = items.slice(begin, i); begin = i + 1;
      while (expression.length && expression.at(-1)!.depth === orderStart.depth && ['ASC','DESC','NULLS','FIRST','LAST'].includes(expression.at(-1)!.text.toUpperCase())) expression.pop();
      if (expression.length) orderExpressions.push(sql.slice(expression[0].start, expression.at(-1)!.end));
    }
  }
  const orderValues = orderExpressions.length ? `to_json([${orderExpressions.map(expression => `CAST((${expression}) AS VARCHAR)`).join(', ')}])` : "'[]'";
  // Cast each projected scalar to text inside DuckDB, preserving exact decimal
  // values. The key is positional so aliases and computed SELECT expressions
  // map to the actual result schema rather than guessed source-column names.
  const selectedFields = projections.filter(p => !p.window && !p.wildcard).map(p => `${p.key} := CAST((${p.expression}) AS VARCHAR)`);
  const selected = selectedFields.length ? `to_json(struct_pack(${selectedFields.join(', ')}))` : "'{}'";
  const call = sql.slice(ts[open - 1].start, ts[over - 1].end);
  const metadata = `, list(__lab_id) OVER (${members}) AS __lab_members, list(struct_pack(id := __lab_id, data := to_json(${alias}), projected := ${selected})) OVER (${ordering} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS __lab_partition, __lab_id AS __lab_current, list(__lab_id) OVER (${partition}) AS __lab_square, list(__lab_id) OVER (${ordering}) AS __lab_stair, ${aggregate ? `${call} OVER (${partition})` : 'NULL'} AS __lab_square_value, ${aggregate ? `${call} OVER (${ordering})` : 'NULL'} AS __lab_stair_value, ${argument ?? 'NULL'} AS __lab_argument, ${orderValues} AS __lab_order_values, list(__lab_id) OVER (${orderStart ? `${ordering} RANGE BETWEEN CURRENT ROW AND CURRENT ROW` : partition}) AS __lab_peers `;
  // Stable identities across repeated inspections of a derived CTE relation.
  const input = cteInput ? `SELECT *, row_number() OVER (ORDER BY to_json(__lab_source)) AS __lab_id FROM ${table} AS __lab_source` : `SELECT *, row_number() OVER () AS __lab_id FROM ${table}`;
  const prefix = sql.slice(0, ts[from].start) + metadata + 'FROM (' + input + ') AS ' + alias;
  const instrumented = prefix + sql.slice(ts[tableEnd - 1].end);
  const end = ts.find(t => t.start > ts[from].start && t.depth === 0 && ['ORDER','LIMIT'].includes(t.text.toUpperCase()))?.start ?? sql.length;
  const checkSql = `SELECT max(__lab_size) AS max_size FROM (SELECT count(*) OVER (${partition}) AS __lab_size ${sql.slice(ts[from].start, end)})`;
  const matrixSql = prefix + sql.slice(ts[tableEnd - 1].end, end);
  const frameKind = frameStart?.text.toUpperCase() === 'ROWS' ? 'rows' : frameStart || orderStart ? 'range' : 'partition';
  const frameClause = frameStart ? sql.slice(frameStart.start, ts[close].start).trim() : orderStart ? 'RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW (default)' : 'Whole partition (default)';
  return { sql: instrumented, matrixSql, checkSql, inputRelation:table, cteInput, fn, resultColumn: ts[close + 2].text.replace(/^"|"$/g, '').replaceAll('""', '"'), offset, ordered: !!orderStart, aggregate, argument, countStar, frameKind, frameClause, projections, roles };
}
