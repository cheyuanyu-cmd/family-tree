import { createClient, type RealtimeChannel, type SupabaseClient, type User } from '@supabase/supabase-js';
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
  url: string;
  anonKey: string;
  userEmail: string | null;
  userId: string | null;
  status: SyncStatus;
  lastSyncedAt: string | null;
  errorMsg: string | null;
}

type Listener = (state: CloudState) => void;
const listeners = new Set<Listener>();

// 支持从手机分享链接 (?sb_url=...&sb_key=...) 自动注入连接配置并清理地址栏
function consumeUrlConfig() {
  if (typeof window === 'undefined') return;
  const sp = new URLSearchParams(window.location.search);
  const u = sp.get('sb_url')?.trim();
  const k = sp.get('sb_key')?.trim();
  if (u && k) {
    localStorage.setItem(LS_URL, u);
    localStorage.setItem(LS_KEY, k);
    sp.delete('sb_url');
    sp.delete('sb_key');
    const qs = sp.toString();
    const clean = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
    window.history.replaceState({}, '', clean);
  }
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
let currentUser: User | null = null;
let pushTimer: number | undefined;
let suppressRealtimeUntil = 0;
let syncingLock = false;

let state: CloudState = {
  ...readConfig(),
  userEmail: null,
  userId: null,
  status: 'idle',
  lastSyncedAt: null,
  errorMsg: null,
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
  // 若使用的是构建期内置环境变量，无需附加参数，直接发纯网址即可
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
  if (envUrl === url && envKey === anonKey) return base;
  const sp = new URLSearchParams({ sb_url: url, sb_key: anonKey });
  return `${base}?${sp.toString()}`;
}

export async function saveSupabaseConfig(url: string, anonKey: string) {
  const u = url.trim().replace(/\/+$/, '');
  const k = anonKey.trim();
  if (!u || !k) throw new Error('请填写完整的 Supabase URL 和 Anon Key');
  if (!/^https?:\/\//i.test(u)) throw new Error('Supabase URL 需以 https:// 开头');
  localStorage.setItem(LS_URL, u);
  localStorage.setItem(LS_KEY, k);
  await teardownClient();
  emit({ ...readConfig(), userEmail: null, userId: null, status: 'idle', errorMsg: null });
  await initCloud();
}

export async function clearSupabaseConfig() {
  localStorage.removeItem(LS_URL);
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(LS_SYNCED_UID);
  await teardownClient();
  emit({ ...readConfig(), userEmail: null, userId: null, status: 'idle', lastSyncedAt: null, errorMsg: null });
  await initCloud();
}

async function teardownClient() {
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
      auth: { persistSession: true, autoRefreshToken: true },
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

async function fetchCloudSnapshot(sb: SupabaseClient, uid: string) {
  const [mRes, rRes] = await Promise.all([
    sb.from('family_members').select('*').eq('user_id', uid),
    sb.from('family_relations').select('*').eq('user_id', uid),
  ]);
  if (mRes.error) throw new Error(humanizeError(mRes.error.message));
  if (rRes.error) throw new Error(humanizeError(rRes.error.message));
  return {
    members: ((mRes.data ?? []) as CloudMemberRow[]).map(rowToMember),
    relations: ((rRes.data ?? []) as CloudRelationRow[]).map(rowToRelation),
  };
}

function humanizeError(msg: string): string {
  if (/relation .*family_members.* does not exist|Could not find the table/i.test(msg)) {
    return '云端尚未建表：请先在 Supabase SQL Editor 中运行仓库里的 supabase/schema.sql';
  }
  if (/Invalid login credentials/i.test(msg)) return '邮箱或密码不正确';
  if (/Email not confirmed/i.test(msg)) return '请先前往邮箱点击确认邮件（或在 Supabase Auth 设置中关闭 Confirm email）';
  if (/User already registered/i.test(msg)) return '该邮箱已注册，请直接切换为「登录」';
  return msg;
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
  emit({ status: 'syncing', errorMsg: null });
  try {
    const uid = currentUser.id;
    const [localMembers, localRelations, remoteM, remoteR] = await Promise.all([
      db.members.toArray(),
      db.relations.toArray(),
      sb.from('family_members').select('id').eq('user_id', uid),
      sb.from('family_relations').select('id').eq('user_id', uid),
    ]);
    if (remoteM.error) throw new Error(humanizeError(remoteM.error.message));
    if (remoteR.error) throw new Error(humanizeError(remoteR.error.message));

    suppressRealtimeUntil = Date.now() + 2500;

    const localMIds = new Set(localMembers.map((m) => m.id));
    const localRIds = new Set(localRelations.map((r) => r.id));
    const delMIds = (remoteM.data ?? []).map((x: { id: string }) => x.id).filter((id) => !localMIds.has(id));
    const delRIds = (remoteR.data ?? []).map((x: { id: string }) => x.id).filter((id) => !localRIds.has(id));

    if (delRIds.length) {
      const { error } = await sb.from('family_relations').delete().eq('user_id', uid).in('id', delRIds);
      if (error) throw new Error(humanizeError(error.message));
    }
    if (delMIds.length) {
      const { error } = await sb.from('family_members').delete().eq('user_id', uid).in('id', delMIds);
      if (error) throw new Error(humanizeError(error.message));
    }
    if (localMembers.length) {
      const rows = localMembers.map((m) => memberToRow(m, uid));
      const { error } = await sb.from('family_members').upsert(rows, { onConflict: 'user_id,id' });
      if (error) throw new Error(humanizeError(error.message));
    }
    if (localRelations.length) {
      const rows = localRelations.map((r) => relationToRow(r, uid));
      const { error } = await sb.from('family_relations').upsert(rows, { onConflict: 'user_id,id' });
      if (error) throw new Error(humanizeError(error.message));
    }

    localStorage.setItem(LS_SYNCED_UID, uid);
    emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null });
    if (!silent) notify(`已上传 ${localMembers.length} 位成员至云端`);
  } catch (e) {
    const msg = (e as Error).message || '云端同步失败';
    emit({ status: 'error', errorMsg: msg });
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
  emit({ status: 'syncing', errorMsg: null });
  try {
    const uid = currentUser.id;
    const snap = await fetchCloudSnapshot(sb, uid);
    await writeLocalSnapshot(snap.members, snap.relations);
    localStorage.setItem(LS_SYNCED_UID, uid);
    emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null });
    if (!silent) notify(`已从云端同步 ${snap.members.length} 位成员`);
  } catch (e) {
    const msg = (e as Error).message || '拉取云端数据失败';
    emit({ status: 'error', errorMsg: msg });
    if (!silent) notify(msg, 'err');
  } finally {
    syncingLock = false;
  }
}

