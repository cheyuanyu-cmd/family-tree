import { useEffect, useState } from 'react';

export default function Toaster() {
  const [items, setItems] = useState<{ id: number; msg: string; kind: string }[]>([]);
  useEffect(() => {
    let n = 0;
    const h = (e: Event) => {
      const { msg, kind } = (e as CustomEvent).detail;
      const id = ++n;
      setItems((s) => [...s, { id, msg, kind }]);
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 3500);
    };
    window.addEventListener('ft-toast', h);
    return () => window.removeEventListener('ft-toast', h);
  }, []);
  return (
    <div className="pointer-events-none fixed left-1/2 top-20 z-[100] flex -translate-x-1/2 flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className={`rounded-xl px-5 py-2.5 text-sm text-white shadow-lg ${t.kind === 'err' ? 'bg-red-500' : 'bg-stone-800'}`}>
          {t.msg}
        </div>
      ))}
    </div>
  );
}
