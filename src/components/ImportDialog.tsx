import { useRef, useState } from 'react';
import {
  commitImport, makePlan, parseFile, REL_VALUES, resolveRelated, rowStatus,
  type PlanRow, type RelType,
} from '../importer';
import { notify } from '../utils';
import type { Member } from '../types';

interface Props {
  members: Member[];
  onClose: () => void;
  onDone: () => void;
}

const badge = {
  green: { cls: 'border-emerald-300 bg-emerald-50', dot: 'bg-emerald-500', label: '正常' },
  yellow: { cls: 'border-amber-300 bg-amber-50', dot: 'bg-amber-500', label: '重名警告' },
  red: { cls: 'border-red-300 bg-red-50', dot: 'bg-red-500', label: '未找到关联人' },
  skip: { cls: 'border-stone-200 bg-stone-50', dot: 'bg-stone-400', label: '已忽略' },
};

const sel = 'rounded-md border border-stone-300 bg-white px-2 py-1 text-sm outline-none focus:border-orange-400';

export default function ImportDialog({ members, onClose, onDone }: Props) {
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async (file?: File) => {
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return notify('请上传 .xlsx 或 .csv 文件', 'err');
    try {
      const raws = await parseFile(file);
      setRows(makePlan(raws, members));
      setFileName(file.name);
    } catch (e) {
      notify((e as Error).message || '解析失败', 'err');
    }
  };

  const patch = (r: PlanRow, p: Partial<PlanRow>) =>
    setRows((rs) => rs!.map((x) => (x === r ? { ...x, ...p } : x)));

  const stats = { green: 0, yellow: 0, red: 0, skip: 0 };
  rows?.forEach((r) => stats[rowStatus(r, rows, members)]++);

  const confirm = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const res = await commitImport(rows, members);
      notify(`导入完成：新增 ${res.created} 人，合并 ${res.merged} 人，建立 ${res.relations} 条关系`);
      if (res.notes.length) setTimeout(() => alert('提示：\n' + res.notes.join('\n')), 100);
      onDone();
      onClose();
    } catch (e) {
      notify('导入失败：' + (e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const importable = rows ? rows.filter((r) => r.action !== 'skip' && r.raw.name).length : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4" onClick={onClose}>
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3.5 sm:px-6 sm:py-4">
          <h3 className="text-lg font-semibold text-stone-800">导入表格{fileName && <span className="ml-2 text-sm font-normal text-stone-500">{fileName}</span>}</h3>
          <button onClick={onClose} className="text-2xl leading-none text-stone-400 hover:text-stone-600">×</button>
        </div>

        {!rows ? (
          <div className="p-5 sm:p-6">
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); load(e.dataTransfer.files[0]); }}
              onClick={() => inputRef.current?.click()}
              className={`flex h-56 sm:h-64 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 text-center text-stone-500 transition ${drag ? 'border-orange-400 bg-orange-50' : 'border-stone-300 bg-stone-50 hover:border-orange-300'}`}
            >
              <div className="text-5xl">📄</div>
              <div className="mt-3 text-base">把 .xlsx / .csv 文件拖到这里，或点击选择文件</div>
              <div className="mt-1 text-sm text-stone-400">不会直接覆盖数据，导入前可逐条核对</div>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            <p className="mt-4 text-sm text-stone-500">
              「与关联亲戚的关系」表示<b>本行的人是关联亲戚的什么人</b>：例如本行“王志强”、关联“王建国”、关系“子女”，即王志强是王建国的子女。
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-4 border-b border-stone-100 px-6 py-3 text-sm">
              <span className="text-stone-600">共 {rows.length} 行：</span>
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-emerald-500" />正常 {stats.green}</span>
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-amber-500" />重名 {stats.yellow}</span>
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-red-500" />未找到关联人 {stats.red}</span>
              <button onClick={() => setRows(null)} className="ml-auto text-orange-600 hover:underline">重新选择文件</button>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto bg-stone-50/50 p-4">
              {rows.map((r) => {
                const st = rowStatus(r, rows, members);
                const b = badge[st];
                const res = resolveRelated(r, rows, members);
                const w = r.raw;
                return (
                  <div key={w.rowNo} className={`rounded-xl border p-3 ${b.cls}`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-stone-600">
                        <i className={`h-2.5 w-2.5 rounded-full ${b.dot}`} />{b.label}
                      </span>
                      <span className="font-semibold text-stone-800">{w.name || '（姓名为空）'}</span>
                      <span className="text-xs text-stone-500">
                        {[w.gender === 'male' ? '男' : w.gender === 'female' ? '女' : '', w.birth, w.city].filter(Boolean).join(' · ')}
                      </span>
                      <span className="ml-auto text-xs text-stone-400">第 {w.rowNo} 行</span>
                    </div>

                    {w.name && (
                      <div className="mt-2 space-y-2 text-sm">
                        {r.dups.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-amber-700">族谱中已有同名成员：</span>
                            <select
                              className={sel}
                              value={r.action === 'merge' ? r.mergeId : 'new'}
                              onChange={(e) =>
                                e.target.value === 'new'
                                  ? patch(r, { action: 'new' })
                                  : patch(r, { action: 'merge', mergeId: e.target.value })
                              }
                            >
                              {r.dups.map((d) => (
                                <option key={d.id} value={d.id}>
                                  合并更新「{d.name}」{[d.birth?.slice(0, 4), d.city].filter(Boolean).length ? `（${[d.birth?.slice(0, 4), d.city].filter(Boolean).join(' / ')}）` : ''}
                                </option>
                              ))}
                              <option value="new">作为重名新成员添加</option>
                            </select>
                          </div>
                        )}

                        {w.related ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {res === null ? (
                              <>
                                <span className="text-red-700">找不到「{w.related}」，请指定关联到：</span>
                                <select
                                  className={sel}
                                  value={r.override ?? '__none'}
                                  onChange={(e) => patch(r, { override: e.target.value === '__none' ? undefined : e.target.value })}
                                >
                                  <option value="__none">— 请选择 —</option>
                                  <option value="">先作为独立节点导入</option>
                                  {members.map((m) => (
                                    <option key={m.id} value={m.id}>{m.name}{m.birth ? `（${m.birth.slice(0, 4)}）` : ''}</option>
                                  ))}
                                </select>
                              </>
                            ) : res.kind === 'none' ? (
                              <span className="text-stone-600">将作为独立节点导入</span>
                            ) : (
                              <span className="text-emerald-800">
                                将关联到「{res.kind === 'db' ? res.member.name : res.row.raw.name}」
                                {res.kind === 'file' ? '（本表中的成员）' : '（族谱现有成员）'}
                              </span>
                            )}
                            {res !== null && res.kind !== 'none' && (
                              <>
                                <span className="text-stone-500">，本人是其</span>
                                <select
                                  className={sel}
                                  value={r.relation ?? ''}
                                  onChange={(e) => patch(r, { relation: (e.target.value || undefined) as RelType | undefined })}
                                >
                                  <option value="">（无法识别，不建立关系）</option>
                                  {REL_VALUES.map((v) => <option key={v}>{v}</option>)}
                                </select>
                              </>
                            )}
                          </div>
                        ) : (
                          <div className="text-stone-500">未填写关联亲戚，将作为独立节点导入</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-stone-100 px-6 py-4">
              <span className="text-sm text-stone-500">将导入 {importable} 位成员</span>
              <div className="space-x-2">
                <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-stone-600 hover:bg-stone-100">取消</button>
                <button
                  onClick={confirm}
                  disabled={busy || importable === 0}
                  className="rounded-lg bg-orange-500 px-5 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-40"
                >{busy ? '导入中…' : '确认导入'}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
