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

-- 3. 启用行级安全策略 (RLS)：任何未登录或非本人账号均无法读写你的家族隐私数据
alter table public.family_members enable row level security;
alter table public.family_relations enable row level security;

drop policy if exists "Users manage own family_members" on public.family_members;
create policy "Users manage own family_members"
  on public.family_members
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage own family_relations" on public.family_relations;
create policy "Users manage own family_relations"
  on public.family_relations
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
