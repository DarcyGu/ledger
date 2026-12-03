import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import {
  Camera,
  Check,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type { AuthUser } from '../api/client';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ExchangeRateInfo, PartnerInfo } from '../types/expense';
import { compressAvatarFile } from '../utils/avatar';
import { IosUserIcon } from './IosIcons';

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser | null;
  avatarUrl: string | null;
  partner: PartnerInfo | null;
  localExpenseCount: number;
  audMode: boolean;
  audRateInfo: ExchangeRateInfo;
  isRefreshingRate: boolean;
  onUpdateAvatar: (avatar: string | null) => Promise<void>;
  onToggleAudMode: (enabled: boolean) => void;
  onRefreshAudRate: () => Promise<void>;
  onLogin: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onRegister: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onManualSyncLocal: () => Promise<number>;
  onCreatePairCode: () => Promise<{ code: string; expiresInSeconds: number }>;
  onJoinPairCode: (code: string) => Promise<void>;
  onUnpairPartner: () => Promise<void>;
  onRefreshCloud: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  isOpen,
  onClose,
  user,
  avatarUrl,
  partner,
  localExpenseCount,
  audMode,
  audRateInfo,
  isRefreshingRate,
  onUpdateAvatar,
  onToggleAudMode,
  onRefreshAudRate,
  onLogin,
  onRegister,
  onManualSyncLocal,
  onCreatePairCode,
  onJoinPairCode,
  onUnpairPartner,
  onRefreshCloud,
  onLogout,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const [authTab, setAuthTab] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [syncLocalChecked, setSyncLocalChecked] = useState(true);

  const [pairInput, setPairInput] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [showIOSTip, setShowIOSTip] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setNotice(null);
      setConfirmUnpair(false);
      setShowIOSTip(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => {
    if (info.offset.x > 80 || info.velocity.x > 300) {
      onClose();
    }
  };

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
      setNotice(shouldSync ? '已同步本地账单' : '已登录');
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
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
      setNotice(`已上传 ${count} 笔`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败');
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
      setError(err instanceof Error ? err.message : '生成失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setError('请手动复制配对码');
    }
  };

  const handleJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const clean = pairInput.trim().toUpperCase();
    if (clean.length !== 6) {
      setError('请输入 6 位配对码');
      return;
    }
    setBusyAction('pair-join');
    setError(null);
    setNotice(null);
    try {
      await onJoinPairCode(clean);
      setPairInput('');
      setGeneratedCode(null);
      setNotice('绑定成功');
    } catch (err) {
      setError(err instanceof Error ? err.message : '绑定失败');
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
      setNotice('已解除绑定');
    } catch (err) {
      setError(err instanceof Error ? err.message : '解除失败');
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
      setNotice('已刷新');
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新失败');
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

  const handlePickAvatar = () => {
    if (busyAction) return;
    avatarInputRef.current?.click();
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busyAction) return;

    setBusyAction('avatar');
    setError(null);
    setNotice(null);
    try {
      const dataUrl = await compressAvatarFile(file);
      await onUpdateAvatar(dataUrl);
      setNotice('头像已更新');
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传头像失败');
    } finally {
      setBusyAction(null);
    }
  };

  const showInstallOption = !isInstalled && (isInstallable || isIOS);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="设置"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-950/35 backdrop-blur-[2px]"
          />

          {/* Right Sliding iOS Grouped Drawer */}
          <motion.aside
            initial={{ x: prefersReducedMotion ? 0 : '100%' }}
            animate={{ x: 0 }}
            exit={{ x: prefersReducedMotion ? 0 : '100%' }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 420, damping: 38 }
            }
            drag="x"
            dragConstraints={{ left: 0 }}
            dragElastic={{ left: 0, right: 0.3 }}
            onDragEnd={handleDragEnd}
            className="relative z-10 w-[88vw] max-w-[360px] h-full bg-[#F2F2F7] shadow-2xl flex flex-col pt-[env(safe-area-inset-top)] pb-[var(--safe-bottom)]"
          >
            {/* iOS Navigation Bar */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200/70 bg-[#F2F2F7]/90 backdrop-blur-md shrink-0">
              <h2 className="text-[17px] font-semibold text-slate-900 tracking-tight pl-1">
                设置
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭设置"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-200/70"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable iOS Grouped List */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarFileChange}
                className="hidden"
                aria-label="选择头像图片"
              />

              {error && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 text-xs text-rose-700">
                  {error}
                </div>
              )}
              {notice && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 text-xs text-emerald-800">
                  {notice}
                </div>
              )}

              {!user ? (
                <>
                  <div className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-slate-500">头像</div>
                    <div className="bg-white rounded-2xl overflow-hidden">
                      <div className="flex items-center justify-between gap-3 px-4 min-h-[56px]">
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handlePickAvatar}
                          aria-label="上传头像"
                          className="relative flex items-center gap-3 min-w-0 text-left active:opacity-80 disabled:opacity-50"
                        >
                          <div className="relative w-10 h-10 shrink-0">
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt="用户头像"
                                className="w-10 h-10 rounded-full object-cover ring-1 ring-slate-200/80"
                              />
                            ) : (
                              <IosUserIcon className="w-10 h-10 text-slate-400" />
                            )}
                            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white shadow-xs ring-1 ring-slate-200/80 flex items-center justify-center">
                              <Camera className="w-2.5 h-2.5 text-slate-600" />
                            </span>
                          </div>
                          <span className="text-[15px] text-slate-800">
                            {avatarUrl ? '当前头像' : '默认图标'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handlePickAvatar}
                          className="min-h-[32px] px-3 rounded-xl bg-emerald-500 text-white text-xs font-semibold active:opacity-85 disabled:opacity-45 shrink-0"
                        >
                          {busyAction === 'avatar'
                            ? '上传中...'
                            : avatarUrl
                              ? '更换'
                              : '上传头像'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="px-1 text-xs font-medium text-slate-500">云端账号</div>

                  {/* Segmented Tab */}
                  <div
                    role="tablist"
                    aria-label="登录或注册"
                    className="grid grid-cols-2 gap-1 p-1 bg-slate-200/75 rounded-xl"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authTab === 'register'}
                      onClick={() => handleSwitchAuthTab('register')}
                      className={`min-h-[36px] rounded-lg text-xs font-medium ${
                        authTab === 'register'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      注册
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authTab === 'login'}
                      onClick={() => handleSwitchAuthTab('login')}
                      className={`min-h-[36px] rounded-lg text-xs font-medium ${
                        authTab === 'login'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      登录
                    </button>
                  </div>

                  <form onSubmit={handleAuthSubmit} className="space-y-3">
                    <div className="bg-white rounded-2xl overflow-hidden divide-y divide-slate-100">
                      <div className="flex items-center px-4 min-h-[48px]">
                        <label
                          htmlFor="settings-username"
                          className="w-14 text-sm text-slate-500 shrink-0"
                        >
                          账号
                        </label>
                        <input
                          id="settings-username"
                          type="text"
                          autoComplete="username"
                          maxLength={32}
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="2-32位字符"
                          className="flex-1 min-w-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center px-4 min-h-[48px]">
                        <label
                          htmlFor="settings-password"
                          className="w-14 text-sm text-slate-500 shrink-0"
                        >
                          密码
                        </label>
                        <input
                          id="settings-password"
                          type="password"
                          autoComplete={
                            authTab === 'register' ? 'new-password' : 'current-password'
                          }
                          maxLength={128}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="至少6位"
                          className="flex-1 min-w-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none"
                        />
                      </div>

                      {localExpenseCount > 0 && (
                        <div className="flex items-center justify-between px-4 min-h-[48px]">
                          <span className="text-sm text-slate-800">
                            同步本地账单 ({localExpenseCount})
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={syncLocalChecked}
                            aria-label="同步本地账单"
                            onClick={() => setSyncLocalChecked((v) => !v)}
                            className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                              syncLocalChecked ? 'bg-emerald-500' : 'bg-slate-200'
                            }`}
                          >
                            <span
                              className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                                syncLocalChecked ? 'translate-x-5.5' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={busyAction === 'auth'}
                      className="w-full min-h-[46px] rounded-2xl bg-emerald-500 text-white text-[15px] font-semibold active:opacity-85 disabled:opacity-45"
                    >
                      {busyAction === 'auth'
                        ? '处理中...'
                        : authTab === 'register'
                          ? '注册'
                          : '登录'}
                    </button>
                  </form>
                  </div>
                </>
              ) : (
                <>
                  {/* Group 1: Account */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-slate-500">账号</div>
                    <div className="bg-white rounded-2xl overflow-hidden divide-y divide-slate-100">
                      <div className="flex items-center justify-between gap-2 px-4 min-h-[60px]">
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handlePickAvatar}
                          aria-label="更换头像"
                          className="flex items-center gap-3 min-w-0 text-left active:opacity-80 disabled:opacity-50"
                        >
                          <div className="relative w-10 h-10 shrink-0">
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt="用户头像"
                                className="w-10 h-10 rounded-full object-cover ring-1 ring-slate-200/80"
                              />
                            ) : (
                              <IosUserIcon className="w-10 h-10 text-emerald-500" />
                            )}
                            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white shadow-xs ring-1 ring-slate-200/80 flex items-center justify-center">
                              <Camera className="w-2.5 h-2.5 text-slate-600" />
                            </span>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[15px] font-semibold text-slate-900 truncate">
                              {user.username}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handlePickAvatar}
                          className="min-h-[32px] px-3 rounded-xl bg-emerald-500 text-white text-xs font-semibold active:opacity-85 disabled:opacity-45 shrink-0"
                        >
                          {busyAction === 'avatar'
                            ? '上传中...'
                            : avatarUrl
                              ? '更换头像'
                              : '上传头像'}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={handleRefresh}
                        className="w-full flex items-center justify-between px-4 min-h-[48px] text-left active:bg-slate-50 disabled:opacity-50"
                      >
                        <span className="text-[15px] text-slate-800">刷新云端</span>
                        <RefreshCw
                          className={`w-4 h-4 text-slate-400 ${
                            busyAction === 'refresh' ? 'animate-spin' : ''
                          }`}
                        />
                      </button>

                      {localExpenseCount > 0 && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={handleManualSync}
                          className="w-full flex items-center justify-between px-4 min-h-[48px] text-left active:bg-slate-50 disabled:opacity-50"
                        >
                          <span className="text-[15px] text-slate-800">
                            上传本地 ({localExpenseCount})
                          </span>
                          <Upload className="w-4 h-4 text-slate-400" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Group 2: Two-Person Sharing */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-slate-500">双人共享</div>
                    <div className="bg-white rounded-2xl overflow-hidden divide-y divide-slate-100">
                      {partner ? (
                        <>
                          <div className="flex items-center justify-between gap-2 px-4 min-h-[48px]">
                            <span className="text-[15px] text-slate-800 shrink-0">已绑定</span>
                            <div className="flex items-center gap-2 min-w-0">
                              {partner.avatar && (
                                <img
                                  src={partner.avatar}
                                  alt={partner.username}
                                  className="w-6 h-6 rounded-full object-cover ring-1 ring-slate-200/80 shrink-0"
                                />
                              )}
                              <span className="text-[15px] font-medium text-slate-500 truncate max-w-[160px]">
                                {partner.username}
                              </span>
                            </div>
                          </div>

                          {!confirmUnpair ? (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => setConfirmUnpair(true)}
                              className="w-full flex items-center justify-between px-4 min-h-[48px] text-[15px] text-rose-600 active:bg-slate-50"
                            >
                              <span>解除绑定</span>
                              <ChevronRight className="w-4 h-4 text-slate-300" />
                            </button>
                          ) : (
                            <div className="flex items-center justify-between gap-2 px-4 min-h-[52px]">
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={handleUnpair}
                                className="flex-1 min-h-[36px] rounded-xl bg-rose-600 text-white text-xs font-medium disabled:opacity-50"
                              >
                                {busyAction === 'unpair' ? '处理中...' : '确认解除'}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() => setConfirmUnpair(false)}
                                className="flex-1 min-h-[36px] rounded-xl bg-slate-100 text-slate-700 text-xs font-medium"
                              >
                                取消
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="px-4 py-3 space-y-2">
                            <div className="flex items-center justify-between min-h-[32px]">
                              <span className="text-[15px] text-slate-800">我的配对码</span>
                              {generatedCode ? (
                                <span className="text-xs text-slate-400">15分钟有效</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(busyAction)}
                                  onClick={handleCreateCode}
                                  className="text-sm font-medium text-emerald-600 disabled:opacity-50"
                                >
                                  {busyAction === 'pair-create' ? '生成中...' : '生成'}
                                </button>
                              )}
                            </div>

                            {generatedCode && (
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <span className="font-num text-lg font-bold tracking-[0.22em] text-slate-900">
                                  {generatedCode}
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={handleCopyCode}
                                    className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-800"
                                  >
                                    {copiedCode ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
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
                                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-600"
                                  >
                                    换一个
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          <form
                            onSubmit={handleJoinCode}
                            className="flex items-center gap-2 px-4 min-h-[52px]"
                          >
                            <input
                              type="text"
                              maxLength={6}
                              value={pairInput}
                              onChange={(e) => setPairInput(e.target.value.toUpperCase())}
                              placeholder="输入对方配对码"
                              aria-label="输入对方配对码"
                              className="flex-1 min-w-0 bg-transparent font-num text-[16px] tracking-widest uppercase text-slate-900 placeholder:text-slate-300 placeholder:tracking-normal focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={Boolean(busyAction) || pairInput.trim().length < 6}
                              className="min-h-[34px] px-3.5 rounded-xl bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 active:opacity-85 disabled:opacity-35"
                            >
                              {busyAction === 'pair-join' ? '...' : '绑定'}
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}

              {/* Optional PWA Install Group */}
              {showInstallOption && (
                <div className="space-y-1.5">
                  <div className="bg-white rounded-2xl overflow-hidden divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        if (isInstallable) {
                          void install();
                        } else {
                          setShowIOSTip((v) => !v);
                        }
                      }}
                      className="w-full flex items-center justify-between px-4 min-h-[48px] text-left active:bg-slate-50"
                    >
                      <span className="text-[15px] text-slate-800">添加到主屏幕</span>
                      <Download className="w-4 h-4 text-slate-400" />
                    </button>
                    {showIOSTip && isIOS && (
                      <div className="px-4 py-3 text-xs text-slate-500 space-y-1">
                        <div>1. 点击 Safari 底部「分享」</div>
                        <div>2. 选择「添加到主屏幕」</div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Currency / AUD Mode Group (Last setting group before Logout) */}
              <div className="space-y-1.5">
                <div className="px-1 text-xs font-medium text-slate-500">货币</div>
                <div className="bg-white rounded-2xl overflow-hidden divide-y divide-slate-100">
                  <div className="flex items-center justify-between px-4 min-h-[48px]">
                    <span className="text-[15px] text-slate-800">澳元模式</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={audMode}
                      aria-label="澳元模式"
                      onClick={() => onToggleAudMode(!audMode)}
                      className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                        audMode ? 'bg-emerald-500' : 'bg-slate-200'
                      }`}
                    >
                      <span
                        className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                          audMode ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  {audMode && (
                    <div className="flex items-center justify-between px-4 min-h-[44px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs text-slate-500">实时汇率</span>
                        <span className="font-num text-xs font-semibold text-emerald-600 truncate">
                          1 澳元 ≈ ¥{audRateInfo.rate.toFixed(4)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isRefreshingRate}
                        onClick={() => void onRefreshAudRate()}
                        aria-label="刷新实时汇率"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-100 disabled:opacity-40"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isRefreshingRate ? 'animate-spin' : ''}`}
                        />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Logout Group */}
              {user && (
                <div className="bg-white rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleLogoutClick}
                    className="w-full min-h-[48px] text-[15px] font-medium text-rose-600 active:bg-slate-50 disabled:opacity-50"
                  >
                    退出登录
                  </button>
                </div>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
