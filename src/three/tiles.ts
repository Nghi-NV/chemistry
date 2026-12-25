// Every element as one slab of tinted glass with real thickness: one instanced mesh for the slabs and one for their
// faces (two draw calls for the whole table). A tile's place comes from the layout it is flying to (table, helix,
// sphere); on top of that each tile has a life of its own — it rises towards the pointer like a keyboard under a
// hand, swings when the view is turned, steps forward when chosen, steps back when another is, and lets a wave
// through when one is picked. (The instancing is after family-tree's person-plates; the rest is this table's own.)
import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, buildAtlas, cellOf } from './atlas.ts';
import { THICK, TILE_H, TILE_W, TILES, type MarkSpec } from './layout.ts';
import { clamp, easeOutBack, easeOutCubic, smootherstep } from './motion.ts';

const BEVEL = 0.03, N = TILES.length;
const SELECT_LIFT = 1.7, SELECT_SCALE = 1.34, MARK_SCALE = 0.6;
const INTRO_S = 1.5, MORPH_S = 1.25, SPIN_S = 0.9, RIPPLE_S = 0.6, RIPPLE_SPEED = 0.055;
/** How far the pointer's pull reaches (table units) and how high it raises a tile. */
const FIELD_R = 1.55, FIELD_LIFT = 0.5;

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.42)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

// The face of a tile: its cell of the atlas, plus a band of light that can be sent across the whole table.
const FACE_VERT = /* glsl */ `
attribute vec2 aCell; attribute float aFade; attribute float aInk;
uniform vec2 uCell;
varying vec2 vUv; varying float vFade; varying float vInk; varying vec2 vLocal; varying vec2 vCentre;
void main() {
  vUv = (uv + aCell) * uCell; vFade = aFade; vInk = aInk; vLocal = position.xy;
  vCentre = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xy;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const FACE_FRAG = /* glsl */ `
