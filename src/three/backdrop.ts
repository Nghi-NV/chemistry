// What is behind the table: the room (a painted gradient with three soft lights, the same colours as the page) and
// dust hanging in it, which gives the eye something to measure depth against when the view turns.
import * as THREE from 'three';
import type { Palette } from './palette.ts';

/** The backdrop as a picture, from the --stage-* and --glow-* tokens. */
export function roomTexture(): THREE.CanvasTexture {
  const style = getComputedStyle(document.documentElement), tok = (n: string): string => style.getPropertyValue(`--${n}`).trim();
  const c = document.createElement('canvas'), w = (c.width = 1024), h = (c.height = 640), ctx = c.getContext('2d');
  if (ctx) {
    const base = ctx.createRadialGradient(w / 2, 0, 0, w / 2, 0, h * 1.25);
    base.addColorStop(0, tok('stage-1')); base.addColorStop(0.55, tok('stage-2')); base.addColorStop(1, tok('stage-3'));
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const glow = (x: number, y: number, r: number, token: string): void => {
      const g = ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
      g.addColorStop(0, tok(token)); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    glow(0.12, 0.08, 0.5, 'glow-a'); glow(0.92, 0.18, 0.42, 'glow-c'); glow(0.7, 1, 0.5, 'glow-b');
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function dot(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

export class Dust {
  readonly points: THREE.Points;
  private readonly material: THREE.PointsMaterial;

  constructor() {
    const n = 700, pos = new Float32Array(n * 3);
    let seed = 11;
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < n; i++) {
      // a shell around the table, never between it and the viewer's usual place
      const a = rnd() * Math.PI * 2, r = 13 + rnd() * 34, y = (rnd() - 0.5) * 44;
      pos.set([Math.sin(a) * r, y, Math.cos(a) * r * (Math.cos(a) > 0 ? 0.25 : 1) - 6], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.material = new THREE.PointsMaterial({ map: dot(), size: 0.36, sizeAttenuation: true, transparent: true, depthWrite: false });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = -2;
  }

  retheme(palette: Palette): void {
    this.material.color.copy(palette.color('scene-dust'));
    this.material.opacity = palette.number('scene-dust-alpha');
    this.material.blending = palette.number('scene-bloom') > 0 ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.material.needsUpdate = true;
  }

  update(dt: number): void { this.points.rotation.y += dt * 0.012; }
}
