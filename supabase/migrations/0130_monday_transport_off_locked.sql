-- ============================================================
--  Job costs: the monday Transport lines on LOCKED jobs are excluded too (0129 did the open jobs). They stay on the
--  job crossed out ("monday") and count nowhere — the locked jobs' totals drop by these amounts.
--  The last query: every monday Transport line by job lock, excluded or not (all should now be excluded).
-- ============================================================
update fin_job_items i set excluded = true, excluded_by = 'migration 0130', excluded_at = now(),
  excluded_note = 'Transport only typed by hand — monday not counted'
from fin_jobs j
where j.id = i.job_id and i.source = 'monday' and i.kind = 'transport' and coalesce(i.excluded, false) = false;

select coalesce(j.locked, false) as job_locked, i.excluded, count(*) as lines, round(sum(i.amount)::numeric, 2) as amount
from fin_job_items i join fin_jobs j on j.id = i.job_id
where i.source = 'monday' and i.kind = 'transport'
group by 1, 2 order by 1, 2;
