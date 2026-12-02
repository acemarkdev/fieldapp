-- ============================================================
--  Job costs: a cost line booked from a monday invoice can be excluded from the job's costs
--  (e.g. a glass invoice whose glass also reached the job on the RW from Subiekt — it would count twice).
--  The line stays, crossed out, and the costs sync keeps the flag; it can be included again.
-- ============================================================
alter table fin_job_items add column if not exists excluded boolean not null default false;
alter table fin_job_items add column if not exists excluded_by text;
alter table fin_job_items add column if not exists excluded_at timestamptz;
alter table fin_job_items add column if not exists excluded_note text;
