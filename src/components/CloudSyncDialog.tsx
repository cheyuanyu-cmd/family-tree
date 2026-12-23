import { useState } from 'react';
import {
  buildMobileShareLink,
  pullFromCloud,
  pushToCloud,
  SCHEMA_FIX_SQL,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  type CloudState,
} from '../cloud';
import { notify } from '../utils';

interface Props {
  cloud: CloudState;
  onClose: () => void;
  onSignedOut?: () => void;
}

const input =
  'h-[42px] sm:h-[38px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200';

export default function CloudSyncDialog({ cloud, onClose, onSignedOut }: Props) {
  const [clearOnLogout, setClearOnLogout] = useState(false);

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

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
      notify('已复制访问链接！发到手机打开后直接登录即可同步');
    } catch {
      notify('复制失败，请手动复制浏览器地址栏链接', 'err');
    }
  };

  const copyFixSql = async () => {
    try {
      await navigator.clipboard.writeText(SCHEMA_FIX_SQL);
      notify('已复制修复 SQL！请去 Supabase 后台 SQL Editor 粘贴并点击 Run');
    } catch {
      notify('复制失败，请复制仓库中的 supabase/schema.sql', 'err');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div
        className="max-h-[90dvh] w-full sm:max-w-md overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-stone-200 sm:hidden" />
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">☁️</span>
            <h3 className="text-lg font-semibold text-stone-800">账号保护与云端同步</h3>
          </div>
          <button onClick={onClose} className="rounded-full p-1 text-2xl leading-none text-stone-400 hover:bg-stone-100">
            ×
          </button>
        </div>

        {!cloud.configured ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl bg-stone-50 p-4 text-sm leading-relaxed text-stone-600">
              <div className="mb-1.5 font-medium text-stone-800">当前运行在纯本地离线模式</div>
              <p className="text-xs text-stone-500">
                本站点暂未开启云端同步服务，你的族谱数据已安全保存在当前浏览器本地。如需跨设备迁移，可使用顶部菜单中的「导出 / 恢复 JSON 备份」功能。
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-orange-500 px-5 py-2 text-sm font-medium text-white hover:bg-orange-600"
              >
                我知道了
              </button>
            </div>
          </div>
        ) : !cloud.userId ? (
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

            <div className="flex items-center justify-center pt-1 text-xs text-stone-500">
              <button type="button" onClick={copyMobileLink} className="text-orange-600 hover:underline">
                📱 复制手机访问链接
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-emerald-900">{cloud.userEmail}</span>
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
                <div className="mt-2 space-y-2 rounded-lg bg-red-50 p-2.5 text-xs text-red-700">
                  <div>{cloud.errorMsg}</div>
                  {cloud.needsSchemaSql && (
                    <button
                      type="button"
                      onClick={copyFixSql}
                      className="w-full rounded-lg bg-red-600 py-1.5 font-medium text-white hover:bg-red-700"
                    >
                      📋 一键复制修复 SQL（去 Supabase SQL Editor 运行）
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => pullFromCloud(false)}
                disabled={cloud.status === 'syncing'}
                className="rounded-xl border border-stone-200 bg-stone-50 py-2.5 text-sm text-stone-700 hover:border-orange-200 hover:bg-orange-50 disabled:opacity-50"
              >
                ⬇️ 从云端拉取
              </button>
              <button
                onClick={() => pushToCloud(false)}
                disabled={cloud.status === 'syncing'}
                className="rounded-xl border border-stone-200 bg-stone-50 py-2.5 text-sm text-stone-700 hover:border-orange-200 hover:bg-orange-50 disabled:opacity-50"
              >
                ⬆️ 上传本机数据
              </button>
            </div>

            <button
              onClick={copyMobileLink}
              className="w-full rounded-xl border border-orange-200 bg-orange-50 py-2.5 text-sm font-medium text-orange-700 hover:bg-orange-100"
            >
              📱 复制手机访问链接（手机打开直接登录）
            </button>

            <label className="flex items-center gap-2 pt-1 text-xs text-stone-500">
              <input
                type="checkbox"
                checked={clearOnLogout}
                onChange={(e) => setClearOnLogout(e.target.checked)}
                className="rounded border-stone-300 text-orange-500 focus:ring-orange-400"
              />
              退出登录时一并清空本机浏览器缓存（公共设备推荐勾选）
            </label>

            <div className="flex items-center justify-end border-t border-stone-100 pt-3 text-xs text-stone-500">
              <button
                onClick={async () => {
                  await signOutCloud(clearOnLogout);
                  onClose();
                  onSignedOut?.();
                }}
                className="font-medium text-red-500 hover:underline"
              >
                退出登录并锁定
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
