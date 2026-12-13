import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, Vibration, View } from 'react-native';
import { TapoClient } from '../tapo/api';
import {
  Chakra,
  CHAKRAS,
  ChakraPrefs,
  effectiveBrightness,
  hexToSetting,
  KELVIN_MAX,
  KELVIN_MIN,
  loadPrefs,
  savePrefs,
  Setting,
  settingOf,
  settingToHex,
} from '../tapo/chakras';
import {
  currentTattwa,
  GHATIKA_MIN,
  hhmm,
  loadTattwaState,
  saveTattwaState,
  TattwaState,
  TATTWAS,
  upcomingTransitions,
} from '../tapo/tattwa';

const DEFAULT_LOCATION = { lat: 46.5374, lng: 24.5743 }; // Târgu Mureș

function deviceState(st: Setting, brightness: number) {
  return st.kind === 'white'
    ? { hue: 0, saturation: 0, color_temp: st.kelvin, brightness }
    : { hue: st.hue, saturation: st.sat, color_temp: 0, brightness: effectiveBrightness(st, brightness) };
}
import { Theme, useTheme } from '../theme';

const KEEP_AWAKE_TAG = 'chakra-meditation';
const BRIGHTNESS_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

type Session = { order: Chakra[]; index: number; stepEndsAt: number };

