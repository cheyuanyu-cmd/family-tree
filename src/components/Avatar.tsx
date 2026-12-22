import type { Member } from '../types';

const tone = {
  male: 'bg-sky-200 text-sky-700',
  female: 'bg-rose-200 text-rose-700',
  other: 'bg-amber-200 text-amber-700',
};

export default function Avatar({ m, size = 48 }: { m: Pick<Member, 'avatar' | 'name' | 'gender'>; size?: number }) {
  const style = { width: size, height: size, fontSize: size * 0.42 };
  if (m.avatar) {
    return <img src={m.avatar} alt={m.name} style={style} className="shrink-0 rounded-full object-cover ring-2 ring-white" />;
  }
  return (
    <div style={style} className={`flex shrink-0 items-center justify-center rounded-full font-semibold ring-2 ring-white ${tone[m.gender]}`}>
      {m.name.slice(0, 1) || '?'}
    </div>
  );
}
