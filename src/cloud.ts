import { createClient, type RealtimeChannel, type Subscription, type SupabaseClient, type User } from '@supabase/supabase-js';
import { db, registerMutationHook } from './db';
import type { Gender, Member, Relation } from './types';
import { notify } from './utils';

const LS_URL = 'ft_sb_url';
const LS_KEY = 'ft_sb_key';
const LS_SYNCED_UID = 'ft_synced_uid';
const SEEDED_KEY = 'ft_seeded_v1';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface CloudState {
  configured: boolean;
  customConfig: boolean;
  authLoading: boolean;
  passwordRecovery: boolean;
  url: string;
  anonKey: string;
  userEmail: string | null;
  userId: string | null;
  status: SyncStatus;
  lastSyncedAt: string | null;
  errorMsg: string | null;
  needsSchemaSql: boolean;
}

export const SCHEMA_FIX_SQL = `-- 家庭族谱 Supabase 表结构、Data API 权限 (GRANT)、RLS 与 Realtime 一键修复脚本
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

create table if not exists public.family_relations (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  type text not null check (type in ('parent', 'spouse')),
  from_id text not null,
  to_id text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.family_members to authenticated;
grant select, insert, update, delete on table public.family_relations to authenticated;

alter table public.family_members enable row level security;
alter table public.family_relations enable row level security;

drop policy if exists "Users manage own family_members" on public.family_members;
create policy "Users manage own family_members"
  on public.family_members for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own family_relations" on public.family_relations;
create policy "Users manage own family_relations"
  on public.family_relations for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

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
end $$;`;

type Listener = (state: CloudState) => void;
const listeners = new Set<Listener>();

function consumeUrlConfig() {
  if (typeof window === 'undefined') return;
  const sp = new URLSearchParams(window.location.search);
  const u = sp.get('sb_url')?.trim();
  const k = sp.get('sb_key')?.trim();
  if (u && k && !isSecretKey(k)) {
    localStorage.setItem(LS_URL, u);
    localStorage.setItem(LS_KEY, k);
    sp.delete('sb_url');
    sp.delete('sb_key');
    const qs = sp.toString();
    const clean = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
    window.history.replaceState({}, '', clean);
  }
}

/** 安全护栏：严禁在浏览器前端使用 sb_secret_ 或 service_role 私钥 */
function isSecretKey(key: string): boolean {
  if (/^sb_secret_/i.test(key)) return true;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (payload?.role === 'service_role') return true;
    } catch {
      // ignore non-JWT
    }
  }
  return false;
}

consumeUrlConfig();

function readConfig() {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
  const lsUrl = localStorage.getItem(LS_URL)?.trim() ?? '';
  const lsKey = localStorage.getItem(LS_KEY)?.trim() ?? '';
  const customConfig = Boolean(lsUrl && lsKey);
  const url = customConfig ? lsUrl : envUrl;
  const anonKey = customConfig ? lsKey : envKey;
  return { url, anonKey, configured: Boolean(url && anonKey), customConfig };
}

let client: SupabaseClient | null = null;
let channel: RealtimeChannel | null = null;
let authSub: Subscription | null = null;
let currentUser: User | null = null;
let pushTimer: number | undefined;
let suppressRealtimeUntil = 0;
let syncingLock = false;

const initialCfg = readConfig();
let state: CloudState = {
  ...initialCfg,
  authLoading: initialCfg.configured,
  passwordRecovery: false,
  userEmail: null,
  userId: null,
  status: 'idle',
  lastSyncedAt: null,
  errorMsg: null,
  needsSchemaSql: false,
};

