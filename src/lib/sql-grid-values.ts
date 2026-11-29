import type { VisualQuery } from './sql-visual-query';
export function gridValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value, (_, item) => typeof item === 'bigint' ? String(item) : item);
  return String(value);
}
export function gridInputValue(plan: VisualQuery, row: Record<string, any>): string {
  if (plan.countStar) return '1';
  if (plan.argument !== null) return gridValue(row.__lab_argument);
  const order: unknown[] = JSON.parse(row.__lab_order_values ?? '[]');
  return order.length ? order.map(gridValue).join(' · ') : 'row';
}
export function gridResultValue(plan: VisualQuery, row: Record<string, any>, view: string): string {
  if (view === 'actual') return gridValue(row[plan.resultColumn]);
  if (!plan.aggregate) return '—';
  return gridValue(view === 'square' ? row.__lab_square_value : row.__lab_stair_value);
}
export function compactGridValue(value: string): string {
  return value.length > 40 ? value.slice(0, 39) + '…' : value;
}
