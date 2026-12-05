import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { loginAccount, registerAccount, type AuthResponse } from '../api/client';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setErrorMsg('请输入账号');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('密码至少需要 6 位');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setErrorMsg('两次输入的密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      const result =
        mode === 'login'
          ? await loginAccount(trimmedUser, password)
          : await registerAccount(trimmedUser, password);
      onAuthenticated(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#1a1a22] flex flex-col items-center justify-center px-4 py-8 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="w-full max-w-sm bg-[#fbfbfa] border border-slate-200 rounded-2xl p-6 sm:p-7">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <img
            src="/icon.svg"
            alt="达西记账图标"
            className="w-12 h-12 rounded-xl"
            referrerPolicy="no-referrer"
          />
          <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-900">
            达西记账
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            登录后账单同步至云端存储
          </p>
        </div>

        {/* Mode Segmented Tabs */}
        <div
          role="tablist"
          aria-label="登录或注册"
          className="mt-6 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold ${
              mode === 'login'
                ? 'bg-[#fbfbfa] text-slate-900 shadow-xs'
                : 'text-slate-500'
            }`}
          >
            登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold ${
              mode === 'register'
                ? 'bg-[#fbfbfa] text-slate-900 shadow-xs'
                : 'text-slate-500'
            }`}
          >
            注册账号
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="auth-username"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              账号
            </label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              maxLength={32}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setErrorMsg('');
              }}
              placeholder="输入 2-32 位账号名称"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-[#fbfbfa] focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              密码
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                maxLength={128}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrorMsg('');
                }}
                placeholder="至少 6 位密码"
                className="w-full h-11 pl-3.5 pr-11 rounded-xl bg-slate-50 border border-slate-200 text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-[#fbfbfa] focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {mode === 'register' && (
            <div>
              <label
                htmlFor="auth-confirm-password"
                className="block text-xs font-medium text-slate-600 mb-1.5"
              >
                确认密码
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setErrorMsg('');
                }}
                placeholder="再次输入密码"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-[#fbfbfa] focus:border-emerald-500"
              />
            </div>
          )}

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-rose-600">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-50"
          >
            {submitting
              ? mode === 'login'
                ? '登录中...'
                : '注册中...'
              : mode === 'login'
                ? '登录'
                : '注册并进入'}
          </button>
        </form>

        <div className="mt-5 flex justify-center">
          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
};
