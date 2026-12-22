import { useState } from 'react';
import {
  clearSupabaseConfig,
  saveSupabaseConfig,
  sendPasswordReset,
  signInWithEmail,
  signUpWithEmail,
  type CloudState,
} from '../cloud';
import { notify } from '../utils';

interface Props {
  cloud: CloudState;
  onUseOffline: () => void;
}

const input =
  'w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base sm:text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200';

export default function AuthGate({ cloud, onUseOffline }: Props) {
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [showConfig, setShowConfig] = useState(!cloud.configured);
  const [url, setUrl] = useState(cloud.url);
  const [anonKey, setAnonKey] = useState(cloud.anonKey);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveSupabaseConfig(url, anonKey);
      setShowConfig(false);
      notify('Supabase 服务器已连接');
    } catch (err) {
      notify((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return notify('请输入邮箱地址', 'err');
    setBusy(true);
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email);
        setMode('login');
      } else {
        if (password.length < 6) return notify('密码长度至少 6 位', 'err');
        if (mode === 'login') await signInWithEmail(email, password);
        else await signUpWithEmail(email, password);
      }
    } catch (err) {
      notify((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-[#fffaf3] px-4 py-8">
      <div className="w-full max-w-md rounded-3xl border border-orange-100 bg-white p-6 sm:p-8 shadow-xl">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-3xl shadow-inner">
            🌳
          </div>
          <h1 className="mt-3 text-xl font-bold tracking-wide text-stone-800">家庭族谱 · 私密空间</h1>
          <p className="mt-1 text-xs text-stone-500">
            登录你的专属账号以访问与同步家族成员数据（受 Supabase RLS 加密隔离保护）
          </p>
        </div>

        {showConfig || !cloud.configured ? (
          <form onSubmit={handleSaveConfig} className="mt-6 space-y-3.5">
            <div className="rounded-xl bg-orange-50/80 p-3 text-xs leading-relaxed text-stone-600">
              请填入你的 Supabase 项目地址与公钥（<code>sb_publishable_...</code> 或 <code>anon</code> key，切勿填入 <code>sb_secret_</code> 私钥）：
            </div>
            <label className="block text-sm text-stone-600">
              Supabase Project URL
              <input
                required
                className={input + ' mt-1'}
                placeholder="https://xxxx.supabase.co"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <label className="block text-sm text-stone-600">
              Publishable / Anon Key
              <input
                required
                className={input + ' mt-1 font-mono text-xs'}
                placeholder="sb_publishable_... 或 eyJhbGciOi..."
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
              />
            </label>
            <div className="flex items-center gap-2 pt-2">
              {cloud.configured && (
                <button
                  type="button"
                  onClick={() => setShowConfig(false)}
                  className="rounded-xl px-4 py-2.5 text-sm text-stone-500 hover:bg-stone-100"
                >
                  返回登录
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
                  className="rounded-xl px-3 py-2.5 text-xs text-red-500 hover:bg-red-50"
                >
                  清除配置
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="ml-auto rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-orange-600 disabled:opacity-50"
              >
                保存并继续
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleAuth} className="mt-6 space-y-4">
            {mode !== 'reset' && (
              <div className="flex rounded-xl bg-stone-100 p-1 text-sm">
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className={`flex-1 rounded-lg py-2 font-medium transition ${
                    mode === 'login' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                  }`}
                >
                  账号登录
                </button>
                <button
                  type="button"
                  onClick={() => setMode('signup')}
                  className={`flex-1 rounded-lg py-2 font-medium transition ${
                    mode === 'signup' ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'
                  }`}
                >
                  注册账号
                </button>
              </div>
            )}

            {mode === 'reset' && (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                输入你的注册邮箱，我们将发送一封密码重置链接到你的邮箱。
              </div>
            )}

            <label className="block text-sm text-stone-600">
              邮箱地址
              <input
                type="email"
                required
                autoComplete="email"
                className={input + ' mt-1'}
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>

            {mode !== 'reset' && (
              <label className="block text-sm text-stone-600">
                <span className="flex items-center justify-between">
                  <span>密码</span>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="text-xs text-orange-600 hover:underline"
                    >
                      忘记密码？
                    </button>
                  )}
                </span>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className={input + ' mt-1'}
                  placeholder="至少 6 位密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-50"
            >
              {busy
                ? '请稍候…'
                : mode === 'login'
                  ? '登录进入族谱'
                  : mode === 'signup'
                    ? '注册并进入族谱'
                    : '发送重置密码邮件'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full rounded-xl py-2 text-xs text-stone-500 hover:bg-stone-100"
              >
                返回密码登录
              </button>
            )}

            <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-500">
              <button type="button" onClick={() => setShowConfig(true)} className="hover:text-stone-700 hover:underline">
                ⚙️ 服务器配置
              </button>
              <button type="button" onClick={onUseOffline} className="hover:text-stone-700 hover:underline">
                暂不登录，仅使用本机离线存储 →
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
