import React, { useEffect, useState } from 'react';
import { Check, Cloud, Copy, Link2, RefreshCw, Unlink, Upload, X } from 'lucide-react';
import type { AuthResponse, AuthUser } from '../api/client';
import type { PartnerInfo } from '../types/expense';

interface AccountSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser | null;
  partner: PartnerInfo | null;
  localExpenseCount: number;
  onLogin: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onRegister: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onManualSyncLocal: () => Promise<number>;
  onCreatePairCode: () => Promise<{ code: string; expiresInSeconds: number }>;
  onJoinPairCode: (code: string) => Promise<void>;
  onUnpairPartner: () => Promise<void>;
  onRefreshCloud: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export const AccountSyncModal: React.FC<AccountSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  partner,
  localExpenseCount,
  onLogin,
  onRegister,
  onManualSyncLocal,
  onCreatePairCode,
  onJoinPairCode,
  onUnpairPartner,
  onRefreshCloud,
  onLogout,
}) => {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('register');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [syncLocalChecked, setSyncLocalChecked] = useState(true);

  const [pairInput, setPairInput] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setNotice(null);
      setConfirmUnpair(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSwitchAuthTab = (tab: 'login' | 'register') => {
    setAuthTab(tab);
    setSyncLocalChecked(tab === 'register');
    setError(null);
    setNotice(null);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const cleanName = username.trim();
    if (!cleanName || !password) {
      setError('请输入账号和密码');
      return;
    }
    setBusyAction('auth');
    setError(null);
    setNotice(null);
    try {
      const shouldSync = syncLocalChecked && localExpenseCount > 0;
      if (authTab === 'register') {
        await onRegister(cleanName, password, shouldSync);
      } else {
        await onLogin(cleanName, password, shouldSync);
      }
      setPassword('');
      setNotice(shouldSync ? '已登录并同步本地账单到云端' : '已切换为云端账单模式');
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualSync = async () => {
    if (busyAction) return;
    setBusyAction('sync');
    setError(null);
    setNotice(null);
    try {
      const count = await onManualSyncLocal();
      setNotice(`已同步 ${count} 笔本地记录到云端`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCode = async () => {
    if (busyAction) return;
    setBusyAction('pair-create');
    setError(null);
    setNotice(null);
    try {
      const res = await onCreatePairCode();
      setGeneratedCode(res.code);
      setCopiedCode(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成配对码失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setError('未能自动复制，请长按配对码手动复制');
    }
  };

  const handleJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const clean = pairInput.trim().toUpperCase();
    if (clean.length !== 6) {
      setError('请输入 6 位有效配对码');
      return;
    }
    setBusyAction('pair-join');
    setError(null);
    setNotice(null);
    try {
      await onJoinPairCode(clean);
      setPairInput('');
      setGeneratedCode(null);
      setNotice('绑定成功，现在可以查看对方的账单了');
    } catch (err) {
      setError(err instanceof Error ? err.message : '绑定失败，请核对配对码');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnpair = async () => {
    if (busyAction) return;
    setBusyAction('unpair');
    setError(null);
    setNotice(null);
    try {
      await onUnpairPartner();
      setConfirmUnpair(false);
      setNotice('已解除双人共享绑定');
    } catch (err) {
      setError(err instanceof Error ? err.message : '解除绑定失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefresh = async () => {
    if (busyAction) return;
    setBusyAction('refresh');
    setError(null);
    setNotice(null);
    try {
      await onRefreshCloud();
      setNotice('已更新最新云端账单');
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogoutClick = async () => {
    if (busyAction) return;
    setBusyAction('logout');
    setError(null);
    setNotice(null);
    try {
      await onLogout();
      setGeneratedCode(null);
      setConfirmUnpair(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '退出失败');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="云端同步与双人共享"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Mobile Sheet Handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-200" />
        </div>

        {/* Sticky Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-4 h-4 text-emerald-800 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 tracking-tight truncate">
              {user ? '云端账号与双人共享' : '云端同步（可选）'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭账号与同步窗口"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-4 sm:px-5 py-4 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800">
              {error}
            </div>
          )}
          {notice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900">
              {notice}
            </div>
          )}

          {!user ? (
            <>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                不登录时数据自动保存在本机浏览器。注册或登录后，可将本地记录同步到云端，并与另一半互看账单。
              </p>

              {/* Login / Register Segmented Control */}
              <div
                role="tablist"
                aria-label="登录或注册"
                className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === 'register'}
                  onClick={() => handleSwitchAuthTab('register')}
                  className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap ${
                    authTab === 'register'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  注册账号
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === 'login'}
                  onClick={() => handleSwitchAuthTab('login')}
                  className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap ${
                    authTab === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  已有账号登录
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="sync-username"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    账号名称
                  </label>
                  <input
                    id="sync-username"
                    type="text"
                    autoComplete="username"
                    maxLength={32}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="2-32 位中英文、数字或下划线"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sync-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    密码
                  </label>
                  <input
                    id="sync-password"
                    type="password"
                    autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 6 位字符"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                {localExpenseCount > 0 && (
                  <label className="flex items-center gap-2.5 min-h-[40px] text-xs sm:text-sm text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={syncLocalChecked}
                      onChange={(e) => setSyncLocalChecked(e.target.checked)}
                      className="w-4 h-4 accent-slate-900 rounded"
                    />
                    <span>
                      同时将本机当前 <span className="font-num font-semibold">{localExpenseCount}</span> 笔账单同步到云端
                    </span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={busyAction === 'auth'}
                  className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-medium disabled:opacity-50"
                >
                  {busyAction === 'auth'
                    ? '正在处理...'
                    : authTab === 'register'
                      ? '注册并启用云同步'
                      : '登录并加载云端账单'}
                </button>
              </form>
            </>
          ) : (
            <div className="space-y-5">
              {/* Account Summary */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">当前云端账号</div>
                    <div className="mt-0.5 text-sm sm:text-base font-bold text-slate-900 truncate">
                      {user.username}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleRefresh}
                    className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
                    />
                    <span>刷新云端</span>
                  </button>
                </div>

                {localExpenseCount > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleManualSync}
                    className="w-full min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-800 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-800" />
                    <span>
                      {busyAction === 'sync'
                        ? '正在补传...'
                        : `补传本机离线账单（${localExpenseCount} 笔）`}
                    </span>
                  </button>
                )}
              </div>

              {/* Two-Person Pairing Section */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Link2 className="w-3.5 h-3.5 text-emerald-800" />
                  <span>双人共享账单</span>
                </div>

                {partner ? (
                  <div className="p-3.5 rounded-xl border border-slate-200 space-y-3">
                    <div className="space-y-1">
                      <div className="text-xs text-slate-500">已绑定共享对象</div>
                      <div className="text-sm sm:text-base font-bold text-slate-900">
                        {partner.username}
                      </div>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        可在首页切换「我的 / 对方」查看账单；对方页面为只读模式，在「我的」中可正常记账与修改。
                      </p>
                    </div>

                    {!confirmUnpair ? (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => setConfirmUnpair(true)}
                        className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>解除绑定</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handleUnpair}
                          className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
                        >
                          {busyAction === 'unpair' ? '正在解除...' : '确认解除绑定'}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => setConfirmUnpair(false)}
                          className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-medium whitespace-nowrap"
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Generate Pair Code */}
                    <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                      <div className="text-xs text-slate-600">
                        方式一：生成 6 位配对码发给对方（15 分钟内有效）
                      </div>

                      {generatedCode ? (
                        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="font-num text-lg font-bold tracking-[0.2em] text-slate-900 pl-1">
                            {generatedCode}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 whitespace-nowrap"
                            >
                              {copiedCode ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                                  <span>已复制</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>复制</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={handleCreateCode}
                              className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 whitespace-nowrap"
                            >
                              换一个
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handleCreateCode}
                          className="w-full min-h-[42px] rounded-xl bg-slate-100 text-xs sm:text-sm font-medium text-slate-900 disabled:opacity-50"
                        >
                          {busyAction === 'pair-create' ? '正在生成...' : '生成我的配对码'}
                        </button>
                      )}
                    </div>

                    {/* Enter Partner Code */}
                    <form
                      onSubmit={handleJoinCode}
                      className="p-3.5 rounded-xl border border-slate-200 space-y-2.5"
                    >
                      <label
                        htmlFor="pair-code-input"
                        className="block text-xs text-slate-600"
                      >
                        方式二：输入对方发来的 6 位配对码
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="pair-code-input"
                          type="text"
                          maxLength={6}
                          value={pairInput}
                          onChange={(e) => setPairInput(e.target.value.toUpperCase())}
                          placeholder="例如 A7K9P2"
                          className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white font-num text-[16px] tracking-widest uppercase text-slate-900 placeholder:text-slate-400 placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-slate-900"
                        />
                        <button
                          type="submit"
                          disabled={Boolean(busyAction) || pairInput.trim().length < 6}
                          className="min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          {busyAction === 'pair-join' ? '绑定中...' : '绑定'}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>

              {/* Logout */}
              <div className="border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleLogoutClick}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-slate-700 disabled:opacity-50"
                >
                  退出登录（切回本机存储模式）
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Re-export AuthResponse type reference if consumed externally
export type { AuthResponse };
