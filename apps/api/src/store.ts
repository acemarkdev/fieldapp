// Canonical-store access — the survey item's home before (and after) it reaches Monday.
import { db } from './supabase';
import type { Job, SurveyItem, FitterTeam, Snag, ItemPhoto } from '@ace/shared';
import { priceJob, classifyCategory, type PriceItem, type JobBreak } from '@ace/shared';
import { QA_CHECKLIST_DEFAULT, type QAChecklistItem } from '@ace/shared';

export async function getJobByCode(clientCode: string, jobCode: string): Promise<Job> {
  const { data, error } = await db()
    .from('jobs').select('*')
    .eq('client_code', clientCode).eq('job_code', jobCode).single();
  if (error) throw error;
  return data as Job;
}

const JOB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Resolve a job from a URL/param reference that may be either its uuid id (the addressing key
// used since jobs can share a client.job code) or a legacy "CLIENT.JOB" code (still unique-safe
// for jobs that aren't duplicated).
export async function getJobByRef(ref: string): Promise<Job> {
  const r = String(ref ?? '').trim();
  if (JOB_UUID_RE.test(r)) return getJob(r);
  const i = r.indexOf('.');   // the job code itself may contain a dot (e.g. ACE.Z.332)
  return getJobByCode(i < 0 ? r : r.slice(0, i), i < 0 ? '' : r.slice(i + 1));
}

// The optional programme date fields (six start/end pairs) shared by create + update.
export const JOB_DATE_FIELDS = [
  'programme_start','programme_end','mapping_start','mapping_end','survey_start','survey_end',
  'scaffold_erect_start','scaffold_erect_end','scaffold_dismantle_start','scaffold_dismantle_end',
  'delivery_start','delivery_end',
  'fitting_start','fitting_end',
] as const;
export type JobDates = Partial<Record<(typeof JOB_DATE_FIELDS)[number], string | null>>;

export async function createJob(tenantId: string, j: { client_code: string; job_code: string; name: string; site_address?: string | null; postcode?: string | null; site_code?: string | null; delivery_address?: string | null; delivery_postcode?: string | null; multi_elevation?: boolean; dates?: JobDates }): Promise<Job> {
  const row: Record<string, unknown> = { tenant_id: tenantId, client_code: j.client_code, job_code: j.job_code, name: j.name, site_address: j.site_address ?? null, postcode: j.postcode ?? null, site_code: j.site_code ?? null, delivery_address: j.delivery_address ?? null, delivery_postcode: j.delivery_postcode ?? null, multi_elevation: !!j.multi_elevation };
  for (const k of JOB_DATE_FIELDS) { const v = j.dates?.[k]; if (v !== undefined) row[k] = v || null; }
  const { data, error } = await db().from('jobs').insert(row).select().single();
  if (error) throw error;
  return data as Job;
}
export async function updateJobDetails(tenantId: string, jobId: string, fields: { name?: string; site_address?: string | null; postcode?: string | null; site_code?: string | null; delivery_address?: string | null; delivery_postcode?: string | null; multi_elevation?: boolean; dates?: JobDates }): Promise<Job> {
  const patch: Record<string, unknown> = {};
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.site_address !== undefined) patch.site_address = fields.site_address;
  if (fields.postcode !== undefined) patch.postcode = fields.postcode;
  if (fields.site_code !== undefined) patch.site_code = fields.site_code;
  if (fields.delivery_address !== undefined) patch.delivery_address = fields.delivery_address;
  if (fields.delivery_postcode !== undefined) patch.delivery_postcode = fields.delivery_postcode;
  if (fields.multi_elevation !== undefined) patch.multi_elevation = !!fields.multi_elevation;
  for (const k of JOB_DATE_FIELDS) { const v = fields.dates?.[k]; if (v !== undefined) patch[k] = v || null; }
  const { data, error } = await db().from('jobs').update(patch).eq('id', jobId).eq('tenant_id', tenantId).select().single();
  if (error) throw error;
  return data as Job;
}

export async function getJob(id: string): Promise<Job> {
  const { data, error } = await db().from('jobs').select('*').eq('id', id).single();
  if (error) throw error;
  return data as Job;
}

// slug: string sets it, null clears it, undefined leaves it unchanged.
export async function setJobBoard(jobId: string, boardId: string | null, slug?: string | null): Promise<void> {
  const patch: Record<string, unknown> = { monday_board_id: boardId };
  if (boardId === null) patch.monday_account_slug = null;      // unlinking clears the slug too
  else if (slug !== undefined) patch.monday_account_slug = slug;
  const { error } = await db().from('jobs').update(patch).eq('id', jobId);
  if (error) throw error;
}

// Insert or update by (tenant_id, full_code) — safe to re-run, never duplicates.
export async function upsertSurveyItem(item: Partial<SurveyItem>): Promise<SurveyItem> {
  const { data, error } = await db()
    .from('survey_items')
    .upsert(item, { onConflict: 'job_id,full_code' })
    .select().single();
  if (error) throw error;
  return data as SurveyItem;
}

// Insert a brand-new item (office "New item" form). Throws on duplicate full_code.
export async function insertSurveyItem(fields: Partial<SurveyItem>): Promise<SurveyItem> {
  const { data, error } = await db().from('survey_items').insert(fields).select().single();
  if (error) throw error;
  return data as SurveyItem;
}

// Snag items (kind='snag') raised against a parent item.
export async function listChildSnags(parentId: string): Promise<SurveyItem[]> {
  const { data, error } = await db().from('survey_items').select('*')
    .eq('parent_item_id', parentId).order('full_code');
  if (error) throw error;
  return (data ?? []) as SurveyItem[];
}

// Create a snag as its own survey item: copies the parent's location + spec, gets a
// "-S<n>" code suffix, install_status 'snag', and its own optional team / rate.
export async function createSnagItem(
  parentId: string,
  opts: { comment: string; rate_override_pennies?: number | null; team_id?: string | null },
): Promise<SurveyItem> {
  const parent = await getSurveyItem(parentId);
  const kids = await listChildSnags(parentId);
  const taken = new Set(kids.map((k) => k.full_code));
  let n = 1; while (taken.has(`${parent.full_code}-S${n}`)) n++;
  const full_code = `${parent.full_code}-S${n}`;
  const row: Record<string, unknown> = {
    tenant_id: parent.tenant_id, job_id: parent.job_id, kind: 'snag', parent_item_id: parentId,
    block: parent.block, elevation: parent.elevation, flat: parent.flat, room_code: parent.room_code,
    item_code: parent.item_code, floor: parent.floor, full_code,
    material: parent.material, item_type: parent.item_type, glass: parent.glass,
    safety_glass: parent.safety_glass, glazing: parent.glazing, width_mm: parent.width_mm, height_mm: parent.height_mm,
    stage: 'surveyed', install_status: 'snag', snag_comment: opts.comment, comments: opts.comment,
    team_id: opts.team_id ?? null, rate_override_pennies: opts.rate_override_pennies ?? null,
  };
  const { data, error } = await db().from('survey_items').insert(row).select().single();
  if (error) throw error;
  return data as SurveyItem;
}

export async function addItemPhoto(tenantId: string, itemId: string, kind: string, storagePath: string): Promise<void> {
  const { error } = await db().from('item_photos').insert({ tenant_id: tenantId, item_id: itemId, kind, storage_path: storagePath });
  if (error) throw error;
}

export async function markPhotoPushed(id: string): Promise<void> {
  const { error } = await db().from('item_photos').update({ monday_pushed: true }).eq('id', id);
  if (error) throw error;
}

export async function listItemPhotos(itemId: string): Promise<ItemPhoto[]> {
  const { data, error } = await db().from('item_photos').select('*').eq('item_id', itemId).order('created_at');
  if (error) throw error;
  return (data ?? []) as ItemPhoto[];
}

