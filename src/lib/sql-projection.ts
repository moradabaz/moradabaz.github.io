import type { VisualQuery } from './sql-visual-query';
export type InputRow = { source: number; full: Record<string, unknown>; projected: Record<string, unknown> };
export type ColumnInfo = { name: string; expression: string; roles: string[]; refs?: string[] };
export function columnRoles(plan: VisualQuery, refs: string[], direct = true): string[] {
  const names = refs.map(name => name.toLowerCase());
  return (['value','partition','order'] as const).filter(role => plan.roles[role].some(name => names.includes(name.toLowerCase())))
    .map(role => direct ? role : `${role} dependency`);
}
export function projectedInputs(plan: VisualQuery, outputColumns: string[], inputs: InputRow[]) {
  const sourceColumns = Object.keys(inputs[0]?.full ?? {});
  const columns: ColumnInfo[] = [];
  const rows = inputs.map(row => ({ __source: row.source } as Record<string, unknown>));
  let position = 0;
  for (const projection of plan.projections) {
    if (projection.window) {
      if (outputColumns[position] !== plan.resultColumn) throw new Error('The window result alias is ambiguous. Use a unique AS name.');
      position++; continue;
    }
    if (projection.wildcard) {
      for (const source of sourceColumns) {
        const name = outputColumns[position++];
        if (!name) throw new Error('SELECT column mapping could not be verified.');
        columns.push({name,expression:source,refs:[source],roles:columnRoles(plan,[source])});
        rows.forEach((row, i) => { row[name] = inputs[i].full[source]; });
      }
    } else {
      const name = outputColumns[position++];
      if (!name) throw new Error('SELECT column mapping could not be verified.');
      const direct = /^(?:(?:"(?:""|[^"])+"|[\w$]+)\s*\.\s*)?(?:"(?:""|[^"])+"|[\w$]+)$/.test(projection.expression);
      columns.push({name,expression:projection.expression,refs:projection.refs,roles:columnRoles(plan,projection.refs,direct)});
      rows.forEach((row, i) => { row[name] = inputs[i].projected[projection.key]; });
    }
  }
  if (position !== outputColumns.length) throw new Error('SELECT column mapping could not be verified.');
  return {columns,rows};
}
