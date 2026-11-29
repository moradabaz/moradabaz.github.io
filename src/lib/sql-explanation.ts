export type Calculation = {
  fn: string; argument: string | null; countStar: boolean; offset: number;
  current: number; members: {id: number; value: unknown}[]; peers: number;
  result: string; reference: boolean;
};
export function explainCalculation(c: Calculation): string {
  const ids = c.members.slice(0,12).map(row => `#${row.id}`).join(', ') + (c.members.length > 12 ? `, … (${c.members.length} rows in total)` : '') || 'none';
  const context = `Source row #${c.current}. Included input rows: ${ids}. `;
  if (c.reference && !['SUM','AVG','COUNT'].includes(c.fn)) return context + `This is an aggregate-frame reference, not how ${c.fn} calculates its value. Select the actual-query matrix or the result row to inspect that calculation.`;
  const valid = c.members.filter(row => row.value !== null && row.value !== undefined);
  const ignored = c.members.length - valid.length;
  const nulls = ignored ? ` ${ignored} NULL value(s) are ignored.` : '';
  const values = valid.slice(0,12).map(row => String(row.value));
  if (valid.length > 12) values.push(`… [${valid.length - 12} additional non-null inputs]`);
  if (c.fn === 'COUNT') return context + (c.countStar
    ? `COUNT(*) counts every included row: ${c.members.length} = ${c.result}.`
    : `COUNT(${c.argument}) counts non-null values: ${valid.length} = ${c.result}.${nulls}`);
  if (c.fn === 'SUM' || c.fn === 'AVG') {
    if (!valid.length) return context + `${c.fn}(${c.argument}) has no non-null inputs and returns ${c.result}.`;
    return context + `${c.fn}(${c.argument}): ${c.fn === 'SUM' ? values.join(' + ') : `(${values.join(' + ')}) / ${valid.length}`} = ${c.result}.${nulls}`;
  }
  if (c.fn === 'ROW_NUMBER') return context + `ROW_NUMBER counts positions through the current row: ${c.members.length} position(s), so its number is ${c.result}.`;
  if (c.fn === 'RANK') return context + `RANK has ${c.members.length - c.peers} row(s) strictly before the current peer group and ${c.peers} tied row(s). Rank = ${c.members.length - c.peers} + 1 = ${c.result}. Ties share a rank and leave gaps.`;
  const direction = c.fn === 'LAG' ? 'before' : 'after';
  if (!c.members.length) return context + `${c.fn}(${c.argument}, ${c.offset}) finds no row ${c.offset} position(s) ${direction} the current row. DuckDB returns the specified default, or NULL: ${c.result}.`;
  return context + `${c.fn}(${c.argument}, ${c.offset}) reads source row #${c.members[0].id}, ${c.offset} position(s) ${direction} the current row: ${String(c.members[0].value ?? 'NULL')} → ${c.result}.` + (valid.length ? '' : ' The row exists but its value is NULL; the missing-row default does not apply.');
}
