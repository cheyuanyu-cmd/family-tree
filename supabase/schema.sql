-- ============================================================
-- 家庭族谱 (Family Tree) - Supabase 云端同步表结构与安全策略
-- 使用方法：打开 Supabase 控制台 -> SQL Editor -> New query，粘贴并点击 Run
-- ============================================================

-- 1. 家庭成员表（按登录用户 user_id 隔离）
create table if not exists public.family_members (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null,
  gender text not null default 'other',
  birth text,
  death text,
  avatar text,
  city text,
  contact text,
  bio text,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- 2. 亲属关系表（parent: 父母->子女；spouse: 配偶）
create table if not exists public.family_relations (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  type text not null check (type in ('parent', 'spouse')),
  from_id text not null,
  to_id text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- 3. 授予已登录角色 (authenticated) Data API 表级读写权限（新版 Supabase 必须显式 GRANT）
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.family_members to authenticated;
grant select, insert, update, delete on table public.family_relations to authenticated;

-- 4. 启用行级安全策略 (RLS)：仅本人登录账号可读写自己的家族隐私数据
alter table public.family_members enable row level security;
alter table public.family_relations enable row level security;

drop policy if exists "Users manage own family_members" on public.family_members;
create policy "Users manage own family_members"
  on public.family_members
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own family_relations" on public.family_relations;
create policy "Users manage own family_relations"
  on public.family_relations
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 5. 加入 Realtime 实时广播（多设备同时打开时秒级同步）
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'family_members'
  ) then
    alter publication supabase_realtime add table public.family_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'family_relations'
  ) then
    alter publication supabase_realtime add table public.family_relations;
  end if;
end $$;
