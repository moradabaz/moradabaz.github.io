export const GRID_PAGE_SIZE = 12;
export const MAX_VISUAL_PARTITION = 1000;
// Slice display positions only. Never add WHERE or LIMIT to the window input.
export function gridPage(ids: number[], current: number, frame?: number[]) {
  const position = Math.max(0, ids.indexOf(current));
  let start = Math.floor(position / GRID_PAGE_SIZE) * GRID_PAGE_SIZE;
  if (frame) {
    const included = new Set([...frame,current]);
    const positions = ids.flatMap((id,i)=>included.has(id) ? [i] : []);
    const first = Math.min(position,...positions), last = Math.max(position,...positions);
    start = last - first < GRID_PAGE_SIZE ? first : position - Math.floor(GRID_PAGE_SIZE / 2);
    start = Math.max(0,Math.min(start,Math.max(0,ids.length - GRID_PAGE_SIZE)));
  }
  return {ids:ids.slice(start,start + GRID_PAGE_SIZE), start, total:ids.length,
    previous: start > 0 ? ids[Math.max(0,start - GRID_PAGE_SIZE)] : undefined,
    next: ids[start + GRID_PAGE_SIZE]};
}

export type CalendarRow = {id:number; date:string};
// Use DuckDB's evaluated ORDER BY key, not a guessed column name. A single
// ISO calendar-date key makes the picker unambiguous; timestamps stay paged.
export function calendarRows(rows: {id:number; key:string}[]): CalendarRow[] {
  const result: CalendarRow[] = [];
  for (const row of rows) {
    let keys: unknown;
    try { keys = JSON.parse(row.key); } catch { return []; }
    if (!Array.isArray(keys) || keys.length !== 1 || typeof keys[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(keys[0])) return [];
    const date = new Date(`${keys[0]}T00:00:00.000Z`);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0,10) !== keys[0]) return [];
    result.push({id:row.id,date:keys[0]});
  }
  return result;
}
