import { useState } from 'react';
import {
  buildMobileShareLink,
  clearSupabaseConfig,
  pullFromCloud,
  pushToCloud,
  saveSupabaseConfig,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  type CloudState,
} from '../cloud';
import { notify } from '../utils';

interface Props {
  cloud: CloudState;
  onClose: () => void;
}

const input =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200';

export default function CloudSyncDialog({ cloud, onClose }: Props) {
  const [editingCfg, setEditingCfg] = useState(!cloud.configured);
  const [url, setUrl] = useState(cloud.url);
  const [anonKey, setAnonKey] = useState(cloud.anonKey);

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const onSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveSupabaseConfig(url, anonKey);
      setEditingCfg(false);
      notify('Supabase 连接配置已保存');
    } catch (err) {
      notify((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const onAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || password.length < 6) {
      return notify('请输入邮箱，且密码至少 6 位', 'err');
    }
    setBusy(true);
    try {
      if (mode === 'login') await signInWithEmail(email, password);
      else await signUpWithEmail(email, password);
    } catch (err) {
      notify((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const copyMobileLink = async () => {
    try {
      const link = buildMobileShareLink();
      await navigator.clipboard.writeText(link);
      notify('已复制手机直达链接！发到手机打开后直接登录即可同步');
    } catch {
      notify('复制失败，请手动复制浏览器地址栏链接', 'err');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div
        className="max-h-[90dvh] w-full sm:max-w-md overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2">
            <span className="text-xl">☁️</span>
            <h3 className="text-lg font-semibold text-stone-800">多设备云端同步 (Supabase)</h3>
          </div>
          <button onClick={onClose} className="rounded-full p-1 text-2xl leading-none text-stone-400 hover:bg-stone-100">
            ×
          </button>
        </div>

        {/* 1. Supabase 项目连接配置 */}
        {editingCfg || !cloud.configured ? (
          <form onSubmit={onSaveConfig} className="mt-4 space-y-3">
            <div className="rounded-xl bg-orange-50/80 p-3 text-xs leading-relaxed text-stone-600">
              <div className="font-medium text-orange-800 mb-1">首次配置说明（免费 3 步完成）：</div>
              <ol className="list-decimal pl-4 space-y-0.5">
                <li>在 <b>supabase.com</b> 创建免费项目，进入 <b>SQL Editor</b> 运行仓库中的 <code>supabase/schema.sql</code>。</li>
                <li>在 <b>Project Settings → Data API / API Keys</b> 复制 <b>Project URL</b> 与 <b>anon / publishable key</b> 填入下方。</li>
                <li>配置好后点击「复制手机直达链接」发到微信，手机点开无需重复填 Key，直接登录账号即可互通！</li>
              </ol>
            </div>

            <label className="block text-sm text-stone-600">
              Supabase Project URL
              <input
                className={input + ' mt-1'}
                placeholder="https://xxxx.supabase.co"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <label className="block text-sm text-stone-600">
              Anon / Publishable Key
              <input
                className={input + ' mt-1 font-mono text-xs'}
                placeholder="eyJhbGciOi... 或 sb_publishable_..."
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              {cloud.configured && (
                <button
                  type="button"
                  onClick={() => setEditingCfg(false)}
                  className="rounded-lg px-3 py-2 text-sm text-stone-500 hover:bg-stone-100"
                >
                  取消
                </button>
              )}
              {cloud.customConfig && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearSupabaseConfig();
                    setUrl('');
                    setAnonKey('');
                  }}
                  className="mr-auto rounded-lg px-3 py-2 text-sm text-red-500 hover:bg-red-50"
                >
                  清除本地配置
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
              >
                保存连接配置
              </button>
            </div>
          </form>
        ) : !cloud.userId ? (
          /* 2. 邮箱登录 / 注册 */
          <form onSubmit={onAuth} className="mt-4 space-y-4">
            <div className="flex rounded-xl bg-stone-100 p-1 text-sm">
              <button
                type="button"
                onClick={() => setMode('login')}
                className={`flex-1 rounded-lg py-1.5 font-medium transition ${
                  mode === 'login' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                }`}
              >
                登录已有账号
              </button>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className={`flex-1 rounded-lg py-1.5 font-medium transition ${
                  mode === 'signup' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                }`}
              >
                注册新账号
              </button>
            </div>

            <label className="block text-sm text-stone-600">
              邮箱
              <input
                type="email"
                required
                className={input + ' mt-1'}
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="block text-sm text-stone-600">
              密码（至少 6 位）
              <input
                type="password"
                required
                minLength={6}
                className={input + ' mt-1'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-orange-600 disabled:opacity-50"
            >
              {busy ? '处理中…' : mode === 'login' ? '登录并同步族谱' : '注册并开启云同步'}
            </button>

            <div className="flex items-center justify-between pt-1 text-xs text-stone-500">
              <button type="button" onClick={copyMobileLink} className="text-orange-600 hover:underline">
                📱 复制手机直达链接
              </button>
              <button type="button" onClick={() => setEditingCfg(true)} className="hover:text-stone-700 hover:underline">
                修改服务器配置
              </button>
            </div>
          </form>
        ) : (
          /* 3. 已登录状态面板 */
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-emerald-900 truncate">{cloud.userEmail}</span>
                <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs text-emerald-700">
                  {cloud.status === 'syncing'
                    ? '🔄 同步中…'
                    : cloud.status === 'error'
                      ? '⚠️ 同步异常'
                      : '✓ 自动同步开启'}
                </span>
              </div>
              {cloud.lastSyncedAt && (
                <div className="mt-1 text-xs text-emerald-700/80">最近同步：{cloud.lastSyncedAt}</div>
              )}
              {cloud.errorMsg && (
                <div className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-600">{cloud.errorMsg}</div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => pullFromCloud(false)}
                disabled={cloud.status === 'syncing'}
                className="rounded-xl border border-stone-200 bg-stone-50 py-2.5 text-sm text-stone-700 hover:bg-orange-50 hover:border-orange-200 disabled:opacity-50"
              >
                ⬇️ 从云端拉取
              </button>
              <button
                onClick={() => pushToCloud(false)}
                disabled={cloud.status === 'syncing'}
                className="rounded-xl border border-stone-200 bg-stone-50 py-2.5 text-sm text-stone-700 hover:bg-orange-50 hover:border-orange-200 disabled:opacity-50"
              >
                ⬆️ 上传本机数据
              </button>
            </div>

            <button
              onClick={copyMobileLink}
              className="w-full rounded-xl border border-orange-200 bg-orange-50 py-2.5 text-sm font-medium text-orange-700 hover:bg-orange-100"
            >
              📱 复制手机直达链接（手机打开直接登录）
            </button>

            <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-500">
              <button onClick={() => setEditingCfg(true)} className="hover:text-stone-700 hover:underline">
                服务器设置
              </button>
              <button onClick={signOutCloud} className="text-red-500 hover:underline">
                退出登录
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