export default function ChakraScreen({
  client,
  onBack,
  onLogout,
}: {
  client: TapoClient;
  onBack: () => void;
  onLogout: () => void;
}) {
  const t = useTheme();
  const [prefs, setPrefs] = useState<ChakraPrefs | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [now, setNow] = useState(Date.now());
  const [diag, setDiag] = useState<string | null>(null);
  const [tattwa, setTattwa] = useState<TattwaState | null>(null);
  const [showTattwaColors, setShowTattwaColors] = useState(false);

  useEffect(() => {
    loadTattwaState().then(async (st) => {
      if (st && st.until < Date.now()) {
        // expired: free the slots on the strip
        try {
          await client.removeRules(st.ruleIds);
        } catch {}
        await saveTattwaState(null);
        setTattwa(null);
      } else setTattwa(st);
    });
  }, [client]);

  const loc = () => client.location ?? DEFAULT_LOCATION;

  function activateTattwa() {
    if (!prefs) return;
    return run(async () => {
      if (!client.location) await client.info();
      const { lat, lng } = loc();
      if (tattwa) {
        try {
          await client.removeRules(tattwa.ruleIds);
        } catch {}
      }
      const { max, ids } = await client.scheduleRules();
      const free = max - ids.length;
      if (free < 1) throw new Error(`Banda are deja ${ids.length}/${max} programări. Șterge din aplicația Tapo.`);

      const now = new Date();
      await apply(currentTattwa(now, lat, lng), prefs);
      const plan = upcomingTransitions(now, lat, lng, free);
      const added: string[] = [];
      try {
        for (const tr of plan) {
          added.push(await client.addOnceRule(tr.at, deviceState(settingOf(tr.tattwa, prefs), prefs.brightness)));
        }
      } catch (e) {
        try {
          await client.removeRules(added);
        } catch {}
        throw e;
      }
      const st = { ruleIds: added, until: plan[plan.length - 1].at.getTime() + GHATIKA_MIN * 60_000 };
      await saveTattwaState(st);
      setTattwa(st);
    });
  }

  function stopTattwa() {
    return run(async () => {
      if (tattwa) await client.removeRules(tattwa.ruleIds);
      await saveTattwaState(null);
      setTattwa(null);
    });
  }

  async function runDiagnostic() {
    setDiag('Citesc banda…');
    const calls: [string, object?][] = [
      ['component_nego'],
      ['get_device_info'],
      ['get_device_time'],
      ['get_schedule_rules', { start_index: 0 }],
      ['get_next_event'],
      ['get_countdown_rules', { start_index: 0 }],
      ['get_preset_rules', { start_index: 0 }],
      ['get_lighting_effect'],
      ['get_dynamic_light_effect_rules', { start_index: 0 }],
    ];
    const out: Record<string, unknown> = {};
    for (const [m, p] of calls) out[m] = await client.raw(m, p);
    setDiag(JSON.stringify(out, null, 1));
  }
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    loadPrefs().then(setPrefs);
    client
      .info()
      .then((i) => setDevice(i.name))
      .catch((e) => setError(e?.message ?? 'Banda nu răspunde.'));
  }, [client]);

  const updatePrefs = useCallback((p: ChakraPrefs) => {
    setPrefs(p);
    savePrefs(p);
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message ?? 'Comanda a eșuat.');
    } finally {
      setBusy(false);
    }
  }, []);

  const apply = useCallback(
    (c: Chakra, p: ChakraPrefs) =>
      run(async () => {
        const st = settingOf(c, p);
        if (st.kind === 'white') await client.setWhite(st.kelvin, p.brightness);
        else await client.setColor(st.hue, st.sat, effectiveBrightness(st, p.brightness));
        setActive(c.id);
      }),
    [client, run],
  );

  // ---- guided meditation ----
  const stop = useCallback(() => {
    setSession(null);
    deactivateKeepAwake(KEEP_AWAKE_TAG);
  }, []);

  function start() {
    if (!prefs) return;
    const order = prefs.descending ? [...CHAKRAS].reverse() : CHAKRAS;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    setSession({ order, index: 0, stepEndsAt: Date.now() + prefs.minutes * 60_000 });
    apply(order[0], prefs);
  }

  useEffect(() => {
    if (session) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [session !== null]);

  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => {
      const s = sessionRef.current;
      if (!s || !prefs) return;
      setNow(Date.now());
      if (Date.now() < s.stepEndsAt) return;
      const next = s.index + 1;
      if (next >= s.order.length) {
        Vibration.vibrate([0, 400, 200, 400, 200, 400]);
        stop();
        return;
      }
      Vibration.vibrate(300);
      setSession({ ...s, index: next, stepEndsAt: Date.now() + prefs.minutes * 60_000 });
      apply(s.order[next], prefs);
    }, 1000);
    return () => clearInterval(id);
  }, [session !== null, prefs, apply, stop]);

  useEffect(() => () => {
    deactivateKeepAwake(KEEP_AWAKE_TAG);
  }, []);

  if (!prefs) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: t.bg }}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }

  const current = session ? session.order[session.index] : null;
  const left = session ? Math.max(0, Math.ceil((session.stepEndsAt - now) / 1000)) : 0;

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container}>
      <View style={styles.rowBetween}>
        <Pressable onPress={onBack} hitSlop={12}>
          <Text style={{ color: t.accent, fontSize: 16 }}>‹ Înapoi</Text>
        </Pressable>
        {busy && <ActivityIndicator color={t.accent} />}
      </View>

      <Text style={[styles.title, { color: t.fg }]}>Chakre</Text>
      <Text style={[styles.subtitle, { color: t.muted }]}>{device ?? 'Bandă LED Tapo'}</Text>

      {error && <Text style={{ color: t.error, marginBottom: 12 }}>{error}</Text>}

      {/* Meditation */}
      <View style={[styles.card, { backgroundColor: t.card }]}>
        {current ? (
          <>
            <View style={styles.row}>
              <View style={[styles.dotLarge, { backgroundColor: settingToHex(settingOf(current, prefs)), borderWidth: 1, borderColor: t.muted }]} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: t.fg }]}>
                  {session!.index + 1}/7 · {current.name}
                </Text>
                <Text style={{ color: t.muted }}>
                  {current.bija !== '—' ? `${current.bija} · ` : ''}
                  {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                </Text>
              </View>
            </View>
            <Btn t={t} label="Oprește meditația" onPress={stop} style={{ marginTop: 12 }} />
          </>
        ) : (
          <>
            <Text style={[styles.cardTitle, { color: t.fg }]}>Meditație ghidată</Text>
            <Text style={{ color: t.muted, marginBottom: 10 }}>
              Trece prin toate cele 7 chakre. Telefonul vibrează la fiecare schimbare și ecranul rămâne aprins.
            </Text>
            <View style={styles.row}>
              <Text style={{ color: t.fg, flex: 1 }}>Minute pe chakră</Text>
              <Small t={t} label="−" onPress={() => updatePrefs({ ...prefs, minutes: Math.max(1, prefs.minutes - 1) })} />
              <Text style={[styles.value, { color: t.fg }]}>{prefs.minutes}</Text>
              <Small t={t} label="+" onPress={() => updatePrefs({ ...prefs, minutes: Math.min(20, prefs.minutes + 1) })} />
            </View>
            <View style={[styles.row, { marginTop: 8 }]}>
              <Text style={{ color: t.fg, flex: 1 }}>Ordine</Text>
              <Pressable onPress={() => updatePrefs({ ...prefs, descending: !prefs.descending })}>
                <Text style={{ color: t.accent, fontWeight: '600' }}>
                  {prefs.descending ? 'Sahasrara → Muladhara' : 'Muladhara → Sahasrara'}
                </Text>
              </Pressable>
            </View>
            <Btn t={t} label={`Începe · ${prefs.minutes * 7} min`} onPress={start} filled style={{ marginTop: 14 }} />
          </>
        )}
      </View>

      {/* Tattwa mode */}
      <View style={[styles.card, { backgroundColor: t.card }]}>
        {(() => {
          const { lat, lng } = loc();
          const cur = currentTattwa(new Date(now), lat, lng);
          const next = upcomingTransitions(new Date(now), lat, lng, 1)[0];
          return (
            <>
              <View style={styles.row}>
                <View
                  style={[
                    styles.dotLarge,
                    { backgroundColor: settingToHex(settingOf(cur, prefs)), borderWidth: 1, borderColor: t.muted },
                  ]}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: t.fg }]}>Mod tattwa · Ghatika</Text>
                  <Text style={{ color: t.muted }}>
                    Acum {cur.name}
                    {next ? ` · ${next.tattwa.name} la ${hhmm(next.at)}` : ''}
                  </Text>
                </View>
              </View>
              {tattwa ? (
                <>
                  <Text style={{ color: t.ok, marginTop: 10 }}>
                    Activ pe bandă până la {hhmm(new Date(tattwa.until))} · {tattwa.ruleIds.length} schimbări programate.
                    Telefonul nu mai e necesar.
                  </Text>
                  <View style={[styles.controls]}>
                    <Small t={t} label="Reîncarcă de acum" onPress={activateTattwa} />
                    <Small t={t} label="Oprește" onPress={stopTattwa} />
                  </View>
                </>
              ) : (
                <>
                  <Text style={{ color: t.muted, marginTop: 10 }}>
                    Calculează răsăritul și scrie pe bandă următoarele schimbări (cât încape în memoria ei, ~9 ore).
                    Banda le execută singură.
                  </Text>
                  <Btn t={t} label="Activează pe bandă" onPress={activateTattwa} filled style={{ marginTop: 12 }} />
                </>
              )}
              <Pressable onPress={() => setShowTattwaColors(!showTattwaColors)} style={{ marginTop: 12 }}>
                <Text style={{ color: t.accent }}>{showTattwaColors ? 'Ascunde culorile tattwa' : 'Culori tattwa'}</Text>
              </Pressable>
            </>
          );
        })()}
      </View>
      {showTattwaColors &&
        TATTWAS.map((c, i) => (
          <ChakraRow
            key={c.id}
            t={t}
            c={c}
            index={i}
            prefs={prefs}
            active={active === c.id}
            editing={editing === c.id}
            onApply={() => apply(c, prefs)}
            onToggleEdit={() => setEditing(editing === c.id ? null : c.id)}
            onChange={(st) => {
              const custom = { ...prefs.custom };
              if (st) custom[c.id] = st;
              else delete custom[c.id];
              const p = { ...prefs, custom };
              updatePrefs(p);
              apply(c, p);
            }}
          />
        ))}
      {showTattwaColors && tattwa && (
        <Text style={{ color: t.muted, marginBottom: 10 }}>
          După ce schimbi culorile, apasă „Reîncarcă de acum” ca să ajungă și în programul benzii.
        </Text>
      )}

      {/* Brightness + power */}
      <View style={[styles.sectionRow, { marginTop: 8 }]}>
        <Text style={[styles.section, { color: t.fg }]}>Luminozitate · {prefs.brightness}%</Text>
        <Pressable onPress={() => run(() => client.setPower(false)).then(() => setActive(null))}>
          <Text style={{ color: t.accent }}>Stinge</Text>
        </Pressable>
      </View>
      <View style={styles.bar}>
        {BRIGHTNESS_STEPS.map((b) => (
          <Pressable
            key={b}
            onPress={() => {
              updatePrefs({ ...prefs, brightness: b });
              run(() => client.setBrightness(b));
            }}
            style={[styles.barStep, { backgroundColor: b <= prefs.brightness ? t.accent : t.card }]}
          />
        ))}
      </View>

      {/* Chakra list */}
      <Text style={[styles.section, { color: t.fg, marginTop: 20, marginBottom: 8 }]}>Culori</Text>
      <Text style={{ color: t.muted, marginBottom: 10 }}>
        Tap pe o chakră o aprinde. „Ajustează” îți permite un cod hexa (ex. #B5401F) sau reglaj fin.
      </Text>
      {CHAKRAS.map((c, i) => (
        <ChakraRow
          key={c.id}
          t={t}
          c={c}
          index={i}
          prefs={prefs}
          active={active === c.id}
          editing={editing === c.id}
          onApply={() => apply(c, prefs)}
          onToggleEdit={() => setEditing(editing === c.id ? null : c.id)}
          onChange={(st) => {
            const custom = { ...prefs.custom };
            if (st) custom[c.id] = st;
            else delete custom[c.id];
            const p = { ...prefs, custom };
            updatePrefs(p);
            apply(c, p);
          }}
        />
      ))}

      <Pressable onPress={runDiagnostic} style={styles.link}>
        <Text style={{ color: t.accent }}>Diagnostic bandă</Text>
      </Pressable>
      {diag && (
        <View style={[styles.card, { backgroundColor: t.card }]}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: t.fg }]}>Diagnostic</Text>
            <Pressable onPress={() => Share.share({ message: diag })}>
              <Text style={{ color: t.accent }}>Trimite</Text>
            </Pressable>
          </View>
          <Text selectable style={{ color: t.muted, fontFamily: 'monospace', fontSize: 11 }}>
            {diag}
          </Text>
        </View>
      )}

      <Pressable onPress={onLogout} style={styles.link}>
        <Text style={{ color: t.muted }}>Deconectează banda Tapo</Text>
      </Pressable>
    </ScrollView>
  );
}

