// The HUD: built once, then told what to show. It keeps no state of its own beyond what is on screen.
import './tokens.css';
import './hud.css';
import { byZ, CATEGORIES, CATEGORY_NAME, EN_MAX, EN_MIN, GROUP_ROMAN, PHASE_NAME, PHASES, search } from '../data/catalog.ts';
import type { ColorMode, ElementData } from '../data/types.ts';
import type { LayoutId } from '../three/layout.ts';

export interface HudHandlers {
  onMode(mode: ColorMode): void;
  onLayout(layout: LayoutId): void;
  onSelect(el: ElementData | null): void;
  /** A legend chip was tapped: its key (`cat:alkali`, `phase:gas`). */
  onFilter(key: string): void;
  onHome(): void;
  onTheme(): void;
}
export interface Hud {
  readonly stage: HTMLElement;
  insets(): { top: number; right: number; bottom: number; left: number };
  atomRect(): { x: number; y: number; side: number } | null;
  showElement(el: ElementData | null): void;
  showLegend(mode: ColorMode, filter: string | null): void;
  showLayout(layout: LayoutId): void;
  focusSearch(): void;
  reveal(): void;
}

const MODES: readonly { id: ColorMode; label: string }[] = [
  { id: 'category', label: 'Phân loại' }, { id: 'phase', label: 'Trạng thái' }, { id: 'en', label: 'Độ âm điện' },
];
const LAYOUTS: readonly { id: LayoutId; label: string; icon: string }[] = [
  { id: 'table', label: 'Bảng', icon: '<rect x="3" y="4" width="4" height="4" rx="1"/><rect x="17" y="4" width="4" height="4" rx="1"/><rect x="3" y="10" width="4" height="4" rx="1"/><rect x="10" y="10" width="4" height="4" rx="1"/><rect x="17" y="10" width="4" height="4" rx="1"/><rect x="3" y="16" width="4" height="4" rx="1"/><rect x="10" y="16" width="4" height="4" rx="1"/><rect x="17" y="16" width="4" height="4" rx="1"/>' },
  { id: 'helix', label: 'Xoắn ốc', icon: '<path d="M6 4c0 4 12 4 12 8s-12 4-12 8"/><path d="M18 4c0 4-12 4-12 8s12 4 12 8"/>' },
  { id: 'sphere', label: 'Cầu', icon: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="3.6" ry="9"/>' },
];
const svg = (d: string, size = 20): string => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>', 18),
  home: svg('<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>'),
  theme: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>', 16),
  prev: svg('<path d="m15 5-7 7 7 7"/>', 16),
  next: svg('<path d="m9 5 7 7-7 7"/>', 16),
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (html !== undefined) e.innerHTML = html;
  parent?.append(e);
  return e;
}

const num = (v: number, digits: number): string => v.toLocaleString('vi-VN', { maximumFractionDigits: digits });
/** An element without stable isotopes has no atomic weight: the mass number of its longest-lived isotope, in brackets. */
const mass = (e: ElementData): string => (Number.isInteger(e.mass) ? `[${e.mass}]` : num(e.mass, 3));
const celsius = (k: number | null): string => (k === null ? '—' : `${num(k - 273.15, Math.abs(k - 273.15) < 100 ? 1 : 0)} °C`);
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** "[Ne] 3s1" → "[Ne] 3s¹". */
const config = (cfg: string): string => cfg.replace(/([spdf])(\d+)/g, (_, l: string, n: string) => l + [...n].map((d) => SUP[Number(d)]).join(''));

