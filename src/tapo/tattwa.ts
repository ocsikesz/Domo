// Ghatika tattwa cycle, same rules as the Svara Yoga app (src/utils/timeMath.js):
// from sunrise, Akasha → Vayu → Tejas → Apas → Prithvi, 24 min each, a 120-min
// cycle repeating all 24 h. Times before sunrise roll back into the same
// cycle (mod 1440), using that calendar day's sunrise.
import * as SecureStore from 'expo-secure-store';
import * as SunCalc from 'suncalc';
import type { Chakra } from './chakras';

export const GHATIKA_MIN = 24;

// Shaped like Chakra so the same hex editor row works for both.
export const TATTWAS: Chakra[] = [
  { id: 't_akasha', name: 'Akasha', meaning: 'eter', color: 'violet închis', hue: 270, sat: 100, val: 45, bija: 'HAM' },
  { id: 't_vayu', name: 'Vayu', meaning: 'aer', color: 'albastru fumuriu', hue: 210, sat: 70, bija: 'YAM' },
  { id: 't_tejas', name: 'Tejas', meaning: 'foc', color: 'roșu', hue: 5, sat: 100, bija: 'RAM' },
  { id: 't_apas', name: 'Apas', meaning: 'apă', color: 'alb argintiu', hue: 0, sat: 0, kelvin: 6500, bija: 'VAM' },
  { id: 't_prithvi', name: 'Prithvi', meaning: 'pământ', color: 'galben', hue: 48, sat: 100, bija: 'LAM' },
];

/** Sunrise as minutes since local midnight for the given calendar day. */
export function sunriseMin(day: Date, lat: number, lng: number): number {
  const noon = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12);
  const sr = SunCalc.getTimes(noon, lat, lng).sunrise;
  if (!sr || isNaN(sr.getTime())) return 360;
  return sr.getHours() * 60 + sr.getMinutes() + sr.getSeconds() / 60;
}

function tattwaAt(minOfDay: number, sr: number): number {
  const pos = ((((minOfDay - sr) % 1440) + 1440) % 1440) % 120;
  return Math.floor(pos / GHATIKA_MIN);
}

export function currentTattwa(now: Date, lat: number, lng: number): Chakra {
  const m = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  return TATTWAS[tattwaAt(m, sunriseMin(now, lat, lng))];
}

export type Transition = { at: Date; tattwa: Chakra };

/** The next `count` tattwa changes after `now`, today and following days. */
export function upcomingTransitions(now: Date, lat: number, lng: number, count: number): Transition[] {
  const out: Transition[] = [];
  for (let d = 0; out.length < count && d < 3; d++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    const sr = sunriseMin(day, lat, lng);
    const mins: number[] = [];
    for (let k = 0; k < 1440 / GHATIKA_MIN; k++) mins.push((sr + k * GHATIKA_MIN) % 1440);
    mins.sort((a, b) => a - b);
    for (const m of mins) {
      // device schedules fire on whole minutes
      const whole = Math.round(m);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, whole);
      if (at.getTime() <= now.getTime()) continue;
      out.push({ at, tattwa: TATTWAS[tattwaAt(m + 0.01, sr)] });
      if (out.length >= count) break;
    }
  }
  return out;
}

export type TattwaState = { ruleIds: string[]; until: number };
const STATE_KEY = 'tapo_tattwa_state';

export async function loadTattwaState(): Promise<TattwaState | null> {
  const raw = await SecureStore.getItemAsync(STATE_KEY);
  return raw ? (JSON.parse(raw) as TattwaState) : null;
}
export async function saveTattwaState(s: TattwaState | null): Promise<void> {
  if (s) await SecureStore.setItemAsync(STATE_KEY, JSON.stringify(s));
  else await SecureStore.deleteItemAsync(STATE_KEY);
}

export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