uniform sampler2D map; uniform vec3 uInk; uniform float uSweep; uniform float uSweepGain; uniform vec2 uHalf;
varying vec2 vUv; varying float vFade; varying float vInk; varying vec2 vLocal; varying vec2 vCentre;
void main() {
  vec4 t = texture2D(map, vUv);
  // the band runs along a diagonal of the world, so it crosses the tiles as one stroke of light
  float d = (vCentre.x + vLocal.x) * 0.82 - (vCentre.y + vLocal.y) * 0.57 - uSweep;
  vec2 q = abs(vLocal) - uHalf + 0.09;
  float inside = 1.0 - smoothstep(-0.02, 0.0, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.09);
  float band = exp(-d * d * 1.1) * uSweepGain * inside * (1.0 - vInk) * 0.42;
  float a = max(t.a, band);
  vec3 rgb = mix(vec3(1.25), mix(t.rgb, uInk, vInk), clamp(t.a / max(a, 1e-4), 0.0, 1.0));
  gl_FragColor = vec4(rgb, a * vFade);
  #include <colorspace_fragment>
}`;
// The wave of light that leaves a tile when it is chosen: a ring that grows and thins out.
const RING_FRAG = /* glsl */ `
uniform float uT; uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0, edge = 0.06 + uT * 0.94, w = 0.05 + uT * 0.05;
  float ring = smoothstep(edge - w, edge, r) * (1.0 - smoothstep(edge, edge + w * 0.4, r));
  gl_FragColor = vec4(uColor * 1.8, ring * (1.0 - uT) * (1.0 - uT));
  #include <colorspace_fragment>
}`;
const RING_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export interface Pointer { readonly origin: THREE.Vector3; readonly dir: THREE.Vector3 }

export class Tiles {
  readonly group = new THREE.Group();
  private readonly slabs: THREE.InstancedMesh;
  private readonly faces: THREE.InstancedMesh;
  private readonly halo: THREE.Mesh;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;
  private readonly faceMat: THREE.ShaderMaterial;
  private readonly fade: THREE.InstancedBufferAttribute;
  // where each tile flies from and to (x, y, z, yaw, pitch), and where it is now
  private readonly poseFrom = new Float32Array(N * 5);
  private readonly poseTo = new Float32Array(N * 5);
  private readonly pose = new Float32Array(N * 5);
  private readonly delay = new Float32Array(N);
  private readonly showFrom = new Float32Array(N); private readonly showTo = new Float32Array(N).fill(1); private readonly show = new Float32Array(N);
  private flight = { clock: 0, span: INTRO_S, intro: true };
  // the tile's own life, in its own frame
  private readonly lift = new Float32Array(N); private readonly liftV = new Float32Array(N);
  private readonly size = new Float32Array(N).fill(1); private readonly sizeV = new Float32Array(N);
  private readonly tiltX = new Float32Array(N); private readonly tiltY = new Float32Array(N);
  private readonly dim = new Float32Array(N); private readonly dimGoal = new Float32Array(N);
  private readonly rgb = new Float32Array(N * 3); private readonly rgbGoal = new Float32Array(N * 3);
  private readonly phase = new Float32Array(N);
  private markAlpha = 0.6;
  private marksShown = 0;
  private marksGoal = 0;
  private dimColor = new THREE.Color(0x202020);
  private dimAmount = 0.86;
  private dimLabel = 0.7;
  private hover = -1;
  private selected = -1;
  private spin = 1;
  private ripple: { x: number; y: number; z: number; t: number } | null = null;
  private ringT = 1;
  private sweep = { t: 1, span: 1.7 };
  private time = 0;
  private moving = true;
  private readonly sway = { x: 0, y: 0, vx: 0, vy: 0 };
  private readonly m = new THREE.Matrix4(); private readonly p = new THREE.Vector3(); private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion(); private readonly e = new THREE.Euler(0, 0, 0, 'YXZ'); private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color(); private readonly v = new THREE.Vector3(); private readonly n = new THREE.Vector3();
  private readonly right = new THREE.Vector3(); private readonly up = new THREE.Vector3();

  constructor(private readonly markSpecs: readonly MarkSpec[], maxAnisotropy: number) {
    // extruded backwards from the front face (z = 0), with a bevel so the edge catches the light
    const slabGeo = new THREE.ExtrudeGeometry(roundedRect(TILE_W - 2 * BEVEL, TILE_H - 2 * BEVEL, 0.07), { depth: THICK, bevelEnabled: true, bevelSize: BEVEL, bevelThickness: BEVEL, bevelSegments: 4, curveSegments: 8 }).translate(0, 0, -THICK - BEVEL);
    const slabMat = new THREE.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3, envMapIntensity: 1 });
    this.slabs = new THREE.InstancedMesh(slabGeo, slabMat, N);
    // instances move every frame: culling or picking by a stale bounding sphere would drop them
    this.slabs.frustumCulled = false;

    const count = N + markSpecs.length;
    const faceGeo = new THREE.PlaneGeometry(TILE_W, TILE_H).translate(0, 0, 0.004);
    const cells = new Float32Array(count * 2), ink = new Float32Array(count);
    for (let i = 0; i < count; i++) { const [cx, cy] = cellOf(i); cells[i * 2] = cx; cells[i * 2 + 1] = cy; ink[i] = i < N ? 0 : 1; }
    faceGeo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
    faceGeo.setAttribute('aInk', new THREE.InstancedBufferAttribute(ink, 1));
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    this.fade.setUsage(THREE.DynamicDrawUsage);
    faceGeo.setAttribute('aFade', this.fade);
    this.faceMat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: buildAtlas(TILES, markSpecs, maxAnisotropy) }, uCell: { value: new THREE.Vector2(1 / ATLAS_COLS, 1 / ATLAS_ROWS) },
        uInk: { value: new THREE.Color(0xffffff) }, uSweep: { value: -99 }, uSweepGain: { value: 0 }, uHalf: { value: new THREE.Vector2(TILE_W / 2 - 0.04, TILE_H / 2 - 0.04) },
      },
      vertexShader: FACE_VERT, fragmentShader: FACE_FRAG, transparent: true, depthWrite: false,
    });
    this.faces = new THREE.InstancedMesh(faceGeo, this.faceMat, count);
    this.faces.frustumCulled = false;
    this.faces.renderOrder = 2;
    markSpecs.forEach((mk, i) => {
      this.faces.setMatrixAt(N + i, this.m.compose(this.p.set(mk.x, mk.y, -THICK / 2), this.q.identity(), this.s.setScalar(MARK_SCALE)));
    });

    // light spilling from behind the chosen tile onto its neighbours
    this.haloMat = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.haloMat);
    this.halo.renderOrder = 1;
    this.halo.visible = false;
    this.ringMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 1 }, uColor: { value: new THREE.Color() } }, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.ringMat);
    this.ring.renderOrder = 3;
    this.ring.visible = false;
    this.group.add(this.slabs, this.halo, this.faces, this.ring);
    let seed = 3;
    for (let i = 0; i < N; i++) { seed = (seed * 16807) % 2147483647; this.phase[i] = seed / 2147483647; }
  }

  /**
   * The first appearance: the tiles start as a far galaxy turning behind the scene and fly in, hydrogen first, each
   * to its place in `to`. `animate` false stands them there at once.
   */
  intro(to: Float32Array, animate: boolean): void {
    this.poseTo.set(to);
    TILES.forEach((t, i) => {
      const a = t.order * 0.42, r = 1.5 + t.order * 0.085;
      this.poseFrom.set([Math.cos(a) * r, Math.sin(a) * r * 0.55 + 1, -62 - t.order * 0.12, a * 1.7, (this.phase[i]! - 0.5) * 2.4], i * 5);
      this.delay[i] = animate ? 0.15 + t.order * 0.0125 : -100;
      this.showFrom[i] = 0;
    });
    this.pose.set(animate ? this.poseFrom : this.poseTo);
    this.flight = { clock: animate ? 0 : 99, span: INTRO_S, intro: true };
    this.marksGoal = 1;
    this.moving = true;
  }

  /** How long the first appearance takes (s). */
  get introLength(): number { return 0.15 + 118 * 0.0125 + INTRO_S; }

  /** Sends the tiles to another layout, in order of atomic number; `visible` says which tiles that layout shows. */
  morph(to: Float32Array, visible: (i: number) => boolean, marks: boolean, animate: boolean): void {
    this.poseFrom.set(this.pose);
    this.showFrom.set(this.show);
    this.poseTo.set(to);
    TILES.forEach((t, i) => { this.delay[i] = animate ? t.order * 0.0065 : -100; this.showTo[i] = visible(i) ? 1 : 0; });
    this.flight = { clock: animate ? 0 : 99, span: MORPH_S, intro: false };
    this.marksGoal = marks ? 1 : 0;
    this.moving = true;
  }

  /** True while tiles are still on their way to the layout. */
  get flying(): boolean { return this.flight.clock < this.flightLength; }
  private get flightLength(): number { return (this.flight.intro ? 0.15 + 118 * 0.0125 : 118 * 0.0065) + this.flight.span; }

  /** Goal colour of every tile; `now` paints at once (first paint, change of theme). */
  paint(colorOf: (i: number) => THREE.Color, dimColor: THREE.Color, dimAmount: number, dimLabel: number, ink: THREE.Color, markAlpha: number, now: boolean): void {
    for (let i = 0; i < N; i++) {
      const c = colorOf(i);
      this.rgbGoal.set([c.r, c.g, c.b], i * 3);
      if (now) this.rgb.set([c.r, c.g, c.b], i * 3);
    }
    this.dimColor = dimColor;
    this.dimAmount = dimAmount;
    this.dimLabel = dimLabel;
    this.markAlpha = markAlpha;
    (this.faceMat.uniforms['uInk'] as { value: THREE.Color }).value = ink;
    this.moving = true;
  }

  /** How far each tile steps back (0 = lit, 1 = dimmed). */
  setDim(dimOf: (i: number) => number): void {
    for (let i = 0; i < N; i++) this.dimGoal[i] = dimOf(i);
    this.moving = true;
  }

  setHover(i: number): void { this.hover = i; this.moving = true; }

  /** The chosen tile turns once on itself and sends a wave of light and of motion through the others. */
  setSelected(i: number, flourish: boolean): void {
    if (i === this.selected) return;
    this.selected = i;
    if (i >= 0) {
      this.haloMat.color.setRGB(this.rgbGoal[i * 3]!, this.rgbGoal[i * 3 + 1]!, this.rgbGoal[i * 3 + 2]!);
      (this.ringMat.uniforms['uColor'] as { value: THREE.Color }).value.copy(this.haloMat.color);
      if (flourish) {
        this.spin = 0;
        this.ringT = 0;
        this.ripple = { x: this.pose[i * 5]!, y: this.pose[i * 5 + 1]!, z: this.pose[i * 5 + 2]!, t: 0 };
      }
    }
    this.moving = true;
  }

  /** Sends one stroke of light across all the faces. */
  shine(): void { this.sweep.t = 0; this.moving = true; }

  /**
   * The tile a ray meets first, or −1. Worked out from each tile's own rectangle (where the ray crosses the plane of
   * its face), not by testing every triangle of 120 bevelled slabs: this runs on every frame the pointer is over them.
   */
  pick(origin: THREE.Vector3, dir: THREE.Vector3): number {
    let best = -1, bestT = Infinity;
    for (let i = 0; i < N; i++) {
      if (this.show[i]! < 0.5) continue;
      const k = i * 5;
      this.q.setFromEuler(this.e.set(this.pose[k + 4]!, this.pose[k + 3]!, 0));
      this.n.set(0, 0, 1).applyQuaternion(this.q);
      const facing = this.n.dot(dir);
      if (facing > -1e-3) continue; // seen from behind
      this.p.set(this.pose[k]!, this.pose[k + 1]!, this.pose[k + 2]!).addScaledVector(this.n, this.lift[i]!);
      const along = this.v.copy(this.p).sub(origin).dot(this.n) / facing;
      if (along <= 0 || along >= bestT) continue;
      this.v.copy(origin).addScaledVector(dir, along).sub(this.p);
      const half = this.size[i]! / 2;
      if (Math.abs(this.v.dot(this.right.set(1, 0, 0).applyQuaternion(this.q))) <= TILE_W * half && Math.abs(this.v.dot(this.up.set(0, 1, 0).applyQuaternion(this.q))) <= TILE_H * half) { best = i; bestT = along; }
    }
    return best;
  }

  /** Where a tile is going: its place and the way it faces (yaw, rad) in the layout. */
  place(i: number): { x: number; y: number; z: number; yaw: number; pitch: number } {
    const k = i * 5;
    return { x: this.poseTo[k]!, y: this.poseTo[k + 1]!, z: this.poseTo[k + 2]!, yaw: this.poseTo[k + 3]!, pitch: this.poseTo[k + 4]! };
  }

  /**
   * Advances every animation. `pointer`: the ray under the mouse (tiles near it rise towards it); `turn`: how fast
   * the view is turning (rad/s), which the tiles answer by swinging. True while anything still moves.
   */
  update(dt: number, pointer: Pointer | null, turn: { az: number; el: number }, alive: boolean): boolean {
    if (!this.moving && !pointer && !alive) return false;
    this.time += dt;
    const f = this.flight;
    f.clock += dt;
    let busy = this.flying;
    const kTilt = 1 - Math.exp(-dt / 0.1), kDim = 1 - Math.exp(-dt / 0.16), kCol = 1 - Math.exp(-dt / 0.2);
    if (this.spin < 1) { this.spin = Math.min(1, this.spin + dt / SPIN_S); busy = true; }
    const rip = this.ripple;
    if (rip) { rip.t += dt; if (rip.t > 30 * RIPPLE_SPEED + RIPPLE_S) this.ripple = null; else busy = true; }
    const spinAngle = (1 - easeOutCubic(this.spin)) * Math.PI * 2;

    // the swing: a loose spring pulled by the turning of the view, so the tiles lag behind it and settle
    const sw = this.sway, gx = clamp(turn.el * 0.16, -0.5, 0.5), gy = clamp(-turn.az * 0.16, -0.5, 0.5);
    sw.vx += (-90 * (sw.x - gx) - 9 * sw.vx) * dt; sw.x += sw.vx * dt;
    sw.vy += (-90 * (sw.y - gy) - 9 * sw.vy) * dt; sw.y += sw.vy * dt;
    if (Math.abs(sw.x) + Math.abs(sw.y) + Math.abs(sw.vx) + Math.abs(sw.vy) > 2e-3) busy = true;

    for (let i = 0; i < N; i++) {
      const k = i * 5, i3 = i * 3, ph = this.phase[i]!;
      // 1. the flight to the layout
      const t = clamp((f.clock - this.delay[i]!) / f.span, 0, 1), e = f.intro ? easeOutCubic(t) : smootherstep(t), arc = Math.sin(Math.PI * e);
      let x = this.poseFrom[k]! + (this.poseTo[k]! - this.poseFrom[k]!) * e, y = this.poseFrom[k + 1]! + (this.poseTo[k + 1]! - this.poseFrom[k + 1]!) * e;
      let z = this.poseFrom[k + 2]! + (this.poseTo[k + 2]! - this.poseFrom[k + 2]!) * (f.intro ? easeOutBack(t) : e);
      if (f.intro) {
        // the galaxy unwinds as it comes: every tile swings round the middle on its way in
        const a = (1 - e) * (1 - e) * 2.6, cs = Math.cos(a), sn = Math.sin(a), px = x, py = y - 0.5;
        x = px * cs - py * sn; y = px * sn + py * cs + 0.5;
      } else z += arc * (2.2 + ph * 1.6); // between two layouts the tiles swell out towards the viewer and settle
      const yaw = this.poseFrom[k + 3]! + (this.poseTo[k + 3]! - this.poseFrom[k + 3]!) * e + (f.intro ? 0 : arc * (ph - 0.5) * 1.2);
      const pitch = this.poseFrom[k + 4]! + (this.poseTo[k + 4]! - this.poseFrom[k + 4]!) * e;
      this.pose[k] = x; this.pose[k + 1] = y; this.pose[k + 2] = z; this.pose[k + 3] = yaw; this.pose[k + 4] = pitch;
      this.show[i] = this.showFrom[i]! + (this.showTo[i]! - this.showFrom[i]!) * (f.intro ? Math.min(1, t * 4) : e);
      this.q.setFromEuler(this.e.set(pitch, yaw, 0));
      this.n.set(0, 0, 1).applyQuaternion(this.q);

      // 2. the pull of the pointer: how close the tile's middle is to the ray, for tiles that face the viewer
      let pull = 0, lx = 0, ly = 0;
      if (pointer && t >= 1 && this.n.dot(pointer.dir) < -0.15) {
        this.v.set(x, y, z).sub(pointer.origin);
        const along = this.v.dot(pointer.dir);
        this.v.addScaledVector(pointer.dir, -along).negate(); // from the tile's middle to the nearest point of the ray
        const d2 = this.v.lengthSq();
        if (d2 < FIELD_R * FIELD_R * 6) {
          pull = Math.exp(-d2 / (FIELD_R * FIELD_R));
          this.right.set(1, 0, 0).applyQuaternion(this.q); this.up.set(0, 1, 0).applyQuaternion(this.q);
          lx = clamp(this.v.dot(this.right) / FIELD_R, -1, 1); ly = clamp(this.v.dot(this.up) / FIELD_R, -1, 1);
        }
      }
      const sel = i === this.selected, hov = i === this.hover;
      const liftGoal = sel ? SELECT_LIFT : pull * FIELD_LIFT + (hov ? 0.14 : 0), sizeGoal = sel ? SELECT_SCALE : 1 + pull * 0.07;
      // springs: a tile overshoots a little when it rises, like something with weight
      let a = -230 * (this.lift[i]! - liftGoal) - 20 * this.liftV[i]!;
      this.liftV[i]! += a * dt; this.lift[i]! += this.liftV[i]! * dt;
      a = -230 * (this.size[i]! - sizeGoal) - 20 * this.sizeV[i]!;
      this.sizeV[i]! += a * dt; this.size[i]! += this.sizeV[i]! * dt;
      // a tile near the pointer leans to face it; all of them swing with the turning view, each a little differently
      const swing = 0.7 + ph * 0.6;
      const tgx = -ly * pull * 0.42 + sw.x * swing, tgy = lx * pull * 0.42 + sw.y * swing;
      this.tiltX[i]! += (tgx - this.tiltX[i]!) * kTilt;
      this.tiltY[i]! += (tgy - this.tiltY[i]!) * kTilt;
      this.dim[i]! += (this.dimGoal[i]! - this.dim[i]!) * kDim;
      let delta = Math.abs(this.lift[i]! - liftGoal) + Math.abs(this.liftV[i]!) + Math.abs(this.size[i]! - sizeGoal) + Math.abs(this.sizeV[i]!)
        + Math.abs(tgx - this.tiltX[i]!) + Math.abs(tgy - this.tiltY[i]!) + Math.abs(this.dimGoal[i]! - this.dim[i]!);
      for (let j = 0; j < 3; j++) {
        const d = this.rgbGoal[i3 + j]! - this.rgb[i3 + j]!;
        this.rgb[i3 + j]! += d * kCol;
        delta += Math.abs(d);
      }
      if (delta > 2e-3) busy = true;

      // 3. out along the tile's own normal: its lift, the wave from a chosen tile, and a slow breathing of the table
      let out = this.lift[i]!;
      if (alive) out += Math.sin(this.time * 0.9 + x * 0.42 + y * 0.36) * 0.035;
      if (rip && !sel) {
        const d = Math.hypot(this.poseTo[k]! - rip.x, this.poseTo[k + 1]! - rip.y, this.poseTo[k + 2]! - rip.z), w = clamp((rip.t - d * RIPPLE_SPEED) / RIPPLE_S, 0, 1);
        out -= (Math.sin(w * Math.PI) * 0.5) / (1 + d * 0.2);
      }
      this.q.multiply(this.q2.setFromEuler(this.e.set(this.tiltX[i]!, this.tiltY[i]! + (sel ? spinAngle : 0), 0)));
      const scale = this.show[i]! <= 0.001 ? 0 : this.size[i]! * this.show[i]! * (f.intro ? 0.25 + 0.75 * e : 1 - arc * 0.12);
      this.m.compose(this.p.set(x, y, z).addScaledVector(this.n, out), this.q, this.s.setScalar(scale));
      this.slabs.setMatrixAt(i, this.m);
      this.faces.setMatrixAt(i, this.m);
      const dim = this.dim[i]!;
      this.c.setRGB(this.rgb[i3]!, this.rgb[i3 + 1]!, this.rgb[i3 + 2]!).lerp(this.dimColor, dim * this.dimAmount);
      this.slabs.setColorAt(i, this.c);
      this.fade.array[i] = (f.intro ? clamp(t * 2.4 - 1.1, 0, 1) : 1) * this.show[i]! * (1 - dim * this.dimLabel);
    }

    // the numbers of the groups and periods belong to the flat table only, and come once it stands
    const marksGoal = this.flying ? 0 : this.marksGoal;
    this.marksShown += (marksGoal - this.marksShown) * (1 - Math.exp(-dt / 0.3));
    if (Math.abs(marksGoal - this.marksShown) > 2e-3) busy = true;
    for (let i = 0; i < this.markSpecs.length; i++) this.fade.array[N + i] = this.marksShown * this.markAlpha;

    const sel = this.selected, haloGoal = sel >= 0 ? 0.8 : 0;
    this.haloMat.opacity += (haloGoal - this.haloMat.opacity) * kDim;
    if (Math.abs(haloGoal - this.haloMat.opacity) > 2e-3) busy = true;
    this.halo.visible = this.haloMat.opacity > 0.01;
    if (sel >= 0) {
      const k = sel * 5;
      this.q.setFromEuler(this.e.set(this.pose[k + 4]!, this.pose[k + 3]!, 0));
      this.n.set(0, 0, 1).applyQuaternion(this.q);
      this.p.set(this.pose[k]!, this.pose[k + 1]!, this.pose[k + 2]!);
      this.halo.position.copy(this.p).addScaledVector(this.n, Math.max(0.06, this.lift[sel]! - THICK - 0.14));
      this.halo.quaternion.copy(this.q);
      this.halo.scale.setScalar(4.6);
      this.ring.position.copy(this.p).addScaledVector(this.n, 0.08);
      this.ring.quaternion.copy(this.q);
      this.ring.scale.setScalar(17);
    }
    if (this.ringT < 1) { this.ringT = Math.min(1, this.ringT + dt / 1.1); busy = true; }
    this.ring.visible = this.ringT < 1 && sel >= 0;
    (this.ringMat.uniforms['uT'] as { value: number }).value = easeOutCubic(this.ringT);

    const u = this.faceMat.uniforms as Record<string, { value: number }>;
    if (this.sweep.t < 1) { this.sweep.t = Math.min(1, this.sweep.t + dt / this.sweep.span); busy = true; }
    u['uSweep']!.value = -17 + this.sweep.t * 34;
    u['uSweepGain']!.value = this.sweep.t < 1 ? Math.sin(this.sweep.t * Math.PI) : 0;

    this.slabs.instanceMatrix.needsUpdate = true;
    this.faces.instanceMatrix.needsUpdate = true;
    if (this.slabs.instanceColor) this.slabs.instanceColor.needsUpdate = true;
    this.fade.needsUpdate = true;
    this.moving = busy;
    return busy;
  }
}
