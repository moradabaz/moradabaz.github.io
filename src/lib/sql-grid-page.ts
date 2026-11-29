export const GRID_PAGE_SIZE = 12;
export const MAX_VISUAL_PARTITION = 1000;
// Slice display positions only. Never add WHERE or LIMIT to the window input.
export function gridPage(ids: number[], current: number) {
  const position = Math.max(0, ids.indexOf(current));
  const start = Math.floor(position / GRID_PAGE_SIZE) * GRID_PAGE_SIZE;
  return {ids:ids.slice(start,start + GRID_PAGE_SIZE), start, total:ids.length,
    previous: start > 0 ? ids[Math.max(0,start - GRID_PAGE_SIZE)] : undefined,
    next: ids[start + GRID_PAGE_SIZE]};
}
