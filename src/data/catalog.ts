// Names shown to students, and the lookups the scene and the HUD share.
import { ELEMENTS } from './elements.ts';
import type { CategoryId, ElementData, Phase } from './types.ts';

export const CATEGORIES: readonly { id: CategoryId; label: string }[] = [
  { id: 'alkali', label: 'Kiềm' },
  { id: 'alkaline', label: 'Kiềm thổ' },
  { id: 'transition', label: 'Chuyển tiếp' },
  { id: 'post', label: 'Kim loại yếu' },
  { id: 'metalloid', label: 'Á kim' },
  { id: 'nonmetal', label: 'Phi kim' },
  { id: 'halogen', label: 'Halogen' },
  { id: 'noble', label: 'Khí hiếm' },
  { id: 'lanthanide', label: 'Lanthanide' },
  { id: 'actinide', label: 'Actinide' },
  { id: 'unknown', label: 'Chưa rõ' },
];
export const CATEGORY_NAME: Readonly<Record<CategoryId, string>> = {
  alkali: 'Kim loại kiềm', alkaline: 'Kim loại kiềm thổ', transition: 'Kim loại chuyển tiếp', post: 'Kim loại yếu',
  metalloid: 'Á kim', nonmetal: 'Phi kim', halogen: 'Halogen', noble: 'Khí hiếm', lanthanide: 'Lanthanide',
  actinide: 'Actinide', unknown: 'Chưa rõ tính chất',
};
export const PHASES: readonly { id: Phase; label: string }[] = [
  { id: 'solid', label: 'Rắn' }, { id: 'liquid', label: 'Lỏng' }, { id: 'gas', label: 'Khí' }, { id: 'unknown', label: 'Chưa rõ' },
];
export const PHASE_NAME: Readonly<Record<Phase, string>> = { solid: 'Rắn', liquid: 'Lỏng', gas: 'Khí', unknown: 'Chưa rõ' };

/** Group names as Vietnamese textbooks write them (IA … VIIIA, IB … VIIIB) beside the IUPAC numbers 1–18. */
export const GROUP_ROMAN = ['', 'IA', 'IIA', 'IIIB', 'IVB', 'VB', 'VIB', 'VIIB', 'VIIIB', 'VIIIB', 'VIIIB', 'IB', 'IIB', 'IIIA', 'IVA', 'VA', 'VIA', 'VIIA', 'VIIIA'] as const;

export const EN_MIN = 0.7, EN_MAX = 3.98;

export const byZ = (z: number): ElementData | undefined => ELEMENTS[z - 1];

/** Names students may still know from older textbooks: found by the search, never shown on the table. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  H: 'hiđro hidro', He: 'heli', Li: 'liti', Be: 'beri', B: 'bo', C: 'cacbon', N: 'nitơ nito', O: 'oxi', F: 'flo', Na: 'natri',
  Mg: 'magie', Al: 'nhôm', Si: 'silic', P: 'photpho', S: 'lưu huỳnh', Cl: 'clo', Ar: 'agon', K: 'kali', Ca: 'canxi',
  Cr: 'crom', Mn: 'mangan', Fe: 'sắt', Co: 'coban', Ni: 'niken', Cu: 'đồng', Zn: 'kẽm', Br: 'brom', Ag: 'bạc', Sn: 'thiếc',
  I: 'iot', Ba: 'bari', W: 'vonfram', Pt: 'bạch kim platin', Au: 'vàng', Hg: 'thủy ngân', Pb: 'chì', U: 'urani',
};

const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

export function search(query: string, limit = 6): ElementData[] {
  const q = fold(query.trim());
  if (!q) return [];
  const scored: { e: ElementData; score: number }[] = [];
  for (const e of ELEMENTS) {
    const sym = e.s.toLowerCase(), name = e.name.toLowerCase(), old = fold(OLD_NAMES[e.s] ?? '');
    const score = String(e.z) === q || sym === q ? 0 : sym.startsWith(q) ? 1 : name.startsWith(q) ? 2
      : old.split(' ').some((w) => w.startsWith(q)) || old.startsWith(q) ? 3 : name.includes(q) ? 4 : -1;
    if (score >= 0) scored.push({ e, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.e.z - b.e.z).slice(0, limit).map((r) => r.e);
}

/** The element next to `from` on the table in a direction (arrow keys). */
export function neighbour(from: ElementData, dx: number, dy: number): ElementData | undefined {
  let best: ElementData | undefined, bestD = Infinity;
  for (const e of ELEMENTS) {
    const cx = e.col - from.col, cy = e.row - from.row;
    if (dx !== 0 ? (cy !== 0 || Math.sign(cx) !== dx) : (cx !== 0 || Math.sign(cy) !== dy)) continue;
    const d = Math.abs(cx) + Math.abs(cy);
    if (d < bestD) { best = e; bestD = d; }
  }
  return best;
}
