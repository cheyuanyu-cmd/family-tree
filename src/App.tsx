import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, useNodesState, useNodesInitialized, type Node, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useLiveQuery } from 'dexie-react-hooks';
import { buildBackup, clearDemo, db, restoreBackup, seedIfFirstTime } from './db';
import {
  dismissPasswordRecovery,
  getCloudState,
  initCloud,
  pullFromCloud,
  SCHEMA_FIX_SQL,
  subscribeCloud,
  updateRecoveredPassword,
  type CloudState,
} from './cloud';
import { buildLayout, CARD_H, CARD_W } from './layout';
import { JunctionNode, MemberNodeView } from './components/nodes';
import Drawer from './components/Drawer';
import AddMemberDialog, { type AddKind } from './components/AddMemberDialog';
import ImportDialog from './components/ImportDialog';
import CloudSyncDialog from './components/CloudSyncDialog';
import AuthGate from './components/AuthGate';
import Toaster from './components/Toaster';
import { downloadTemplate } from './importer';
import { exportPdf, exportPng } from './exporter';
import { dateStamp, downloadBlob, notify } from './utils';
import type { Member, Relation } from './types';

const nodeTypes = { member: MemberNodeView, junction: JunctionNode };
const EMPTY_M: Member[] = [];
const EMPTY_R: Relation[] = [];

const btn =
  'inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-700 shadow-sm transition hover:border-orange-300 hover:bg-orange-50 disabled:opacity-50';

