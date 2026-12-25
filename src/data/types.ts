export type CategoryId = 'alkali' | 'alkaline' | 'transition' | 'post' | 'metalloid' | 'nonmetal' | 'halogen' | 'noble' | 'lanthanide' | 'actinide' | 'unknown';
export type Phase = 'solid' | 'liquid' | 'gas' | 'unknown';
export type ColorMode = 'category' | 'phase' | 'en';

export interface ElementData {
  readonly z: number;
  readonly s: string;
  readonly name: string;
  readonly mass: number;
  readonly cat: CategoryId;
  readonly group: number;
  readonly period: number;
  /** Place on the table: column 1–18, row 1–7 (8.45 and 9.45: the two rows under the table). */
  readonly col: number;
  readonly row: number;
  readonly phase: Phase;
  readonly shells: readonly number[];
  readonly cfg: string;
  readonly en: number | null;
  readonly melt: number | null;
  readonly boil: number | null;
}
