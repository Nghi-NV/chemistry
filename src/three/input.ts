// Pointer, wheel and touch → camera goals. The table is a model: one finger / the main button turns it, the other
// button, Shift or two fingers move it, the wheel or a pinch zooms towards the point under the cursor. A press that
// does not move is a tap. (After family-tree's camera-input, with turning and moving swapped.)
import type { Rig } from './rig.ts';

export interface InputHost {
  readonly canvas: HTMLElement;
  readonly rig: Rig;
  /** World units per pixel at the table, for moving that follows the hand. */
  unitsPerPixel(): number;
  /** The point of the table under a canvas position (px). */
  tableAt(x: number, y: number): [number, number] | null;
  tap(x: number, y: number): void;
  /** The mouse moved without a button held (null: it left the canvas). */
  hover(x: number | null, y: number): void;
  wake(): void;
}

const ROTATE_PER_PX = 0.0052, TAP_PX = 6;
interface Touch { x: number; y: number; button: number; shift: boolean }

function wheelFactor(e: WheelEvent, pageHeight: number): number {
  const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * pageHeight : e.deltaY;
  return Math.exp(Math.max(-0.5, Math.min(0.5, px * (e.ctrlKey ? 0.01 : 0.0015))));
}

export function attachInput(h: InputHost): void {
  const c = h.canvas, pts = new Map<number, Touch>();
  let down: { x: number; y: number; t: number; moved: boolean } | null = null;
  let pinch: { d: number; mx: number; my: number } | null = null;
  const local = (e: MouseEvent): [number, number] => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const two = (): { d: number; mx: number; my: number } | null => {
    const [a, b] = [...pts.values()];
    return a && b ? { d: Math.hypot(b.x - a.x, b.y - a.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 } : null;
  };

  c.addEventListener('pointerdown', (e) => {
    c.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    pts.set(e.pointerId, { x, y, button: e.button, shift: e.shiftKey });
    h.rig.interrupt();
    down = pts.size === 1 ? { x, y, t: e.timeStamp, moved: false } : null;
    pinch = pts.size === 2 ? two() : null;
    h.hover(null, 0);
    h.wake();
  });
  c.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId), [x, y] = local(e);
    if (!p) { if (e.pointerType === 'mouse') h.hover(x, y); return; }
    const t = e.timeStamp / 1000, dx = x - p.x, dy = y - p.y;
    p.x = x; p.y = y;
    if (pts.size === 1) {
      if (down && Math.hypot(x - down.x, y - down.y) > TAP_PX) down.moved = true;
      // a press that has not travelled yet is still a tap: the table must not twitch under it
      if (down && !down.moved) return;
      const upp = h.unitsPerPixel();
      if (p.button === 2 || p.shift) h.rig.pan(-dx * upp, dy * upp, t);
      else h.rig.rotate(-dx * ROTATE_PER_PX, dy * ROTATE_PER_PX, t);
    } else if (pts.size === 2) {
      const now = two();
      if (pinch && now) {
        const upp = h.unitsPerPixel();
        h.rig.zoomAt(pinch.d / Math.max(1, now.d), h.tableAt(now.mx, now.my));
        h.rig.pan(-(now.mx - pinch.mx) * upp, (now.my - pinch.my) * upp, t);
      }
      pinch = now;
    }
    h.wake();
  });
  const up = (e: PointerEvent): void => {
    if (!pts.delete(e.pointerId)) return;
    const [x, y] = local(e);
    if (e.type === 'pointerup' && down && !down.moved && e.timeStamp - down.t < 500) h.tap(x, y);
    down = null;
    pinch = pts.size === 2 ? two() : null;
    if (pts.size === 0) h.rig.release(e.timeStamp / 1000);
    h.wake();
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', up);
  c.addEventListener('pointerleave', () => { h.hover(null, 0); });
  c.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    h.rig.zoomAt(wheelFactor(e, c.clientHeight), h.tableAt(x, y));
    h.wake();
  }, { passive: false });
  c.addEventListener('contextmenu', (e) => { e.preventDefault(); });
  // Safari's own pinch would zoom the page: the canvas takes it
  c.addEventListener('gesturestart', (e) => { e.preventDefault(); });
}
