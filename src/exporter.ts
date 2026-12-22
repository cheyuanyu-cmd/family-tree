import { getNodesBounds, type Node } from '@xyflow/react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { dateStamp, downloadBlob } from './utils';

async function renderFullTree(nodes: Node[]) {
  const el = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!el || nodes.length === 0) throw new Error('画布为空，无法导出');
  const b = getNodesBounds(nodes);
  const pad = 60;
  const w = Math.ceil(b.width + pad * 2);
  const h = Math.ceil(b.height + pad * 2);
  // 根据尺寸自适应清晰度：最低 1x，最高 3x，单边不超过 ~8000px
  const ratio = Math.max(1, Math.min(3, 8000 / Math.max(w, h)));
  const dataUrl = await toPng(el, {
    backgroundColor: '#fffaf3',
    width: w,
    height: h,
    pixelRatio: ratio,
    cacheBust: false,
    style: {
      width: `${w}px`,
      height: `${h}px`,
      transform: `translate(${pad - b.x}px, ${pad - b.y}px) scale(1)`,
    },
  });
  return { dataUrl, w, h };
}

export async function exportPng(nodes: Node[]) {
  const { dataUrl } = await renderFullTree(nodes);
  const blob = await (await fetch(dataUrl)).blob();
  downloadBlob(blob, `家族族谱-${dateStamp()}.png`);
}

export async function exportPdf(nodes: Node[]) {
  const { dataUrl, w, h } = await renderFullTree(nodes);
  const pdf = new jsPDF({ orientation: w > h ? 'l' : 'p', unit: 'px', format: [w, h], hotfixes: ['px_scaling'] });
  pdf.addImage(dataUrl, 'PNG', 0, 0, w, h);
  pdf.save(`家族族谱-${dateStamp()}.pdf`);
}
