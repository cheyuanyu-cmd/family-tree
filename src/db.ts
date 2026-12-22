import Dexie, { type Table } from 'dexie';
import type { BackupFile, Member, Relation } from './types';

class FamilyDB extends Dexie {
  members!: Table<Member, string>;
  relations!: Table<Relation, string>;
  constructor() {
    super('family-tree-db');
    this.version(1).stores({
      members: 'id, name',
      relations: 'id, type, from, to',
    });
  }
}

export const db = new FamilyDB();

let mutationHook: (() => void) | null = null;
export function registerMutationHook(fn: () => void) {
  mutationHook = fn;
}
export function notifyMutated() {
  mutationHook?.();
}

export const uid = () =>
  (crypto as Crypto).randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export async function addMember(m: Omit<Member, 'id'>): Promise<string> {
  const id = uid();
  await db.members.add({ ...m, id });
  notifyMutated();
  return id;
}

export async function updateMember(id: string, patch: Partial<Member>) {
  await db.members.update(id, patch);
  notifyMutated();
}

export async function deleteMember(id: string) {
  await db.transaction('rw', db.members, db.relations, async () => {
    await db.members.delete(id);
    await db.relations.where('from').equals(id).delete();
    await db.relations.where('to').equals(id).delete();
  });
  notifyMutated();
}

export async function addRelation(type: Relation['type'], from: string, to: string) {
  if (from === to) return;
  const all = await db.relations.toArray();
  const exists = all.some(
    (r) =>
      r.type === type &&
      ((r.from === from && r.to === to) ||
        (type === 'spouse' && r.from === to && r.to === from)),
  );
  if (!exists) {
    await db.relations.add({ id: uid(), type, from, to });
    notifyMutated();
  }
}

export async function removeRelation(id: string) {
  await db.relations.delete(id);
  notifyMutated();
}

/* ---------- 示例数据 ---------- */
const SEEDED_KEY = 'ft_seeded_v1';
const DEMO = 'demo-';

export async function seedIfFirstTime() {
  if (localStorage.getItem(SEEDED_KEY)) return;
  localStorage.setItem(SEEDED_KEY, '1');
  if ((await db.members.count()) > 0) return;
  const m = (id: string, name: string, gender: Member['gender'], birth: string, city: string, extra: Partial<Member> = {}): Member => ({
    id: DEMO + id, name, gender, birth, city, ...extra,
  });
  const members: Member[] = [
    m('1', '王建国', 'male', '1948-03-12', '杭州', { death: '2019-11-02', bio: '退休教师，一生热爱书法。' }),
    m('2', '李秀英', 'female', '1950-07-21', '杭州', { contact: '138-0000-0001', bio: '做得一手好菜。' }),
    m('3', '王志强', 'male', '1974-09-05', '上海', { contact: '139-0000-0002', bio: '工程师。' }),
    m('4', '陈美玲', 'female', '1976-02-18', '上海', { contact: '137-0000-0003' }),
    m('5', '王小明', 'male', '2003-06-30', '北京', { bio: '大学生，喜欢摄影。' }),
    m('6', '王小雅', 'female', '2006-12-08', '上海', { bio: '高中生，爱画画。' }),
  ];
  const r = (id: string, type: Relation['type'], from: string, to: string): Relation => ({
    id: DEMO + 'r' + id, type, from: DEMO + from, to: DEMO + to,
  });
  const relations: Relation[] = [
    r('1', 'spouse', '1', '2'),
    r('2', 'parent', '1', '3'),
    r('3', 'parent', '2', '3'),
    r('4', 'spouse', '3', '4'),
    r('5', 'parent', '3', '5'),
    r('6', 'parent', '4', '5'),
    r('7', 'parent', '3', '6'),
    r('8', 'parent', '4', '6'),
  ];
  await db.transaction('rw', db.members, db.relations, async () => {
    await db.members.bulkPut(members);
    await db.relations.bulkPut(relations);
  });
}

export async function clearDemo() {
  await db.transaction('rw', db.members, db.relations, async () => {
    const ids = (await db.members.toArray()).filter((m) => m.id.startsWith(DEMO)).map((m) => m.id);
    await db.members.bulkDelete(ids);
    const rels = (await db.relations.toArray())
      .filter((r) => ids.includes(r.from) || ids.includes(r.to) || r.id.startsWith(DEMO))
      .map((r) => r.id);
    await db.relations.bulkDelete(rels);
  });
  notifyMutated();
}

/* ---------- 备份 / 恢复 ---------- */
export async function buildBackup(): Promise<BackupFile> {
  return {
    app: 'family-tree',
    version: 1,
    exportedAt: new Date().toISOString(),
    members: await db.members.toArray(),
    relations: await db.relations.toArray(),
  };
}

export async function restoreBackup(data: unknown) {
  const d = data as Partial<BackupFile>;
  if (!d || !Array.isArray(d.members) || !Array.isArray(d.relations)) {
    throw new Error('不是有效的族谱备份文件');
  }
  const ids = new Set(d.members.map((m) => m.id));
  const relations = d.relations.filter((r) => ids.has(r.from) && ids.has(r.to));
  await db.transaction('rw', db.members, db.relations, async () => {
    await db.members.clear();
    await db.relations.clear();
    await db.members.bulkPut(d.members as Member[]);
    await db.relations.bulkPut(relations);
  });
  localStorage.setItem(SEEDED_KEY, '1');
  notifyMutated();
}
