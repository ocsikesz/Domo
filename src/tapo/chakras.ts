import * as SecureStore from 'expo-secure-store';

export type Chakra = {
  id: string;
  name: string; // Sanskrit
  meaning: string;
  color: string; // Romanian colour name
  hue: number; // default, already corrected for RGB LEDs
  sat: number;
  val?: number; // 1–100, darker tone (dims the strip for this chakra)
  kelvin?: number; // set → white light at this colour temperature instead of hue
  bija: string;
};

// Colours per the MISA Romania tradition. Orange and yellow sit lower than
// "textbook" hues: on RGB LEDs they drift towards green.
export const CHAKRAS: Chakra[] = [
  { id: 'muladhara', name: 'Muladhara', meaning: 'rădăcină', color: 'roșu cărămiziu', hue: 13, sat: 83, val: 71, bija: 'LAM' },
  { id: 'svadhisthana', name: 'Svadhisthana', meaning: 'sacru', color: 'portocaliu', hue: 20, sat: 100, bija: 'VAM' },
  { id: 'manipura', name: 'Manipura', meaning: 'plex solar', color: 'galben', hue: 45, sat: 100, bija: 'RAM' },
  { id: 'anahata', name: 'Anahata', meaning: 'inimă', color: 'verde', hue: 120, sat: 100, bija: 'YAM' },
  { id: 'vishuddha', name: 'Vishuddha', meaning: 'gât', color: 'albastru', hue: 225, sat: 100, bija: 'HAM' },
  { id: 'ajna', name: 'Ajna', meaning: 'al treilea ochi', color: 'violet', hue: 275, sat: 100, bija: 'OM' },
  { id: 'sahasrara', name: 'Sahasrara', meaning: 'coroană', color: 'alb', hue: 0, sat: 0, kelvin: 5500, bija: '—' },
];

export const KELVIN_MIN = 2500;
export const KELVIN_MAX = 6500;

/** What the strip actually shows for one chakra. */
export type Setting =
  | { kind: 'color'; hue: number; sat: number; val: number } // val scales brightness (dark tones)
  | { kind: 'white'; kelvin: number };

export type ChakraPrefs = {
  custom: Record<string, Setting>; // user overrides, by chakra id
  brightness: number;
  minutes: number;
  descending: boolean;
};

const PREFS_KEY = 'tapo_chakra_prefs_v2';
const DEFAULT_PREFS: ChakraPrefs = { custom: {}, brightness: 70, minutes: 3, descending: false };

export async function loadPrefs(): Promise<ChakraPrefs> {
  const raw = await SecureStore.getItemAsync(PREFS_KEY);
  return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
}
export async function savePrefs(p: ChakraPrefs): Promise<void> {
  await SecureStore.setItemAsync(PREFS_KEY, JSON.stringify(p));
}

export function defaultSetting(c: Chakra): Setting {
  return c.kelvin !== undefined ? { kind: 'white', kelvin: c.kelvin } : { kind: 'color', hue: c.hue, sat: c.sat, val: c.val ?? 100 };
}

export function settingOf(c: Chakra, p: ChakraPrefs): Setting {
  return p.custom[c.id] ?? defaultSetting(c);
}

/** Device brightness for a setting: dark tones (e.g. brick red) dim the strip. */
export function effectiveBrightness(s: Setting, brightness: number): number {
  return s.kind === 'color' ? Math.max(1, Math.round((brightness * s.val) / 100)) : brightness;
}

/** "#B5401F" / "b5401f" / "#b41" → Setting. Near-greys become white light. */
export function hexToSetting(input: string): Setting | null {
  let h = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split('').map((x) => x + x).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const sat = max === 0 ? 0 : d / max;
  if (sat < 0.06) {
    // white / grey: map a bluish tint to cooler white, warm tint to warmer
    const k = 5500 + Math.round((b - r) * 100) * 100;
    return { kind: 'white', kelvin: Math.min(KELVIN_MAX, Math.max(KELVIN_MIN, k)) };
  }
  let hue = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = Math.round(hue * 60);
  if (hue <= 0) hue += 360;
  return { kind: 'color', hue, sat: Math.max(1, Math.round(sat * 100)), val: Math.max(1, Math.round(max * 100)) };
}

export function settingToHex(s: Setting): string {
  if (s.kind === 'white') {
    const k = (s.kelvin - KELVIN_MIN) / (KELVIN_MAX - KELVIN_MIN);
    const b = Math.round(200 + 55 * k).toString(16).padStart(2, '0');
    const g = Math.round(235 + 20 * k).toString(16).padStart(2, '0');
    return `#FF${g}${b}`.toUpperCase();
  }
  return hsv(s.hue, s.sat, s.val);
}

function hsv(hue: number, sat: number, val: number): string {
  const s = sat / 100;
  const v = val / 100;
  const h = (hue % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] =
    h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  const hex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}
