// The 3D view of the periodic table: a pure view of four facts — the layout, the colouring, the chosen element and
// the family singled out. It owns the tiles, the plate behind them, the room, the atom and the camera's framing.
import * as THREE from 'three';
import { GROUP_ROMAN } from '../data/catalog.ts';
import type { ColorMode, ElementData } from '../data/types.ts';
import { Atom } from './atom.ts';
import { Dust, roomTexture } from './backdrop.ts';
import { attachInput } from './input.ts';
import { LAYOUT_BOX, marks, poses, TABLE, THICK, TILES, type LayoutId } from './layout.ts';
import { clamp, DEG, reducedMotion } from './motion.ts';
import { readPalette } from './palette.ts';
import { cameraPosition, LIMITS, type View } from './rig.ts';
import { createStage, FOV } from './stage.ts';
import { Tiles, type Pointer } from './tiles.ts';

export interface Insets { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }
export interface SceneHost {
  /** Screen space the HUD covers (CSS px): the table is framed in what is left. */
  insets(): Insets;
  /** The free square the atom may fill (canvas px), or null while no element is chosen. */
  atomRect(): { x: number; y: number; side: number } | null;
  /** A tile was tapped (null: the tap fell beside the table). */
  onPick(el: ElementData | null): void;
  /** One of the two cells standing for the lanthanides / actinides was tapped. */
  onPickFamily(key: string): void;
}
export interface TableScene {
  setLayout(layout: LayoutId): void;
  setMode(mode: ColorMode): void;
  select(el: ElementData | null): void;
  /** Singles out the tiles that match (a legend chip); null lights them all. */
  setFilter(match: ((el: ElementData) => boolean) | null): void;
  /** Frames the whole shape, facing it. */
  home(): void;
  retheme(): void;
  /** Seconds until the table has arrived (0 under reduced motion). */
  readonly introLength: number;
  readonly frames: () => number;
}

const HALF = Math.tan((FOV * DEG) / 2);
interface Box { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number }

function plate(): { mesh: THREE.Mesh; rim: THREE.LineLoop; fill: THREE.MeshBasicMaterial; line: THREE.LineBasicMaterial } {
  const w = TABLE.maxX - TABLE.minX + 0.5, h = TABLE.maxY - TABLE.minY + 0.3, r = 0.9, shape = new THREE.Shape();
  shape.moveTo(-w / 2 + r, -h / 2);
  shape.lineTo(w / 2 - r, -h / 2); shape.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(w / 2, h / 2 - r); shape.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-w / 2 + r, h / 2); shape.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-w / 2, -h / 2 + r); shape.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
  const fill = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), line = new THREE.LineBasicMaterial({ transparent: true });
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 12), fill);
  const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shape.getPoints(12)), line);
  const cx = (TABLE.minX + TABLE.maxX) / 2, cy = (TABLE.minY + TABLE.maxY) / 2, z = -THICK - 0.42;
  mesh.position.set(cx, cy, z); rim.position.set(cx, cy, z);
  mesh.renderOrder = -1; rim.renderOrder = -1;
  return { mesh, rim, fill, line };
}