/** 首次登录/重连时智能对齐：既不让新设备的示例数据污染空云端，也不让空云端抹掉电脑已有族谱 */
async function reconcileOnConnect() {
  const sb = ensureClient();
  if (!sb || !currentUser || syncingLock) return;
  syncingLock = true;
  emit({ status: 'syncing', errorMsg: null });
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
        // 本机已有真实亲戚数据，云端为空 => 自动上传本机数据到云端
        syncingLock = false;
        await pushToCloud(true);
        notify(`已将本机 ${localMembers.length} 位成员同步至云端`);
        return;
      }
      // 云端为空且本机仅有默认示例/为空 => 保持现状，避免示例数据污染云端
      localStorage.setItem(LS_SYNCED_UID, uid);
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null });
      return;
    }

    // 云端已有数据
    if (syncedUid === uid || localMembers.length === 0 || pureDemo) {
      await writeLocalSnapshot(cloud.members, cloud.relations);
      localStorage.setItem(LS_SYNCED_UID, uid);
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null });
      return;
    }

    // 本机在未登录前已有非示例成员，且云端也有成员 => 按 ID 合并两边（不丢任何一方数据）并回推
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
      emit({ status: 'synced', lastSyncedAt: new Date().toLocaleTimeString(), errorMsg: null });
    }
  } catch (e) {
    emit({ status: 'error', errorMsg: (e as Error).message || '同步失败' });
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

/** 本地数据库每次发生变更后调用（自动防抖同步至云端） */
export function scheduleCloudPush() {
  if (!currentUser || !ensureClient()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushToCloud(true);
  }, 500);
}
registerMutationHook(scheduleCloudPush);

let initialized = false;
let authSubBound = false;

export async function initCloud() {
  const sb = ensureClient();
  if (!sb) {
    emit({ ...readConfig(), userEmail: null, userId: null, status: 'idle' });
    return;
  }

  const { data } = await sb.auth.getSession();
  currentUser = data.session?.user ?? null;
  emit({
    ...readConfig(),
    userEmail: currentUser?.email ?? null,
    userId: currentUser?.id ?? null,
    status: currentUser ? 'syncing' : 'idle',
  });

  if (currentUser) {
    subscribeRealtime(sb, currentUser.id);
    await reconcileOnConnect();
  }

  if (!authSubBound) {
    authSubBound = true;
    sb.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      const prevId = currentUser?.id ?? null;
      currentUser = nextUser;
      emit({
        userEmail: nextUser?.email ?? null,
        userId: nextUser?.id ?? null,
        status: nextUser ? state.status : 'idle',
        errorMsg: null,
      });
      if (nextUser && nextUser.id !== prevId) {
        subscribeRealtime(sb, nextUser.id);
        reconcileOnConnect();
      } else if (!nextUser && channel) {
        sb.removeChannel(channel);
        channel = null;
      }
    });
  }

  if (!initialized) {
    initialized = true;
    // 手机/电脑切回前台时自动拉取云端最新变更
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
  if (error) throw new Error(humanizeError(error.message));
  notify('登录成功，正在同步云端族谱…');
}

export async function signUpWithEmail(email: string, password: string) {
  const sb = ensureClient();
  if (!sb) throw new Error('请先配置 Supabase 连接信息');
  const { data, error } = await sb.auth.signUp({ email: email.trim(), password });
  if (error) throw new Error(humanizeError(error.message));
  if (data.session) {
    notify('注册并登录成功，正在同步族谱…');
  } else {
    notify('注册成功！请查收确认邮件后再登录（或在 Supabase 后台关闭 Confirm email）');
  }
}

export async function signOutCloud() {
  const sb = ensureClient();
  if (!sb) return;
  await sb.auth.signOut();
  localStorage.removeItem(LS_SYNCED_UID);
  emit({ userEmail: null, userId: null, status: 'idle', lastSyncedAt: null, errorMsg: null });
  notify('已退出云端账号（本机数据已保留）');
}
