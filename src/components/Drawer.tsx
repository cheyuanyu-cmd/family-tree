import { useRef, useState } from 'react';
import Avatar from './Avatar';
import { deleteMember, removeRelation, updateMember } from '../db';
import { compressImage, getKin, notify, type KinItem } from '../utils';
import type { Member, Relation } from '../types';
import type { AddKind } from './AddMemberDialog';

interface Props {
  member: Member;
  members: Member[];
  relations: Relation[];
  onClose: () => void;
  onSelect: (id: string) => void;
  onAdd: (kind: AddKind) => void;
}

const input = 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200';
const field = input + ' h-[42px] sm:h-[38px]';

export default function Drawer({ member, members, relations, onClose, onSelect, onAdd }: Props) {
  const [form, setForm] = useState<Member>(member);
  const fileRef = useRef<HTMLInputElement>(null);
  const kin = getKin(member.id, members, relations);
  const dirty = JSON.stringify(form) !== JSON.stringify(member);
  const set = <K extends keyof Member>(k: K, v: Member[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    if (!form.name.trim()) return notify('姓名不能为空', 'err');
    await updateMember(member.id, { ...form, name: form.name.trim() });
    notify('已保存');
  };

  const onFile = async (f?: File) => {
    if (!f) return;
    try {
      const url = await compressImage(f);
      set('avatar', url);
      await updateMember(member.id, { avatar: url });
      notify('头像已更新');
    } catch (e) {
      notify((e as Error).message, 'err');
    }
  };

  const remove = async () => {
    if (!confirm(`确定删除「${member.name}」吗？相关的亲属关系也会一并移除。`)) return;
    await deleteMember(member.id);
    onClose();
    notify('已删除');
  };

  const KinList = ({ title, items }: { title: string; items: KinItem[] }) =>
    items.length === 0 ? null : (
      <div>
        <div className="mb-1 text-xs text-stone-500">{title}</div>
        <div className="flex flex-wrap gap-2">
          {items.map(({ m, relId }) => (
            <span key={relId} className="inline-flex items-center gap-1 rounded-full bg-stone-100 py-1 pl-3 pr-1 text-sm">
              <button onClick={() => onSelect(m.id)} className="hover:text-orange-600">{m.name}</button>
              <button
                title="解除这条关系"
                onClick={async () => { await removeRelation(relId); notify('已解除关系'); }}
                className="flex h-5 w-5 items-center justify-center rounded-full text-stone-400 hover:bg-stone-200 hover:text-red-500"
              >×</button>
            </span>
          ))}
        </div>
      </div>
    );

  return (
    <>
      <div className="fixed inset-0 z-[45] bg-black/30 sm:hidden" onClick={onClose} />
      <aside className="fixed inset-x-0 bottom-0 z-[46] flex h-[82dvh] w-full flex-col rounded-t-3xl border-t border-stone-200 bg-white shadow-2xl sm:absolute sm:inset-y-0 sm:left-auto sm:right-0 sm:z-30 sm:h-full sm:w-[380px] sm:max-w-full sm:rounded-none sm:border-l sm:border-t-0">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-stone-200 sm:hidden" />
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3.5 sm:py-4">
          <h2 className="text-lg font-semibold text-stone-800">成员详情</h2>
          <button onClick={onClose} className="rounded-full p-1 text-2xl leading-none text-stone-400 hover:bg-stone-100">×</button>
        </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <div className="flex items-center gap-4">
          <Avatar m={form} size={72} />
          <div className="space-x-2">
            <button onClick={() => fileRef.current?.click()} className="rounded-lg bg-orange-50 px-3 py-1.5 text-sm text-orange-600 hover:bg-orange-100">上传 / 更换头像</button>
            {form.avatar && (
              <button
                onClick={async () => { set('avatar', undefined); await updateMember(member.id, { avatar: undefined }); }}
                className="rounded-lg px-2 py-1.5 text-sm text-stone-500 hover:bg-stone-100"
              >移除</button>
            )}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button onClick={() => onAdd('parent')} className="rounded-lg border border-sky-200 bg-sky-50 py-2 text-sm text-sky-700 hover:bg-sky-100">＋ 添加父母</button>
          <button onClick={() => onAdd('spouse')} className="rounded-lg border border-rose-200 bg-rose-50 py-2 text-sm text-rose-700 hover:bg-rose-100">＋ 添加配偶</button>
          <button onClick={() => onAdd('child')} className="rounded-lg border border-emerald-200 bg-emerald-50 py-2 text-sm text-emerald-700 hover:bg-emerald-100">＋ 添加子女</button>
        </div>

        <div className="space-y-3">
          <label className="block text-sm text-stone-600">姓名
            <input className={field + ' mt-1'} value={form.name} onChange={(e) => set('name', e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 block text-sm text-stone-600">性别
              <select className={field + ' mt-1'} value={form.gender} onChange={(e) => set('gender', e.target.value as Member['gender'])}>
                <option value="male">男</option>
                <option value="female">女</option>
                <option value="other">未填写</option>
              </select>
            </label>
            <label className="col-span-1 block text-sm text-stone-600">出生日期
              <input className={field + ' mt-1'} placeholder="1990-05-03" value={form.birth ?? ''} onChange={(e) => set('birth', e.target.value || undefined)} />
            </label>
            <label className="col-span-1 block text-sm text-stone-600">离世日期
              <input className={field + ' mt-1'} placeholder="可选" value={form.death ?? ''} onChange={(e) => set('death', e.target.value || undefined)} />
            </label>
          </div>
          <label className="block text-sm text-stone-600">所在城市
            <input className={field + ' mt-1'} value={form.city ?? ''} onChange={(e) => set('city', e.target.value)} />
          </label>
          <label className="block text-sm text-stone-600">联系方式
            <input className={field + ' mt-1'} value={form.contact ?? ''} onChange={(e) => set('contact', e.target.value)} />
          </label>
          <label className="block text-sm text-stone-600">个人简介
            <textarea rows={4} className={input + ' mt-1 resize-none'} value={form.bio ?? ''} onChange={(e) => set('bio', e.target.value)} />
          </label>
        </div>

        <div className="space-y-3 rounded-xl bg-stone-50 p-3">
          <div className="text-sm font-medium text-stone-700">亲属关系</div>
          <KinList title="父母" items={kin.parents} />
          <KinList title="配偶" items={kin.spouses} />
          <KinList title="子女" items={kin.children} />
          {!kin.parents.length && !kin.spouses.length && !kin.children.length && (
            <div className="text-xs text-stone-400">暂无关系，可使用上方按钮添加</div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-stone-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button onClick={remove} className="rounded-lg px-3 py-2 text-sm text-red-500 hover:bg-red-50">删除成员</button>
        <button
          onClick={save}
          disabled={!dirty}
          className="rounded-lg bg-orange-500 px-5 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-40"
        >保存修改</button>
      </div>
    </aside>
    </>
  );
}
