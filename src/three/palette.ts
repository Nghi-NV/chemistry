// The scene's colours come from the same CSS tokens as the interface (src/ui/tokens.css): both themes stay in step.
import * as THREE from 'three';
import { EN_MAX, EN_MIN } from '../data/catalog.ts';
import type { ColorMode, ElementData } from '../data/types.ts';

export interface Palette {
  color(name: string): THREE.Color;
  number(name: string): number;
  /** The colour of an element's tile in a colouring. */
  tile(e: ElementData, mode: ColorMode): THREE.Color;
}

export function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement), cache = new Map<string, THREE.Color>();
  const color = (name: string): THREE.Color => {
    let c = cache.get(name);
    if (!c) { c = new THREE.Color(style.getPropertyValue(`--${name}`).trim() || '#888888'); cache.set(name, c); }
    return c;
  };
  const number = (name: string): number => Number.parseFloat(style.getPropertyValue(`--${name}`)) || 0;
  const tile = (e: ElementData, mode: ColorMode): THREE.Color => {
    if (mode === 'category') return color(`cat-${e.cat}`);
    if (mode === 'phase') return color(`st-${e.phase}`);
    if (e.en === null) return color('en-none');
    const t = (e.en - EN_MIN) / (EN_MAX - EN_MIN);
    // four stops, as in the legend's bar: most metals sit in the low third, so the hue moves fastest there
    const stops = [0, 0.4, 0.7, 1];
    const k = t < stops[1]! ? 0 : t < stops[2]! ? 1 : 2;
    return color(`en-${k}`).clone().lerp(color(`en-${k + 1}`), (t - stops[k]!) / (stops[k + 1]! - stops[k]!));
  };
  return { color, number, tile };
}