function ChakraRow({
  t,
  c,
  index,
  prefs,
  active,
  editing,
  onApply,
  onToggleEdit,
  onChange,
}: {
  t: Theme;
  c: Chakra;
  index: number;
  prefs: ChakraPrefs;
  active: boolean;
  editing: boolean;
  onApply: () => void;
  onToggleEdit: () => void;
  onChange: (s: Setting | null) => void;
}) {
  const st = settingOf(c, prefs);
  const hex = settingToHex(st);
  const custom = prefs.custom[c.id] !== undefined;
  const light = st.kind === 'white';
  const [draft, setDraft] = useState(hex);
  const [bad, setBad] = useState(false);

  useEffect(() => {
    setDraft(hex);
    setBad(false);
  }, [hex, editing]);

  function nudge(d: number) {
    if (st.kind === 'white') onChange({ ...st, kelvin: Math.min(KELVIN_MAX, Math.max(KELVIN_MIN, st.kelvin + d)) });
    else {
      let h = (st.hue + d) % 360;
      if (h <= 0) h += 360;
      onChange({ ...st, hue: h });
    }
  }

  function applyHex() {
    const s = hexToSetting(draft);
    if (!s) return setBad(true);
    onChange(s);
  }

  return (
    <Pressable
      onPress={onApply}
      onLongPress={onToggleEdit}
      style={[
        styles.card,
        { backgroundColor: t.card, borderColor: active ? (light ? t.muted : hex) : 'transparent', borderWidth: 2 },
      ]}
    >
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: hex }, light && { borderWidth: 1, borderColor: t.muted }]} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.cardTitle, { color: t.fg }]}>
            {index + 1}. {c.name}
          </Text>
          <Text style={{ color: t.muted }}>
            {c.color} · {hex}
            {st.kind === 'white' ? ` · ${st.kelvin}K` : ''}
            {custom ? ' (ajustat)' : ''}
          </Text>
        </View>
        <Pressable onPress={onToggleEdit} hitSlop={10}>
          <Text style={{ color: t.accent }}>{editing ? 'Gata' : 'Ajustează'}</Text>
        </Pressable>
      </View>

      {editing && (
        <>
          <View style={[styles.row, { marginTop: 12, gap: 8 }]}>
            <TextInput
              value={draft}
              onChangeText={(v) => {
                setDraft(v);
                setBad(false);
              }}
              onSubmitEditing={applyHex}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              placeholder="#RRGGBB"
              placeholderTextColor={t.muted}
              style={[styles.hexInput, { color: t.fg, backgroundColor: t.bg, borderColor: bad ? t.error : t.muted }]}
            />
            <View style={[styles.preview, { backgroundColor: hexToSetting(draft) ? settingToHex(hexToSetting(draft)!) : t.bg, borderColor: t.muted }]} />
            <Pressable onPress={applyHex} style={[styles.small, { borderColor: t.accent }]}>
              <Text style={{ color: t.accent, fontWeight: '600' }}>Aplică</Text>
            </Pressable>
          </View>
          {bad && <Text style={{ color: t.error, marginTop: 6 }}>Cod invalid. Exemplu: #B5401F</Text>}
          <View style={styles.controls}>
            {(st.kind === 'white' ? [-500, -100, 100, 500] : [-10, -1, 1, 10]).map((d) => (
              <Small key={d} t={t} label={`${d > 0 ? '+' : ''}${d}${st.kind === 'white' ? 'K' : '°'}`} onPress={() => nudge(d)} />
            ))}
            {custom && <Small t={t} label="Implicit" onPress={() => onChange(null)} />}
          </View>
        </>
      )}
    </Pressable>
  );
}

