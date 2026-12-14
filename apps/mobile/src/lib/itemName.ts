// How an item is named for people on site — the same wording the purchase-order PDF uses
// (apps/api/src/poPdf.ts): "Flat 12 Bathroom" when a flat is set, else the item code (W1 / D1).
// Pure (no React Native imports) so it is unit-testable.
import { roomName } from './rooms';

export interface NamedItem {
  flat?: string | null; room_code?: string | null; item_code?: string | null;
  block?: string | null; elevation?: string | null; floor?: string | null;
}

const clean = (v: unknown) => String(v ?? '').trim();
const room = (code: unknown) => { const c = clean(code); return c ? roomName(c.toUpperCase()) : ''; };

/** "Flat 12 Bathroom", or the item code when the item has no flat. */
export function poShortName(it: NamedItem): string {
  const flat = clean(it.flat);
  if (flat) { const rn = room(it.room_code); return ('Flat ' + flat + (rn ? ' ' + rn : '')).trim(); }
  return clean(it.item_code);
}

/** The PO card's location line: "B4 · E1 · Flat 26B · Fl 2 · Bathroom · W2". */
export function poLocationLine(it: NamedItem): string {
  const flat = clean(it.flat), floor = clean(it.floor);
  return [clean(it.block), clean(it.elevation), flat ? 'Flat ' + flat : '', floor ? 'Fl ' + floor : '', room(it.room_code), clean(it.item_code)]
    .filter(Boolean).join(' · ');
}

/** Sketch catalogue key for a design code: "24", "Style 24" and "style24" all mean sketch 24. */
export function styleKey(designCode: string | null | undefined, known: Record<string, unknown>): string | null {
  const raw = clean(designCode);
  if (!raw) return null;
  if (known[raw] != null) return raw;
  const stripped = raw.replace(/^style\s*/i, '').trim();
  return stripped && known[stripped] != null ? stripped : null;
}

// ---- item cards on the phone (job items list, fitter schedule): flat and room first, the full code small ----
export interface CardItem extends NamedItem { full_code?: string | null; item_type?: string | null }
const floorText = (f: unknown) => { const v = clean(f); const m = /^f(?:l(?:oor)?)?\s*(\d+)$/i.exec(v); return v ? 'Floor ' + (m ? m[1] : v) : ''; };

/** "Flat 34 · Bedroom · W02"; no flat: "Communal · Hallway · W01"; neither flat nor room: the full code. */
export function cardTitle(it: CardItem): string {
  const flat = clean(it.flat), rn = room(it.room_code), ic = clean(it.item_code);
  if (!flat && !rn) return clean(it.full_code) || ic || '—';
  return [flat ? 'Flat ' + flat : 'Communal', rn, ic].filter(Boolean).join(' · ');
}
/** The small line under it: "B1 · Floor 3 · Window · PCC.B01-B1-…" (the code left out when it is already the title). */
export function cardSub(it: CardItem): string {
  const title = cardTitle(it), code = clean(it.full_code);
  return [clean(it.block), floorText(it.floor), clean(it.item_type), code && code !== title ? code : ''].filter(Boolean).join(' · ');
}
/** Flat by flat (12 before 101, 26A after 26), then room, then item number. */
export function byFlatRoom(a: CardItem, b: CardItem): number {
  const k = (x: CardItem) => [clean(x.flat) || '￿', room(x.room_code), clean(x.item_code), clean(x.full_code)];
  const A = k(a), B = k(b);
  for (let i = 0; i < A.length; i++) { const c = A[i].localeCompare(B[i], undefined, { numeric: true, sensitivity: 'base' }); if (c) return c; }
  return 0;
}
