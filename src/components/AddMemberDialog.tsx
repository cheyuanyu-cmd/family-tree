import { useState } from 'react';
import { addMember, addRelation } from '../db';
import { getKin, notify } from '../utils';
import type { Gender, Member, Relation } from '../types';

export type AddKind = 'root' | 'parent' | 'spouse' | 'child';

const titles: Record<AddKind, string> = {
  root: '添加成员',
  parent: '添加父母',
  spouse: '添加配偶',
  child: '添加子女',
};

interface Props {
  kind: AddKind;
  anchor?: Member;
  members: Member[];
  relations: Relation[];
  onClose: () => void;
  onCreated: (id: string) => void;
}

export default function AddMemberDialog({ kind, anchor, members, relations, onClose, onCreated }: Props) {
  const kin = anchor ? getKin(anchor.id, members, relations) : null;
  const defaultGender: Gender =
    kind === 'spouse'
      ? anchor?.gender === 'male' ? 'female' : 'male'
      : kind === 'parent'
        ? kin?.parents[0]?.m.gender === 'male' ? 'female' : 'male'
        : 'male';
  const [name, setName] = useState('');
  const [gender, setGender] = useState<Gender>(defaultGender);
  const [birth, setBirth] = useState('');
  const [coParent, setCoParent] = useState(kin?.spouses[0]?.m.id ?? '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return notify('请输入姓名', 'err');
    const id = await addMember({ name: name.trim(), gender, birth: birth.trim() || undefined });
    if (anchor) {
      if (kind === 'spouse') await addRelation('spouse', anchor.id, id);
      if (kind === 'parent') {
        await addRelation('parent', id, anchor.id);
        // 已有一位父/母且尚无配偶时，自动设为夫妻
        const only = kin!.parents.length === 1 ? kin!.parents[0].m : null;
        if (only && getKin(only.id, members, relations).spouses.length === 0) {
          await addRelation('spouse', only.id, id);
        }
      }
      if (kind === 'child') {
        await addRelation('parent', anchor.id, id);
        if (coParent) await addRelation('parent', coParent, id);
      }
    }
    notify(`已添加「${name.trim()}」`);
    onCreated(id);
    onClose();
  };

  const input = 'h-[42px] sm:h-[38px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="max-h-[90dvh] w-full max-w-sm space-y-4 overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-xl">
        <h3 className="text-lg font-semibold text-stone-800">
          {titles[kind]}
          {anchor && <span className="ml-2 text-sm font-normal text-stone-500">（{anchor.name} 的{kind === 'parent' ? '父母' : kind === 'spouse' ? '配偶' : '子女'}）</span>}
        </h3>
        <label className="block text-sm text-stone-600">
          姓名 *
          <input autoFocus className={input + ' mt-1'} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="flex gap-3">
          <label className="block flex-1 text-sm text-stone-600">
            性别
            <select className={input + ' mt-1'} value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
              <option value="male">男</option>
              <option value="female">女</option>
              <option value="other">未填写</option>
            </select>
          </label>
          <label className="block flex-1 text-sm text-stone-600">
            出生日期
            <input className={input + ' mt-1'} placeholder="1990-05-03" value={birth} onChange={(e) => setBirth(e.target.value)} />
          </label>
        </div>
        {kind === 'child' && kin && kin.spouses.length > 0 && (
          <label className="block text-sm text-stone-600">
            另一位家长
            <select className={input + ' mt-1'} value={coParent} onChange={(e) => setCoParent(e.target.value)}>
              {kin.spouses.map((s) => (
                <option key={s.m.id} value={s.m.id}>{s.m.name}</option>
              ))}
              <option value="">无 / 不确定</option>
            </select>
          </label>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-stone-600 hover:bg-stone-100">取消</button>
          <button type="submit" className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600">添加</button>
        </div>
      </form>
    </div>
  );
}
