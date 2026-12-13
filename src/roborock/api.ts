// Roborock cloud client: official email + verification-code login, then home /
// device listing. Port of python-roborock's web_api (v4 code login, v1 fallback). Command sending
// (start/stop cleaning) needs the MQTT binary protocol and is a later step.
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { hawkAuth, headerClientId, RRiot } from './hawk';

const BASE_URLS = [
  'https://usiot.roborock.com',
  'https://euiot.roborock.com',
  'https://cniot.roborock.com',
  'https://ruiot.roborock.com',
];
const STORE_KEY = 'roborock_session';

export type RoborockSession = {
  username: string;
  deviceId: string;
  baseUrl: string;
  token: string;
  rriot: RRiot;
};

export type RoborockDevice = {
  duid: string;
  name: string;
  online: boolean;
  productName: string;
  battery?: number;
  state?: number;
};

export class RoborockError extends Error {}

async function postJson(url: string, params?: Record<string, string>, headers?: Record<string, string>) {
  const qs = params ? '?' + new URLSearchParams(params).toString() : '';
  const res = await fetch(url + qs, { method: 'POST', headers });
  return res.json();
}

async function postForm(url: string, form: Record<string, string>, headers: Record<string, string>) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString(),
  });
  return res.json();
}

export type LoginContext = {
  baseUrl: string;
  deviceId: string;
  country: string | null;
  countryCode: string | null;
};

type Region = { url: string; country: string | null; countryCode: string | null };

/** Which regional server holds this account. Like python-roborock, a server
 * that answers without country info does not hold it: try the next one. */
async function findRegions(email: string): Promise<Region[]> {
  const found: Region[] = [];
  for (const base of BASE_URLS) {
    let r: any;
    try {
      r = await postJson(`${base}/api/v1/getUrlByEmail`, { email, needtwostepauth: 'false' });
    } catch {
      continue;
    }
    if (r?.code === 2003) throw new RoborockError('Email invalid.');
    if (r?.code !== 200 || !r.data?.url) continue;
    const country = r.data.country ?? null;
    const countryCode = r.data.countrycode != null ? String(r.data.countrycode) : null;
    if (country == null && countryCode == null) continue;
    if (!found.some((f) => f.url === r.data.url)) found.push({ url: r.data.url, country, countryCode });
  }
  if (found.length === 0) {
    throw new RoborockError(
      'Contul nu a fost găsit pe serverele Roborock. E contul din aplicația Roborock (nu Xiaomi Home)?',
    );
  }
  return found;
}

/** Step 1: find the account's regional server and request an email code. */
export async function requestCode(username: string): Promise<LoginContext> {
  const regions = await findRegions(username);
  const deviceId = Crypto.randomUUID().replace(/-/g, '').slice(0, 22);
  let last: any = null;

  for (const reg of regions) {
    const headers = { header_clientid: headerClientId(username, deviceId), header_clientlang: 'en' };
    // current app endpoint (v4); v1 only as a fallback
    let r = await postForm(`${reg.url}/api/v4/email/code/send`, { email: username, type: 'login', platform: '' }, headers);
    if (r?.code !== 200 && r?.code !== 9002 && r?.code !== 3030) {
      const v1 = await postJson(
        `${reg.url}/api/v1/sendEmailCode`,
        { username, type: 'auth' },
        { header_clientid: headerClientId(username, deviceId) },
      );
      // code sent the old way → log in the old way too
      if (v1?.code === 200) return { baseUrl: reg.url, deviceId, country: null, countryCode: null };
    }
    if (r?.code === 200) return { baseUrl: reg.url, deviceId, country: reg.country, countryCode: reg.countryCode };
    if (r?.code === 9002) throw new RoborockError('Prea multe cereri de cod. Încearcă mai târziu.');
    last = r; // 3030 / 2008: try the next region
  }
  if (last?.code === 2008) throw new RoborockError('Roborock spune că acest cont nu există (cod 2008).');
  throw new RoborockError(`${last?.msg ?? 'Nu am putut trimite codul.'} (cod ${last?.code ?? '?'})`);
}

async function agreementVersion(baseUrl: string, country: string) {
  try {
    const res = await fetch(`${baseUrl}/api/v3/app/agreement/latest?country=${encodeURIComponent(country)}`, {
      headers: { header_clientlang: 'en' },
    });
    const r = await res.json();
    if (r?.code === 200 && Number.isInteger(r.data?.majorVersion) && Number.isInteger(r.data?.minorVersion)) {
      return { majorVersion: String(r.data.majorVersion), minorVersion: String(r.data.minorVersion) };
    }
  } catch {}
  return { majorVersion: '14', minorVersion: '0' };
}

