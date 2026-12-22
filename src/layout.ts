import dagre from 'dagre';
import type { Edge, Node } from '@xyflow/react';
import type { Member, Relation } from './types';

export const CARD_W = 188;
export const CARD_H = 84;
const GAP = 36; // 配偶卡片间距

export interface MemberNodeData extends Record<string, unknown> {
  member: Member;
  selected: boolean;
  highlight: boolean;
}

// 不同“父母组合”的连线用不同颜色区分（亲生父母 / 继父母 / 前任等）
const PALETTE = ['#a8a29e', '#38bdf8', '#34d399', '#f59e0b', '#a78bfa', '#fb7185'];
const STEPS = [0.5, 0.33, 0.67, 0.22, 0.78];

export function buildLayout(members: Member[], relations: Relation[]) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const parent = new Map<string, string>();
  members.forEach((m) => parent.set(m.id, m.id));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };

  const spouseRels = relations.filter((r) => r.type === 'spouse' && byId.has(r.from) && byId.has(r.to) && r.from !== r.to);
  const parentRels = relations.filter((r) => r.type === 'parent' && byId.has(r.from) && byId.has(r.to) && r.from !== r.to);
  spouseRels.forEach((r) => parent.set(find(r.from), find(r.to)));

  const spouseAdj = new Map<string, Set<string>>();
  spouseRels.forEach((r) => {
    if (!spouseAdj.has(r.from)) spouseAdj.set(r.from, new Set());
    if (!spouseAdj.has(r.to)) spouseAdj.set(r.to, new Set());
    spouseAdj.get(r.from)!.add(r.to);
    spouseAdj.get(r.to)!.add(r.from);
  });

  // 分组：互为配偶（含再婚形成的链）合并为一个“家庭单元”
  const groups = new Map<string, Member[]>();
  members.forEach((m) => {
    const k = find(m.id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(m);
  });
  const rank = (g: Member['gender']) => (g === 'male' ? 0 : g === 'female' ? 1 : 2);

  // 单元内排序：沿配偶链排列，保证每对配偶尽量相邻（再婚/多任配偶：A-B-C）
  const orderUnit = (arr: Member[]): Member[] => {
    arr.sort((a, b) => rank(a.gender) - rank(b.gender));
    if (arr.length <= 2) return arr;
    const ids = new Set(arr.map((m) => m.id));
    const deg = (m: Member) => [...(spouseAdj.get(m.id) ?? [])].filter((x) => ids.has(x)).length;
    const seen = new Set<string>();
    const out: Member[] = [];
    const starts = [...arr].sort((a, b) => deg(a) - deg(b)); // 优先从链的端点开始
    for (const s of starts) {
      if (seen.has(s.id)) continue;
      let cur: Member | undefined = s;
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        out.push(cur);
        const next: string | undefined = [...(spouseAdj.get(cur.id) ?? [])].find((x) => ids.has(x) && !seen.has(x));
        cur = next ? byId.get(next) : undefined;
      }
    }
    return out;
  };
  groups.forEach((arr, k) => groups.set(k, orderUnit(arr)));

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 56, ranksep: 120, acyclicer: 'greedy', marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));

  const unitW = (n: number) => n * CARD_W + (n - 1) * GAP;
  groups.forEach((arr, k) => g.setNode(k, { width: unitW(arr.length), height: CARD_H }));

  const unitEdges = new Set<string>();
  const unitPairs: [string, string][] = [];
  parentRels.forEach((r) => {
    const pu = find(r.from);
    const cu = find(r.to);
    if (pu === cu) return;
    const key = `${pu}>${cu}`;
    if (!unitEdges.has(key)) {
      unitEdges.add(key);
      unitPairs.push([pu, cu]);
      g.setEdge(pu, cu);
    }
  });

  dagre.layout(g);

  // ---- 自定义排序：以 dagre 的分层为基础，最小化连线交叉，再计算横向坐标 ----
  const unitIds = [...groups.keys()];
  const ys = [...new Set(unitIds.map((k) => g.node(k).y))].sort((a, b) => a - b);
  const rankOf = new Map(unitIds.map((k) => [k, ys.indexOf(g.node(k).y)]));
  const layers: string[][] = ys.map(() => []);
  [...unitIds].sort((a, b) => g.node(a).x - g.node(b).x).forEach((k) => layers[rankOf.get(k)!].push(k));

  const neigh = new Map<string, string[]>();
  const upN = new Map<string, string[]>();
  const downN = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string) => {
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(v);
  };
  const byRank: [string, string][][] = ys.map(() => []); // byRank[r]：上层在 r、下层在 r+1 的边
  unitPairs.forEach(([a, b]) => {
    push(neigh, a, b);
    push(neigh, b, a);
    const ra = rankOf.get(a)!;
    const rb = rankOf.get(b)!;
    if (rb - ra === 1) { byRank[ra].push([a, b]); push(downN, a, b); push(upN, b, a); }
    else if (ra - rb === 1) { byRank[rb].push([b, a]); push(downN, b, a); push(upN, a, b); }
  });

  const ord = new Map<string, number>();
  const refresh = () => layers.forEach((l) => l.forEach((u, i) => ord.set(u, i)));
  const crossRank = (r: number) => {
    if (r < 0 || r >= byRank.length) return 0;
    const es = byRank[r];
    let c = 0;
    for (let i = 0; i < es.length; i++)
      for (let j = i + 1; j < es.length; j++)
        if ((ord.get(es[i][0])! - ord.get(es[j][0])!) * (ord.get(es[i][1])! - ord.get(es[j][1])!) < 0) c++;
    return c;
  };
  const totalCross = () => byRank.reduce((s, _, r) => s + crossRank(r), 0);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const sweep = (down: boolean) => {
    const rs = layers.map((_, i) => i);
    if (!down) rs.reverse();
    rs.forEach((r) => {
      if (down ? r === 0 : r === layers.length - 1) return;
      const src = down ? upN : downN;
      const bc = new Map<string, number>();
      layers[r].forEach((u, i) => {
        const ns = src.get(u);
        bc.set(u, ns && ns.length ? avg(ns.map((n) => ord.get(n)!)) : i);
      });
      layers[r].sort((a, b) => bc.get(a)! - bc.get(b)! || ord.get(a)! - ord.get(b)!);
      refresh();
    });
  };
  const transpose = () => {
    for (let pass = 0; pass < 6; pass++) {
      let improved = false;
      layers.forEach((l, r) => {
        for (let i = 0; i < l.length - 1; i++) {
          const before = crossRank(r - 1) + crossRank(r);
          [l[i], l[i + 1]] = [l[i + 1], l[i]];
          refresh();
          const after = crossRank(r - 1) + crossRank(r);
          if (after < before) improved = true;
          else { [l[i], l[i + 1]] = [l[i + 1], l[i]]; refresh(); }
        }
      });
      if (!improved) break;
    }
  };
  refresh();
  let best = layers.map((l) => [...l]);
  let bestC = totalCross();
  const iters = unitIds.length > 150 ? 6 : 30;
  for (let it = 0; it < iters && bestC > 0; it++) {
    sweep(it % 2 === 0);
    transpose();
    const c = totalCross();
    if (c < bestC) { bestC = c; best = layers.map((l) => [...l]); }
  }
  best.forEach((l, r) => (layers[r] = l));
  refresh();

  // 横向坐标：保持顺序，向相邻层的亲属靠拢（保序的最小二乘 / PAV）
  const wOf = (u: string) => unitW(groups.get(u)!.length);
  const NODESEP = 64;
  const ux = new Map<string, number>();
  layers.forEach((l) => {
    let x = 0;
    l.forEach((u) => { ux.set(u, x + wOf(u) / 2); x += wOf(u) + NODESEP; });
  });
  const placeLayer = (l: string[]) => {
    if (!l.length) return;
    const off: number[] = [0];
    for (let i = 1; i < l.length; i++) off.push(off[i - 1] + (wOf(l[i - 1]) + wOf(l[i])) / 2 + NODESEP);
    const want = l.map((u, i) => {
      const ns = neigh.get(u);
      return (ns && ns.length ? avg(ns.map((n) => ux.get(n)!)) : ux.get(u)!) - off[i];
    });
    const blocks: { sum: number; n: number }[] = [];
    want.forEach((v) => {
      blocks.push({ sum: v, n: 1 });
      while (blocks.length > 1) {
        const b = blocks[blocks.length - 1];
        const a = blocks[blocks.length - 2];
        if (a.sum / a.n <= b.sum / b.n) break;
        blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, n: a.n + b.n });
      }
    });
    let i = 0;
    blocks.forEach((b) => { for (let k = 0; k < b.n; k++, i++) ux.set(l[i], b.sum / b.n + off[i]); });
  };
  for (let it = 0; it < 24; it++) {
    if (it % 2 === 0) layers.forEach(placeLayer);
    else [...layers].reverse().forEach(placeLayer);
  }
  const P = (k: string) => ({ x: ux.get(k)!, y: ys[rankOf.get(k)!] });

  // 每个成员的父母
  const parentsOf = new Map<string, string[]>();
  parentRels.forEach((r) => {
    if (!parentsOf.has(r.to)) parentsOf.set(r.to, []);
    if (!parentsOf.get(r.to)!.includes(r.from)) parentsOf.get(r.to)!.push(r.from);
  });
  const parentX = (id: string): number | null => {
    const xs = (parentsOf.get(id) ?? [])
      .map((p) => find(p))
      .filter((u) => u !== find(id))
      .map((u) => P(u).x);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };

  // 根据各自父母所在的横向位置调整单元内左右顺序（不破坏配偶链的相邻关系：只允许整体翻转）
  groups.forEach((arr, k) => {
    if (arr.length < 2) return;
    const pos = P(k);
    const keys = arr.map((m) => parentX(m.id));
    const score = (list: Member[]) => {
      let s = 0;
      list.forEach((m, i) => {
        const key = parentX(m.id);
        if (key !== null) s += Math.abs(key - (pos.x + (i - (list.length - 1) / 2) * (CARD_W + GAP)));
      });
      return s;
    };
    if (keys.some((v) => v !== null) && score([...arr].reverse()) < score(arr)) arr.reverse();
  });

  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const cardPos = new Map<string, { x: number; y: number; idx: number; unit: string }>();

  groups.forEach((arr, k) => {
    const pos = P(k);
    const left = pos.x - unitW(arr.length) / 2;
    const top = pos.y - CARD_H / 2;
    arr.forEach((m, i) => {
      const x = left + i * (CARD_W + GAP);
      cardPos.set(m.id, { x, y: top, idx: i, unit: k });
      nodes.push({
        id: m.id,
        type: 'member',
        position: { x, y: top },
        data: { member: m, selected: false, highlight: false } satisfies MemberNodeData,
        draggable: false,
      });
    });
  });

  // 配偶连线：相邻的直线连接；不相邻的（极少）从底部绕过
  const spouseDone = new Set<string>();
  spouseRels.forEach((r) => {
    const key = [r.from, r.to].sort().join('|');
    if (spouseDone.has(key)) return;
    spouseDone.add(key);
    const a = cardPos.get(r.from)!;
    const b = cardPos.get(r.to)!;
    const [lId, rId, l, rr] = a.x <= b.x ? [r.from, r.to, a, b] : [r.to, r.from, b, a];
    const adjacent = l.unit === rr.unit && rr.idx - l.idx === 1;
    edges.push({
      id: `s:${lId}:${rId}`,
      source: lId,
      sourceHandle: adjacent ? 'r' : 'b',
      target: rId,
      targetHandle: adjacent ? 'l' : 'tb',
      type: adjacent ? 'straight' : 'smoothstep',
      style: { stroke: '#e11d48', strokeWidth: 2.5 },
    });
  });

  // 子女按“父母组合”分组：每个组合一个连接点，继父母/前任不会被误认为亲生父母
  const sets = new Map<string, { parents: string[]; children: string[] }>();
  members.forEach((m) => {
    const ps = [...(parentsOf.get(m.id) ?? [])].sort();
    if (!ps.length) return;
    const key = ps.join('|');
    if (!sets.has(key)) sets.set(key, { parents: ps, children: [] });
    sets.get(key)!.children.push(m.id);
  });

  const setList = [...sets.entries()];
  const hasSpouse = (a: string, b: string) => !!spouseAdj.get(a)?.has(b);
  // 同一代（同一行）内的不同父母组合依次使用不同颜色，交叉时也能看清每条线属于谁
  const colorOf = new Map<string, string>();
  const rows = new Map<number, string[]>();
  setList.forEach(([key, s]) => {
    const y = Math.max(...s.parents.map((p) => cardPos.get(p)!.y));
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y)!.push(key);
  });
  const meanX = (key: string) => {
    const ps = sets.get(key)!.parents.map((p) => cardPos.get(p)!.x);
    return ps.reduce((a, b) => a + b, 0) / ps.length;
  };
  rows.forEach((keys) => {
    keys.sort((a, b) => meanX(a) - meanX(b));
    keys.forEach((k, i) => colorOf.set(k, PALETTE[i % PALETTE.length]));
  });
  setList.forEach(([key, s], si) => {
    const color = colorOf.get(key)!;
    const stepPosition = STEPS[si % STEPS.length];
    const ps = s.parents.map((p) => cardPos.get(p)!);
    const centers = ps.map((p) => p.x + CARD_W / 2);
    const jid = `j:${key}`;
    const jx = centers.reduce((a, b) => a + b, 0) / centers.length;
    let jy: number;
    let feeders = false;

    if (s.parents.length === 1) {
      jy = ps[0].y + CARD_H;
    } else if (
      s.parents.length === 2 &&
      hasSpouse(s.parents[0], s.parents[1]) &&
      ps[0].unit === ps[1].unit &&
      Math.abs(ps[0].idx - ps[1].idx) === 1
    ) {
      jy = ps[0].y + CARD_H / 2; // 夫妻连线中点
    } else {
      jy = Math.max(...ps.map((p) => p.y)) + CARD_H + 26;
      feeders = true;
    }

    nodes.push({
      id: jid,
      type: 'junction',
      position: { x: jx - 4, y: jy - 4 },
      data: { color },
      draggable: false,
      selectable: false,
    });

    if (feeders) {
      s.parents.forEach((p) =>
        edges.push({
          id: `f:${key}:${p}`,
          source: p,
          sourceHandle: 'b',
          target: jid,
          targetHandle: 't',
          type: 'smoothstep',
          style: { stroke: color, strokeWidth: 2 },
        }),
      );
    }
    s.children.forEach((c) =>
      edges.push({
        id: `c:${key}:${c}`,
        source: jid,
        sourceHandle: 'b',
        target: c,
        targetHandle: 't',
        type: 'smoothstep',
        pathOptions: { stepPosition, borderRadius: 10 },
        style: { stroke: color, strokeWidth: 2 },
      } as Edge),
    );
  });

  return { nodes, edges };
}
