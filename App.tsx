import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import ChakraScreen from './src/screens/Chakra';
import Home from './src/screens/Home';
import RoborockLogin from './src/screens/RoborockLogin';
import SmartThingsLogin from './src/screens/SmartThingsLogin';
import TapoLogin from './src/screens/TapoLogin';
import TuyaLogin from './src/screens/TuyaLogin';
import {
  clearSession as clearRoborock,
  loadSession as loadRoborock,
  RoborockClient,
} from './src/roborock/api';
import { clearSession as clearSt, loadSession as loadSt, StClient } from './src/smartthings/api';
import { clearSession as clearTapo, loadSession as loadTapo, TapoClient } from './src/tapo/api';
import { clearSession as clearTuya, loadSession as loadTuya, TuyaClient } from './src/tuya/api';
import { useTheme } from './src/theme';

type Screen = 'home' | 'tuyaLogin' | 'roborockLogin' | 'stLogin' | 'tapoLogin' | 'chakra';

export default function App() {
  const t = useTheme();
  const [ready, setReady] = useState(false);
  const [tuya, setTuya] = useState<TuyaClient | null>(null);
  const [roborock, setRoborock] = useState<RoborockClient | null>(null);
  const [smartthings, setSmartthings] = useState<StClient | null>(null);
  const [tapo, setTapo] = useState<TapoClient | null>(null);
  const [screen, setScreen] = useState<Screen>('home');

  useEffect(() => {
    Promise.all([
      loadTuya().then((s) => s && setTuya(new TuyaClient(s))),
      loadRoborock().then((s) => s && setRoborock(new RoborockClient(s))),
      loadSt().then((s) => s && setSmartthings(new StClient(s))),
      loadTapo().then((s) => s && setTapo(new TapoClient(s))),
    ]).finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: t.bg }}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }

  if (screen === 'tuyaLogin') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <TuyaLogin
          onDone={(s) => {
            setTuya(new TuyaClient(s));
            setScreen('home');
          }}
          onCancel={() => setScreen('home')}
        />
        <StatusBar style="auto" />
      </View>
    );
  }

  if (screen === 'roborockLogin') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <RoborockLogin
          onDone={(s) => {
            setRoborock(new RoborockClient(s));
            setScreen('home');
          }}
          onCancel={() => setScreen('home')}
        />
        <StatusBar style="auto" />
      </View>
    );
  }

  if (screen === 'tapoLogin') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <TapoLogin
          onDone={(s) => {
            setTapo(new TapoClient(s));
            setScreen('chakra');
          }}
          onCancel={() => setScreen('home')}
        />
        <StatusBar style="auto" />
      </View>
    );
  }

  if (screen === 'chakra' && tapo) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <ChakraScreen
          client={tapo}
          onBack={() => setScreen('home')}
          onLogout={async () => {
            await clearTapo();
            setTapo(null);
            setScreen('home');
          }}
        />
        <StatusBar style="auto" />
      </View>
    );
  }

  if (screen === 'stLogin') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <SmartThingsLogin
          onDone={(s) => {
            setSmartthings(new StClient(s));
            setScreen('home');
          }}
          onCancel={() => setScreen('home')}
        />
        <StatusBar style="auto" />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Home
        tuya={tuya}
        roborock={roborock}
        smartthings={smartthings}
        onConnectTuya={() => setScreen('tuyaLogin')}
        onLogoutTuya={async () => {
          try {
            await tuya?.logout();
          } catch {
            await clearTuya();
          }
          setTuya(null);
        }}
        onConnectRoborock={() => setScreen('roborockLogin')}
        onLogoutRoborock={async () => {
          await clearRoborock();
          setRoborock(null);
        }}
        tapoConnected={!!tapo}
        onOpenChakra={() => setScreen(tapo ? 'chakra' : 'tapoLogin')}
        onConnectSt={() => setScreen('stLogin')}
        onLogoutSt={async () => {
          await clearSt();
          setSmartthings(null);
        }}
      />
      <StatusBar style="auto" />
    </View>
  );
}