function Main({ cloud, onRequireAuth }: { cloud: CloudState; onRequireAuth: () => void }) {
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
  const [fitSignal, setFitSignal] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const restoreRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const layout = useMemo(() => buildLayout(members, relations), [members, relations]);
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

  const copyFixSql = async () => {
    try {
      await navigator.clipboard.writeText(SCHEMA_FIX_SQL);
      notify('已复制修复 SQL！请到 Supabase SQL Editor 粘贴运行后再点「重试同步」');
    } catch {
      notify('复制失败，请打开仓库中的 supabase/schema.sql 复制', 'err');
    }
  };

  const cloudBadge = cloud.userId
    ? cloud.status === 'syncing'
      ? { dot: 'bg-amber-400 animate-pulse', text: '同步中' }
      : cloud.status === 'error'
        ? { dot: 'bg-red-500', text: '同步异常' }
        : { dot: 'bg-emerald-500', text: '已同步' }
    : cloud.configured
      ? { dot: 'bg-amber-400', text: '离线模式' }
      : { dot: 'bg-stone-300', text: '云同步' };

  return (
    <div className="flex h-full flex-col">
      <header className="z-40 border-b border-orange-100 bg-white/95 px-2.5 py-2.5 backdrop-blur sm:px-5 sm:py-3">
        <div className="flex items-center gap-1.5 sm:gap-3">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <span className="shrink-0 text-lg sm:text-2xl">🌳</span>
            <h1 className="truncate text-[15px] font-bold tracking-tight text-stone-800 sm:text-lg sm:tracking-wide">家庭族谱</h1>
            <span className="shrink-0 rounded-full bg-orange-100 px-1.5 py-0.5 text-[11px] text-orange-700 sm:px-2 sm:text-xs">{memberCount} 人</span>
          </div>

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

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <button onClick={() => setMobileSearch((v) => !v)} className={btn + ' !px-2 md:hidden'} title="搜索成员">
              🔍
            </button>

            <button
              onClick={() => (cloud.configured && !cloud.userId ? onRequireAuth() : setCloudOpen(true))}
              className={`${btn} !px-2 sm:!px-3 ${
                cloud.userId
                  ? cloud.status === 'error'
                    ? '!border-red-200 !bg-red-50/70'
                    : '!border-emerald-200 !bg-emerald-50/60'
                  : ''
              }`}
              title={cloud.userEmail ? `已登录：${cloud.userEmail}` : '账号保护与多端云同步'}
            >
              <i className={`h-2 w-2 rounded-full ${cloudBadge.dot}`} />
              <span>☁️</span>
              <span className="hidden text-sm sm:inline">{cloudBadge.text}</span>
            </button>

            <button
              className={btn + ' !border-orange-500 !bg-orange-500 !px-2.5 !text-white hover:!bg-orange-600 sm:!px-3'}
              onClick={() => setAdding({ kind: 'root' })}
            >
              ＋ <span className="hidden sm:inline">添加成员</span><span className="sm:hidden">添加</span>
            </button>

            <div className="hidden items-center gap-2 xl:flex">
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

            <div className="relative xl:hidden">
              <button onClick={() => setMobileMenu((v) => !v)} className={btn + ' !px-2'} aria-label="更多功能">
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

      {/* 数据库权限 / 建表修复快捷横幅 */}
      {cloud.userId && cloud.status === 'error' && cloud.needsSchemaSql && (
        <div className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
          <span>⚠️ {cloud.errorMsg}</span>
          <div className="flex items-center gap-2">
            <button
              onClick={copyFixSql}
              className="rounded-lg bg-red-600 px-3 py-1 font-medium text-white hover:bg-red-700"
            >
              📋 一键复制修复 SQL
            </button>
            <button
              onClick={() => pullFromCloud(false)}
              className="rounded-lg border border-red-300 bg-white px-2.5 py-1 text-red-700 hover:bg-red-100"
            >
              🔄 重试同步
            </button>
          </div>
        </div>
      )}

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
          className="absolute bottom-4 left-14 z-10 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm shadow hover:bg-orange-50"
        >⛶ 一键居中</button>

        {memberCount === 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-stone-400">
            <div className="text-6xl">🌱</div>
            <div className="mt-3 text-lg">族谱还是空的</div>
            <div className="text-sm">点击右上角「＋ 添加」或导入 Excel 表格开始</div>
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
      {cloudOpen && (
        <CloudSyncDialog
          cloud={cloud}
          onClose={() => setCloudOpen(false)}
          onSignedOut={onRequireAuth}
        />
      )}
    </div>
  );
}

function PasswordRecoveryModal() {
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwd.length < 6) return notify('新密码至少 6 位', 'err');
    setBusy(true);
    try {
      await updateRecoveredPassword(pwd);
    } catch (err) {
      notify((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-2xl">
        <h3 className="text-lg font-semibold text-stone-800">🔑 设置新密码</h3>
        <input
          type="password"
          required
          minLength={6}
          autoFocus
          placeholder="输入至少 6 位新密码"
          value={pwd}
          onChange={(e) => setPwd(e.target.value)}
          className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={dismissPasswordRecovery}
            className="rounded-xl px-4 py-2 text-sm text-stone-500 hover:bg-stone-100"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
          >
            {busy ? '保存中…' : '确认修改'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function App() {
  const [cloud, setCloud] = useState<CloudState>(() => getCloudState());
  const [offlineBypass, setOfflineBypass] = useState(false);

  useEffect(() => {
    const unsub = subscribeCloud(setCloud);
    const initial = getCloudState();
    if (!initial.configured) {
      seedIfFirstTime().then(() => initCloud());
    } else {
      initCloud();
    }
    return unsub;
  }, []);

  // 会话异步校验中：展示轻量加载守卫，防止未登录画面闪烁
  if (cloud.authLoading) {
    return (
      <div className="flex h-[100dvh] w-full flex-col items-center justify-center bg-[#fffaf3] text-stone-500">
        <div className="text-4xl animate-bounce">🌳</div>
        <div className="mt-3 text-sm">正在验证安全登录会话…</div>
        <Toaster />
      </div>
    );
  }

  // Protected Route Guard：已配置 Supabase 且未登录（且未主动选择本地离线模式）时拦截到登录保护页
  if (cloud.configured && !cloud.userId && !offlineBypass) {
    return (
      <>
        <AuthGate
          cloud={cloud}
          onUseOffline={() => {
            seedIfFirstTime();
            setOfflineBypass(true);
          }}
        />
        {cloud.passwordRecovery && <PasswordRecoveryModal />}
        <Toaster />
      </>
    );
  }

  return (
    <ReactFlowProvider>
      <Main cloud={cloud} onRequireAuth={() => setOfflineBypass(false)} />
      {cloud.passwordRecovery && <PasswordRecoveryModal />}
      <Toaster />
    </ReactFlowProvider>
  );
}
