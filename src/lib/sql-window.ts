export type WindowMode = 'partition' | 'range' | 'rows' | 'moving';
export const sales = [
  { id: 1, customer: 'A', order: 1, amount: 100 },
  { id: 2, customer: 'A', order: 2, amount: 50 },
  { id: 3, customer: 'A', order: 2, amount: 25 },
  { id: 4, customer: 'B', order: 1, amount: 200 },
  { id: 5, customer: 'B', order: 2, amount: 40 },
  { id: 6, customer: 'B', order: 3, amount: 60 },
];

export function frameIndices(index: number, mode: WindowMode, partitioned: boolean): number[] {
  const current = sales[index];
  const partition = sales.map((row, i) => ({ row, i }))
    .filter(({ row }) => !partitioned || row.customer === current.customer)
    .sort((a, b) => a.row.order - b.row.order || a.row.id - b.row.id);
  const position = partition.findIndex(({ i }) => i === index);
  if (mode === 'partition') return partition.map(({ i }) => i);
  if (mode === 'range') return partition.filter(({ row }) => row.order <= current.order).map(({ i }) => i);
  return partition.slice(mode === 'moving' ? Math.max(0, position - 1) : 0, position + 1).map(({ i }) => i);
}

export function windowSQL(mode: WindowMode, partitioned: boolean, implicitFrame = false): string {
  const clauses = partitioned ? ['PARTITION BY customer'] : [];
  if (mode !== 'partition') clauses.push(`ORDER BY order_n${mode === 'range' ? '' : ', id'}`);
  if (mode === 'range' && !implicitFrame) clauses.push('RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW');
  if (mode === 'rows') clauses.push('ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW');
  if (mode === 'moving') clauses.push('ROWS BETWEEN 1 PRECEDING AND CURRENT ROW');
  return `SELECT id, customer, order_n, amount,\n  SUM(amount) OVER (${clauses.length ? '\n    ' + clauses.join('\n    ') + '\n  ' : ''}) AS window_sum\nFROM sales\nORDER BY customer, order_n, id;`;
}
