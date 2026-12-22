import type { Member, Relation } from './types';

export function notify(msg: string, kind: 'ok' | 'err' = 'ok') {
  window.dispatchEvent(new CustomEvent('ft-toast', { detail: { msg, kind } }));
}

export function yearOf(d?: string) {
  const m = d?.match(/^\d{4}/);
  return m ? m[0] : '';
}

export function lifeSpan(m: Member) {
  const b = yearOf(m.birth);
  const d = yearOf(m.death);
  if (b && d) return `${b} – ${d}`;
  if (b) return `${b} 年生`;
  if (d) return `? – ${d}`;
  return '';
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function dateStamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/** 居中裁剪为正方形并压缩为 JPEG dataURL */
export function compressImage(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      const out = Math.min(size, s);
      canvas.width = canvas.height = out;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, out, out);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败'));
    };
    img.src = url;
  });
}

export interface KinItem {
  m: Member;
  relId: string;
}

export function getKin(id: string, members: Member[], relations: Relation[]) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const parents: KinItem[] = [];
  const children: KinItem[] = [];
  const spouses: KinItem[] = [];
  relations.forEach((r) => {
    if (r.type === 'parent') {
      if (r.to === id && byId.has(r.from)) parents.push({ m: byId.get(r.from)!, relId: r.id });
      if (r.from === id && byId.has(r.to)) children.push({ m: byId.get(r.to)!, relId: r.id });
    } else {
      const other = r.from === id ? r.to : r.to === id ? r.from : null;
      if (other && byId.has(other)) spouses.push({ m: byId.get(other)!, relId: r.id });
    }
  });
  return { parents, children, spouses };
}