export function createTableScene(hostEl: HTMLElement, host: SceneHost): TableScene {
  const still = reducedMotion();
  let palette = readPalette();
  const stage = createStage(hostEl, { tx: 0, ty: 0, dist: 60, az: 0, el: 0 }, !still);
  const { rig, scene, camera } = stage;
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(-8, 12, 16);
  const tiles = new Tiles(marks(GROUP_ROMAN), stage.renderer.capabilities.getMaxAnisotropy());
  const back = plate(), dust = new Dust();
  scene.add(key, dust.points, back.mesh, back.rim, tiles.group);
  const atom = new Atom(palette, scene.environment);
  stage.setOverlay(atom.scene, () => atom.visible);

  let layout: LayoutId = 'table', mode: ColorMode = 'category', selected = -1, filter: ((el: ElementData) => boolean) | null = null;
  let plateIn = 0, idle = 0, sinceShine = 0, pointerPx: [number, number] | null = null, lastView = rig.view();
  const pointer: Pointer = { origin: new THREE.Vector3(), dir: new THREE.Vector3() };

  const paint = (now: boolean): void => {
    tiles.paint((i) => {
      const t = TILES[i]!;
      return t.el ? palette.tile(t.el, mode) : mode === 'category' ? palette.color(`cat-${t.cat}`) : palette.color('st-unknown');
    }, palette.color('scene-dim'), palette.number('scene-dim-amount'), palette.number('scene-dim-label'), palette.color('scene-label'), palette.number('scene-label-alpha'), now);
    back.fill.color.copy(palette.color('scene-plate'));
    back.line.color.copy(palette.color('scene-plate'));
  };
  const room = (): void => {
    (scene.background as THREE.Texture | null)?.dispose();
    scene.background = roomTexture();
    dust.retheme(palette);
    stage.setBloom(still ? palette.number('scene-bloom') * 0.7 : palette.number('scene-bloom'));
  };
  const dimAll = (): void => {
    const sel = selected >= 0 ? TILES[selected]! : null;
    tiles.setDim((i) => {
      const t = TILES[i]!;
      // the chosen element's group and period stay half lit: where an element stands is what the table says about it
      // (the two rows under the table have no group of their own: a column there is only a place in the row)
      if (sel) return i === selected ? 0 : t.row === sel.row || (t.col === sel.col && t.row <= 7 && sel.row <= 7) ? 0.42 : 0.84;
      if (filter) return t.el && filter(t.el) ? 0 : 0.86;
      return 0;
    });
  };

  const probe = new THREE.PerspectiveCamera(FOV, 1, 1, 600), corner = new THREE.Vector3();
  let shiftAtOnce = true;
  /**
   * The view at a given turn that puts `box` (a rectangle of the plane through the middle) in the space the HUD
   * leaves free. Found by trying: place a camera, see where the corners land on screen, correct, a few times over.
   * Exact for any turn, where a formula is only exact facing the table. `depth`: how far the shape comes forward.
   */
  const frame = (box: Box, az: number, el: number, depth = 0): View => {
    const { w, h } = stage.size(), ins = host.insets();
    const aw = Math.max(120, w - ins.left - ins.right), ah = Math.max(120, h - ins.top - ins.bottom);
    stage.setShift(ins.left + aw / 2 - w / 2, ins.top + ah / 2 - h / 2, shiftAtOnce);
    let v: View = { tx: (box.minX + box.maxX) / 2, ty: (box.minY + box.maxY) / 2, dist: 40, az, el };
    probe.aspect = w / h;
    probe.updateProjectionMatrix();
    for (let pass = 0; pass < 10; pass++) {
      probe.position.set(...cameraPosition(v));
      probe.lookAt(v.tx, v.ty, 0);
      probe.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of [[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]] as const) {
        // a shape in the round is framed as the flat box that faces the camera
        corner.set(depth ? (x - v.tx) * Math.cos(az) + v.tx : x, y, depth ? -(x - v.tx) * Math.sin(az) : 0).project(probe);
        const px = (corner.x + 1) / 2 * w, py = (1 - corner.y) / 2 * h;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      const upp = (2 * HALF * v.dist) / h;
      // (the picture as a whole is moved into the free space by the stage's lens shift, so the box is centred here)
      const flat = depth ? 0 : 1;
      v = { ...v, tx: v.tx + ((x0 + x1) / 2 - w / 2) * upp * flat, ty: v.ty - ((y0 + y1) / 2 - h / 2) * upp * flat, dist: v.dist * Math.max((x1 - x0) / aw, (y1 - y0) / ah) };
    }
    // what stands nearer than the middle looks bigger: step back by as much as the shape comes forward
    return depth ? { ...v, dist: v.dist + depth } : v;
  };
  const homeView = (): View => {
    const b = LAYOUT_BOX[layout];
    return layout === 'table' ? frame(b, 0, 0) : frame(b, nearest(layout === 'helix' ? Math.PI : 0), layout === 'sphere' ? 0.2 : 0.14, b.depth);
    // (the helix is first seen from its seam, where helium meets lithium: the place that shows why it is a helix)
  };
  /** The turn equal to `az` that is nearest to where the camera is (a shape in the round can be many turns in). */
  const nearest = (az: number): number => az + Math.round((rig.view().az - az) / (2 * Math.PI)) * 2 * Math.PI;
  const limits = (): void => {
    rig.distMax = homeView().dist * 1.6;
    rig.bounds = { minX: TABLE.minX - 4, maxX: TABLE.maxX + 4, minY: TABLE.minY - 3, maxY: TABLE.maxY + 3 };
    rig.azLimit = layout === 'table' ? LIMITS.az : Infinity;
    rig.elLimit = layout === 'table' ? LIMITS.el : 1.25;
  };

  /** Brings the chosen tile into the free space, turned so that it is seen to stand out from the others. */
  const frameSelected = (): void => {
    if (selected < 0) return;
    const p = tiles.place(selected), b = LAYOUT_BOX[layout];
    if (layout !== 'table') {
      // go round to the side of the shape the tile is on
      rig.flyTo(frame(b, nearest(p.yaw - 0.22), clamp(-p.pitch * 0.75 + 0.08, -1, 1), b.depth), 1.15);
      return;
    }
    const az = -0.16, el = 0.08, whole = frame(b, az, el), tilePx = stage.size().h / (2 * HALF * whole.dist);
    rig.flyTo(tilePx >= 34 ? whole : frame({ minX: p.x - 3.6, maxX: p.x + 3.6, minY: p.y - 1.9, maxY: p.y + 1.9 }, az, el), 1.0);
  };

  const ray = new THREE.Raycaster(), hit = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), ndc = new THREE.Vector2();
  const aim = (x: number, y: number): void => { const { w, h } = stage.size(); ray.setFromCamera(ndc.set((x / w) * 2 - 1, 1 - (y / h) * 2), camera); };
  const tableAt = (x: number, y: number): [number, number] | null => { aim(x, y); return ray.ray.intersectPlane(plane, hit) ? [hit.x, hit.y] : null; };

  attachInput({
    canvas: stage.canvas, rig, wake: stage.wake, tableAt,
    unitsPerPixel: () => (2 * rig.view().dist * HALF) / stage.size().h,
    tap(x, y) {
      aim(x, y);
      const t = TILES[tiles.pick(ray.ray.origin, ray.ray.direction)];
      if (t && !t.el) host.onPickFamily(t.cat); else host.onPick(t?.el ?? null);
    },
    hover(x, y) {
      const { w, h } = stage.size();
      pointerPx = x === null ? null : [x, y];
      // the view leans a few degrees after the mouse: the table is a thing, not a picture
      if (!still) { stage.lean.az = x === null ? 0 : -((x / w) * 2 - 1) * 0.07; stage.lean.el = x === null ? 0 : ((y / h) * 2 - 1) * 0.045; }
      idle = 0;
      stage.wake();
    },
  });

  stage.onFrame((dt) => {
    // how fast the view is turning: the tiles swing to it
    const v = rig.view(), turn = { az: (v.az - lastView.az) / dt, el: (v.el - lastView.el) / dt };
    lastView = v;
    let p: Pointer | null = null;
    if (pointerPx && !rig.busy) {
      aim(pointerPx[0], pointerPx[1]);
      pointer.origin.copy(ray.ray.origin); pointer.dir.copy(ray.ray.direction);
      p = pointer;
      const over = tiles.pick(pointer.origin, pointer.dir);
      tiles.setHover(over);
      stage.canvas.style.cursor = over >= 0 ? 'pointer' : 'grab';
    } else tiles.setHover(-1);
    let more = tiles.update(dt, p, still ? { az: 0, el: 0 } : turn, !still);

    if (!still) {
      dust.update(dt);
      // a shape in the round turns slowly by itself while nobody touches it
      idle += dt;
      if (layout !== 'table' && selected < 0 && idle > 2.5 && !tiles.flying) rig.drift(dt * 0.16 * Math.min(1, (idle - 2.5) / 2));
      // now and then a stroke of light crosses the faces
      sinceShine += dt;
      if (sinceShine > 11 && !tiles.flying) { sinceShine = 0; tiles.shine(); }
    }
    const kIn = 1 - Math.exp(-dt / 0.4), goal = layout === 'table' ? (tiles.flying ? 0.3 : 1) : 0;
    plateIn += (goal - plateIn) * kIn;
    if (Math.abs(goal - plateIn) > 2e-3) more = true;
    back.fill.opacity = palette.number('scene-plate-alpha') * plateIn;
    back.line.opacity = palette.number('scene-rim-alpha') * plateIn;
    if (atom.visible) {
      const { w, h } = stage.size();
      more = atom.update(dt, camera, host.atomRect(), w, h, !still) || more;
    }
    return more;
  });
  stage.canvas.addEventListener('pointerdown', () => { idle = 0; });
  stage.canvas.addEventListener('wheel', () => { idle = 0; }, { passive: true });
  stage.onResize(() => {
    limits();
    if (selected >= 0) frameSelected(); else if (!rig.moved) rig.jumpTo(homeView());
  });

  paint(true);
  room();
  limits();
  tiles.intro(poses('table'), !still);
  const fit = homeView();
  if (still) rig.jumpTo(fit);
  else {
    // the camera starts close, low and to one side, and draws back to the front of the table while the tiles arrive
    rig.jumpTo({ ...fit, dist: fit.dist * 0.62, az: 0.78, el: -0.3 });
    rig.flyTo(fit, tiles.introLength + 0.3);
    // the table is greeted by a stroke of light once it stands
    sinceShine = 11 - tiles.introLength - 0.15;
  }
  shiftAtOnce = false;
  stage.wake();

  return {
    introLength: still ? 0 : tiles.introLength,
    frames: stage.frames,
    setLayout(next) {
      if (next === layout) return;
      layout = next;
      tiles.morph(poses(next), (i) => next === 'table' || TILES[i]!.el !== null, next === 'table', !still);
      limits();
      rig.moved = false;
      idle = 0;
      sinceShine = 11 - 1.9;
      if (selected >= 0) frameSelected(); else rig.flyTo(homeView(), 1.5);
      stage.wake();
    },
    setMode(next) { mode = next; paint(false); stage.wake(); },
    select(el) {
      const next = el ? TILES.findIndex((t) => t.el === el) : -1;
      if (next === selected) return;
      const first = selected < 0;
      selected = next;
      tiles.setSelected(next, !still);
      dimAll();
      idle = 0;
      if (el) { atom.show(el); frameSelected(); }
      else { atom.hide(); if (!first) { rig.moved = false; rig.flyTo(homeView(), 0.9); } }
      stage.wake();
    },
    setFilter(match) { filter = match; dimAll(); stage.wake(); },
    home() { rig.moved = false; idle = 0; rig.flyTo(homeView(), 0.9); stage.wake(); },
    retheme() { palette = readPalette(); paint(true); room(); atom.retheme(palette); stage.wake(); },
  };
}
