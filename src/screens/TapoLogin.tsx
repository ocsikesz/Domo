import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { connect, TapoSession } from '../tapo/api';
import { useTheme } from '../theme';

export default function TapoLogin({ onDone, onCancel }: { onDone: (s: TapoSession) => void; onCancel: () => void }) {
  const t = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ip, setIp] = useState('192.168.100.41');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = email.trim() && password && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip.trim());

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onDone(await connect({ email: email.trim(), password, ip: ip.trim() }));
    } catch (e: any) {
      setError(e?.message ?? 'Conectare eșuată.');
    } finally {
      setBusy(false);
    }
  }

  const input = [styles.input, { color: t.fg, backgroundColor: t.card }];

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container}>
      <Text style={[styles.title, { color: t.fg }]}>Conectare Tapo</Text>
      <Text style={[styles.p, { color: t.muted }]}>
        Contul din aplicația Tapo și IP-ul benzii LED. Telefonul trebuie să fie pe același Wi-Fi. Datele rămân pe
        telefon.
      </Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Email cont Tapo"
        placeholderTextColor={t.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        style={input}
      />
      <TextInput
        value={password}
        onChangeText={setPassword}
        placeholder="Parolă Tapo"
        placeholderTextColor={t.muted}
        secureTextEntry
        style={input}
      />
      <TextInput
        value={ip}
        onChangeText={setIp}
        placeholder="IP bandă (ex. 192.168.100.41)"
        placeholderTextColor={t.muted}
        keyboardType="decimal-pad"
        style={input}
      />
      <Pressable
        disabled={!valid || busy}
        onPress={submit}
        style={[styles.button, { backgroundColor: t.accent, opacity: !valid || busy ? 0.5 : 1 }]}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Conectează</Text>}
      </Pressable>

      {error && <Text style={[styles.p, { color: t.error, marginTop: 12 }]}>{error}</Text>}

      <Pressable onPress={onCancel} style={styles.link}>
        <Text style={{ color: t.accent }}>Înapoi</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingTop: 72, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 16 },
  p: { fontSize: 15, lineHeight: 22, marginBottom: 16 },
  input: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, marginBottom: 12 },
  button: { borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  link: { marginTop: 20, alignSelf: 'center', padding: 8 },
});
