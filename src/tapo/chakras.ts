import * as SecureStore from 'expo-secure-store';

export type Chakra = {
  id: string;
  name: string; // Sanskrit
  meaning: string;
  color: string; // Romanian colour name
  hue: number; // default, already corrected for RGB LEDs
  sat: number;
  bija: string;
};

// Orange and yellow sit lower than "textbook" hues: on RGB LEDs they drift
// towards green. Indigo/violet are kept apart so they stay distinguishable.
export const CHAKRAS: Chakra[] = [
  { id: 'muladhara', name: 'Muladhara', meaning: 'rădăcină', color: 'roșu', hue: 360, sat: 100, bija: 'LAM' },
  { id: 'svadhisthana', name: 'Svadhisthana', meaning: 'sacru', color: 'portocaliu', hue: 20, sat: 100, bija: 'VAM' },
  { id: 'manipura', name: 'Manipura', meaning: 'plex solar', color: 'galben', hue: 45, sat: 100, bija: 'RAM' },
  { id: 'anahata', name: 'Anahata', meaning: 'inimă', color: 'verde', hue: 120, sat: 100, bija: 'YAM' },
  { id: 'vishuddha', name: 'Vishuddha', meaning: 'gât', color: 'albastru', hue: 195, sat: 100, bija: 'HAM' },
  { id: 'ajna', name: 'Ajna', meaning: 'al treilea ochi', color: 'indigo', hue: 250, sat: 100, bija: 'OM' },
  { id: 'sahasrara', name: 'Sahasrara', meaning: 'coroană', color: 'violet', hue: 285, sat: 90, bija: '—' },
];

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

export function hueOf(c: Chakra, p: ChakraPrefs): number {
  return p.hues[c.id] ?? c.hue;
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