// Short-lived signed URL for a private-bucket photo (so the browser can render it).
export async function signedPhotoUrl(path: string, seconds = 3600): Promise<string | null> {
  const { data, error } = await db().storage.from(PHOTO_BUCKET).createSignedUrl(path, seconds);
  if (error) return null;
  return data?.signedUrl ?? null;
}

// Return the subset of ids that belong to this tenant (guards bulk actions).
export async function filterItemIdsByTenant(ids: string[], tenantId: string): Promise<string[]> {
  const { data, error } = await db().from('survey_items').select('id').in('id', ids).eq('tenant_id', tenantId);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.id as string);
}

// Apply one patch to many items at once (tenant-scoped). Returns how many rows changed.
export async function bulkUpdateItems(ids: string[], patch: Record<string, unknown>, tenantId: string): Promise<number> {
  const { data, error } = await db().from('survey_items').update(patch).in('id', ids).eq('tenant_id', tenantId).select('id');
  if (error) throw error;
  return (data ?? []).length;
}

// Delete many items (tenant-scoped). Snags/photos/pricing cascade via FKs. Returns rows removed.
export async function bulkDeleteItems(ids: string[], tenantId: string): Promise<number> {
  if (!ids.length) return 0;
  const { data, error } = await db().from('survey_items').delete().in('id', ids).eq('tenant_id', tenantId).select('id');
  if (error) throw error;
  return (data ?? []).length;
}

export async function countItemsForJob(jobId: string): Promise<number> {
  const { count, error } = await db().from('survey_items').select('id', { count: 'exact', head: true }).eq('job_id', jobId);
  if (error) throw error;
  return count ?? 0;
}

// Item count per job for a tenant (one query) — used by the Mapping job picker (jobs with 0 items).
export async function jobItemCounts(tenantId: string): Promise<Record<string, number>> {
  const { data, error } = await db().from('survey_items').select('job_id').eq('tenant_id', tenantId);
  if (error) throw error;
  const m: Record<string, number> = {};
  for (const r of data ?? []) { const id = (r as any).job_id; if (id) m[id] = (m[id] ?? 0) + 1; }
  return m;
}

