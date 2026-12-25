// Where everything stands. The table is upright in the x/y plane and faces +z; one column is one unit wide.
import { ELEMENTS } from '../data/elements.ts';
import type { CategoryId, ElementData } from '../data/types.ts';

export const TILE_W = 0.96, TILE_H = 1.04, PITCH_X = 1.0, PITCH_Y = 1.08, THICK = 0.2;
export const colX = (col: number): number => (col - 9.5) * PITCH_X;
export const rowY = (row: number): number => (5.3 - row) * PITCH_Y;

export interface TileSpec {
  /** null: one of the two cells that stand for the rows moved under the table (57–71, 89–103). */
  readonly el: ElementData | null;
  readonly cat: CategoryId;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly col: number;
  readonly row: number;
  /** Order of arrival when the table first appears. */
  readonly order: number;
}

export const TILES: readonly TileSpec[] = [
  ...ELEMENTS.map((el): TileSpec => ({ el, cat: el.cat, text: el.s, x: colX(el.col), y: rowY(el.row), col: el.col, row: el.row, order: el.z })),
  { el: null, cat: 'lanthanide', text: '57–71', x: colX(3), y: rowY(6), col: 3, row: 6, order: 57 },
  { el: null, cat: 'actinide', text: '89–103', x: colX(3), y: rowY(7), col: 3, row: 7, order: 89 },
];

export interface MarkSpec { readonly text: string; readonly sub: string; readonly x: number; readonly y: number }

/** The row each group's number stands over: the first period that has an element in that column. */
const firstRow = (col: number): number => Math.min(...ELEMENTS.filter((e) => e.col === col && e.row <= 7).map((e) => e.row));

export function marks(roman: readonly string[]): MarkSpec[] {
  const out: MarkSpec[] = [];
  for (let g = 1; g <= 18; g++) out.push({ text: String(g), sub: roman[g] ?? '', x: colX(g), y: rowY(firstRow(g)) + TILE_H / 2 + 0.34 });
  for (let p = 1; p <= 7; p++) out.push({ text: String(p), sub: '', x: colX(1) - TILE_W / 2 - 0.42, y: rowY(p) });
  return out;
}

/** The box the camera frames. */
export const TABLE = { minX: colX(1) - 1.4, maxX: colX(18) + 0.75, minY: rowY(9.45) - 0.7, maxY: rowY(1) + 1.3 } as const;

// ── The three ways the table can stand ──────────────────────────────────────────────────────────────────────────
// table:  the chart of the textbooks.
// helix:  the same chart rolled up so that the end of each period meets the start of the next — after a noble gas
//         comes an alkali metal — and the groups still stand in columns. This is what "periodic" means.
// sphere: the elements in order of atomic number wound round a globe.
export type LayoutId = 'table' | 'helix' | 'sphere';

const HELIX_R = (18 * PITCH_X) / (2 * Math.PI), SPHERE_R = 5.5;
/** What the camera frames in each layout (a box in the plane through the middle), and how far the shape comes forward. */
export const LAYOUT_BOX: Readonly<Record<LayoutId, { minX: number; maxX: number; minY: number; maxY: number; depth: number }>> = {
  table: { ...TABLE, depth: 0 },
  helix: { minX: -HELIX_R - 3.2, maxX: HELIX_R + 3.2, minY: rowY(9.45) - 2, maxY: rowY(1) + 0.9, depth: HELIX_R },
  sphere: { minX: -SPHERE_R - 1.2, maxX: SPHERE_R + 1.2, minY: -SPHERE_R - 0.9, maxY: SPHERE_R + 0.9, depth: SPHERE_R },
};

/** Position (x, y, z) and facing (the angles about the vertical and across, rad) of every tile in a layout: 5 numbers a tile. */
export function poses(id: LayoutId): Float32Array {
  const out = new Float32Array(TILES.length * 5);
  TILES.forEach((t, i) => {
    let p: [number, number, number, number, number];
    if (id === 'table' || (id === 'helix' && !t.el)) p = [t.x, t.y, 0, 0, 0];
    else if (id === 'helix') {
      const a = ((t.col - 9.5) / 18) * 2 * Math.PI;
      p = [Math.sin(a) * HELIX_R, t.y - ((t.col - 1) / 18) * PITCH_Y + 0.5, Math.cos(a) * HELIX_R, a, 0];
    } else {
      // a sunflower spiral from the top of the globe down, hydrogen first; it starts facing the viewer
      const n = 118, k = Math.min(t.order, n) - 0.5, y = 1 - (2 * k) / n, a = k * Math.PI * (3 - Math.sqrt(5));
      p = [Math.sin(a) * Math.sqrt(1 - y * y) * SPHERE_R, y * SPHERE_R, Math.cos(a) * Math.sqrt(1 - y * y) * SPHERE_R, a, -Math.asin(y)];
    }
    out.set(p, i * 5);
  });
  return out;
}