function emit(patch: Partial<CloudState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function getCloudState(): CloudState {
  return state;
}

export function subscribeCloud(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export function buildMobileShareLink(): string {
  const { url, anonKey, configured } = readConfig();
  const base = `${window.location.origin}${window.location.pathname}`;
  if (!configured) return base;
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
  if (envUrl === url && envKey === anonKey) return base;
  const sp = new URLSearchParams({ sb_url: url, sb_key: anonKey });
  return `${base}?${sp.toString()}`;
}

export async function saveSupabaseConfig(url: string, anonKey: string) {
  const u = url.trim().replace(/\/+$/, '');
  const k = anonKey.trim();
  if (!u || !k) throw new Error('请填写完整的 Supabase URL 和 Publishable / Anon Key');
  if (!/^https?:\/\//i.test(u)) throw new Error('Supabase URL 需以 https:// 开头');
  if (isSecretKey(k)) {
    throw new Error('安全拦截：请勿在前端填入 sb_secret_ 或 service_role 私钥！请改用 sb_publishable_ 或 anon 公钥');
  }
  localStorage.setItem(LS_URL, u);
  localStorage.setItem(LS_KEY, k);
  await teardownClient();
  emit({
    ...readConfig(),
    authLoading: true,
    userEmail: null,
    userId: null,
    status: 'idle',
    errorMsg: null,
    needsSchemaSql: false,
  });
  await initCloud();
}

export async function clearSupabaseConfig() {
  localStorage.removeItem(LS_URL);
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(LS_SYNCED_UID);
  await teardownClient();
  const cfg = readConfig();
  emit({
    ...cfg,
    authLoading: cfg.configured,
    passwordRecovery: false,
    userEmail: null,
    userId: null,
    status: 'idle',
    lastSyncedAt: null,
    errorMsg: null,
    needsSchemaSql: false,
  });
  await initCloud();
}

async function teardownClient() {
  if (authSub) {
    authSub.unsubscribe();
    authSub = null;
  }
  if (channel && client) {
    await client.removeChannel(channel);
    channel = null;
  }
  client = null;
  currentUser = null;
}

function ensureClient(): SupabaseClient | null {
  const cfg = readConfig();
  if (!cfg.configured) return null;
  if (!client) {
    client = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}

function isPureDemo(members: Member[]) {
  return members.length > 0 && members.every((m) => m.id.startsWith('demo-'));
}

interface CloudMemberRow {
  user_id: string;
  id: string;
  name: string;
  gender: string;
  birth: string | null;
  death: string | null;
  avatar: string | null;
  city: string | null;
  contact: string | null;
  bio: string | null;
}

interface CloudRelationRow {
  user_id: string;
  id: string;
  type: 'parent' | 'spouse';
  from_id: string;
  to_id: string;
}

function rowToMember(r: CloudMemberRow): Member {
  const g: Gender = r.gender === 'male' || r.gender === 'female' ? r.gender : 'other';
  return {
    id: r.id,
    name: r.name,
    gender: g,
    birth: r.birth ?? undefined,
    death: r.death ?? undefined,
    avatar: r.avatar ?? undefined,
    city: r.city ?? undefined,
    contact: r.contact ?? undefined,
    bio: r.bio ?? undefined,
  };
}

function memberToRow(m: Member, uid: string): CloudMemberRow {
  return {
    user_id: uid,
    id: m.id,
    name: m.name,
    gender: m.gender,
    birth: m.birth ?? null,
    death: m.death ?? null,
    avatar: m.avatar ?? null,
    city: m.city ?? null,
    contact: m.contact ?? null,
    bio: m.bio ?? null,
  };
}

function rowToRelation(r: CloudRelationRow): Relation {
  return { id: r.id, type: r.type, from: r.from_id, to: r.to_id };
}

function relationToRow(r: Relation, uid: string): CloudRelationRow {
  return { user_id: uid, id: r.id, type: r.type, from_id: r.from, to_id: r.to };
}

function classifyDbError(err: { message: string; code?: string }): { msg: string; needsSql: boolean } {
  const raw = err.message || '';
  if (err.code === '42501' || /permission denied for table/i.test(raw)) {
    return {
      msg: '缺少表级访问权限 (GRANT)：请点击下方「一键复制修复 SQL」到 Supabase SQL Editor 运行一次即可',
      needsSql: true,
    };
  }
  if (err.code === '42P01' || /relation .*family_members.* does not exist|Could not find the table/i.test(raw)) {
    return {
      msg: '云端尚未建表：请点击下方「一键复制修复 SQL」到 Supabase SQL Editor 运行一次即可',
      needsSql: true,
    };
  }
  return { msg: humanizeAuthError(raw), needsSql: false };
}

function humanizeAuthError(msg: string): string {
  if (/Invalid login credentials/i.test(msg)) return '邮箱或密码不正确';
  if (/Email not confirmed/i.test(msg)) return '请先前往邮箱点击确认链接（或在 Supabase Auth 设置中关闭 Confirm email）';
  if (/User already registered/i.test(msg)) return '该邮箱已注册，请直接切换为「登录」';
  return msg;
}

class DbSyncError extends Error {
  needsSql: boolean;
  constructor(msg: string, needsSql: boolean) {
    super(msg);
    this.needsSql = needsSql;
  }
}

async function fetchCloudSnapshot(sb: SupabaseClient, uid: string) {
  const [mRes, rRes] = await Promise.all([
    sb.from('family_members').select('*').eq('user_id', uid),
    sb.from('family_relations').select('*').eq('user_id', uid),
  ]);
  if (mRes.error) {
    const c = classifyDbError(mRes.error);
    throw new DbSyncError(c.msg, c.needsSql);
  }
  if (rRes.error) {
    const c = classifyDbError(rRes.error);
    throw new DbSyncError(c.msg, c.needsSql);
  }
  return {
    members: ((mRes.data ?? []) as CloudMemberRow[]).map(rowToMember),
    relations: ((rRes.data ?? []) as CloudRelationRow[]).map(rowToRelation),
  };
}

async function writeLocalSnapshot(members: Member[], relations: Relation[]) {
  const ids = new Set(members.map((m) => m.id));
  const cleanRels = relations.filter((r) => ids.has(r.from) && ids.has(r.to));
  await db.transaction('rw', db.members, db.relations, async () => {
    await db.members.clear();
    await db.relations.clear();
    if (members.length) await db.members.bulkPut(members);
    if (cleanRels.length) await db.relations.bulkPut(cleanRels);
  });
  localStorage.setItem(SEEDED_KEY, '1');
}

/** 将本地完整数据推送到云端（含增删改对齐） */
export async function pushToCloud(silent = false) {
  const sb = ensureClient();
  if (!sb || !currentUser || syncingLock) return;
  syncingLock = true;
  emit({ status: 'syncing', errorMsg: null, needsSchemaSql: false });
  try {
    const uid = currentUser.id;
    const [localMembers, localRelations, remoteM, remoteR] = await Promise.all([
      db.members.toArray(),
      db.relations.toArray(),
      sb.from('family_members').select('id').eq('user_id', uid),
      sb.from('family_relations').select('id').eq('user_id', uid),
    ]);
    if (remoteM.error) {
      const c = classifyDbError(remoteM.error);
      throw new DbSyncError(c.msg, c.needsSql);
    }
    if (remoteR.error) {
      const c = classifyDbError(remoteR.error);
      throw new DbSyncError(c.msg, c.needsSql);
    }

    suppressRealtimeUntil = Date.now() + 2500;

    const localMIds = new Set(localMembers.map((m) => m.id));
    const localRIds = new Set(localRelations.map((r) => r.id));
    const delMIds = (remoteM.data ?? []).map((x: { id: string }) => x.id).filter((id) => !localMIds.has(id));
    const delRIds = (remoteR.data ?? []).map((x: { id: string }) => x.id).filter((id) => !localRIds.has(id));

    if (delRIds.length) {
      const { error } = await sb.from('family_relations').delete().eq('user_id', uid).in('id', delRIds);
      if (error) {
        const c = classifyDbError(error);
        throw new DbSyncError(c.msg, c.needsSql);
      }
    }
    if (delMIds.length) {
      const { error } = await sb.from('family_members').delete().eq('user_id', uid).in('id', delMIds);
      if (error) {
        const c = classifyDbError(error);
        throw new DbSyncError(c.msg, c.needsSql);
      }
    }
    if (localMembers.length) {
      const rows = localMembers.map((m) => memberToRow(m, uid));
      const { error } = await sb.from('family_members').upsert(rows, { onConflict: 'user_id,id' });
      if (error) {
        const c = classifyDbError(error);
        throw new DbSyncError(c.msg, c.needsSql);
      }
    }
    if (localRelations.length) {
      const rows = localRelations.map((r) => relationToRow(r, uid));
      const { error } = await sb.from('family_relations').upsert(rows, { onConflict: 'user_id,id' });
      if (error) {
        const c = classifyDbError(error);
        throw new DbSyncError(c.msg, c.needsSql);
      }
    }

    localStorage.setItem(LS_SYNCED_UID, uid);
    emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null, needsSchemaSql: false });
    if (!silent) notify(`已上传 ${localMembers.length} 位成员至云端`);
  } catch (e) {
    const msg = (e as Error).message || '云端同步失败';
    const needsSql = e instanceof DbSyncError ? e.needsSql : false;
    emit({ status: 'error', errorMsg: msg, needsSchemaSql: needsSql });
    if (!silent) notify(msg, 'err');
  } finally {
    syncingLock = false;
  }
}

/** 从云端拉取最新数据到本地 */
export async function pullFromCloud(silent = false) {
  const sb = ensureClient();
  if (!sb || !currentUser || syncingLock) return;
  syncingLock = true;
  emit({ status: 'syncing', errorMsg: null, needsSchemaSql: false });
  try {
    const uid = currentUser.id;
    const snap = await fetchCloudSnapshot(sb, uid);
    await writeLocalSnapshot(snap.members, snap.relations);
    localStorage.setItem(LS_SYNCED_UID, uid);
    emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null, needsSchemaSql: false });
    if (!silent) notify(`已从云端同步 ${snap.members.length} 位成员`);
  } catch (e) {
    const msg = (e as Error).message || '拉取云端数据失败';
    const needsSql = e instanceof DbSyncError ? e.needsSql : false;
    emit({ status: 'error', errorMsg: msg, needsSchemaSql: needsSql });
    if (!silent) notify(msg, 'err');
  } finally {
    syncingLock = false;
  }
}