function Btn({
  t,
  label,
  onPress,
  filled,
  style,
}: {
  t: Theme;
  label: string;
  onPress: () => void;
  filled?: boolean;
  style?: object;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.btn, filled ? { backgroundColor: t.accent } : { borderColor: t.accent, borderWidth: 1 }, style]}
    >
      <Text style={{ color: filled ? '#fff' : t.accent, fontWeight: '600', fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
}

function Small({ t, label, onPress }: { t: Theme; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.small, { borderColor: t.accent }]}>
      <Text style={{ color: t.accent, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingTop: 56, paddingBottom: 40 },
  title: { fontSize: 32, fontWeight: '700', marginTop: 12 },
  subtitle: { fontSize: 15, marginTop: 4, marginBottom: 20 },
  section: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  card: { borderRadius: 12, padding: 16, marginBottom: 10 },
  cardTitle: { fontSize: 16, fontWeight: '600', marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dot: { width: 36, height: 36, borderRadius: 18, marginRight: 14 },
  dotLarge: { width: 52, height: 52, borderRadius: 26, marginRight: 14 },
  value: { width: 36, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  small: { borderWidth: 1, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 12 },
  btn: { borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  bar: { flexDirection: 'row', gap: 4 },
  barStep: { flex: 1, height: 28, borderRadius: 4 },
  link: { marginTop: 24, alignSelf: 'center', padding: 8 },
  hexInput: { flex: 1, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, fontFamily: 'monospace' },
  preview: { width: 36, height: 36, borderRadius: 8, borderWidth: 1 },
});
