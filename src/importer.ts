import * as XLSX from 'xlsx';
import { db, notifyMutated, uid } from './db';
import type { Gender, Member, Relation } from './types';

export type RelType = '配偶' | '子女' | '父母' | '兄弟姐妹';
export const REL_VALUES: RelType[] = ['配偶', '子女', '父母', '兄弟姐妹'];

export interface RawRow {
  rowNo: number;
  name: string;
  gender: Gender;
  birth?: string;
  death?: string;
  city?: string;
  contact?: string;
  bio?: string;
  related: string;
  relation?: RelType;
}

/** 预览行：用户可在弹窗中调整 */
export interface PlanRow {
  raw: RawRow;
  dups: Member[]; // 族谱中已有的同名成员
  action: 'merge' | 'new' | 'skip';
  mergeId?: string;
  relation?: RelType;
  /** undefined=自动匹配；''=作为独立节点；其他=指定的现有成员 ID */
  override?: string;
}

/* ---------- 模板 ---------- */
export function downloadTemplate() {
  const header = ['姓名', '性别', '出生日期', '所在城市', '联系方式', '简介', '关联亲戚姓名', '与关联亲戚的关系'];
  const rows = [
    header,
    ['王建国', '男', '1948-03-12', '杭州', '', '家族最年长者（无需填写关联）', '', ''],
    ['王志强', '男', '1974-09-05', '上海', '139-0000-0002', '', '王建国', '子女'],
    ['陈美玲', '女', '1976-02-18', '上海', '137-0000-0003', '', '王志强', '配偶'],
    ['王小明', '男', '2003-06-30', '北京', '', '', '王志强', '子女'],
    ['王小雅', '女', '2006-12-08', '上海', '', '', '王小明', '兄弟姐妹'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [10, 8, 14, 12, 16, 28, 16, 18].map((wch) => ({ wch }));
  const help = XLSX.utils.aoa_to_sheet([
    ['填写说明'],
    ['1. 每行填写一位亲戚；「姓名」必填，「性别」填 男 / 女。'],
    ['2. 「出生日期」建议格式 1990-05-03，也可只填年份 1990。'],
    ['3. 「关联亲戚姓名」填写表中或族谱中已有的另一位亲戚的姓名；「与关联亲戚的关系」描述“本行这个人是关联亲戚的什么人”。'],
    ['4. 关系可选值：配偶 / 子女 / 父母 / 兄弟姐妹。例：本行“王志强”，关联“王建国”，关系“子女” ⇒ 王志强是王建国的子女。'],
    ['5. “兄弟姐妹”会自动继承关联亲戚的父母，因此请确保对方已有父母信息。'],
    ['6. 最早的祖辈可不填关联亲戚，将作为独立节点导入。'],
  ]);
  ws['!cols'] = [{ wch: 20 }];
  help['!cols'] = [{ wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '亲戚信息');
  XLSX.utils.book_append_sheet(wb, help, '填写说明');
  XLSX.writeFile(wb, '家庭族谱导入模板.xlsx');
}

/* ---------- 解析 ---------- */
function decodeCsv(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('gbk').decode(buf); // WPS/Excel 常见的 GBK 编码 CSV
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

function normDate(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (v instanceof Date) {
    const d = new Date(v.getTime() + 12 * 3600 * 1000); // 抵消时区/秒级误差
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (typeof v === 'number') {
    if (v >= 1000 && v <= 2999) return String(v);
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  if (!s) return undefined;
  const m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  const y = s.match(/^(\d{4})\D*$/);
  if (y) return y[1];
  return s;
}

function normGender(v: unknown): Gender {
  const s = String(v ?? '').trim();
  if (/^(男|male|m)$/i.test(s) || s.includes('男')) return 'male';
  if (/^(女|female|f)$/i.test(s) || s.includes('女')) return 'female';
  return 'other';
}

export function normRelation(v: unknown): RelType | undefined {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  if (/配偶|夫|妻|老公|老婆|爱人/.test(s)) return '配偶';
  if (/兄|弟|姐|妹/.test(s)) return '兄弟姐妹';
  if (/子女|儿|女|孩/.test(s)) return '子女';
  if (/父|母|爸|妈/.test(s)) return '父母';
  return undefined;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export async function parseFile(file: File): Promise<RawRow[]> {
  const buf = await file.arrayBuffer();
  const wb = /\.csv$/i.test(file.name)
    ? XLSX.read(decodeCsv(buf), { type: 'string', cellDates: true })
    : XLSX.read(buf, { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('文件中没有工作表');
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: true });
  if (json.length === 0) throw new Error('表格中没有数据行');

  const keys = Object.keys(json[0]);
  const clean = (k: string) => k.replace(/\s|\*|（.*?）|\(.*?\)/g, '');
  const find = (test: (k: string) => boolean) => keys.find((k) => test(clean(k)));
  const kName = find((k) => k.includes('姓名') || k === '名字');
  if (!kName) throw new Error('未找到「姓名」列，请使用标准模板或检查表头');
  const kGender = find((k) => k.includes('性别'));
  const kBirth = find((k) => k.includes('出生'));
  const kDeath = find((k) => /离世|去世|逝世/.test(k));
  const kCity = find((k) => /城市|所在地|地区/.test(k));
  const kContact = find((k) => /联系|电话|手机/.test(k));
  const kBio = find((k) => /简介|备注/.test(k));
  const kRelation = find((k) => k.includes('关系'));
  const kRelated = find((k) => k.includes('关联') && !k.includes('关系'));

  const rows: RawRow[] = [];
  json.forEach((r, i) => {
    const name = str(r[kName]);
    const allEmpty = Object.values(r).every((x) => str(x) === '');
    if (allEmpty) return;
    rows.push({
      rowNo: i + 2,
      name,
      gender: normGender(kGender ? r[kGender] : ''),
      birth: normDate(kBirth ? r[kBirth] : ''),
      death: normDate(kDeath ? r[kDeath] : ''),
      city: str(kCity ? r[kCity] : ''),
      contact: str(kContact ? r[kContact] : ''),
      bio: str(kBio ? r[kBio] : ''),
      related: str(kRelated ? r[kRelated] : ''),
      relation: normRelation(kRelation ? r[kRelation] : ''),
    });
  });
  return rows;
}

/* ---------- 预览计划 ---------- */
export function makePlan(raws: RawRow[], members: Member[]): PlanRow[] {
  return raws.map((raw) => {
    const dups = members.filter((m) => m.name === raw.name);
    return {
      raw,
      dups,
      action: !raw.name ? 'skip' : dups.length ? 'merge' : 'new',
      mergeId: dups[0]?.id,
      relation: raw.relation,
    } as PlanRow;
  });
}

export type Resolved =
  | { kind: 'none' }
  | { kind: 'file'; row: PlanRow }
  | { kind: 'db'; member: Member }
  | null; // 未找到

export function resolveRelated(row: PlanRow, rows: PlanRow[], members: Member[]): Resolved {
  if (!row.raw.related) return { kind: 'none' };
  if (row.override !== undefined) {
    if (row.override === '') return { kind: 'none' };
    const m = members.find((x) => x.id === row.override);
    return m ? { kind: 'db', member: m } : null;
  }
  const fr = rows.find((r) => r !== row && r.action !== 'skip' && r.raw.name === row.raw.related);
  if (fr) return { kind: 'file', row: fr };
  const m = members.find((x) => x.name === row.raw.related);
  return m ? { kind: 'db', member: m } : null;
}

export type RowStatus = 'green' | 'yellow' | 'red' | 'skip';

export function rowStatus(row: PlanRow, rows: PlanRow[], members: Member[]): RowStatus {
  if (!row.raw.name) return 'skip';
  if (resolveRelated(row, rows, members) === null) return 'red';
  if (row.dups.length > 0) return 'yellow';
  return 'green';
}

/* ---------- 写入 ---------- */
export interface ImportResult {
  created: number;
  merged: number;
  relations: number;
  notes: string[];
}

export async function commitImport(rows: PlanRow[], members: Member[]): Promise<ImportResult> {
  const result: ImportResult = { created: 0, merged: 0, relations: 0, notes: [] };
  await db.transaction('rw', db.members, db.relations, async () => {
    const ids = new Map<PlanRow, string>();
    for (const r of rows) {
      if (r.action === 'skip' || !r.raw.name) continue;
      const w = r.raw;
      if (r.action === 'merge' && r.mergeId) {
        const patch: Partial<Member> = {};
        if (w.gender !== 'other') patch.gender = w.gender;
        if (w.birth) patch.birth = w.birth;
        if (w.death) patch.death = w.death;
        if (w.city) patch.city = w.city;
        if (w.contact) patch.contact = w.contact;
        if (w.bio) patch.bio = w.bio;
        await db.members.update(r.mergeId, patch);
        ids.set(r, r.mergeId);
        result.merged++;
      } else {
        const id = uid();
        await db.members.add({
          id,
          name: w.name,
          gender: w.gender,
          birth: w.birth,
          death: w.death,
          city: w.city,
          contact: w.contact,
          bio: w.bio,
        });
        ids.set(r, id);
        result.created++;
      }
    }

    const rels: Relation[] = await db.relations.toArray();
    const addRel = async (type: Relation['type'], from: string, to: string) => {
      if (from === to) return;
      const exists = rels.some(
        (x) => x.type === type && ((x.from === from && x.to === to) || (type === 'spouse' && x.from === to && x.to === from)),
      );
      if (exists) return;
      const rel = { id: uid(), type, from, to };
      rels.push(rel);
      await db.relations.add(rel);
      result.relations++;
    };
    const targetId = (res: Resolved): string | null => {
      if (!res || res.kind === 'none') return null;
      if (res.kind === 'db') return res.member.id;
      return ids.get(res.row) ?? null;
    };

    const todo = rows.filter((r) => ids.has(r) && r.raw.related);
    const resolved = todo.map((r) => ({ r, tid: targetId(resolveRelated(r, rows, members)) }));
    // 第一轮：配偶/子女/父母；第二轮：兄弟姐妹（依赖父母已建立）
    for (const { r, tid } of resolved) {
      if (!tid || !r.relation || r.relation === '兄弟姐妹') continue;
      const me = ids.get(r)!;
      if (r.relation === '配偶') await addRel('spouse', me, tid);
      else if (r.relation === '子女') await addRel('parent', tid, me);
      else if (r.relation === '父母') await addRel('parent', me, tid);
    }
    for (const { r, tid } of resolved) {
      if (!tid || r.relation !== '兄弟姐妹') continue;
      const me = ids.get(r)!;
      const ps = rels.filter((x) => x.type === 'parent' && x.to === tid).map((x) => x.from);
      if (ps.length === 0) {
        result.notes.push(`「${r.raw.name}」与「${r.raw.related}」是兄弟姐妹，但对方暂无父母信息，未建立关系`);
        continue;
      }
      for (const p of ps) await addRel('parent', p, me);
    }
    for (const { r, tid } of resolved) {
      if (tid && !r.relation) result.notes.push(`「${r.raw.name}」的关系值无法识别，已作为独立成员导入`);
    }
  });
  notifyMutated();
  return result;
}
