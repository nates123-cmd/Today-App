-- Musts: the 1 to 3 things that must be done before any fun project session
-- opens. Named the night before on the Tomorrow plan, checked off on Live.
--
-- The rule this backs ("earn fun, hard gate"): no personal Claude Code session
-- starts until every must for the day is done. The gate itself is a Claude
-- Code UserPromptSubmit hook on the Mac that asks the `today-gate` edge
-- function whether the day is open.
--
-- The cap of 3 is enforced HERE, not only in the UI, because a long list is
-- the failure mode the whole rule exists to prevent: with 8 musts everything
-- feels optional and the gate never opens.

create table if not exists public.today_musts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid(),
  date          date not null,
  position      int  not null default 0,
  label         text not null,
  -- The next PHYSICAL action ("open the Q1 doc, write 3 bullets"). Vague musts
  -- are the ones that slip, so the UI asks for this on every row.
  first_action  text,
  -- The most-dreaded one. Goes in the first work slot. At most one per day
  -- (partial unique index below).
  worst         boolean not null default false,
  done          boolean not null default false,
  done_at       timestamptz,
  -- How many times this must has been carried from an earlier day. 2+ is the
  -- weekly-check signal; 3 means decide: do, kill or hand off.
  carried_count int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists today_musts_day_idx on public.today_musts(user_id, date, position);
create unique index if not exists today_musts_one_worst
  on public.today_musts(user_id, date) where worst;

create or replace function public.today_musts_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.today_musts
        where user_id = new.user_id and date = new.date) >= 3 then
      raise exception 'musts are capped at 3 per day' using errcode = 'check_violation';
    end if;
  end if;
  if new.done and not coalesce(old.done, false) then
    new.done_at = now();
  elsif not new.done then
    new.done_at = null;
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists today_musts_guard on public.today_musts;
create trigger today_musts_guard
  before insert or update on public.today_musts
  for each row execute function public.today_musts_guard();

alter table public.today_musts enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public'
                 and tablename='today_musts' and policyname='today_musts_owner_all') then
    create policy today_musts_owner_all on public.today_musts
      for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;


-- Gate log. Written only by the `today-gate` edge function (service role).
-- kind: 'blocked' (a session was stopped), 'override' (got through with a
-- typed reason), 'open' (passed because every must was done).
create table if not exists public.today_gate_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,
  date        date not null,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('blocked', 'override', 'open')),
  reason      text,
  cwd         text,
  session_id  text
);

create index if not exists today_gate_events_day_idx on public.today_gate_events(user_id, date);

alter table public.today_gate_events enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public'
                 and tablename='today_gate_events' and policyname='today_gate_events_owner_read') then
    create policy today_gate_events_owner_read on public.today_gate_events
      for select using (auth.uid() = user_id);
  end if;
end $$;
