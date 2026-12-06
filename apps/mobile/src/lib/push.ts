// Push notifications on the phone (expo-notifications, needs the store build 0.79.0 — older installs skip all of this).
// After signing in the phone asks for permission once and sends its Expo push token to the office server
// (/api/push/register); signing out removes it. Tapping a notification with data.screen = 'leave' opens the Urlopy tab.
// Nothing here may break the app: every step is wrapped, and a phone without push simply gets none.
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from './supabase';
import { officeUrl } from './crewLogic';

const BASE = officeUrl(process.env.EXPO_PUBLIC_OFFICE_URL, process.env.EXPO_PUBLIC_SUPABASE_URL);
let N: any = null;   // expo-notifications, loaded only where the native module exists (store build 0.79.0 and later)
function mod(): any { if (N) return N; try { N = require('expo-notifications'); } catch { N = null; } return N; }
let myToken: string | null = null;
const openers = new Set<(screen: string) => void>();
/** Called when a notification is tapped (screen = 'leave' …); returns the unsubscribe. */
export function onOpenScreen(cb: (screen: string) => void): () => void { openers.add(cb); return () => { openers.delete(cb); }; }

/** Show notifications while the app is open, and pass taps on to onOpenScreen. Call once at start. */
export function setupPush(): void {
  const n = mod(); if (!n) return;
  try {
    n.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
    n.addNotificationResponseReceivedListener((r: any) => { const sc = r?.notification?.request?.content?.data?.screen; if (sc) openers.forEach((f) => f(String(sc))); });
  } catch { /* an old build */ }
}
/** The screen of the notification that opened the app from closed, if any. */
export async function launchScreen(): Promise<string | null> {
  const n = mod(); if (!n) return null;
  try { const r = await n.getLastNotificationResponseAsync(); return r?.notification?.request?.content?.data?.screen ?? null; } catch { return null; }
}
/** Ask once for permission and register this phone's token for the signed-in user. */
export async function registerPush(): Promise<void> {
  const n = mod(); if (!n) return;
  try {
    if (Platform.OS === 'android') await n.setNotificationChannelAsync('default', { name: 'Powiadomienia', importance: n.AndroidImportance?.HIGH ?? 4 });
    let st = (await n.getPermissionsAsync()).status;
    if (st !== 'granted') st = (await n.requestPermissionsAsync()).status;
    if (st !== 'granted') return;
    const projectId = (Constants as any)?.expoConfig?.extra?.eas?.projectId ?? (Constants as any)?.easConfig?.projectId;
    const token = (await n.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data as string;
    if (!token) return;
    myToken = token;
    const { data } = await supabase.auth.getSession();
    await fetch(BASE + '/api/push/register', { method: 'POST', headers: { Authorization: 'Bearer ' + (data?.session?.access_token ?? ''), 'Content-Type': 'application/json' }, body: JSON.stringify({ token, platform: Platform.OS }) });
  } catch { /* no push on this phone (simulator, no Firebase on Android yet, permission refused) */ }
}
/** Before signing out: this phone stops getting the user's notifications. */
export async function unregisterPush(): Promise<void> {
  if (!myToken) return;
  try { const { data } = await supabase.auth.getSession(); await fetch(BASE + '/api/push/register', { method: 'DELETE', headers: { Authorization: 'Bearer ' + (data?.session?.access_token ?? ''), 'Content-Type': 'application/json' }, body: JSON.stringify({ token: myToken }) }); } catch { /* signing out anyway */ }
  myToken = null;
}