export async function deleteJob(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('jobs').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

export async function getSurveyItem(id: string): Promise<SurveyItem> {
  const { data, error } = await db().from('survey_items').select('*').eq('id', id).single();
  if (error) throw error;
  return data as SurveyItem;
}

export async function getTeam(id: string | null): Promise<FitterTeam | null> {
  if (!id) return null;
  const { data, error } = await db().from('fitter_teams').select('*').eq('id', id).single();
  if (error) throw error;
  return data as FitterTeam;
}

export async function listJobs(tenantId: string): Promise<Job[]> {
  const { data, error } = await db().from('jobs').select('*').eq('tenant_id', tenantId).order('job_code');
  if (error) throw error;
  return (data ?? []) as Job[];
}

// ---- audit log (who did what) ----
export interface AuditEntry {
  tenant_id: string; actor_user_id?: string | null; actor_name?: string | null; actor_role?: string | null;
  action: string; entity?: string | null; entity_id?: string | null; summary?: string | null; details?: any;
}
export async function insertAuditLog(e: AuditEntry): Promise<void> {
  const { error } = await db().from('audit_log').insert(e);
  if (error) throw error;
}
// How many times an action was logged for a tenant (e.g. 'labels.print' = label PDFs downloaded).
export async function countAuditAction(tenantId: string, action: string): Promise<number> {
  const { count, error } = await db().from('audit_log').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('action', action);
  if (error) throw error;
  return count ?? 0;
}
export async function listAuditLog(tenantId: string, limit = 300): Promise<any[]> {
  const { data, error } = await db().from('audit_log')
    .select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data ?? [];
}
// All audit rows for a single item (its change timeline).
export async function listItemActivity(tenantId: string, itemId: string, limit = 200): Promise<any[]> {
  const { data, error } = await db().from('audit_log')
    .select('actor_name,actor_role,action,summary,details,created_at')
    .eq('tenant_id', tenantId).eq('entity', 'item').eq('entity_id', itemId)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data ?? [];
}
// Resolve a set of app_user ids to display names (for the "created by" line).
export async function userNames(ids: string[]): Promise<Record<string, string>> {
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (!uniq.length) return {};
  const { data, error } = await db().from('app_users').select('id,name').in('id', uniq);
  if (error) throw error;
  const m: Record<string, string> = {};
  for (const r of data ?? []) m[(r as any).id] = (r as any).name;
  return m;
}

// Does another item in this tenant already use this full_code? (excludes exceptId — the item being edited.)
// Item codes are unique per JOB (not per tenant), so a clash check is scoped to the job.
export async function codeExists(jobId: string, fullCode: string, exceptId: string): Promise<boolean> {
  const { data, error } = await db().from('survey_items')
    .select('id').eq('job_id', jobId).eq('full_code', fullCode).neq('id', exceptId).limit(1);
  if (error) throw error;
  return !!(data && data.length);
}

// Admin assigns a mapping start date → job becomes 'pending_mapping' (visible to scanners).
export async function setJobMappingDate(id: string, date: string | null, tenantId: string): Promise<void> {
  const { error } = await db().from('jobs')
    .update({ mapping_start_date: date, status: date ? 'pending_mapping' : 'new' })
    .eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Bulk-create mapping items. Existing codes are left untouched (ignoreDuplicates), so a
// re-save never overwrites items a surveyor may have already edited. Returns the count inserted.
export async function bulkInsertSurveyItems(rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0;
  const { data, error } = await db().from('survey_items')
    .upsert(rows, { onConflict: 'job_id,full_code', ignoreDuplicates: true })
    .select('id');
  if (error) throw error;
  return data?.length ?? 0;
}

export async function listSurveyItems(jobId: string): Promise<SurveyItem[]> {
  const { data, error } = await db()
    .from('survey_items').select('*')
    .eq('job_id', jobId).order('full_code', { ascending: true });
  if (error) throw error;
  return (data ?? []) as SurveyItem[];
}

// ---- finance: pricing rules (admin / invoice_manager only; server-side gated) ----
export interface PricingRuleRow { id: string; tenant_id: string; name: string; customer: string | null; model: string; params: any; active: boolean }

export async function listPricingRules(tenantId: string): Promise<PricingRuleRow[]> {
  const { data, error } = await db().from('pricing_rules').select('*').eq('tenant_id', tenantId).order('name');
  if (error) throw error;
  return (data ?? []) as PricingRuleRow[];
}
export async function getPricingRule(id: string, tenantId: string): Promise<PricingRuleRow | null> {
  const { data, error } = await db().from('pricing_rules').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error;
  return (data ?? null) as PricingRuleRow | null;
}
export async function createPricingRule(tenantId: string, r: { name: string; customer?: string | null; model?: string; params?: any }): Promise<PricingRuleRow> {
  const { data, error } = await db().from('pricing_rules')
    .insert({ tenant_id: tenantId, name: r.name, customer: r.customer ?? null, model: r.model ?? 'axs_flat_v1', params: r.params ?? {} })
    .select().single();
  if (error) throw error;
  return data as PricingRuleRow;
}
export async function updatePricingRule(id: string, tenantId: string, patch: Partial<Pick<PricingRuleRow, 'name' | 'customer' | 'model' | 'params' | 'active'>>): Promise<void> {
  const { error } = await db().from('pricing_rules').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deletePricingRule(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('pricing_rules').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// job -> pricing rule link (finance-only)
export async function getJobRuleId(jobId: string): Promise<string | null> {
  const { data } = await db().from('job_pricing').select('pricing_rule_id').eq('job_id', jobId).maybeSingle();
  return (data as any)?.pricing_rule_id ?? null;
}
export async function setJobRuleId(jobId: string, tenantId: string, ruleId: string | null): Promise<void> {
  const { error } = await db().from('job_pricing')
    .upsert({ job_id: jobId, tenant_id: tenantId, pricing_rule_id: ruleId, updated_at: new Date().toISOString() }, { onConflict: 'job_id' });
  if (error) throw error;
}

// per-item finance flags (variations)
export interface ItemPricingRow { item_id: string; is_variation: boolean; variation_amount_pennies: number | null }
export async function listItemPricing(itemIds: string[]): Promise<ItemPricingRow[]> {
  if (!itemIds.length) return [];
  const { data, error } = await db().from('item_pricing').select('item_id,is_variation,variation_amount_pennies').in('item_id', itemIds);
  if (error) throw error;
  return (data ?? []) as ItemPricingRow[];
}
export async function setItemPricing(itemId: string, tenantId: string, patch: { is_variation?: boolean; variation_amount_pennies?: number | null }): Promise<void> {
  const { error } = await db().from('item_pricing')
    .upsert({ item_id: itemId, tenant_id: tenantId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'item_id' });
  if (error) throw error;
}

// ---- in-app QA test results ----
export async function latestTestResults(tenantId: string, appVersion: string): Promise<Record<string, any>> {
  const { data, error } = await db().from('test_results')
    .select('scenario_code,status,comment,tested_by,created_at')
    .eq('tenant_id', tenantId).eq('app_version', appVersion)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const latest: Record<string, any> = {};
  for (const r of (data ?? []) as any[]) if (!latest[r.scenario_code]) latest[r.scenario_code] = r; // first = newest
  return latest;
}
export async function insertTestResult(tenantId: string, r: { scenario_code: string; app_version: string; status: string; comment: string | null; tested_by: string | null; tested_by_id: string | null }): Promise<void> {
  const { error } = await db().from('test_results').insert({ tenant_id: tenantId, ...r });
  if (error) throw error;
}
export async function listTestVersions(tenantId: string): Promise<{ version: string; count: number; last: string }[]> {
  const { data, error } = await db().from('test_results').select('app_version,scenario_code,created_at').eq('tenant_id', tenantId);
  if (error) throw error;
  const m = new Map<string, { codes: Set<string>; last: string }>();
  for (const r of (data ?? []) as any[]) {
    const v = r.app_version || '';
    const e = m.get(v) ?? { codes: new Set<string>(), last: '' };
    e.codes.add(r.scenario_code);
    if ((r.created_at ?? '') > e.last) e.last = r.created_at ?? '';
    m.set(v, e);
  }
  return Array.from(m.entries())
    .map(([version, e]) => ({ version, count: e.codes.size, last: e.last }))
    .sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

export async function allTestResults(tenantId: string, appVersion: string): Promise<any[]> {
  const { data, error } = await db().from('test_results')
    .select('scenario_code,status,comment,tested_by,created_at')
    .eq('tenant_id', tenantId).eq('app_version', appVersion).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as any[];
}

// All items across the tenant that have a planned install date (for the office calendar).
export async function listScheduledItems(tenantId: string): Promise<any[]> {
  const { data, error } = await db().from('survey_items')
    .select('id,full_code,room_code,item_code,flat,block,floor,item_type,kind,install_status,planned_install_date,team_id,job_id, jobs(client_code,job_code,name)')
    .eq('tenant_id', tenantId).not('planned_install_date', 'is', null).order('planned_install_date');
  if (error) throw error;
  return data ?? [];
}

export async function listTeams(tenantId: string): Promise<FitterTeam[]> {
  const { data, error } = await db().from('fitter_teams').select('*').eq('tenant_id', tenantId);
  if (error) throw error;
  return (data ?? []) as FitterTeam[];
}

// job_id -> set of team_ids that appear on that job's items (for per-team Gantt filtering).
export async function jobTeamIds(tenantId: string): Promise<Map<string, Set<string>>> {
  const { data, error } = await db().from('survey_items').select('job_id,team_id').eq('tenant_id', tenantId).not('team_id', 'is', null);
  if (error) throw error;
  const m = new Map<string, Set<string>>();
  for (const r of (data ?? []) as any[]) { const j = r.job_id, t = r.team_id; if (!j || !t) continue; if (!m.has(j)) m.set(j, new Set()); m.get(j)!.add(t); }
  return m;
}

// How many times each room code has been used across the tenant — drives the
// "most-used first" ordering of the room picker on the new-item form.
export async function roomCodeCounts(tenantId: string): Promise<Record<string, number>> {
  const { data, error } = await db().from('survey_items').select('room_code').eq('tenant_id', tenantId);
  if (error) throw error;
  const out: Record<string, number> = {};
  for (const r of (data ?? []) as any[]) {
    const c = String(r.room_code ?? '').trim().toUpperCase();
    if (c) out[c] = (out[c] ?? 0) + 1;
  }
  return out;
}

// ---- user management (office Stage 3) ----
export interface AppUserRow {
  id: string; tenant_id: string; auth_user_id: string | null;
  name: string; email: string; role: string; active: boolean; team_id: string | null; client_code: string | null;
}

export async function listAppUsers(tenantId: string): Promise<AppUserRow[]> {
  const { data, error } = await db().from('app_users')
    .select('id,tenant_id,auth_user_id,name,email,role,active,team_id,client_code').eq('tenant_id', tenantId).order('name');
  if (error) throw error;
  return (data ?? []) as AppUserRow[];
}

// Interface language per user ('en' | 'pl' | null = default English). Read separately and
// fault-tolerantly: if the column doesn't exist yet (migration 0060 not run) everyone is simply
// English — the core user queries never depend on it, so login can't break.
export const USER_LANGUAGES = ['en', 'pl'] as const;
export async function getUserLanguage(appUserId: string): Promise<string | null> {
  try {
    const { data, error } = await db().from('app_users').select('language').eq('id', appUserId).maybeSingle();
    if (error) return null;
    return (data as any)?.language ?? null;
  } catch { return null; }
}
// Which businesses each user sees on the home page (null = the role's default). Empty before migration 0093.
export async function getUserBusinessesMap(tenantId: string): Promise<Record<string, string[] | null>> {
  try {
    const { data, error } = await db().from('app_users').select('id,businesses').eq('tenant_id', tenantId);
    if (error) return {};
    return Object.fromEntries((data ?? []).map((r: any) => [r.id, Array.isArray(r.businesses) ? r.businesses : null]));
  } catch { return {}; }
}
export async function getUserBusinesses(id: string): Promise<string[] | null> {
  try {
    const { data, error } = await db().from('app_users').select('businesses').eq('id', id).maybeSingle();
    if (error || !data) return null;
    return Array.isArray((data as any).businesses) ? (data as any).businesses : null;
  } catch { return null; }
}
export async function setUserBusinesses(id: string, tenantId: string, businesses: string[] | null): Promise<void> {
  const { error } = await db().from('app_users').update({ businesses }).eq('id', id).eq('tenant_id', tenantId);
  if (error) { if (/businesses/.test(error.message)) throw new Error('Business access needs migration 0093.'); throw error; }
}
export async function getUserLanguages(tenantId: string): Promise<Record<string, string | null>> {
  try {
    const { data, error } = await db().from('app_users').select('id,language').eq('tenant_id', tenantId);
    if (error) return {};
    return Object.fromEntries((data ?? []).map((r: any) => [r.id, r.language ?? null]));
  } catch { return {}; }
}
export async function setUserLanguage(id: string, tenantId: string, language: string | null): Promise<void> {
  const { error } = await db().from('app_users').update({ language }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw new Error(/language/i.test(error.message) ? 'The language setting needs database migration 0060_user_language.sql to be run first.' : error.message);
}

export async function getAppUser(id: string): Promise<AppUserRow | null> {
  const { data, error } = await db().from('app_users')
    .select('id,tenant_id,auth_user_id,name,email,role,active,team_id,client_code').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as AppUserRow | null;
}

export async function updateAppUser(id: string, patch: Partial<Pick<AppUserRow, 'name' | 'email' | 'role' | 'active' | 'team_id' | 'client_code'>>, tenantId: string): Promise<void> {
  const { error } = await db().from('app_users').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Set an item's team from the Monday pull WITHOUT re-flagging it for re-sync (we just read
// this value from Monday, so it doesn't need pushing back). Two steps: set the team (which the
// flag_resync trigger marks dirty), then clear the flag (a no-op update that the trigger ignores).
export async function setItemTeamFromMonday(id: string, teamId: string | null, tenantId: string): Promise<void> {
  const a = await db().from('survey_items').update({ team_id: teamId }).eq('id', id).eq('tenant_id', tenantId);
  if (a.error) throw a.error;
  const b = await db().from('survey_items').update({ needs_resync: false }).eq('id', id).eq('tenant_id', tenantId);
  if (b.error) throw b.error;
}

// Apply a patch read FROM Monday (team, planned date, …) without leaving the item
// flagged for re-sync: set the fields, then clear the flag the trigger just raised.
export async function applyMondayPull(id: string, patch: Record<string, unknown>, tenantId: string): Promise<void> {
  const a = await db().from('survey_items').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (a.error) throw a.error;
  const b = await db().from('survey_items').update({ needs_resync: false }).eq('id', id).eq('tenant_id', tenantId);
  if (b.error) throw b.error;
}

// ---- team management (office Stage 2) ----
export async function createTeam(tenantId: string, name: string, ratePennies: number): Promise<FitterTeam> {
  const { data, error } = await db().from('fitter_teams')
    .insert({ tenant_id: tenantId, name, default_rate_pennies: ratePennies })
    .select().single();
  if (error) throw error;
  return data as FitterTeam;
}

export async function updateTeam(id: string, patch: { name?: string; default_rate_pennies?: number; door_rate_pennies?: number; active?: boolean }): Promise<void> {
  const { error } = await db().from('fitter_teams').update(patch).eq('id', id);
  if (error) throw error;
}

// How many survey items currently reference this team (used to block deletes that would orphan items).
export async function countItemsUsingTeam(teamId: string): Promise<number> {
  const { count, error } = await db().from('survey_items')
    .select('id', { count: 'exact', head: true }).eq('team_id', teamId);
  if (error) throw error;
  return count ?? 0;
}

export async function deleteTeam(id: string): Promise<void> {
  const { error } = await db().from('fitter_teams').delete().eq('id', id);
  if (error) throw error;
}

export async function markItemSynced(id: string, mondayItemId: string): Promise<void> {
  const { error } = await db()
    .from('survey_items')
    .update({ monday_item_id: mondayItemId, stage: 'synced', needs_resync: false })
    .eq('id', id);
  if (error) throw error;
}

// Remember which style's drawing was last uploaded to Monday for this item. Uses its own update so
// the "needs re-sync" trigger (which watches spec fields) is not tripped by it.
export async function markStyleSketchPushed(id: string, styleKey: string): Promise<void> {
  const { error } = await db().from('survey_items').update({ style_sketch_pushed: styleKey }).eq('id', id);
  if (error) throw error;
}

export async function markItemInstalled(id: string, status: string, date: string): Promise<void> {
  const { error } = await db()
    .from('survey_items')
    .update({ install_status: status, actual_install_date: date })
    .eq('id', id);
  if (error) throw error;
}

// ---- snags ----
export async function listSnagsForItem(itemId: string): Promise<Snag[]> {
  const { data, error } = await db().from('snags').select('*').eq('item_id', itemId).order('created_at');
  if (error) throw error;
  return (data ?? []) as Snag[];
}

// No natural key on snags, so match on (item_id, description) for re-run safety.
export async function upsertSnag(snag: Partial<Snag>): Promise<Snag> {
  const found = await db().from('snags').select('id')
    .eq('item_id', snag.item_id!).eq('description', snag.description!).maybeSingle();
  if (found.data) {
    const { data, error } = await db().from('snags').update(snag).eq('id', found.data.id).select().single();
    if (error) throw error;
    return data as Snag;
  }
  const { data, error } = await db().from('snags').insert(snag).select().single();
  if (error) throw error;
  return data as Snag;
}

export async function markSnagSynced(id: string, subitemId: string): Promise<void> {
  const { error } = await db().from('snags').update({ monday_subitem_id: subitemId }).eq('id', id);
  if (error) throw error;
}

// ---- photo storage (Supabase Storage) ----
export const PHOTO_BUCKET = 'photos';

export async function ensurePhotoBucket(): Promise<void> {
  const { data } = await db().storage.getBucket(PHOTO_BUCKET);
  if (data) return;
  const { error } = await db().storage.createBucket(PHOTO_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw error;
}

export async function uploadPhoto(path: string, bytes: Uint8Array, contentType = 'image/png'): Promise<void> {
  const { error } = await db().storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
}

export async function downloadPhoto(path: string): Promise<Uint8Array> {
  const { data, error } = await db().storage.from(PHOTO_BUCKET).download(path);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}

// ---- plans (plan view with item pins) ----
export const PLAN_BUCKET = 'plans';
export interface JobPlan { id: string; tenant_id: string; job_id: string; name: string; storage_path: string; sort: number; }

export async function ensurePlanBucket(): Promise<void> {
  const { data } = await db().storage.getBucket(PLAN_BUCKET);
  if (data) return;
  const { error } = await db().storage.createBucket(PLAN_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw error;
}

export async function uploadPlan(path: string, bytes: Uint8Array, contentType = 'image/png'): Promise<void> {
  const { error } = await db().storage.from(PLAN_BUCKET).upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
}

export async function signedPlanUrl(path: string, seconds = 3600): Promise<string | null> {
  const { data, error } = await db().storage.from(PLAN_BUCKET).createSignedUrl(path, seconds);
  if (error) return null;
  return data?.signedUrl ?? null;
}

export async function downloadPlan(path: string): Promise<Uint8Array> {
  const { data, error } = await db().storage.from(PLAN_BUCKET).download(path);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}

export async function listJobPlans(jobId: string): Promise<JobPlan[]> {
  const { data, error } = await db().from('job_plans')
    .select('id,tenant_id,job_id,name,storage_path,sort').eq('job_id', jobId).order('sort').order('created_at');
  if (error) throw error;
  return (data ?? []) as JobPlan[];
}

export async function createJobPlan(tenantId: string, jobId: string, name: string, storagePath: string, sort = 0): Promise<JobPlan> {
  const { data, error } = await db().from('job_plans')
    .insert({ tenant_id: tenantId, job_id: jobId, name, storage_path: storagePath, sort }).select().single();
  if (error) throw error;
  return data as JobPlan;
}

export async function deleteJobPlan(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('job_plans').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// ---- job file attachments (drawings / PDFs / zips) ----
export const JOBFILE_BUCKET = 'jobfiles';
export interface JobFile { id: string; tenant_id: string; job_id: string; name: string; storage_path: string; content_type: string | null; size_bytes: number | null; created_at: string; }

export async function ensureJobFileBucket(): Promise<void> {
  const { data } = await db().storage.getBucket(JOBFILE_BUCKET);
  if (data) return;
  const { error } = await db().storage.createBucket(JOBFILE_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw error;
}
export async function uploadJobFile(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const { error } = await db().storage.from(JOBFILE_BUCKET).upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
}
export async function signedJobFileUrl(path: string, seconds = 3600): Promise<string | null> {
  const { data, error } = await db().storage.from(JOBFILE_BUCKET).createSignedUrl(path, seconds);
  if (error) return null;
  return data?.signedUrl ?? null;
}
export async function insertJobFile(row: Omit<JobFile, 'id' | 'created_at'>): Promise<JobFile> {
  const { data, error } = await db().from('job_files').insert(row).select().single();
  if (error) throw error;
  return data as JobFile;
}
export async function listJobFiles(jobId: string): Promise<JobFile[]> {
  const { data, error } = await db().from('job_files').select('*').eq('job_id', jobId).order('created_at');
  if (error) throw error;
  return (data ?? []) as JobFile[];
}
export async function getJobFile(id: string): Promise<JobFile | null> {
  const { data, error } = await db().from('job_files').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as JobFile | null;
}
export async function downloadJobFile(path: string): Promise<Uint8Array> {
  const { data, error } = await db().storage.from(JOBFILE_BUCKET).download(path);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}
export async function deleteJobFile(id: string, tenantId: string): Promise<void> {
  const f = await getJobFile(id);
  if (f) { try { await db().storage.from(JOBFILE_BUCKET).remove([f.storage_path]); } catch { /* best effort */ } }
  const { error } = await db().from('job_files').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Items pinned on a job's plans (for the viewer).
export async function listPinnedItems(jobId: string): Promise<any[]> {
  const { data, error } = await db().from('survey_items')
    .select('id,full_code,room_code,item_code,kind,install_status,plan_id,plan_x,plan_y').eq('job_id', jobId).order('full_code');
  if (error) throw error;
  return data ?? [];
}

export async function setItemPin(id: string, planId: string | null, x: number | null, y: number | null, tenantId: string): Promise<void> {
  const { error } = await db().from('survey_items')
    .update({ plan_id: planId, plan_x: x, plan_y: y }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Tenant setting: allow an item to be pinned on more than one plan.
export async function getPinsMultiPlan(tenantId: string): Promise<boolean> {
  const { data } = await db().from('tenants').select('pins_multi_plan').eq('id', tenantId).maybeSingle();
  return !!(data as any)?.pins_multi_plan;
}
export async function setPinsMultiPlan(tenantId: string, value: boolean): Promise<void> {
  const { error } = await db().from('tenants').update({ pins_multi_plan: value }).eq('id', tenantId);
  if (error) throw error;
}


// Global key/value app config (e.g. the demo leads destination email). Not tenant-scoped.
// Settings are split in two tables:
//   app_config    — readable WITHOUT signing in (the phone's demo reads it). Only the keys listed in
//                   PUBLIC_CONFIG_KEYS belong there.
//   server_config — everything else; no access for the phone/browser keys at all (migration 0066).
// Until 0066 has run (table missing) — and for any key it has not moved — we fall back to app_config,
// so the server works the same before and after the migration, in either order.
export const PUBLIC_CONFIG_KEYS = new Set(['demo_leads_email']);
const tableMissing = (e: any) => e?.code === '42P01' || e?.code === 'PGRST205' || /does not exist|schema cache/i.test(String(e?.message ?? ''));

async function readConfig(table: string, key: string): Promise<{ value: string | null; found: boolean; missing: boolean }> {
  const { data, error } = await db().from(table).select('value').eq('key', key).limit(1);
  if (error) { if (tableMissing(error)) return { value: null, found: false, missing: true }; throw error; }
  const row = (data ?? [])[0] as { value: string | null } | undefined;
  return { value: row?.value ?? null, found: !!row, missing: false };
}
export async function getConfig(key: string): Promise<string | null> {
  if (!PUBLIC_CONFIG_KEYS.has(key)) {
    const s = await readConfig('server_config', key);
    if (s.found) return s.value;
  }
  const legacy = await readConfig('app_config', key);
  return legacy.missing ? null : legacy.value;
}
export async function setConfig(key: string, value: string): Promise<void> {
  const row = { key, value, updated_at: new Date().toISOString() };
  if (!PUBLIC_CONFIG_KEYS.has(key)) {
    const { error } = await db().from('server_config').upsert(row, { onConflict: 'key' });
    if (!error) return;
    if (!tableMissing(error)) throw error;       // 0066 not run yet → keep using app_config below
  }
  const { error } = await db().from('app_config').upsert(row, { onConflict: 'key' });
  if (error) throw error;
}


// Demo leads (global, not tenant-scoped) — read via service-role for the Sales > Leads tab.
export async function listDemoLeads(limit = 500): Promise<any[]> {
  const { data, error } = await db().from('demo_leads').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data ?? [];
}
// Customer-role users for the CRM > Customers tab.
export async function listCustomers(tenantId: string): Promise<any[]> {
  const { data, error } = await db().from('app_users').select('id,name,email,client_code,active,created_at').eq('tenant_id', tenantId).eq('role', 'customer').order('name');
  if (error) throw error;
  return data ?? [];
}


// ---- Usage billing (vendor) ----
export async function listTenants(): Promise<any[]> {
  const { data, error } = await db().from('tenants').select('id,name,slug,item_rate_pennies').order('name');
  if (error) throw error;
  return data ?? [];
}
export async function getTenant(id: string): Promise<any | null> {
  const { data, error } = await db().from('tenants').select('id,name,slug,item_rate_pennies').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ?? null;
}
export async function setTenantRate(id: string, pennies: number): Promise<void> {
  const { error } = await db().from('tenants').update({ item_rate_pennies: pennies }).eq('id', id);
  if (error) throw error;
}
export async function countItemsCreated(tenantId: string, fromISO: string, toISO: string): Promise<number> {
  const { count, error } = await db().from('survey_items').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).gte('created_at', fromISO).lt('created_at', toISO);
  if (error) throw error;
  return count ?? 0;
}


// ---- Excel import staging (Operations ▸ Mapping ▸ Import from Excel) ----
// One draft grid per job, held server-side so it survives and is visible to the whole team
// until the user commits it to the Items table.
export async function getImportDraft(tenantId: string, jobId: string): Promise<{ rows: any[]; filename: string | null; updated_at: string | null } | null> {
  const { data, error } = await db().from('import_drafts')
    .select('rows,filename,updated_at').eq('tenant_id', tenantId).eq('job_id', jobId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { rows: Array.isArray((data as any).rows) ? (data as any).rows : [], filename: (data as any).filename ?? null, updated_at: (data as any).updated_at ?? null };
}
export async function saveImportDraft(tenantId: string, jobId: string, rows: any[], filename: string | null, userId: string | null): Promise<void> {
  const { error } = await db().from('import_drafts')
    .upsert({ tenant_id: tenantId, job_id: jobId, rows, filename, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,job_id' });
  if (error) throw error;
}
export async function deleteImportDraft(tenantId: string, jobId: string): Promise<void> {
  const { error } = await db().from('import_drafts').delete().eq('tenant_id', tenantId).eq('job_id', jobId);
  if (error) throw error;
}
// All item codes already in a job — used by the Excel importer to flag/skip duplicates.
export async function listItemCodesForJob(tenantId: string, jobId: string): Promise<string[]> {
  const { data, error } = await db().from('survey_items')
    .select('full_code').eq('tenant_id', tenantId).eq('job_id', jobId);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.full_code).filter(Boolean);
}
// Remove items that were created from an Excel import for this job. Items already synced to
// Monday are kept (so we never orphan a synced board row); returns how many were deleted/skipped.
export async function deleteImportedItems(tenantId: string, jobId: string): Promise<{ deleted: number; skippedSynced: number }> {
  const { data: synced, error: e1 } = await db().from('survey_items')
    .select('id').eq('tenant_id', tenantId).eq('job_id', jobId).eq('from_import', true).not('monday_item_id', 'is', null);
  if (e1) throw e1;
  const { data, error } = await db().from('survey_items').delete()
    .eq('tenant_id', tenantId).eq('job_id', jobId).eq('from_import', true).is('monday_item_id', null).select('id');
  if (error) throw error;
  return { deleted: data?.length ?? 0, skippedSynced: synced?.length ?? 0 };
}

// ============================================================
//  Client invoicing (finance-only; admin / invoice_manager, server-gated + RLS)
// ============================================================

export interface InvoiceRow {
  id: string; tenant_id: string; job_id: string; number: string;
  status: 'draft' | 'sent' | 'paid' | 'void';
  snapshot: any; customer: string | null; bill_to: string | null;
  subtotal_pennies: number; vat_rate: number; vat_pennies: number; total_pennies: number;
  issue_date: string; due_date: string | null; notes: string | null;
  paid_at: string | null; paid_ref: string | null; created_by: string | null; created_at: string;
}

// Price a job into the customer breakdown, resolving its assigned rule. Shared by the
// budget view, the price PDF and invoicing so they always agree. Returns null when the job
// has no rule (or a rule with no sale params) — i.e. nothing to price yet.
export async function computeJobBreakdown(
  jobId: string, tenantId: string, includeOmit: boolean,
): Promise<{ rule: PricingRuleRow; breakdown: JobBreak } | null> {
  const ruleId = await getJobRuleId(jobId);
  const rule = ruleId ? await getPricingRule(ruleId, tenantId) : null;
  if (!rule || !(rule.params as any)?.sale) return null;
  let items = await listSurveyItems(jobId);
  if (!includeOmit) items = items.filter((it: any) => it.install_status !== 'omit');
  const ipMap = new Map((await listItemPricing(items.map((i) => i.id))).map((r) => [r.item_id, r]));
  const priceItems: PriceItem[] = items.map((it: any) => {
    const f = ipMap.get(it.id);
    return {
      id: it.id, full_code: it.full_code, kind: it.kind,
      category: classifyCategory({ item_type: it.item_type, item_code: it.item_code }),
      width_mm: it.width_mm, height_mm: it.height_mm, flat: it.flat,
      is_variation: !!f?.is_variation, variation_amount: f?.variation_amount_pennies ?? 0,
    };
  });
  return { rule, breakdown: priceJob(priceItems, rule as any) };
}

export async function listInvoices(tenantId: string, filter?: { status?: string; jobId?: string }): Promise<InvoiceRow[]> {
  let q = db().from('invoices').select('*').eq('tenant_id', tenantId);
  if (filter?.status) q = q.eq('status', filter.status);
  if (filter?.jobId) q = q.eq('job_id', filter.jobId);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as InvoiceRow[];
}

export async function getInvoice(id: string, tenantId: string): Promise<InvoiceRow | null> {
  const { data, error } = await db().from('invoices').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error;
  return (data ?? null) as InvoiceRow | null;
}

// Next sequential invoice number for a tenant: INV-0001, INV-0002, … derived from the
// highest existing number so gaps from deleted drafts don't repeat a live number.
export async function nextInvoiceNumber(tenantId: string): Promise<string> {
  const { data, error } = await db().from('invoices').select('number').eq('tenant_id', tenantId);
  if (error) throw error;
  let max = 0;
  for (const r of (data ?? []) as any[]) {
    const m = /(\d+)\s*$/.exec(String(r.number ?? ''));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return 'INV-' + String(max + 1).padStart(4, '0');
}

export async function createInvoice(tenantId: string, row: {
  job_id: string; number: string; snapshot: any; customer: string | null; bill_to: string | null;
  subtotal_pennies: number; vat_rate: number; vat_pennies: number; total_pennies: number;
  issue_date: string; due_date: string | null; notes: string | null; created_by: string | null;
}): Promise<InvoiceRow> {
  const { data, error } = await db().from('invoices')
    .insert({ tenant_id: tenantId, status: 'draft', ...row }).select().single();
  if (error) throw error;
  return data as InvoiceRow;
}

// Editable fields on an invoice (only ever on drafts, enforced by the server).
export async function updateInvoice(id: string, tenantId: string, patch: Partial<Pick<InvoiceRow,
  'bill_to' | 'notes' | 'due_date' | 'vat_rate' | 'vat_pennies' | 'total_pennies' | 'customer'>>): Promise<void> {
  const { error } = await db().from('invoices').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

export async function setInvoiceStatus(id: string, tenantId: string, status: 'draft' | 'sent' | 'paid' | 'void',
  extra?: { paid_at?: string | null; paid_ref?: string | null }): Promise<void> {
  const patch: Record<string, unknown> = { status };
  if (status === 'paid') { patch.paid_at = extra?.paid_at ?? new Date().toISOString(); if (extra?.paid_ref !== undefined) patch.paid_ref = extra.paid_ref; }
  else { patch.paid_at = null; patch.paid_ref = null; }
  const { error } = await db().from('invoices').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

export async function deleteInvoice(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('invoices').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// ============================================================
//  Install sign-off / QA (operational; admin / office write, tenant read)
// ============================================================

export interface QaSignoffRow {
  id: string; tenant_id: string; job_id: string; flat: string;
  result: 'pass' | 'fail'; checklist: any; notes: string | null;
  signed_by: string | null; signed_by_id: string | null; signed_at: string;
  created_at: string; updated_at: string;
}

// Per-tenant checklist template (falls back to the shared default). Stored in the global
// app_config table under a tenant-namespaced key so no extra table is needed.
const qaTemplateKey = (tenantId: string) => `qa_checklist:${tenantId}`;
export async function getQaChecklistTemplate(tenantId: string): Promise<QAChecklistItem[]> {
  const raw = await getConfig(qaTemplateKey(tenantId));
  if (!raw) return QA_CHECKLIST_DEFAULT;
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.every((x) => x && x.key && x.label)) return arr as QAChecklistItem[];
  } catch { /* fall through to default */ }
  return QA_CHECKLIST_DEFAULT;
}
export async function setQaChecklistTemplate(tenantId: string, list: QAChecklistItem[]): Promise<void> {
  await setConfig(qaTemplateKey(tenantId), JSON.stringify(list));
}

export async function listSignoffs(jobId: string): Promise<QaSignoffRow[]> {
  const { data, error } = await db().from('qa_signoffs').select('*').eq('job_id', jobId);
  if (error) throw error;
  return (data ?? []) as QaSignoffRow[];
}
export async function getSignoff(jobId: string, flat: string): Promise<QaSignoffRow | null> {
  const { data, error } = await db().from('qa_signoffs').select('*').eq('job_id', jobId).eq('flat', flat).maybeSingle();
  if (error) throw error;
  return (data ?? null) as QaSignoffRow | null;
}
export async function upsertSignoff(tenantId: string, jobId: string, flat: string, s: {
  result: 'pass' | 'fail'; checklist: any; notes: string | null; signed_by: string | null; signed_by_id: string | null;
}): Promise<QaSignoffRow> {
  const { data, error } = await db().from('qa_signoffs')
    .upsert({ tenant_id: tenantId, job_id: jobId, flat, result: s.result, checklist: s.checklist, notes: s.notes,
      signed_by: s.signed_by, signed_by_id: s.signed_by_id, signed_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      { onConflict: 'job_id,flat' })
    .select().single();
  if (error) throw error;
  return data as QaSignoffRow;
}
export async function deleteSignoff(jobId: string, flat: string, tenantId: string): Promise<void> {
  const { error } = await db().from('qa_signoffs').delete().eq('job_id', jobId).eq('flat', flat).eq('tenant_id', tenantId);
  if (error) throw error;
}

// After-install photos for every item in a given flat of a job (for the QA view + certificate).
export async function listFlatAfterPhotos(jobId: string, flat: string): Promise<{ storage_path: string; full_code: string | null }[]> {
  const { data: items, error: e1 } = await db().from('survey_items')
    .select('id,full_code').eq('job_id', jobId).eq('flat', flat);
  if (e1) throw e1;
  const ids = (items ?? []).map((i: any) => i.id);
  if (!ids.length) return [];
  const codeById = new Map((items ?? []).map((i: any) => [i.id, i.full_code]));
  const { data: photos, error: e2 } = await db().from('item_photos')
    .select('item_id,storage_path,kind').in('item_id', ids).eq('kind', 'after');
  if (e2) throw e2;
  return (photos ?? []).map((p: any) => ({ storage_path: p.storage_path, full_code: codeById.get(p.item_id) ?? null }));
}

// ============================================================
//  Customer master ("customer cards") + contractual requirements
//  (admin-managed; new jobs must reference an existing customer by code)
// ============================================================

export interface CustomerContact { role?: string; name?: string; email?: string; phone?: string }
export interface CustomerCard {
  id: string; tenant_id: string; code: string; name: string; active: boolean;
  contacts: CustomerContact[]; created_at: string; updated_at: string;
}
export interface RequirementType { id: string; tenant_id: string; name: string; active: boolean; sort: number }

export async function listCustomerCards(tenantId: string): Promise<CustomerCard[]> {
  const { data, error } = await db().from('customers').select('*').eq('tenant_id', tenantId).order('code');
  if (error) throw error;
  return (data ?? []).map((c: any) => ({ ...c, contacts: Array.isArray(c.contacts) ? c.contacts : [] })) as CustomerCard[];
}
export async function getCustomerCard(id: string, tenantId: string): Promise<CustomerCard | null> {
  const { data, error } = await db().from('customers').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { ...(data as any), contacts: Array.isArray((data as any).contacts) ? (data as any).contacts : [] } as CustomerCard;
}
export async function getCustomerByCode(tenantId: string, code: string): Promise<CustomerCard | null> {
  const { data, error } = await db().from('customers').select('*').eq('tenant_id', tenantId).eq('code', code).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { ...(data as any), contacts: Array.isArray((data as any).contacts) ? (data as any).contacts : [] } as CustomerCard;
}
export async function createCustomerCard(tenantId: string, c: { code: string; name: string; contacts?: CustomerContact[] }): Promise<CustomerCard> {
  const { data, error } = await db().from('customers')
    .insert({ tenant_id: tenantId, code: c.code, name: c.name, contacts: c.contacts ?? [] }).select().single();
  if (error) throw error;
  return data as CustomerCard;
}
export async function updateCustomerCard(id: string, tenantId: string, patch: Partial<Pick<CustomerCard, 'code' | 'name' | 'active' | 'contacts'>>): Promise<void> {
  const { error } = await db().from('customers').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deleteCustomerCard(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('customers').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
// How many jobs currently use a given client code (blocks deleting a customer still in use).
export async function countJobsForClientCode(tenantId: string, code: string): Promise<number> {
  const { count, error } = await db().from('jobs').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('client_code', code);
  if (error) throw error;
  return count ?? 0;
}

// ---- requirement types (master list) ----
export async function listRequirementTypes(tenantId: string, includeInactive = false): Promise<RequirementType[]> {
  let q = db().from('requirement_types').select('*').eq('tenant_id', tenantId);
  if (!includeInactive) q = q.eq('active', true);
  const { data, error } = await q.order('sort').order('name');
  if (error) throw error;
  return (data ?? []) as RequirementType[];
}
export async function createRequirementType(tenantId: string, name: string, sort = 0): Promise<RequirementType> {
  const { data, error } = await db().from('requirement_types').insert({ tenant_id: tenantId, name, sort }).select().single();
  if (error) throw error;
  return data as RequirementType;
}
export async function updateRequirementType(id: string, tenantId: string, patch: Partial<Pick<RequirementType, 'name' | 'active' | 'sort'>>): Promise<void> {
  const { error } = await db().from('requirement_types').update(patch).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deleteRequirementType(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('requirement_types').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// ---- per-customer ticked requirements ----
export async function listCustomerRequirementIds(customerId: string): Promise<string[]> {
  const { data, error } = await db().from('customer_requirements').select('requirement_type_id').eq('customer_id', customerId);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.requirement_type_id);
}
// Replace a customer's ticked requirements with the given set (admin edit saves the whole list).
export async function setCustomerRequirements(tenantId: string, customerId: string, requirementIds: string[]): Promise<void> {
  const del = await db().from('customer_requirements').delete().eq('customer_id', customerId);
  if (del.error) throw del.error;
  if (requirementIds.length) {
    const rows = requirementIds.map((rid) => ({ tenant_id: tenantId, customer_id: customerId, requirement_type_id: rid }));
    const ins = await db().from('customer_requirements').insert(rows);
    if (ins.error) throw ins.error;
  }
}
// The requirement NAMES ticked for the customer that owns a given client code (for item card + PO).
export async function requirementNamesForClientCode(tenantId: string, code: string): Promise<string[]> {
  const cust = await getCustomerByCode(tenantId, code);
  if (!cust) return [];
  const ids = await listCustomerRequirementIds(cust.id);
  if (!ids.length) return [];
  const { data, error } = await db().from('requirement_types').select('name,sort').in('id', ids).order('sort').order('name');
  if (error) throw error;
  return (data ?? []).map((r: any) => r.name);
}

// ============================================================
//  Cost Centre register (admin-managed; tags every purchase / PO request)
// ============================================================

export interface CostCentre {
  id: string; tenant_id: string; code: string; label: string | null;
  type: 'framework' | 'enquiry' | 'general'; source: 'manual' | 'eq_import';
  eq_item_id: string | null; active: boolean; sort: number; created_at: string; updated_at: string;
}

export async function listCostCentres(tenantId: string, includeInactive = true): Promise<CostCentre[]> {
  let q = db().from('cost_centres').select('*').eq('tenant_id', tenantId);
  if (!includeInactive) q = q.eq('active', true);
  const { data, error } = await q.order('type').order('sort').order('code');
  if (error) throw error;
  return (data ?? []) as CostCentre[];
}
export async function getCostCentre(id: string, tenantId: string): Promise<CostCentre | null> {
  const { data, error } = await db().from('cost_centres').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error;
  return (data ?? null) as CostCentre | null;
}
export async function createCostCentre(tenantId: string, c: { code: string; label?: string | null; type?: string; sort?: number }): Promise<CostCentre> {
  const { data, error } = await db().from('cost_centres')
    .insert({ tenant_id: tenantId, code: c.code, label: c.label ?? null, type: c.type ?? 'general', source: 'manual', sort: c.sort ?? 0 })
    .select().single();
  if (error) throw error;
  return data as CostCentre;
}
export async function updateCostCentre(id: string, tenantId: string, patch: Partial<Pick<CostCentre, 'code' | 'label' | 'type' | 'active' | 'sort'>>): Promise<void> {
  const { error } = await db().from('cost_centres').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deleteCostCentre(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('cost_centres').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Parse an Enquiries-board item name into a cost centre.
//   "EQ - L2025 17525 - 70 Trafalgar Street, Brighton, BN1 4EB" -> { code:"L2025 17525", label:"70 Trafalgar Street, …" }
//   "EQ24 728 - Redwood Place, …"                               -> { code:"EQ24 728", label:"Redwood Place, …" }
export function parseEnquiryCostCentre(name: string): { code: string; label: string } | null {
  const raw = String(name ?? '').trim();
  if (!raw) return null;
  // Preferred: "EQ - <code> - <description>" where code is an L-number (L2025 17525) or similar.
  let m = /^EQ\b[^-]*-\s*([A-Za-z]?\d{3,4}\s*\d{2,6})\s*-\s*(.+)$/.exec(raw);
  if (m) return { code: m[1].replace(/\s+/g, ' ').trim(), label: m[2].trim() };
  // Fallback: "EQ24 728 - description" (older) -> code is the leading token(s) before the first " - ".
  m = /^(EQ\S*\s*\d+)\s*-\s*(.+)$/.exec(raw);
  if (m) return { code: m[1].replace(/\s+/g, ' ').trim(), label: m[2].trim() };
  return null;
}

// Upsert a batch of enquiry-derived cost centres (matched by eq_item_id, then code).
export async function upsertEnquiryCostCentres(tenantId: string, rows: { eq_item_id: string; code: string; label: string }[]): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  const existing = await listCostCentres(tenantId, true);
  const byEq = new Map(existing.filter((c) => c.eq_item_id).map((c) => [c.eq_item_id as string, c]));
  const byCode = new Map(existing.map((c) => [c.code, c]));
  for (const r of rows) {
    const hit = byEq.get(r.eq_item_id) || byCode.get(r.code);
    if (hit) {
      // refresh the label/link; don't touch active/type if an admin changed them
      const { error } = await db().from('cost_centres').update({ label: r.label, eq_item_id: r.eq_item_id, source: 'eq_import', updated_at: new Date().toISOString() }).eq('id', hit.id).eq('tenant_id', tenantId);
      if (!error) updated++;
    } else {
      const { error } = await db().from('cost_centres').insert({ tenant_id: tenantId, code: r.code, label: r.label, type: 'enquiry', source: 'eq_import', eq_item_id: r.eq_item_id });
      if (!error) added++;
    }
  }
  return { added, updated };
}

// ============================================================
//  Purchasing: suppliers + PO requests + PO files
// ============================================================

export interface Supplier { id: string; tenant_id: string; name: string; contact: string | null; email: string | null; phone: string | null; active: boolean }
export async function listSuppliers(tenantId: string, includeInactive = true): Promise<Supplier[]> {
  let q = db().from('suppliers').select('*').eq('tenant_id', tenantId);
  if (!includeInactive) q = q.eq('active', true);
  const { data, error } = await q.order('name');
  if (error) throw error;
  return (data ?? []) as Supplier[];
}
export async function createSupplier(tenantId: string, s: { name: string; contact?: string|null; email?: string|null; phone?: string|null }): Promise<Supplier> {
  const { data, error } = await db().from('suppliers').insert({ tenant_id: tenantId, name: s.name, contact: s.contact ?? null, email: s.email ?? null, phone: s.phone ?? null }).select().single();
  if (error) throw error; return data as Supplier;
}
export async function updateSupplier(id: string, tenantId: string, patch: Partial<Pick<Supplier,'name'|'contact'|'email'|'phone'|'active'>>): Promise<void> {
  const { error } = await db().from('suppliers').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deleteSupplier(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('suppliers').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

export interface PoRequestRow { id: string; number: string; title: string; status: string; requestor_name: string|null;
  cost_centre_id: string|null; supplier_id: string|null; new_supplier: string|null; amount_pennies: number; currency: string;
  delivery_date: string|null; delivery_location: string|null; site_contact: string|null; remake: boolean; special_instructions: string|null;
  qty_items: number|null; qty_snags: number|null; approval_required: boolean; approved_by: string|null; approved_at: string|null; po_number: string|null; created_at: string; }

export const PO_APPROVAL_THRESHOLD_PENNIES = 200000; // £2000

export async function listPoRequests(tenantId: string, filter?: { status?: string }): Promise<any[]> {
  let q = db().from('po_requests')
    .select('*, cost_centres(code,label,type), suppliers(name), fitter_teams(name)')
    .eq('tenant_id', tenantId);
  if (filter?.status) q = q.eq('status', filter.status);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}
export async function getPoRequest(id: string, tenantId: string): Promise<any | null> {
  const { data, error } = await db().from('po_requests').select('*, cost_centres(code,label,type), suppliers(name,contact,email,phone), fitter_teams(name)').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error; return data ?? null;
}
export async function nextPoRequestNumber(tenantId: string): Promise<string> {
  const { data, error } = await db().from('po_requests').select('number').eq('tenant_id', tenantId);
  if (error) throw error;
  let max = 0; for (const r of (data ?? []) as any[]) { const m = /(\d+)\s*$/.exec(String(r.number ?? '')); if (m) max = Math.max(max, parseInt(m[1], 10)); }
  return 'POR-' + String(max + 1).padStart(4, '0');
}
export async function createPoRequest(tenantId: string, r: Record<string, any>): Promise<any> {
  const { data, error } = await db().from('po_requests').insert({ tenant_id: tenantId, ...r }).select().single();
  if (error) throw error; return data;
}
export async function updatePoRequest(id: string, tenantId: string, patch: Record<string, any>): Promise<void> {
  const { error } = await db().from('po_requests').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
export async function deletePoRequest(id: string, tenantId: string): Promise<void> {
  const { error } = await db().from('po_requests').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}
// Spend by cost centre (approved-or-beyond requests), for reporting.
export async function poSpendByCostCentre(tenantId: string): Promise<Record<string, number>> {
  const { data, error } = await db().from('po_requests').select('cost_centre_id,amount_pennies,status').eq('tenant_id', tenantId);
  if (error) throw error;
  const out: Record<string, number> = {};
  for (const r of (data ?? []) as any[]) { if (r.status === 'rejected' || r.status === 'cancelled' || r.status === 'in_review') continue; if (!r.cost_centre_id) continue; out[r.cost_centre_id] = (out[r.cost_centre_id] ?? 0) + (r.amount_pennies || 0); }
  return out;
}

// ---- PO request files (pofiles bucket) ----
export const POFILE_BUCKET = 'pofiles';
export async function ensurePoFileBucket(): Promise<void> {
  const { data } = await db().storage.getBucket(POFILE_BUCKET);
  if (data) return;
  const { error } = await db().storage.createBucket(POFILE_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw error;
}
export async function uploadPoFile(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const { error } = await db().storage.from(POFILE_BUCKET).upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
}
export async function signedPoFileUrl(path: string, seconds = 3600): Promise<string | null> {
  const { data, error } = await db().storage.from(POFILE_BUCKET).createSignedUrl(path, seconds);
  if (error) return null; return data?.signedUrl ?? null;
}
export async function insertPoFile(row: { tenant_id: string; po_request_id: string; kind: string; name: string; storage_path: string; content_type: string|null; size_bytes: number|null }): Promise<void> {
  const { error } = await db().from('po_request_files').insert(row);
  if (error) throw error;
}
export async function listPoFiles(poRequestId: string): Promise<any[]> {
  const { data, error } = await db().from('po_request_files').select('*').eq('po_request_id', poRequestId).order('created_at');
  if (error) throw error; return data ?? [];
}
export async function getPoFile(id: string): Promise<any | null> {
  const { data, error } = await db().from('po_request_files').select('*').eq('id', id).maybeSingle();
  if (error) throw error; return data ?? null;
}
export async function deletePoFile(id: string, tenantId: string): Promise<void> {
  const f = await getPoFile(id);
  if (f) { try { await db().storage.from(POFILE_BUCKET).remove([f.storage_path]); } catch { /* best effort */ } }
  const { error } = await db().from('po_request_files').delete().eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

// Upsert suppliers imported from monday (matched by name; refreshes contact/email/phone).
export async function upsertSuppliersFromImport(tenantId: string, rows: { name: string; contact: string|null; email: string|null; phone: string|null }[]): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  const existing = await listSuppliers(tenantId, true);
  const byName = new Map(existing.map((s) => [s.name.trim().toLowerCase(), s]));
  for (const r of rows) {
    const key = r.name.trim().toLowerCase();
    if (!key) continue;
    const hit = byName.get(key);
    if (hit) {
      const { error } = await db().from('suppliers').update({ contact: r.contact, email: r.email, phone: r.phone, updated_at: new Date().toISOString() }).eq('id', hit.id).eq('tenant_id', tenantId);
      if (!error) updated++;
    } else {
      const { error } = await db().from('suppliers').insert({ tenant_id: tenantId, name: r.name.trim(), contact: r.contact, email: r.email, phone: r.phone });
      if (!error) added++;
    }
  }
  return { added, updated };
}

// Emails of active purchasing managers (admins) — the shared approver pool.
export async function listApproverEmails(tenantId: string): Promise<string[]> {
  const { data, error } = await db().from('app_users').select('email,role,active').eq('tenant_id', tenantId).eq('role', 'admin').eq('active', true);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.email).filter(Boolean);
}
export async function getAppUserEmail(id: string): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await db().from('app_users').select('email').eq('id', id).maybeSingle();
  if (error) return null;
  return (data as any)?.email ?? null;
}
