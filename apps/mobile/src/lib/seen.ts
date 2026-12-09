// Tells the office the app is open and signed in — when, this app version and the phone — for Urlopy ▸ Employees
// (who uses the phone app). Sent after signing in and when the app comes back to the screen, at most every 15 minutes.
// Best effort: offline or an older office server simply records nothing.
import { AppState, Platform } from 'react-native';
import { supabase } from './supabase';
import { officeUrl } from './crewLogic';
import { APP_VERSION } from './version';

const BASE = officeUrl(process.env.EXPO_PUBLIC_OFFICE_URL, process.env.EXPO_PUBLIC_SUPABASE_URL);
const EVERY = 15 * 60 * 1000;
let last = 0;

export async function noteSeen(force = false): Promise<void> {
  if (!force && Date.now() - last < EVERY) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token; if (!token) return;
    last = Date.now();
    await fetch(BASE + '/api/me/seen', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ version: APP_VERSION, platform: Platform.OS, os: String(Platform.Version ?? '') }) });
  } catch { last = 0; }
}
/** Report again each time the app comes back to the screen; returns the unsubscribe. */
export function watchSeen(): () => void {
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') noteSeen(); });
  return () => sub.remove();
}
