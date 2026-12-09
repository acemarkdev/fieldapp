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

// ---- phone app use (migration 0131): last opened, app version, phone ----
export interface AppSeen { seen_at: string; first_seen: string; app_version: string | null; platform: string | null; os_version: string | null; push: boolean }
const short = (v: unknown, n: number) => clean(v).slice(0, n) || null;
/** The phone says it is open and signed in. Best effort: a database without migration 0131 just skips it. */
export async function noteSeen(tenantId: string, userId: string, b: any): Promise<void> {
  const row = { user_id: userId, tenant_id: tenantId, seen_at: new Date().toISOString(), app_version: short(b?.version, 20), platform: short(b?.platform, 20), os_version: short(b?.os, 30) };
  const { error } = await db().from('app_seen').upsert(row, { onConflict: 'user_id' });
  if (error && !/app_seen/.test(error.message)) throw error;
}
/** Per user: the last phone app use, and whether that person's phone gets notifications (a push token is registered).
 *  Before migration 0131, or for a phone older than this version, a registered push token still shows the phone app is used. */
export async function appSeenByUser(tenantId: string): Promise<Map<string, AppSeen>> {
  const out = new Map<string, AppSeen>();
  const [seen, toks] = await Promise.all([
    db().from('app_seen').select('user_id,seen_at,first_seen,app_version,platform,os_version').eq('tenant_id', tenantId),
    db().from('push_tokens').select('user_id,platform,updated_at').eq('tenant_id', tenantId),
  ]);
  const pushed = new Map<string, { platform: string | null; updated_at: string }>();
  for (const t of (toks.error ? [] : toks.data ?? []) as any[]) { const p = pushed.get(t.user_id); if (!p || t.updated_at > p.updated_at) pushed.set(t.user_id, t); }
  for (const r of (seen.error ? [] : seen.data ?? []) as any[]) out.set(r.user_id, { seen_at: r.seen_at, first_seen: r.first_seen, app_version: r.app_version, platform: r.platform, os_version: r.os_version, push: pushed.has(r.user_id) });
  for (const [uid, t] of pushed) if (!out.has(uid)) out.set(uid, { seen_at: t.updated_at, first_seen: t.updated_at, app_version: null, platform: t.platform, os_version: null, push: true });
  return out;
}