async function reconcileOnConnect() {
  const sb = ensureClient();
  if (!sb || !currentUser || syncingLock) return;
  syncingLock = true;
  emit({ status: 'syncing', errorMsg: null, needsSchemaSql: false });
  try {
    const uid = currentUser.id;
    const [cloud, localMembers, localRelations] = await Promise.all([
      fetchCloudSnapshot(sb, uid),
      db.members.toArray(),
      db.relations.toArray(),
    ]);
    const syncedUid = localStorage.getItem(LS_SYNCED_UID);
    const pureDemo = isPureDemo(localMembers);

    if (cloud.members.length === 0 && cloud.relations.length === 0) {
      if (localMembers.length > 0 && !pureDemo) {
        syncingLock = false;
        await pushToCloud(true);
        notify(`已将本机 ${localMembers.length} 位成员同步至云端`);
        return;
      }
      localStorage.setItem(LS_SYNCED_UID, uid);
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null, needsSchemaSql: false });
      return;
    }

    if (syncedUid === uid || localMembers.length === 0 || pureDemo) {
      await writeLocalSnapshot(cloud.members, cloud.relations);
      localStorage.setItem(LS_SYNCED_UID, uid);
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null, needsSchemaSql: false });
      return;
    }

    const mergedM = new Map<string, Member>();
    localMembers.filter((m) => !m.id.startsWith('demo-')).forEach((m) => mergedM.set(m.id, m));
    cloud.members.forEach((m) => mergedM.set(m.id, m));
    const mergedR = new Map<string, Relation>();
    localRelations.filter((r) => !r.id.startsWith('demo-')).forEach((r) => mergedR.set(r.id, r));
    cloud.relations.forEach((r) => mergedR.set(r.id, r));

    const finalM = [...mergedM.values()];
    const finalR = [...mergedR.values()];
    await writeLocalSnapshot(finalM, finalR);
    localStorage.setItem(LS_SYNCED_UID, uid);
    syncingLock = false;
    if (finalM.length > cloud.members.length || finalR.length > cloud.relations.length) {
      await pushToCloud(true);
    } else {
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null, needsSchemaSql: false });
    }
  } catch (e) {
    const needsSql = e instanceof DbSyncError ? e.needsSql : false;
    emit({ status: 'error', errorMsg: (e as Error).message || '同步失败', needsSchemaSql: needsSql });
  } finally {
    syncingLock = false;
  }
}

