// Tapo local client (KLAP over HTTP on the LAN). The phone must be on the same
// Wi-Fi as the device. Credentials are the Tapo account email + password; they
// stay in SecureStore on the phone and never leave the local network.
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { base64Decode } from '../tuya/crypto';
import { authHash, clientHash, equal, KlapSession, serverHash, utf8Decode } from './klap';

const STORE_KEY = 'tapo_session';
const TIMEOUT_MS = 6000;

export type TapoSession = { email: string; password: string; ip: string };

export class TapoError extends Error {}

export async function loadSession(): Promise<TapoSession | null> {
  const raw = await SecureStore.getItemAsync(STORE_KEY);
  return raw ? (JSON.parse(raw) as TapoSession) : null;
}
export async function saveSession(s: TapoSession): Promise<void> {
  await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(s));
}
export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(STORE_KEY);
}

async function post(url: string, body: Uint8Array, cookie?: string) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
      signal: ctrl.signal,
    });
    const data = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data, setCookie: res.headers.get('set-cookie') };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new TapoError('Banda nu răspunde. Ești pe același Wi-Fi? IP-ul e corect?');
    throw new TapoError(`Nu mă pot conecta la banda LED (${e?.message ?? 'rețea'}).`);
  } finally {
    clearTimeout(timer);
  }
}

export class TapoClient {
  private klap: KlapSession | null = null;
  private cookie: string | undefined;
  private expires = 0;
  /** Location configured on the strip (Tapo app), used for sunrise. */
  location: { lat: number; lng: number } | null = null;

  constructor(public session: TapoSession) {}

  private get base() {
    return `http://${this.session.ip}/app`;
  }

  private async handshake() {
    const local = Crypto.getRandomBytes(16);
    const auth = authHash(this.session.email, this.session.password);

    const h1 = await post(`${this.base}/handshake1`, local);
    if (h1.status === 403) {
      throw new TapoError(
        'Banda refuză controlul local (HTTP 403). În aplicația Tapo: Eu → Servicii terțe → activează „Compatibilitate terță parte” (sau oprește-o și pornește-o din nou), apoi încearcă iar.',
      );
    }
    if (h1.status !== 200 || h1.data.length < 48) {
      throw new TapoError(`Handshake eșuat (HTTP ${h1.status}). Firmware vechi sau alt aparat la acest IP?`);
    }
    const cookieMatch = h1.setCookie?.match(/TP_SESSIONID=([^;,\s]+)/);
    this.cookie = cookieMatch ? `TP_SESSIONID=${cookieMatch[1]}` : undefined;
    const timeoutMatch = h1.setCookie?.match(/TIMEOUT=(\d+)/);
    const ttl = timeoutMatch ? Number(timeoutMatch[1]) : 86400;

    const remote = h1.data.slice(0, 16);
    if (!equal(h1.data.slice(16, 48), serverHash(local, remote, auth))) {
      throw new TapoError('Email sau parolă Tapo greșite.');
    }

    const h2 = await post(`${this.base}/handshake2`, clientHash(local, remote, auth), this.cookie);
    if (h2.status !== 200) throw new TapoError(`Handshake eșuat la pasul 2 (HTTP ${h2.status}).`);

    this.klap = new KlapSession(local, remote, auth);
    this.expires = Date.now() + (ttl - 60) * 1000;
  }

  private async request(method: string, params?: object, retry = true): Promise<any> {
    if (!this.klap || Date.now() > this.expires) await this.handshake();
    const payload = JSON.stringify({ method, params, requestTimeMils: Date.now() });
    const { body, seq } = this.klap!.encrypt(payload);
    const res = await post(`${this.base}/request?seq=${seq}`, body, this.cookie);

    if (res.status !== 200) {
      this.klap = null;
      if (retry) return this.request(method, params, false);
      throw new TapoError(`Comanda a eșuat (HTTP ${res.status}).`);
    }
    const r = JSON.parse(this.klap!.decrypt(res.data, seq));
    if (r.error_code !== 0) throw new TapoError(`Banda a răspuns cu eroarea ${r.error_code}.`);
    return r.result;
  }

  /** Raw call for diagnostics: returns the result or the error, never throws. */
  async raw(method: string, params?: object): Promise<unknown> {
    try {
      return await this.request(method, params);
    } catch (e: any) {
      return { error: e?.message ?? String(e) };
    }
  }

  /** Checks credentials + reachability; returns the device nickname. */
  async info(): Promise<{ name: string; model: string; on: boolean; brightness: number }> {
    const r = await this.request('get_device_info');
    if (typeof r.latitude === 'number' && typeof r.longitude === 'number') {
      this.location = { lat: r.latitude / 10000, lng: r.longitude / 10000 };
    }
    let name = r.nickname ?? '';
    try {
      // nickname comes base64-encoded
      name = utf8Decode(base64Decode(name));
    } catch {}
    return { name: name || r.model, model: r.model, on: !!r.device_on, brightness: r.brightness ?? 100 };
  }

  async setColor(hue: number, saturation: number, brightness: number) {
    await this.request('set_device_info', {
      device_on: true,
      hue: Math.round(Math.min(360, Math.max(0, hue))),
      saturation: Math.round(Math.min(100, Math.max(1, saturation))),
      color_temp: 0,
      brightness: Math.round(Math.min(100, Math.max(1, brightness))),
    });
  }

  async setWhite(kelvin: number, brightness: number) {
    await this.request('set_device_info', {
      device_on: true,
      color_temp: Math.round(Math.min(6500, Math.max(2500, kelvin))),
      brightness: Math.round(Math.min(100, Math.max(1, brightness))),
    });
  }

  /** Schedule rules live on the strip and fire without the phone. */
  async scheduleRules(): Promise<{ max: number; ids: string[] }> {
    const r = await this.request('get_schedule_rules', { start_index: 0 });
    return { max: r.schedule_rule_max_count ?? 24, ids: (r.rule_list ?? []).map((x: any) => x.id) };
  }

  /** One-off rule at a local date+minute that sets a colour (or white). */
  async addOnceRule(
    at: Date,
    state: { hue: number; saturation: number; color_temp: number; brightness: number },
  ): Promise<string> {
    const r = await this.request('add_schedule_rule', {
      enable: true,
      s_type: 'normal',
      s_min: at.getHours() * 60 + at.getMinutes(),
      e_type: 'normal',
      e_min: 0,
      e_action: 'none',
      week_day: 0,
      mode: 'once',
      year: at.getFullYear(),
      month: at.getMonth() + 1,
      day: at.getDate(),
      time_offset: 0,
      desired_states: { on: true, auto: false, transition_period: 0, ...state },
    });
    return r.id;
  }

  async removeRules(ids: string[]) {
    if (ids.length === 0) return;
    await this.request('remove_schedule_rules', { remove_all: false, rule_list: ids.map((id) => ({ id })) });
  }

  async setBrightness(brightness: number) {
    await this.request('set_device_info', {
      device_on: true,
      brightness: Math.round(Math.min(100, Math.max(1, brightness))),
    });
  }

  async setPower(on: boolean) {
    await this.request('set_device_info', { device_on: on });
  }
}

/** Login step: verifies credentials against the device, then saves them. */
export async function connect(s: TapoSession): Promise<TapoSession> {
  const client = new TapoClient(s);
  await client.info();
  await saveSession(s);
  return s;
}
