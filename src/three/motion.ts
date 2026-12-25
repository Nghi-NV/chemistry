// Easing shared by the camera and the tiles.
export const smootherstep = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
/** Ends a little past the goal and settles back: a tile lands rather than stops. */
export const easeOutBack = (t: number): number => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const DEG = Math.PI / 180;
export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