function subscribeRealtime(sb: SupabaseClient, uid: string) {
  if (channel) {
    sb.removeChannel(channel);
    channel = null;
  }
  channel = sb
    .channel(`ft-sync-${uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `user_id=eq.${uid}` }, () => {
      if (Date.now() < suppressRealtimeUntil) return;
      pullFromCloud(true);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_relations', filter: `user_id=eq.${uid}` }, () => {
      if (Date.now() < suppressRealtimeUntil) return;
      pullFromCloud(true);
    })
    .subscribe();
}

export function scheduleCloudPush() {
  if (!currentUser || !ensureClient()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushToCloud(true);
  }, 500);
}
registerMutationHook(scheduleCloudPush);

let visibilityBound = false;

export async function initCloud() {
  const sb = ensureClient();
  if (!sb) {
    emit({ ...readConfig(), authLoading: false, userEmail: null, userId: null, status: 'idle' });
    return;
  }

  try {
    const { data } = await sb.auth.getSession();
    currentUser = data.session?.user ?? null;
  } finally {
    emit({
      ...readConfig(),
      authLoading: false,
      userEmail: currentUser?.email ?? null,
      userId: currentUser?.id ?? null,
      status: currentUser ? 'syncing' : 'idle',
    });
  }

  if (currentUser) {
    subscribeRealtime(sb, currentUser.id);
    await reconcileOnConnect();
  }

  if (!authSub) {
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        emit({ passwordRecovery: true });
      }
      const nextUser = session?.user ?? null;
      const prevId = currentUser?.id ?? null;
      currentUser = nextUser;
      emit({
        authLoading: false,
        userEmail: nextUser?.email ?? null,
        userId: nextUser?.id ?? null,
        status: nextUser ? state.status : 'idle',
        errorMsg: nextUser ? state.errorMsg : null,
      });
      if (nextUser && nextUser.id !== prevId) {
        subscribeRealtime(sb, nextUser.id);
        reconcileOnConnect();
      } else if (!nextUser && channel) {
        sb.removeChannel(channel);
        channel = null;
      }
    });
    authSub = data.subscription;
  }

  if (!visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && currentUser && Date.now() >= suppressRealtimeUntil) {
        pullFromCloud(true);
      }
    });
  }
}

export async function signInWithEmail(email: string, password: string) {
  const sb = ensureClient();
  if (!sb) throw new Error('请先配置 Supabase 连接信息');
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(humanizeAuthError(error.message));
  notify('登录成功，正在同步云端族谱…');
}

export async function signUpWithEmail(email: string, password: string) {
  const sb = ensureClient();
  if (!sb) throw new Error('请先配置 Supabase 连接信息');
  const { data, error } = await sb.auth.signUp({ email: email.trim(), password });
  if (error) throw new Error(humanizeAuthError(error.message));
  if (data.session) {
    notify('注册并登录成功，正在同步族谱…');
  } else {
    notify('注册成功！请查收确认邮件后再登录（或在 Supabase 后台关闭 Confirm email）');
  }
}

export async function sendPasswordReset(email: string) {
  const sb = ensureClient();
  if (!sb) throw new Error('请先配置 Supabase 连接信息');
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw new Error(humanizeAuthError(error.message));
  notify('重置密码邮件已发送，请查收邮箱中的链接');
}

export async function updateRecoveredPassword(newPassword: string) {
  const sb = ensureClient();
  if (!sb) throw new Error('未连接到 Supabase');
  const { error } = await sb.auth.updateUser({ password: newPassword });
  if (error) throw new Error(humanizeAuthError(error.message));
  emit({ passwordRecovery: false });
  notify('密码已更新！');
}

export function dismissPasswordRecovery() {
  emit({ passwordRecovery: false });
}

export async function signOutCloud(clearLocalCache = false) {
  const sb = ensureClient();
  if (sb) await sb.auth.signOut();
  localStorage.removeItem(LS_SYNCED_UID);
  if (clearLocalCache) {
    await db.transaction('rw', db.members, db.relations, async () => {
      await db.members.clear();
      await db.relations.clear();
    });
  }
  emit({
    userEmail: null,
    userId: null,
    passwordRecovery: false,
    status: 'idle',
    lastSyncedAt: null,
    errorMsg: null,
    needsSchemaSql: false,
  });
  notify(clearLocalCache ? '已退出登录并清空本机缓存' : '已退出云端账号');
}
