-- 신호 모음: 눌림목 · 5분봉 다이아몬드 · 황금 다이아몬드(일봉) 를 한곳에 쌓고, 알림은 "모였어요" 요약만 (여러 번 실행해도 안전)
create table if not exists public.signals (
  id bigint generated always as identity primary key,
  date date not null,
  at timestamptz not null default now(),
  kind text not null check (kind in ('pullback', 'diamond', 'golden')),
  code text not null,
  name text not null,
  price numeric,
  info jsonb,
  notified_at timestamptz,
  unique (date, kind, code)
);
create index if not exists signals_date on public.signals (date desc, at desc);
alter table public.signals enable row level security;
drop policy if exists "signal members read signals" on public.signals;
create policy "signal members read signals" on public.signals for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'approved' and (p.can_signal or p.is_admin)));

-- 90일 지난 신호는 매일 새벽 정리
select cron.schedule('signals-cleanup', '20 19 * * *', $$delete from public.signals where date < (now() at time zone 'Asia/Seoul')::date - 90$$);
