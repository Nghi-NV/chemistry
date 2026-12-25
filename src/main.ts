// Wires the three facts of the app — the colouring, the chosen element, the family singled out — to the HUD and the
// scene, which are both views of them.
import { byZ, neighbour } from './data/catalog.ts';
import type { ColorMode, ElementData } from './data/types.ts';
import type { LayoutId } from './three/layout.ts';
import { createTableScene, type TableScene } from './three/table-scene.ts';
import { createHud } from './ui/hud.ts';

const root = document.getElementById('app');
if (!root) throw new Error('no #app');

const THEME_KEY = 'periodic-theme';
const systemTheme = (): string => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
const stored = ((): string | null => { try { return localStorage.getItem(THEME_KEY); } catch { return null; } })();
document.documentElement.dataset['theme'] = stored === 'light' || stored === 'dark' ? stored : systemTheme();

const state: { layout: LayoutId; mode: ColorMode; selected: ElementData | null; filter: string | null } = { layout: 'table', mode: 'category', selected: null, filter: null };
let scene: TableScene | null = null;

const applyFilter = (): void => {
  const f = state.filter;
  scene?.setFilter(f === null ? null : (e) => (f.startsWith('cat:') ? `cat:${e.cat}` === f : `phase:${e.phase}` === f));
  hud.showLegend(state.mode, f);
};
const select = (e: ElementData | null): void => {
  state.selected = e;
  // the sheet first: the scene frames the table in the space the sheet leaves
  hud.showElement(e);
  scene?.select(e);
};
const setFilter = (key: string): void => {
  state.filter = state.filter === key ? null : key;
  if (state.filter && state.selected) select(null);
  applyFilter();
};

const hud = createHud(root, {
  onMode(mode) { state.mode = mode; state.filter = null; scene?.setMode(mode); applyFilter(); },
  onLayout(layout) { state.layout = layout; hud.showLayout(layout); scene?.setLayout(layout); },
  onSelect: select,
  onFilter: setFilter,
  onHome() { if (state.selected) select(null); else scene?.home(); },
  onTheme() {
    const next = document.documentElement.dataset['theme'] === 'light' ? 'dark' : 'light';
    document.documentElement.dataset['theme'] = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode: the choice lasts for this visit */ }
    scene?.retheme();
  },
});
hud.showLegend(state.mode, null);
hud.showLayout(state.layout);

scene = createTableScene(hud.stage, {
  insets: hud.insets,
  atomRect: hud.atomRect,
  onPick: select,
  onPickFamily(cat) { if (state.mode !== 'category') { state.mode = 'category'; state.filter = null; scene?.setMode('category'); } setFilter(`cat:${cat}`); },
});
setTimeout(hud.reveal, Math.max(0, scene.introLength - 0.5) * 1000);

window.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const d = arrows[ev.key];
  if (d) { ev.preventDefault(); select(state.selected ? neighbour(state.selected, d[0], d[1]) ?? state.selected : byZ(1) ?? null); }
  else if (ev.key === 'Escape') { if (state.selected) select(null); else if (state.filter) setFilter(state.filter); }
  else if (ev.key === '/') { ev.preventDefault(); hud.focusSearch(); }
});

// for the browser check: what the app thinks is on screen
(window as unknown as { __app: unknown }).__app = { state, select, byZ, frames: () => scene?.frames() ?? 0 };
