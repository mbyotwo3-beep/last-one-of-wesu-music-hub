export const PTR_THRESHOLD = 72;
export function pullDistance(startY: number, currentY: number): number {
  const dy = currentY - startY;
  return dy <= 0 ? 0 : Math.min(120, dy * 0.5);
}
export function shouldRefresh(distance: number): boolean { return distance >= PTR_THRESHOLD; }
