// Push notifications to the phone app through the Expo push service (https://exp.host). The phone registers its token
// after signing in (POST /api/push/register); a token belongs to the user who signed in last on that phone. Sending is
// best effort: it never fails the request that triggered it, and a token Expo reports as no longer registered is removed.
import { db } from './supabase';

const clean = (v: unknown) => String(v ?? '').trim();
export const isPushToken = (t: string) => /^(Exponent|Expo)PushToken\[[^\]]{10,}\]$/.test(t);

export async function registerToken(tenantId: string, userId: string, token: unknown, platform: unknown): Promise<{ ok: boolean; error?: string }> {
  const t = clean(token);
  if (!isPushToken(t)) return { ok: false, error: 'Not a push token.' };
  const { error } = await db().from('push_tokens').upsert({ token: t, tenant_id: tenantId, user_id: userId, platform: clean(platform).slice(0, 20) || null, updated_at: new Date().toISOString() }, { onConflict: 'token' });
  if (error) { if (/push_tokens/.test(error.message)) return { ok: false, error: 'Push notifications need migration 0127 first.' }; throw error; }
  return { ok: true };
}
export async function removeToken(token: unknown): Promise<void> {
  const t = clean(token); if (!t) return;
  await db().from('push_tokens').delete().eq('token', t);
}
export interface PushMsg { title: string; body: string; data?: Record<string, unknown> }
/** The messages for these users' phones (pure — tested). */
export const pushMessages = (tokens: string[], m: PushMsg) => tokens.filter(isPushToken).map((to) => ({ to, title: m.title.slice(0, 120), body: m.body.slice(0, 300), data: m.data ?? {}, sound: 'default', priority: 'high' }));
/** Send to every phone of these users. Never throws. */
export async function sendPush(tenantId: string, userIds: (string | null | undefined)[], m: PushMsg): Promise<number> {
  try {
    const ids = [...new Set(userIds.filter(Boolean) as string[])]; if (!ids.length) return 0;
    const { data, error } = await db().from('push_tokens').select('token').eq('tenant_id', tenantId).in('user_id', ids);
    if (error || !data?.length) return 0;
    const msgs = pushMessages(data.map((r) => r.token), m);
    let sent = 0;
    for (let i = 0; i < msgs.length; i += 100) {
      const batch = msgs.slice(i, i + 100);
      const r = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(batch) });
      const j: any = await r.json().catch(() => ({}));
      (j?.data ?? []).forEach((t: any, k: number) => { if (t?.status === 'ok') sent++; else if (t?.details?.error === 'DeviceNotRegistered') removeToken(batch[k].to).catch(() => {}); });
    }
    return sent;
  } catch (e: any) { console.error('[push]', e?.message ?? e); return 0; }
}
