-- 눌림목 실시간 알림 (여러 번 실행해도 안전)
-- 1) 회원 권한: 관리자가 켜 준 회원만 눌림목 알림을 받음 (본인이 스스로 못 켬)
alter table public.profiles add column if not exists can_signal boolean not null default false;
create or replace function public.protect_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    new.status := old.status; new.is_admin := old.is_admin; new.can_positive := old.can_positive;
    new.can_signal := old.can_signal;
    new.approved_at := old.approved_at; new.email := old.email; new.created_at := old.created_at;
  end if;
  return new;
end $$;
revoke execute on function public.protect_profile() from public, anon, authenticated;

-- 2) 휴대폰 푸시 구독 (회원 본인 것만 넣고·보고·지움)
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "own push" on public.push_subs;
create policy "own push" on public.push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 3) 공개 설정 (푸시 공개 열쇠처럼 누구나 봐도 되는 값만). 비공개 열쇠는 app_secret 에
create table if not exists public.app_public (id text primary key, val text not null);
alter table public.app_public enable row level security;
drop policy if exists "read public cfg" on public.app_public;
create policy "read public cfg" on public.app_public for select to anon, authenticated using (true);

-- 4) 눌림목 후보 (매일 16:05 갱신, 장중 1분마다 서버가 확인). 알림 권한 회원만 읽기
create table if not exists public.signal_cand (
  code text primary key,
  name text not null,
  base jsonb,            -- 기준봉 {date, high_pct, close_pct, amt}
  trend text,            -- 정배열 / 세선위 / 정배열+세선위
  closes60 jsonb not null default '[]',  -- 확정된 60분봉 종가 (최근 12개)
  slot int,              -- 지금 만들어지는 60분봉 (0=9시 … 6=15시)
  last_price numeric,
  inside boolean not null default false,
  alerted_date date,
  updated_at timestamptz not null default now()
);
alter table public.signal_cand enable row level security;
drop policy if exists "signal members read" on public.signal_cand;
create policy "signal members read" on public.signal_cand for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'approved' and (p.can_signal or p.is_admin)));
