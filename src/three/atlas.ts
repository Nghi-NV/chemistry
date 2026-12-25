// What is written on the tiles: one texture holding every face (number, symbol, name and the glass sheen), so all
// 118 are drawn in one call. Each face is drawn large enough to stay sharp on a 2× screen at any sensible zoom.
import * as THREE from 'three';
import type { MarkSpec, TileSpec } from './layout.ts';

export const ATLAS_COLS = 13, ATLAS_ROWS = 12;
const SIZE = 4096;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function face(ctx: CanvasRenderingContext2D, t: TileSpec, w: number, h: number): void {
  const round = 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif';
  // glass: light gathers at the top of the face and in a thin rim around it
  const pad = w * 0.04, r = w * 0.085;
  roundRect(ctx, pad, pad, w - 2 * pad, h - 2 * pad, r);
  const sheen = ctx.createLinearGradient(0, pad, 0, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.2)');
  sheen.addColorStop(0.42, 'rgba(255,255,255,0.05)');
  sheen.addColorStop(0.62, 'rgba(0,0,0,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = sheen;
  ctx.fill();
  const rim = ctx.createLinearGradient(0, pad, 0, h - pad);
  rim.addColorStop(0, 'rgba(255,255,255,0.75)');
  rim.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  rim.addColorStop(1, 'rgba(255,255,255,0.34)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = w * 0.012;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = w * 0.03;
  ctx.shadowOffsetY = w * 0.008;
  ctx.textBaseline = 'alphabetic';
  if (!t.el) {
    ctx.textAlign = 'center';
    ctx.font = `700 ${w * 0.19}px ${round}`;
    ctx.fillText(t.text, w / 2, h * 0.56);
    return;
  }
  ctx.textAlign = 'left';
  ctx.font = `600 ${w * 0.16}px ${round}`;
  ctx.globalAlpha = 0.92;
  ctx.fillText(String(t.el.z), w * 0.13, h * 0.235);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.font = `700 ${w * 0.44}px ${round}`;
  ctx.fillText(t.el.s, w / 2, h * 0.655);
  // the longest name (Rutherfordium) must still fit the face
  let px = w * 0.118;
  ctx.font = `600 ${px}px ${round}`;
  const wide = ctx.measureText(t.el.name).width, room = w * 0.8;
  if (wide > room) { px *= room / wide; ctx.font = `600 ${px}px ${round}`; }
  ctx.globalAlpha = 0.94;
  ctx.fillText(t.el.name, w / 2, h * 0.865);
  ctx.globalAlpha = 1;
}

function mark(ctx: CanvasRenderingContext2D, m: MarkSpec, w: number, h: number): void {
  const round = 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${w * 0.4}px ${round}`;
  ctx.fillText(m.text, w / 2, m.sub ? h * 0.4 : h / 2);
  if (m.sub) {
    ctx.globalAlpha = 0.72;
    ctx.font = `600 ${w * 0.22}px ${round}`;
    ctx.fillText(m.sub, w / 2, h * 0.74);
    ctx.globalAlpha = 1;
  }
}

/** Cell `i` of the atlas as the shader wants it: column and row counted from the bottom. */
export const cellOf = (i: number): [number, number] => [i % ATLAS_COLS, ATLAS_ROWS - 1 - Math.floor(i / ATLAS_COLS)];

export function buildAtlas(tiles: readonly TileSpec[], markSpecs: readonly MarkSpec[], maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const w = SIZE / ATLAS_COLS, h = SIZE / ATLAS_ROWS;
  const draw = (i: number, fn: () => void): void => {
    ctx.save();
    ctx.translate((i % ATLAS_COLS) * w, Math.floor(i / ATLAS_COLS) * h);
    fn();
    ctx.restore();
  };
  tiles.forEach((t, i) => { draw(i, () => { face(ctx, t, w, h); }); });
  markSpecs.forEach((m, i) => { draw(tiles.length + i, () => { mark(ctx, m, w, h); }); });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}