function randomKs(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = Crypto.getRandomBytes(16);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** Step 2: exchange the email code for a session. */
export async function loginWithCode(username: string, code: string, ctx: LoginContext): Promise<RoborockSession> {
  const { baseUrl, deviceId, country, countryCode } = ctx;
  const clientId = headerClientId(username, deviceId);
  let r: any;

  if (country && countryCode) {
    const ks = randomKs();
    const sign = await postJson(`${baseUrl}/api/v3/key/sign`, { s: ks }, { header_clientid: clientId });
    if (sign?.code !== 200 || !sign.data?.k) throw new RoborockError(`Semnare eșuată (cod ${sign?.code ?? '?'}).`);
    r = await postForm(
      `${baseUrl}/api/v4/auth/email/login/code`,
      { country, countryCode, email: username, code, ...(await agreementVersion(baseUrl, country)) },
      {
        header_clientid: clientId,
        'x-mercy-ks': ks,
        'x-mercy-k': sign.data.k,
        header_clientlang: 'en',
        header_appversion: '4.54.02',
        header_phonesystem: 'iOS',
        header_phonemodel: 'iPhone16,1',
      },
    );
  } else {
    r = await postJson(
      `${baseUrl}/api/v1/loginWithCode`,
      { username, verifycode: code, verifycodetype: 'AUTH_EMAIL_CODE' },
      { header_clientid: clientId },
    );
  }

  if (r?.code === 2018) throw new RoborockError('Cod greșit.');
  if (r?.code === 3009) throw new RoborockError('Acceptă termenii de utilizare în aplicația Roborock, apoi încearcă din nou.');
  if (r?.code === 3006) {
    throw new RoborockError('Termenii trebuie acceptați din nou în aplicația Roborock (sau e un cont Xiaomi Home).');
  }
  if (r?.code === 3039) throw new RoborockError('Contul nu există în această regiune.');
  if (r?.code !== 200) throw new RoborockError(`${r?.msg ?? 'Autentificare eșuată.'} (cod ${r?.code ?? '?'})`);
  const d = r.data;
  const session: RoborockSession = {
    username,
    deviceId,
    baseUrl,
    token: d.token,
    rriot: { u: d.rriot.u, s: d.rriot.s, h: d.rriot.h, k: d.rriot.k, r: { a: d.rriot.r.a } },
  };
  await saveSession(session);
  return session;
}

export async function loadSession(): Promise<RoborockSession | null> {
  const raw = await SecureStore.getItemAsync(STORE_KEY);
  return raw ? (JSON.parse(raw) as RoborockSession) : null;
}
export async function saveSession(s: RoborockSession): Promise<void> {
  await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(s));
}
export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(STORE_KEY);
}

export class RoborockClient {
  constructor(public session: RoborockSession) {}

  private async getHomeId(): Promise<number> {
    const res = await fetch(`${this.session.baseUrl}/api/v1/getHomeDetail`, {
      headers: {
        header_clientid: headerClientId(this.session.username, this.session.deviceId),
        Authorization: this.session.token,
      },
    });
    const r = await res.json();
    if (r?.code === 2010) throw new RoborockError('Sesiune invalidă. Reconectează-te.');
    if (r?.code !== 200) throw new RoborockError(r?.msg ?? 'Nu am putut citi locuința.');
    return r.data.rrHomeId;
  }

  async devices(): Promise<RoborockDevice[]> {
    const homeId = await this.getHomeId();
    const path = `/v2/user/homes/${homeId}`;
    const url = this.session.rriot.r.a + path;
    const res = await fetch(url, { headers: { Authorization: hawkAuth(this.session.rriot, path) } });
    const r = await res.json();
    if (!r?.success) throw new RoborockError(r?.msg ?? 'Nu am putut lista aparatele Roborock.');
    const products: Record<string, string> = {};
    for (const p of r.result.products ?? []) products[p.id] = p.name;
    return (r.result.devices ?? []).map((d: any) => ({
      duid: d.duid,
      name: d.name,
      online: !!d.online,
      productName: products[d.productId] ?? 'Roborock',
      battery: d.deviceStatus?.['120'] ?? d.deviceStatus?.battery,
      state: d.deviceStatus?.['121'] ?? d.deviceStatus?.state,
    }));
  }
}
