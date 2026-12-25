// The atom of the chosen element as Bohr drew it: the nucleus (one ball per proton and per neutron) and the electrons
// on their shells, the outer shell in its own colour because it is the one that does the chemistry. It is drawn over
// the table at a place on the screen that the detail sheet keeps free, so it is always in front and always whole.
// A Bohr atom is a picture to count with — real electrons do not travel on circles.
import * as THREE from 'three';
import type { ElementData } from '../data/types.ts';
import type { Palette } from './palette.ts';
import { DEG } from './motion.ts';
import { FOV } from './stage.ts';

const MAX_NUCLEONS = 300, MAX_ELECTRONS = 118, DEPTH = 10;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function scrimTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(0.75, 'rgba(255,255,255,0.7)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

export class Atom {
  readonly scene = new THREE.Scene();
  private readonly root = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly nucleus: THREE.InstancedMesh;
  private readonly electrons: THREE.InstancedMesh;
  private readonly glow: THREE.InstancedMesh;
  private readonly rings: THREE.Mesh[] = [];
  private readonly ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false });
  private readonly scrim: THREE.Mesh;
  private readonly scrimMat: THREE.MeshBasicMaterial;
  private palette: Palette;
  private el: ElementData | null = null;
  private shown = 0;
  private showV = 0;
  private want = false;
  private time = 0;
  private readonly m = new THREE.Matrix4(); private readonly p = new THREE.Vector3(); private readonly q = new THREE.Quaternion(); private readonly s = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly hot = new THREE.Color();
  private boost = 1;

  constructor(palette: Palette, environment: THREE.Texture | null) {
    this.palette = palette;
    this.scene.environment = environment;
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-3, 5, 6);
    this.scene.add(key, this.root);

    this.scrimMat = new THREE.MeshBasicMaterial({ map: scrimTexture(), transparent: true, depthWrite: false });
    this.scrim = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 3.5), this.scrimMat);
    // behind the atom, so the depth test keeps it off the nucleus and the electrons (it is drawn after them)
    this.scrim.position.z = -1.3;
    this.scrim.renderOrder = -1;
    this.root.add(this.scrim, this.tilt);

    const ball = new THREE.SphereGeometry(1, 20, 14);
    this.nucleus = new THREE.InstancedMesh(ball, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.05 }), MAX_NUCLEONS);
    this.electrons = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_ELECTRONS);
    this.glow = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), MAX_ELECTRONS);
    for (const mesh of [this.nucleus, this.electrons, this.glow]) { mesh.frustumCulled = false; mesh.count = 0; }
    const ringGeo = new THREE.TorusGeometry(1, 0.0045, 6, 160);
    for (let k = 0; k < 7; k++) { const ring = new THREE.Mesh(ringGeo, this.ringMat); ring.visible = false; this.rings.push(ring); this.tilt.add(ring); }
    this.tilt.add(this.nucleus, this.electrons, this.glow);
    this.root.visible = false;
    this.retheme(palette);
  }

  retheme(palette: Palette): void {
    this.palette = palette;
    this.ringMat.color.copy(palette.color('atom-ring'));
    this.ringMat.opacity = palette.number('atom-ring-alpha');
    this.scrimMat.color.copy(palette.color('atom-scrim'));
    this.boost = palette.number('scene-bloom') > 0 ? 1.7 : 1;
    // on a light ground a glow can only wash the electrons out
    (this.glow.material as THREE.MeshBasicMaterial).opacity = palette.color('atom-scrim').getHSL({ h: 0, s: 0, l: 0 }).l > 0.5 ? 0 : 0.22;
    if (this.el) this.build(this.el);
  }

  /** Radius of shell k (1-based) of n: the outer shell always reaches the edge, the nucleus keeps its room. */
  private radius(k: number, n: number): number { return n === 1 ? 0.78 : 0.34 + 0.66 * ((k - 1) / (n - 1)); }

  private build(el: ElementData): void {
    const neutrons = Math.max(0, Math.round(el.mass) - el.z), total = el.z + neutrons;
    // nucleons fill a ball evenly (a sunflower spiral in 3D); protons and neutrons are mixed through it
    const ball = Math.min(0.2, 0.048 * Math.cbrt(total)), r = total === 1 ? 0.05 : ball / (1.2 * Math.cbrt(total));
    const proton = this.palette.color('atom-proton'), neutron = this.palette.color('atom-neutron');
    // which balls are protons: a shuffle (the same one every time for an element), so they are mixed through the
    // nucleus as in a real one instead of sitting in a band
    const order = Array.from({ length: total }, (_, i) => i), isProton: boolean[] = new Array<boolean>(total).fill(false);
    let seed = el.z * 9973 + 1;
    for (let i = total - 1; i > 0; i--) {
      seed = (seed * 16807) % 2147483647;
      const j = seed % (i + 1), t = order[i]!;
      order[i] = order[j]!; order[j] = t;
    }
    for (let i = 0; i < el.z; i++) isProton[order[i]!] = true;
    for (let i = 0; i < total; i++) {
      const rad = total === 1 ? 0 : ball * Math.cbrt((i + 0.5) / total), y = 1 - (2 * (i + 0.5)) / total, ring = Math.sqrt(1 - y * y), a = i * GOLDEN;
      this.nucleus.setMatrixAt(i, this.m.compose(this.p.set(Math.cos(a) * ring * rad, y * rad, Math.sin(a) * ring * rad), this.q.identity(), this.s.setScalar(r)));
      this.nucleus.setColorAt(i, isProton[i] ? proton : neutron);
    }
    this.nucleus.count = total;
    this.nucleus.instanceMatrix.needsUpdate = true;
    if (this.nucleus.instanceColor) this.nucleus.instanceColor.needsUpdate = true;

    const n = el.shells.length, inner = this.palette.color('atom-electron'), outer = this.palette.color('atom-valence');
    let e = 0;
    this.rings.forEach((ring, k) => {
      ring.visible = k < n;
      if (k < n) ring.scale.setScalar(this.radius(k + 1, n));
      for (let j = 0; j < (el.shells[k] ?? 0); j++, e++) {
        // brighter than white, so the electrons glow as lights (the stage spreads only such colours)
        this.electrons.setColorAt(e, this.hot.copy(k === n - 1 ? outer : inner).multiplyScalar(this.boost));
        this.glow.setColorAt(e, k === n - 1 ? outer : inner);
      }
    });
    this.electrons.count = this.glow.count = el.z;
    if (this.electrons.instanceColor) this.electrons.instanceColor.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
    this.orbit();
  }

  /** Places every electron on its shell for the time that has passed. */
  private orbit(): void {
    const el = this.el;
    if (!el) return;
    const n = el.shells.length;
    let e = 0;
    for (let k = 0; k < n; k++) {
      const count = el.shells[k]!, rad = this.radius(k + 1, n), outer = k === n - 1;
      // inner shells turn faster, as a planet near its sun does; neighbours turn opposite ways so they read apart
      const angle0 = this.time * (0.9 / (0.5 + k * 0.45)) * (k % 2 ? -1 : 1) + k * 0.7;
      for (let j = 0; j < count; j++, e++) {
        const a = angle0 + (j / count) * Math.PI * 2, size = (outer ? 0.034 : 0.026) * (n >= 6 ? 0.78 : 1);
        this.p.set(Math.cos(a) * rad, Math.sin(a) * rad, 0);
        this.electrons.setMatrixAt(e, this.m.compose(this.p, this.q.identity(), this.s.setScalar(size)));
        this.glow.setMatrixAt(e, this.m.compose(this.p, this.q.identity(), this.s.setScalar(size * 2.1)));
      }
    }
    this.electrons.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;
  }

  show(el: ElementData): void {
    if (this.el !== el) { this.el = el; this.build(el); if (this.want) { this.shown = Math.min(this.shown, 0.72); } }
    this.want = true;
  }

  hide(): void { this.want = false; }

  get visible(): boolean { return this.want || this.shown > 0.01; }

  /**
   * Stands the atom at `rect` (canvas px: its centre and the side of the square it may fill) for the camera as it
   * is now. `moving` false (reduced motion) leaves the electrons where they are. True while it needs frames.
   */
  update(dt: number, camera: THREE.PerspectiveCamera, rect: { x: number; y: number; side: number } | null, w: number, h: number, moving: boolean): boolean {
    const goal = this.want && rect ? 1 : 0;
    const a = -210 * (this.shown - goal) - 21 * this.showV;
    this.showV += a * dt; this.shown += this.showV * dt;
    if (goal === 0 && this.shown < 0.01) { this.shown = 0; this.showV = 0; }
    this.root.visible = this.shown > 0.005;
    if (!this.root.visible) return this.want;
    if (rect) {
      // a point DEPTH in front of the camera, under the middle of the free square
      this.dir.set((rect.x / w) * 2 - 1, 1 - (rect.y / h) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
      const along = DEPTH / this.dir.dot(camera.getWorldDirection(this.p));
      this.root.position.copy(camera.position).addScaledVector(this.dir, along);
      this.root.quaternion.copy(camera.quaternion);
      const unitsPerPx = (2 * DEPTH * Math.tan((FOV * DEG) / 2)) / h;
      this.root.scale.setScalar(rect.side * 0.5 * unitsPerPx * Math.max(0.001, this.shown));
    }
    this.scrimMat.opacity = this.palette.number('atom-scrim-alpha') * Math.min(1, this.shown);
    if (moving) this.time += dt;
    // the plane of the shells leans back and sways a little, so the rings read as circles seen from the side
    this.tilt.rotation.set(-52 * DEG + Math.sin(this.time * 0.35) * 0.1, Math.sin(this.time * 0.27) * 0.3, 0.18);
    this.nucleus.rotation.set(this.time * 0.25, this.time * 0.4, 0);
    this.orbit();
    return moving || Math.abs(this.shown - goal) > 2e-3 || Math.abs(this.showV) > 2e-3;
  }
}
