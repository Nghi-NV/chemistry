// The camera as an orbit around a point of the table (which stands upright in the x/y plane, facing +z). Input only
// moves the GOAL; every frame the camera eases towards it by the real time elapsed, so 30 and 120 fps feel the same.
// A drag that is let go keeps its speed and slows down. Flights are interruptible. (After family-tree's camera-rig.)
import { clamp, smootherstep } from './motion.ts';

export interface View {
  readonly tx: number;
  readonly ty: number;
  /** Distance from the target. */
  readonly dist: number;
  /** Turn about the vertical (rad); 0 faces the table. */
  readonly az: number;
  /** Tilt (rad); positive looks down on the table. */
  readonly el: number;
}
export interface Bounds { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number }

export const LIMITS = { az: 1.05, el: 0.72, distMin: 5.5 } as const;
const TAU = 0.11, INERTIA_TAU = 0.32, STILL = 1e-4;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const zero = { az: 0, el: 0, x: 0, y: 0 };

export function cameraPosition(v: View): [number, number, number] {
  const h = v.dist * Math.cos(v.el);
  return [v.tx + h * Math.sin(v.az), v.ty + v.dist * Math.sin(v.el), h * Math.cos(v.az)];
}

function lerpView(a: View, b: View, t: number): View {
  return {
    tx: a.tx + (b.tx - a.tx) * t, ty: a.ty + (b.ty - a.ty) * t,
    dist: a.dist * Math.pow(b.dist / a.dist, t), // geometric: zooming feels even
    az: a.az + (b.az - a.az) * t, el: a.el + (b.el - a.el) * t,
  };
}

export class Rig {
  private readonly cur: Mutable<View>;
  private readonly goal: Mutable<View>;
  private fly: { from: View; to: View; t: number; span: number } | null = null;
  private vel = { ...zero };
  private last: { t: number; kind: 'none' | 'rotate' | 'pan' } = { t: -Infinity, kind: 'none' };
  private clock = 0;
  private lastInput = -Infinity;
  /** True once the user has moved the camera by hand (a resize then leaves the view alone). */
  moved = false;
  distMax = 200;
  /** How far the view may turn (rad): the chart only so far that it stays readable, a shape in the round all the way. */
  azLimit: number = LIMITS.az;
  elLimit: number = LIMITS.el;
  bounds: Bounds;

  constructor(start: View, bounds: Bounds) {
    this.cur = { ...start };
    this.goal = { ...start };
    this.bounds = bounds;
  }

  view(): View { return { ...this.cur }; }
  destination(): View { return { ...(this.fly?.to ?? this.goal) }; }

  rotate(dAz: number, dEl: number, t: number): void {
    this.stopFlight();
    this.moved = true;
    this.goal.az += dAz;
    this.goal.el += dEl;
    this.keep();
    this.track('rotate', t, dAz, dEl);
  }

  /** Moves the target by an offset in the plane of the table. */
  pan(dx: number, dy: number, t: number): void {
    this.stopFlight();
    this.moved = true;
    this.goal.tx += dx;
    this.goal.ty += dy;
    this.keep();
    this.track('pan', t, dx, dy);
  }

  /** Zooms by `factor` (< 1 = closer) towards a point of the table, which stays under the cursor. */
  zoomAt(factor: number, point: readonly [number, number] | null): void {
    this.stopFlight();
    this.moved = true;
    this.vel = { ...zero };
    const g = this.goal, dist = clamp(g.dist * factor, LIMITS.distMin, this.distMax), f = dist / g.dist;
    if (point) { g.tx = point[0] + (g.tx - point[0]) * f; g.ty = point[1] + (g.ty - point[1]) * f; }
    g.dist = dist;
    this.keep();
  }

  /** Turns the view a little by itself (a shape in the round slowly shows all its sides); not counted as the user's move. */
  drift(dAz: number): void { if (!this.fly && this.last.kind === 'none') { this.goal.az += dAz; this.cur.az += dAz; } }

  /** True while a finger or a flight has hold of the camera. */
  get busy(): boolean { return this.fly !== null || this.last.kind !== 'none'; }

