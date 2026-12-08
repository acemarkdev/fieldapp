-- ============================================================
--  Job costs: Transport is typed by hand only. The Transport lines booked from monday invoices (before 1.100.0
--  stopped the booking) are excluded: they stay on the job crossed out ("monday"), count nowhere and drop out of the
--  grid, so the Transport cell takes the amount typed in Job costs. Locked (closed) jobs are left as they are.
--  The last query: how many lines were excluded, and how many stay on locked jobs.
-- ============================================================
update fin_job_items i set excluded = true, excluded_by = 'migration 0129', excluded_at = now(),
  excluded_note = 'Transport only typed by hand — monday not counted'
from fin_jobs j
where j.id = i.job_id and i.source = 'monday' and i.kind = 'transport' and coalesce(i.excluded, false) = false
  and coalesce(j.locked, false) = false;

select coalesce(j.locked, false) as job_locked, i.excluded, count(*) as lines, round(sum(i.amount)::numeric, 2) as amount
from fin_job_items i join fin_jobs j on j.id = i.job_id
where i.source = 'monday' and i.kind = 'transport'
group by 1, 2 order by 1, 2;
