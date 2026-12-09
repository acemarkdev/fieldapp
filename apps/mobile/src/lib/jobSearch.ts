// Jobs screen: find a job by what you see on site — address, postcode, name or code. Every word typed must appear
// somewhere in the job (case, Polish letters and spacing in postcodes ignored), so "laburnum po7" finds
// "73-103A Laburnum Road … PO7 7EW".
export interface JobLike { client_code: string; job_code: string; name: string; site_address?: string | null; postcode?: string | null }

const norm = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

/** The job's address on one line (site address and postcode, the postcode left out if the address has it already). */
export function jobAddress(j: JobLike): string {
  const a = String(j.site_address ?? '').trim().replace(/\s*\n\s*/g, ', '), pc = String(j.postcode ?? '').trim();
  if (!pc) return a;
  if (norm(a).replace(/\s/g, '').includes(norm(pc).replace(/\s/g, ''))) return a;
  return a ? a + ', ' + pc : pc;
}

export function jobMatches(j: JobLike, query: string): boolean {
  const words = norm(query).split(/[\s,]+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm([j.client_code + '.' + j.job_code, j.name, j.site_address, j.postcode].join(' '));
  const flat = hay.replace(/\s/g, '');
  return words.every((w) => hay.includes(w) || flat.includes(w));
}