  release(t: number): void {
    if (t - this.last.t > 0.08) this.vel = { ...zero };
    this.last = { t: -Infinity, kind: 'none' };
  }

  flyTo(to: View, seconds = 0.9): void {
    this.vel = { ...zero };
    this.fly = { from: { ...this.cur }, to: { ...to }, t: 0, span: seconds };
  }

  jumpTo(v: View): void {
    this.fly = null;
    this.vel = { ...zero };
    Object.assign(this.cur, v);
    Object.assign(this.goal, v);
  }

  interrupt(): void {
    this.fly = null;
    this.vel = { ...zero };
    Object.assign(this.goal, this.cur);
  }

  /** Advances by dt seconds; true while the camera is still moving. */
  update(dt: number): boolean {
    this.clock += dt;
    if (this.fly) {
      const fly = this.fly;
      fly.t = Math.min(1, fly.t + dt / fly.span);
      Object.assign(this.cur, lerpView(fly.from, fly.to, smootherstep(fly.t)));
      Object.assign(this.goal, this.cur);
      if (fly.t >= 1) this.fly = null;
      return true;
    }
    // a drag whose release never came (pointer lost): treat as let go, without a fling
    if (this.last.kind !== 'none' && this.clock - this.lastInput > 0.2) { this.vel = { ...zero }; this.last = { t: -Infinity, kind: 'none' }; }
    if (this.last.kind === 'none') this.coast(dt);
    return this.ease(dt);
  }

  private coast(dt: number): void {
    const v = this.vel, g = this.goal, decay = Math.exp(-dt / INERTIA_TAU);
    g.az += v.az * dt; g.el += v.el * dt; g.tx += v.x * dt; g.ty += v.y * dt;
    v.az *= decay; v.el *= decay; v.x *= decay; v.y *= decay;
    if (Math.abs(v.az) + Math.abs(v.el) < 1e-3 && Math.abs(v.x) + Math.abs(v.y) < 1e-2) this.vel = { ...zero };
    this.keep();
  }

  private ease(dt: number): boolean {
    const c = this.cur, g = this.goal, k = 1 - Math.exp(-dt / TAU);
    c.tx += (g.tx - c.tx) * k; c.ty += (g.ty - c.ty) * k;
    c.dist *= Math.pow(g.dist / c.dist, k);
    c.az += (g.az - c.az) * k; c.el += (g.el - c.el) * k;
    const rest = Math.abs(g.tx - c.tx) + Math.abs(g.ty - c.ty) + Math.abs(Math.log(g.dist / c.dist)) + Math.abs(g.az - c.az) + Math.abs(g.el - c.el);
    const v = this.vel;
    if (rest < STILL && v.az === 0 && v.el === 0 && v.x === 0 && v.y === 0) { Object.assign(c, g); return false; }
    return true;
  }

  private stopFlight(): void {
    if (this.fly) { Object.assign(this.goal, this.cur); this.fly = null; }
  }

  private keep(): void {
    const g = this.goal, b = this.bounds;
    g.tx = clamp(g.tx, b.minX, b.maxX);
    g.ty = clamp(g.ty, b.minY, b.maxY);
    g.dist = clamp(g.dist, LIMITS.distMin, this.distMax);
    g.az = clamp(g.az, -this.azLimit, this.azLimit);
    g.el = clamp(g.el, -this.elLimit, this.elLimit);
  }

  private track(kind: 'rotate' | 'pan', t: number, a: number, b: number): void {
    const dt = t - this.last.t, v = this.vel;
    if (this.last.kind === kind && dt > 0 && dt < 0.1) {
      const k = 1 - Math.exp(-dt / 0.05);
      if (kind === 'rotate') { v.az += (a / dt - v.az) * k; v.el += (b / dt - v.el) * k; }
      else { v.x += (a / dt - v.x) * k; v.y += (b / dt - v.y) * k; }
    } else this.vel = { ...zero };
    this.last = { t, kind };
    this.lastInput = this.clock;
  }
}
