import * as SecureStore from 'expo-secure-store';

export type Chakra = {
  id: string;
  name: string; // Sanskrit
  meaning: string;
  color: string; // Romanian colour name
  hue: number; // default, already corrected for RGB LEDs
  sat: number;
  kelvin?: number; // set → white light at this colour temperature instead of hue
  bija: string;
};

// Colours per the MISA Romania tradition. Orange and yellow sit lower than
// "textbook" hues: on RGB LEDs they drift towards green.
export const CHAKRAS: Chakra[] = [
  { id: 'muladhara', name: 'Muladhara', meaning: 'rădăcină', color: 'roșu cărămiziu', hue: 10, sat: 95, bija: 'LAM' },
  { id: 'svadhisthana', name: 'Svadhisthana', meaning: 'sacru', color: 'portocaliu', hue: 20, sat: 100, bija: 'VAM' },
  { id: 'manipura', name: 'Manipura', meaning: 'plex solar', color: 'galben', hue: 45, sat: 100, bija: 'RAM' },
  { id: 'anahata', name: 'Anahata', meaning: 'inimă', color: 'verde', hue: 120, sat: 100, bija: 'YAM' },
  { id: 'vishuddha', name: 'Vishuddha', meaning: 'gât', color: 'albastru', hue: 225, sat: 100, bija: 'HAM' },
  { id: 'ajna', name: 'Ajna', meaning: 'al treilea ochi', color: 'violet', hue: 275, sat: 100, bija: 'OM' },
  { id: 'sahasrara', name: 'Sahasrara', meaning: 'coroană', color: 'alb', hue: 0, sat: 0, kelvin: 5500, bija: '—' },
];

export const KELVIN_MIN = 2500;
export const KELVIN_MAX = 6500;

export type ChakraPrefs = {
  hues: Record<string, number>; // user overrides
  brightness: number;
  minutes: number;
  descending: boolean;
};

const PREFS_KEY = 'tapo_chakra_prefs';
const DEFAULT_PREFS: ChakraPrefs = { hues: {}, brightness: 70, minutes: 3, descending: false };

export async function loadPrefs(): Promise<ChakraPrefs> {
  const raw = await SecureStore.getItemAsync(PREFS_KEY);
  return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
}
export async function savePrefs(p: ChakraPrefs): Promise<void> {
  await SecureStore.setItemAsync(PREFS_KEY, JSON.stringify(p));
}

/** Hue (0–360) for coloured chakras, Kelvin for white ones; user override wins. */
export function hueOf(c: Chakra, p: ChakraPrefs): number {
  return p.hues[c.id] ?? c.kelvin ?? c.hue;
}

/** On-screen swatch for a chakra at its current setting. */
export function chakraSwatch(c: Chakra, p: ChakraPrefs): string {
  if (c.kelvin === undefined) return swatch(hueOf(c, p), c.sat);
  // warm → cool white, roughly
  const k = (hueOf(c, p) - KELVIN_MIN) / (KELVIN_MAX - KELVIN_MIN);
  const b = Math.round(200 + 55 * k).toString(16).padStart(2, '0');
  const g = Math.round(235 + 20 * k).toString(16).padStart(2, '0');
  return `#ff${g}${b}`;
}

/** HSV (brightness fixed high) → hex, for on-screen swatches. */
export function swatch(hue: number, sat: number): string {
  const s = sat / 100;
  const v = 1;
  const h = (hue % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] =
    h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  const hex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}
