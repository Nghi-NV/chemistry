// The canvas, the renderer and the one frame loop. Everything is drawn into a floating-point buffer, the brightest
// parts are spread into a glow (bloom), and only then is the picture brought into the range of the screen — so a
// light looks like a light. With motion allowed the loop runs every frame (the dust drifts, the table breathes);
// under "reduce motion" it draws on demand and sleeps. The buffer always equals the device pixels of the canvas.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { cameraPosition, Rig, type View } from './rig.ts';

export const FOV = 30;

export interface Stage {
  readonly canvas: HTMLCanvasElement;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: Rig;
  readonly renderer: THREE.WebGLRenderer;
  /** A few degrees the view leans after the mouse, so the table has depth even when nothing is pressed. */
  readonly lean: { az: number; el: number };
  size(): { w: number; h: number };
  wake(): void;
  /** Runs after the camera moved, before drawing; return true to ask for another frame. */
  onFrame(fn: (dt: number) => boolean): void;
  /** A second scene drawn over the first with a fresh depth buffer (the atom, which is never behind the table). */
  setOverlay(scene: THREE.Scene, visible: () => boolean): void;
  /** Moves the whole picture on the screen by so many CSS px (a lens shift): the middle of the view goes to the middle
   *  of the space the HUD leaves free, whatever way the camera is turned. Eased. */
  setShift(x: number, y: number, now?: boolean): void;
  /** How strongly bright things glow (0 on a light ground, where a glow can only wash out). */
  setBloom(strength: number): void;
  onResize(fn: () => void): void;
  frames(): number;
}

export function createStage(host: HTMLElement, start: View, continuous: boolean): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps the hue of a colour as it gets brighter
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'stage-canvas';
  host.append(canvas);

  const scene = new THREE.Scene();
  // a soft studio to mirror in the tiles: the reflections are what slides over them when the table turns
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  // the room lights the tiles from all sides; held back so a tile keeps its own colour instead of bleaching
  scene.environmentIntensity = 0.5;

  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 600);
  const rig = new Rig(start, { minX: -10, maxX: 10, minY: -7, maxY: 7 });

  // multisampled on an ordinary screen, so edges stay clean although the picture goes through the bloom; a dense
  // screen has the pixels to hide the steps, and there four samples of a floating-point buffer cost half the frames
  // (measured: 33 → 60 fps at 2880 × 1800)
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: window.devicePixelRatio < 1.5 ? 4 : 0 });
  const composer = new EffectComposer(renderer, target);
  const mainPass = new RenderPass(scene, camera);
  const overlayPass = new RenderPass(new THREE.Scene(), camera);
  overlayPass.clear = false;
  overlayPass.clearDepth = true;
  overlayPass.enabled = false;
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.55, 1.0) // only what is brighter than white glows: lights, not paint;
  composer.addPass(mainPass);
  composer.addPass(overlayPass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const lean = { az: 0, el: 0 }, leanNow = { az: 0, el: 0 }, shift = { x: 0, y: 0 }, shiftNow = { x: 0, y: 0 };
  const frameFns: ((dt: number) => boolean)[] = [], resizeFns: (() => void)[] = [];
  let overlayVisible: () => boolean = () => false, raf = 0, last = 0, frames = 0;

  const frame = (now: number): void => {
    raf = 0;
    // a long pause (a hidden tab) must not become one huge step
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    let more = rig.update(dt);
    const k = 1 - Math.exp(-dt / 0.25);
    leanNow.az += (lean.az - leanNow.az) * k;
    leanNow.el += (lean.el - leanNow.el) * k;
    if (Math.abs(lean.az - leanNow.az) + Math.abs(lean.el - leanNow.el) > 1e-4) more = true;
    shiftNow.x += (shift.x - shiftNow.x) * (1 - Math.exp(-dt / 0.22));
    shiftNow.y += (shift.y - shiftNow.y) * (1 - Math.exp(-dt / 0.22));
    if (Math.abs(shift.x - shiftNow.x) + Math.abs(shift.y - shiftNow.y) > 0.05) more = true;
    const cw = Math.max(1, host.clientWidth), ch = Math.max(1, host.clientHeight);
    camera.setViewOffset(cw, ch, -shiftNow.x, -shiftNow.y, cw, ch);
    const v = rig.view();
    camera.position.set(...cameraPosition({ ...v, az: v.az + leanNow.az, el: v.el + leanNow.el }));
    camera.lookAt(v.tx, v.ty, 0);
    camera.updateMatrixWorld();
    for (const fn of frameFns) more = fn(dt) || more;
    overlayPass.enabled = overlayVisible();
    composer.render(dt);
    frames++;
    // a hidden tab gets no frames from the browser, so "every frame" costs nothing while nobody looks
    if (more || continuous) wake(); else last = 0;
  };
  const wake = (): void => { if (!raf) raf = requestAnimationFrame(frame); };
  const resize = (): void => {
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(window.devicePixelRatio);
    composer.setSize(w, h);
    // the glow is soft by nature: its buffers need a quarter of the pixels, the picture itself keeps them all
    bloom.setSize((w * window.devicePixelRatio) / 2, (h * window.devicePixelRatio) / 2);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (const fn of resizeFns) fn();
    wake();
  };
  new ResizeObserver(resize).observe(host);
  resize();

  return {
    canvas, scene, camera, rig, renderer, lean, wake,
    size: () => ({ w: host.clientWidth, h: host.clientHeight }),
    onFrame(fn) { frameFns.push(fn); },
    setOverlay(s, visible) { overlayPass.scene = s; overlayVisible = visible; },
    setShift(x, y, now = false) { shift.x = x; shift.y = y; if (now) { shiftNow.x = x; shiftNow.y = y; } },
    setBloom(strength) { bloom.strength = strength; bloom.enabled = strength > 0; },
    onResize(fn) { resizeFns.push(fn); },
    frames: () => frames,
  };
}