export function createHud(root: HTMLElement, on: HudHandlers): Hud {
  const stage = el('div', 'stage', root);

  // top bar
  const bar = el('header', 'bar', root);
  // the shape the table stands in: three icons, a thumb of glass under the one in use
  const shape = el('div', 'glass seg shape', bar);
  shape.setAttribute('role', 'tablist');
  const shapeThumb = el('i', 'seg-thumb', shape);
  const shapeButtons = LAYOUTS.map((l) => {
    const b = el('button', '', shape, svg(l.icon));
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-label', l.label);
    b.title = l.label;
    b.addEventListener('click', () => { on.onLayout(l.id); });
    return b;
  });
  const seg = el('div', 'glass seg', bar);
  seg.setAttribute('role', 'tablist');
  const thumb = el('i', 'seg-thumb', seg);
  const segButtons = MODES.map((m) => {
    const b = el('button', '', seg, m.label);
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => { on.onMode(m.id); });
    return b;
  });
  const tools = el('div', 'tools', bar);
  const searchBox = el('label', 'glass search', tools, ICON.search);
  const input = el('input', '', searchBox);
  input.type = 'search';
  input.placeholder = 'Tìm';
  input.setAttribute('aria-label', 'Tìm nguyên tố');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const results = el('div', 'glass results', searchBox);
  const homeBtn = el('button', 'glass round', tools, ICON.home);
  homeBtn.setAttribute('aria-label', 'Toàn cảnh');
  homeBtn.title = 'Toàn cảnh';
  homeBtn.addEventListener('click', on.onHome);
  const themeBtn = el('button', 'glass round', tools, ICON.theme);
  themeBtn.setAttribute('aria-label', 'Sáng / tối');
  themeBtn.title = 'Sáng / tối';
  themeBtn.addEventListener('click', on.onTheme);

  // search
  let found: ElementData[] = [], cursor = 0;
  const closeSearch = (): void => { input.value = ''; found = []; results.replaceChildren(); input.blur(); };
  const choose = (e: ElementData | undefined): void => { if (e) { closeSearch(); on.onSelect(e); } };
  const listResults = (): void => {
    results.replaceChildren();
    found.forEach((e, i) => {
      const b = el('button', i === cursor ? 'result on' : 'result', results, `<span class="mini" style="--c:var(--cat-${e.cat})">${e.s}</span><b>${e.name}</b><small>${e.z}</small>`);
      b.type = 'button';
      // pointerdown, not click: the field loses focus (and the list closes) before a click would arrive
      b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); choose(e); });
    });
  };
  input.addEventListener('input', () => { found = search(input.value); cursor = 0; listResults(); });
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') choose(found[cursor]);
    else if (ev.key === 'Escape') closeSearch();
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); cursor = (cursor + (ev.key === 'ArrowDown' ? 1 : found.length - 1)) % Math.max(1, found.length); listResults(); }
  });
  input.addEventListener('blur', () => { results.replaceChildren(); });
  input.addEventListener('focus', () => { if (input.value) listResults(); });

  // legend
  const dock = el('footer', 'dock', root), legend = el('div', 'glass legend', dock);

  // detail sheet
  const panel = el('aside', 'panel', root);
  panel.dataset['open'] = 'false';
  const hero = el('div', 'hero', panel), sheet = el('div', 'glass sheet', panel);
  const head = el('div', 'sheet-head', sheet), sym = el('div', 'sym', head), title = el('div', 'title', head);
  const name = el('h2', '', title), tags = el('div', 'tags', title);
  const closeBtn = el('button', 'round', head, ICON.close);
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.addEventListener('click', () => { on.onSelect(null); });
  const atomRow = el('div', 'atom-row', sheet), shells = el('div', 'shells', atomRow), parts = el('div', 'parts', atomRow);
  const facts = el('div', 'facts', sheet);
  const nav = el('div', 'nav', sheet), prev = el('button', '', nav), next = el('button', '', nav);
  let shown: ElementData | null = null;
  prev.addEventListener('click', () => { if (shown) on.onSelect(byZ(shown.z - 1) ?? null); });
  next.addEventListener('click', () => { if (shown) on.onSelect(byZ(shown.z + 1) ?? null); });

  const fact = (label: string, value: string, wide = false): string => `<div class="fact${wide ? ' wide' : ''}"><small>${label}</small><b>${value}</b></div>`;
  const fill = (e: ElementData): void => {
    sym.style.setProperty('--c', `var(--cat-${e.cat})`);
    sym.innerHTML = `<small>${e.z}</small>${e.s}`;
    name.textContent = e.name;
    tags.innerHTML = `<span class="tag" style="--c:var(--cat-${e.cat})"><i></i>${CATEGORY_NAME[e.cat]}</span><span class="tag" style="--c:var(--st-${e.phase})"><i></i>${PHASE_NAME[e.phase]}</span>`;
    const last = e.shells.length - 1, neutrons = Math.max(0, Math.round(e.mass) - e.z);
    shells.innerHTML = e.shells.map((n, i) => (i === last ? `<b>${n}</b>` : String(n))).join('<span>·</span>');
    shells.title = 'Số electron trên từng lớp';
    parts.innerHTML = `<span style="--c:var(--atom-proton)" title="Proton"><i></i>${e.z} p</span><span style="--c:var(--atom-neutron)" title="Neutron (theo nguyên tử khối làm tròn)"><i></i>${neutrons} n</span><span style="--c:var(--atom-electron)" title="Electron"><i></i>${e.z} e</span>`;
    facts.innerHTML = fact('Nguyên tử khối', mass(e)) + fact('Nhóm', `${GROUP_ROMAN[e.group] ?? ''}<small> ${e.group}</small>`) + fact('Chu kỳ', String(e.period))
      + fact('Cấu hình electron', config(e.cfg), true) + fact('Độ âm điện', e.en === null ? '—' : num(e.en, 2))
      + fact('Nóng chảy', celsius(e.melt)) + fact('Sôi', celsius(e.boil));
    const before = byZ(e.z - 1), after = byZ(e.z + 1);
    prev.innerHTML = before ? `${ICON.prev}${before.s}` : ICON.prev;
    next.innerHTML = after ? `${after.s}${ICON.next}` : ICON.next;
    prev.disabled = !before;
    next.disabled = !after;
  };

  const wide = (): boolean => window.innerWidth > 760;
  const moveThumb = (): void => {
    for (const [buttons, th] of [[segButtons, thumb], [shapeButtons, shapeThumb]] as const) {
      const b = buttons.find((x) => x.getAttribute('aria-selected') === 'true');
      if (b) { th.style.width = `${b.offsetWidth}px`; th.style.transform = `translateX(${b.offsetLeft}px)`; }
    }
  };
  window.addEventListener('resize', moveThumb);
  void document.fonts.ready.then(moveThumb);

  return {
    stage,
    insets() {
      const open = panel.dataset['open'] === 'true';
      const top = bar.getBoundingClientRect().height + bar.offsetTop + 10, legendH = dock.offsetHeight + 24;
      if (!open) return { top, right: 0, bottom: legendH, left: 0 };
      return wide() ? { top, right: panel.offsetWidth + 20, bottom: legendH, left: 0 } : { top, right: 0, bottom: panel.offsetHeight - 24, left: 0 };
    },
    atomRect() {
      if (panel.dataset['open'] !== 'true') return null;
      // the canvas fills the window, so client px are canvas px; the rect follows the sheet as it slides in
      const r = hero.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, side: Math.min(r.width, r.height, 340) };
    },
    showElement(e) {
      shown = e;
      if (e) fill(e);
      panel.dataset['open'] = String(e !== null);
      document.body.dataset['panel'] = e ? 'open' : 'closed';
    },
    showLegend(mode, filter) {
      segButtons.forEach((b, i) => { b.setAttribute('aria-selected', String(MODES[i]!.id === mode)); });
      moveThumb();
      legend.replaceChildren();
      legend.dataset['filtered'] = String(filter !== null);
      if (mode === 'en') { el('div', 'ramp', legend, `${num(EN_MIN, 1)}<i></i>${EN_MAX.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`); return; }
      const items = mode === 'category' ? CATEGORIES.map((c) => ({ key: `cat:${c.id}`, label: c.label, token: `cat-${c.id}` })) : PHASES.map((p) => ({ key: `phase:${p.id}`, label: p.label, token: `st-${p.id}` }));
      for (const it of items) {
        const b = el('button', it.key === filter ? 'chip on' : 'chip', legend, `<i></i>${it.label}`);
        b.style.setProperty('--c', `var(--${it.token})`);
        b.setAttribute('aria-pressed', String(it.key === filter));
        b.addEventListener('click', () => { on.onFilter(it.key); });
      }
    },
    showLayout(layout) { shapeButtons.forEach((b, i) => { b.setAttribute('aria-selected', String(LAYOUTS[i]!.id === layout)); }); moveThumb(); },
    focusSearch() { input.focus(); },
    reveal() { document.body.classList.add('hud-in'); },
  };
}
