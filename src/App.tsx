import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, useNodesState, useNodesInitialized, type Node, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useLiveQuery } from 'dexie-react-hooks';
import { buildBackup, clearDemo, db, restoreBackup, seedIfFirstTime } from './db';
import { getCloudState, initCloud, subscribeCloud, type CloudState } from './cloud';
import { buildLayout, CARD_H, CARD_W } from './layout';
import { JunctionNode, MemberNodeView } from './components/nodes';
import Drawer from './components/Drawer';
import AddMemberDialog, { type AddKind } from './components/AddMemberDialog';
import ImportDialog from './components/ImportDialog';
import CloudSyncDialog from './components/CloudSyncDialog';
import Toaster from './components/Toaster';
import { downloadTemplate } from './importer';
import { exportPdf, exportPng } from './exporter';
import { dateStamp, downloadBlob, notify } from './utils';
import type { Member, Relation } from './types';

const nodeTypes = { member: MemberNodeView, junction: JunctionNode };
const EMPTY_M: Member[] = [];
const EMPTY_R: Relation[] = [];

const btn =
  'inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-700 shadow-sm transition hover:border-orange-300 hover:bg-orange-50 disabled:opacity-50';

function Main() {
  const members = useLiveQuery(() => db.members.toArray(), [], EMPTY_M);
  const relations = useLiveQuery(() => db.relations.toArray(), [], EMPTY_R);
  const rf = useReactFlow();
  const initialized = useNodesInitialized();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ kind: AddKind; anchor?: Member } | null>(null);
  const [importing, setImporting] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const [cloud, setCloud] = useState<CloudState>(() => getCloudState());
  const [fitSignal, setFitSignal] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const restoreRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const unsub = subscribeCloud(setCloud);
    seedIfFirstTime().then(() => initCloud());
    return unsub;
  }, []);

  const layout = useMemo(() => buildLayout(members, relations), [members, relations]);
  // 受控节点：保留 React Flow 已测量的尺寸，避免数据变化后节点被重置为 hidden
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return layout.nodes.map((n) => {
        const base =
          n.type === 'member'
            ? { ...n, data: { ...n.data, selected: n.id === selectedId, highlight: n.id === highlightId } }
            : n;
        const o = old.get(n.id);
        return o?.measured ? { ...base, measured: o.measured } : base;
      });
    });
  }, [layout, selectedId, highlightId, setNodes]);

  const memberCount = members.length;
  useEffect(() => {
    const t = setTimeout(() => rf.fitView({ padding: 0.2, duration: 300, maxZoom: 1.1 }), 120);
    return () => clearTimeout(t);
  }, [memberCount, fitSignal, initialized, rf]);

  const selected = members.find((m) => m.id === selectedId) ?? null;
  const hasDemo = members.some((m) => m.id.startsWith('demo-'));

  const locate = (id: string) => {
    const n = layout.nodes.find((x) => x.id === id);
    if (!n) return;
    setSelectedId(id);
    setHighlightId(id);
    rf.setCenter(n.position.x + CARD_W / 2, n.position.y + CARD_H / 2, { zoom: 1, duration: 600 });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHighlightId(null), 3500);
    setQuery('');
    setMobileSearch(false);
  };

  const matches = query.trim() ? members.filter((m) => m.name.includes(query.trim())).slice(0, 8) : [];

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { notify((e as Error).message || '操作失败', 'err'); } finally { setBusy(''); }
  };

  const onRestore = async (f?: File) => {
    if (!f) return;
    if (!confirm('恢复备份将【覆盖】当前所有数据，确定继续吗？（建议先导出一份当前备份）')) return;
    try {
      await restoreBackup(JSON.parse(await f.text()));
      setSelectedId(null);
      setFitSignal((s) => s + 1);
      notify('备份已恢复');
    } catch (e) {
      notify((e as Error).message || '恢复失败', 'err');
    }
  };

  const doBackup = async () => {
    downloadBlob(
      new Blob([JSON.stringify(await buildBackup(), null, 2)], { type: 'application/json' }),
      `家谱备份-${dateStamp()}.json`,
    );
    notify('备份已导出');
  };

  const doClearDemo = async () => {
    if (confirm('确定清空示例数据吗？（不影响你自己添加或导入的成员）')) {
      await clearDemo();
      setSelectedId(null);
      notify('示例数据已清空');
    }
  };

  const cloudBadge = cloud.userId
    ? cloud.status === 'syncing'
      ? { dot: 'bg-amber-400 animate-pulse', text: '同步中' }
      : cloud.status === 'error'
        ? { dot: 'bg-red-500', text: '同步异常' }
        : { dot: 'bg-emerald-500', text: '已同步' }
    : { dot: 'bg-stone-300', text: '云同步' };

  return (
    <div className="flex h-full flex-col">
      <header className="z-40 border-b border-orange-100 bg-white/95 px-3 py-2.5 backdrop-blur sm:px-5 sm:py-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <span className="text-xl sm:text-2xl">🌳</span>
            <h1 className="truncate text-base sm:text-lg font-bold tracking-wide text-stone-800">家庭族谱</h1>
            <span className="shrink-0 rounded-full bg-orange-100 px-2 py-0.5 text-xs text-orange-700">{memberCount} 人</span>
          </div>

          {/* 桌面端搜索框 */}
          <div className="relative hidden md:block">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && matches[0] && locate(matches[0].id)}
              placeholder="🔍 按姓名搜索并定位…"
              className="w-56 rounded-full border border-stone-200 bg-stone-50 px-4 py-1.5 text-sm outline-none focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-200"
            />
            {query.trim() && (
              <div className="absolute left-0 top-full mt-1 w-60 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
                {matches.length === 0 ? (
                  <div className="px-4 py-3 text-sm text-stone-400">没有找到匹配的成员</div>
                ) : (
                  matches.map((m) => (
                    <button key={m.id} onClick={() => locate(m.id)} className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-orange-50">
                      <span>{m.name}</span>
                      <span className="text-xs text-stone-400">{m.birth?.slice(0, 4)} {m.city}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            {/* 手机端搜索切换按钮 */}
            <button
              onClick={() => setMobileSearch((v) => !v)}
              className={btn + ' md:hidden !px-2.5'}
              title="搜索成员"
            >
              🔍
            </button>

            {/* 云端同步按钮（手机/桌面均常驻） */}
            <button
              onClick={() => setCloudOpen(true)}
              className={`${btn} !px-2.5 sm:!px-3 ${cloud.userId ? '!border-emerald-200 !bg-emerald-50/60' : ''}`}
              title={cloud.userEmail ? `已登录：${cloud.userEmail}` : '点击配置或登录多端云同步'}
            >
              <i className={`h-2 w-2 rounded-full ${cloudBadge.dot}`} />
              <span>☁️</span>
              <span className="hidden xs:inline sm:inline text-xs sm:text-sm">{cloudBadge.text}</span>
            </button>

            {/* 添加成员主按钮 */}
            <button
              className={btn + ' !border-orange-500 !bg-orange-500 !text-white hover:!bg-orange-600 !px-2.5 sm:!px-3'}
              onClick={() => setAdding({ kind: 'root' })}
            >
              ＋ <span className="hidden sm:inline">添加成员</span><span className="sm:hidden">添加</span>
            </button>

            {/* 桌面端完整工具栏 (xl 及以上直接展开) */}
            <div className="hidden xl:flex items-center gap-2">
              <button className={btn} onClick={downloadTemplate}>📥 下载标准模板</button>
              <button className={btn} onClick={() => setImporting(true)}>📤 导入表格</button>
              <button className={btn} disabled={!!busy} onClick={() => run('png', async () => { await exportPng(rf.getNodes()); notify('PNG 已导出'); })}>
                🖼 {busy === 'png' ? '生成中…' : '导出 PNG'}
              </button>
              <button className={btn} disabled={!!busy} onClick={() => run('pdf', async () => { await exportPdf(rf.getNodes()); notify('PDF 已导出'); })}>
                📄 {busy === 'pdf' ? '生成中…' : '导出 PDF'}
              </button>
              <button className={btn} onClick={doBackup}>💾 备份</button>
              <button className={btn} onClick={() => restoreRef.current?.click()}>♻️ 恢复</button>
              {hasDemo && (
                <button className={btn + ' !border-red-200 !text-red-600 hover:!bg-red-50'} onClick={doClearDemo}>
                  🧹 清空示例数据
                </button>
              )}
            </div>

            {/* 手机 / 平板端收纳菜单按钮 (xl 以下显示) */}
            <div className="relative xl:hidden">
              <button
                onClick={() => setMobileMenu((v) => !v)}
                className={btn + ' !px-2.5'}
                aria-label="更多功能"
              >
                ☰
              </button>
              {mobileMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMobileMenu(false)} />
                  <div className="absolute right-0 top-full z-50 mt-2 w-52 overflow-hidden rounded-2xl border border-stone-200 bg-white py-1.5 shadow-xl">
                    <button onClick={() => { setMobileMenu(false); setImporting(true); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50">
                      <span>📤</span> 导入 Excel / CSV
                    </button>
                    <button onClick={() => { setMobileMenu(false); downloadTemplate(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50">
                      <span>📥</span> 下载标准模板
                    </button>
                    <div className="my-1 border-t border-stone-100" />
                    <button
                      disabled={!!busy}
                      onClick={() => { setMobileMenu(false); run('png', async () => { await exportPng(rf.getNodes()); notify('PNG 已导出'); }); }}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50 disabled:opacity-50"
                    >
                      <span>🖼</span> {busy === 'png' ? '正在生成 PNG…' : '导出高清 PNG'}
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() => { setMobileMenu(false); run('pdf', async () => { await exportPdf(rf.getNodes()); notify('PDF 已导出'); }); }}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50 disabled:opacity-50"
                    >
                      <span>📄</span> {busy === 'pdf' ? '正在生成 PDF…' : '导出高清 PDF'}
                    </button>
                    <div className="my-1 border-t border-stone-100" />
                    <button onClick={() => { setMobileMenu(false); doBackup(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50">
                      <span>💾</span> 导出 JSON 备份
                    </button>
                    <button onClick={() => { setMobileMenu(false); restoreRef.current?.click(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-stone-700 hover:bg-orange-50">
                      <span>♻️</span> 恢复 JSON 备份
                    </button>
                    {hasDemo && (
                      <>
                        <div className="my-1 border-t border-stone-100" />
                        <button onClick={() => { setMobileMenu(false); doClearDemo(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-red-600 hover:bg-red-50">
                          <span>🧹</span> 清空示例数据
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={(e) => { onRestore(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>

        {/* 手机端展开的搜索栏 */}
        {mobileSearch && (
          <div className="relative mt-2.5 md:hidden">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && matches[0] && locate(matches[0].id)}
              placeholder="🔍 输入姓名搜索并定位…"
              className="w-full rounded-full border border-stone-200 bg-stone-50 px-4 py-2 text-base outline-none focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-200"
            />
            {query.trim() && (
              <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
                {matches.length === 0 ? (
                  <div className="px-4 py-3 text-sm text-stone-400">没有找到匹配的成员</div>
                ) : (
                  matches.map((m) => (
                    <button key={m.id} onClick={() => locate(m.id)} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-orange-50">
                      <span>{m.name}</span>
                      <span className="text-xs text-stone-400">{m.birth?.slice(0, 4)} {m.city}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </header>

      <main className="relative flex-1">
        <ReactFlow
          nodes={nodes}
          onNodesChange={onNodesChange}
          edges={layout.edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          minZoom={0.05}
          maxZoom={2}
          fitView
          onNodeClick={(_, n) => n.type === 'member' && setSelectedId(n.id)}
          onPaneClick={() => setSelectedId(null)}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#e7d9c4" gap={24} />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            className={`!hidden md:!block ${selected ? '!right-[396px]' : ''}`}
            nodeColor={(n) => (n.type === 'member' ? '#fdba74' : 'transparent')}
          />
        </ReactFlow>

        <button
          onClick={() => setFitSignal((s) => s + 1)}
          className="absolute left-14 bottom-4 z-10 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm shadow hover:bg-orange-50"
        >⛶ 一键居中</button>

        {memberCount === 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-stone-400">
            <div className="text-6xl">🌱</div>
            <div className="mt-3 text-lg">族谱还是空的</div>
            <div className="text-sm">点击右上角「＋ 添加」或「☁️ 云同步」开始</div>
          </div>
        )}

        {selected && (
          <Drawer
            key={selected.id + JSON.stringify(selected)}
            member={selected}
            members={members}
            relations={relations}
            onClose={() => setSelectedId(null)}
            onSelect={locate}
            onAdd={(kind) => setAdding({ kind, anchor: selected })}
          />
        )}
      </main>

      {adding && (
        <AddMemberDialog
          kind={adding.kind}
          anchor={adding.anchor}
          members={members}
          relations={relations}
          onClose={() => setAdding(null)}
          onCreated={(id) => setTimeout(() => locate(id), 300)}
        />
      )}
      {importing && <ImportDialog members={members} onClose={() => setImporting(false)} onDone={() => setFitSignal((s) => s + 1)} />}
      {cloudOpen && <CloudSyncDialog cloud={cloud} onClose={() => setCloudOpen(false)} />}
      <Toaster />
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Main />
    </ReactFlowProvider>
  );
}
