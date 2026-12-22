import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import {
  Camera,
  Check,
  ChevronRight,
  Copy,
  Download,
  X,
} from 'lucide-react';
import type { AuthUser } from '../api/client';
import type { useChatNotifications } from '../hooks/useChatNotifications';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ExchangeRateInfo, PartnerInfo } from '../types/expense';
import { compressAvatarFile } from '../utils/avatar';
import {
  clearImageCachesForAccount,
  formatCacheSize,
  getImageCacheStats,
  pruneStalePetImageCache,
  type ChatImageCacheStats,
} from '../utils/chatImageCache';
import { PET_ARTWORK_VERSIONS } from './PetArtwork';
import { useToast } from './BottomToast';
import { IosUserIcon } from './IosIcons';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface SettingsDrawerProps {
  chatNotifications: ReturnType<typeof useChatNotifications>;
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser | null;
  avatarUrl: string | null;
  partner: PartnerInfo | null;
  localExpenseCount: number;
  audMode: boolean;
  audRateInfo: ExchangeRateInfo;
  onUpdateAvatar: (avatar: string | null) => Promise<void>;
  onToggleAudMode: (enabled: boolean) => void;
  onLogin: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onRegister: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onCreatePairCode: () => Promise<{ code: string; expiresInSeconds: number }>;
  onJoinPairCode: (code: string) => Promise<void>;
  onUnpairPartner: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  isOpen,
  chatNotifications,
  onClose,
  user,
  avatarUrl,
  partner,
  localExpenseCount,
  audMode,
  audRateInfo,
  onUpdateAvatar,
  onToggleAudMode,
  onLogin,
  onRegister,
  onCreatePairCode,
  onJoinPairCode,
  onUnpairPartner,
  onLogout,
}) => {
  const prefersReducedMotion = useReducedMotion();
  useBodyScrollLock(isOpen);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const [authTab, setAuthTab] = useState<'register' | 'login'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [syncLocalChecked, setSyncLocalChecked] = useState(false);

  const [pairInput, setPairInput] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [showIOSTip, setShowIOSTip] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<ChatImageCacheStats | null>(null);
  const { toast, showSuccess, showError, clearToast } = useToast();

  useEffect(() => {
    if (!isOpen) {
      clearToast();
      setConfirmUnpair(false);
      setShowIOSTip(false);
      setAuthTab('login');
      setConfirmPassword('');
      setSyncLocalChecked(false);
      return;
    }
    let cancelled = false;
    setCacheStats(null);
    void pruneStalePetImageCache(PET_ARTWORK_VERSIONS)
      .then(() => getImageCacheStats(user?.id ?? null))
      .then(stats => {
        if (!cancelled) setCacheStats(stats);
      });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, clearToast, user?.id]);

  const handleClearImageCache = async () => {
    if (busyAction || !cacheStats || (cacheStats.bytes === 0 && cacheStats.count === 0)) return;
    setBusyAction('clear-cache');
    clearToast();
    try {
      await clearImageCachesForAccount(user?.id ?? null);
      setCacheStats({ bytes: 0, count: 0 });
      showSuccess('缓存已清理');
    } catch {
      showError('清理缓存失败');
    } finally {
      setBusyAction(null);
    }
  };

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
    setConfirmPassword('');
    setSyncLocalChecked(tab === 'register');
    clearToast();
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const cleanName = username.trim();
    if (!cleanName || !password) {
      showError('请输入账号和密码');
      return;
    }
    if (authTab === 'register' && password !== confirmPassword) {
      showError('两次输入的密码不一致');
      return;
    }
    setBusyAction('auth');
    clearToast();
    try {
      const shouldSync = authTab === 'register' && syncLocalChecked && localExpenseCount > 0;
      if (authTab === 'register') {
        await onRegister(cleanName, password, shouldSync);
      } else {
        await onLogin(cleanName, password, false);
      }
      setPassword('');
      setConfirmPassword('');
      showSuccess(shouldSync ? '已同步本地账单' : '已登录');
    } catch (err) {
      showError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCode = async () => {
    if (busyAction) return;
    setBusyAction('pair-create');
    clearToast();
    try {
      const res = await onCreatePairCode();
      setGeneratedCode(res.code);
      setCopiedCode(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : '生成失败');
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
      showError('请手动复制配对码');
    }
  };

  const handleJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const clean = pairInput.trim().toUpperCase();
    if (clean.length !== 6) {
      showError('请输入 6 位配对码');
      return;
    }
    setBusyAction('pair-join');
    clearToast();
    try {
      await onJoinPairCode(clean);
      setPairInput('');
      setGeneratedCode(null);
      showSuccess('绑定成功');
    } catch (err) {
      showError(err instanceof Error ? err.message : '绑定失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnpair = async () => {
    if (busyAction) return;
    setBusyAction('unpair');
    clearToast();
    try {
      await onUnpairPartner();
      setConfirmUnpair(false);
      showSuccess('已解除绑定');
    } catch (err) {
      showError(err instanceof Error ? err.message : '解除失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogoutClick = async () => {
    if (busyAction) return;
    setBusyAction('logout');
    clearToast();
    try {
      await onLogout();
      setGeneratedCode(null);
      setConfirmUnpair(false);
      setAuthTab('login');
      setConfirmPassword('');
      setSyncLocalChecked(false);
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : '退出失败');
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
    clearToast();
    try {
      const dataUrl = await compressAvatarFile(file);
      await onUpdateAvatar(dataUrl);
      showSuccess('头像已更新');
    } catch (err) {
      showError(err instanceof Error ? err.message : '上传头像失败');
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
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px] touch-none"
          />

          {/* Right Sliding Up-Style Grouped Drawer */}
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
            className="relative z-10 w-[76vw] max-w-[300px] h-full bg-[#1a1a22] shadow-2xl flex flex-col pt-[env(safe-area-inset-top)] pb-[var(--safe-bottom)] border-l border-white/10"
          >
            {/* Navigation Bar */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#1a1a22] shrink-0 touch-none">
              <h2 className="text-[17px] font-bold text-[#fbfbfa] tracking-tight pl-1">
                设置
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭设置"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-300 active:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Grouped List */}
            <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4 space-y-5">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarFileChange}
                className="hidden"
                aria-label="选择头像图片"
              />

              {!user ? (
                <div className="space-y-3">
                  <div className="px-1 text-xs font-medium text-slate-400">
                    {authTab === 'login' ? '云端账号 · 登录' : '云端账号 · 注册'}
                  </div>

                  <form onSubmit={handleAuthSubmit} className="space-y-3">
                    <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                      <div className="flex items-center px-4 min-h-[48px]">
                        <label
                          htmlFor="settings-username"
                          className="w-16 text-sm text-slate-500 shrink-0 whitespace-nowrap"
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
                          placeholder={authTab === 'register' ? '2-32位字符' : '请输入账号'}
                          className="flex-1 min-w-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center px-4 min-h-[48px]">
                        <label
                          htmlFor="settings-password"
                          className="w-16 text-sm text-slate-500 shrink-0 whitespace-nowrap"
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
                          placeholder={authTab === 'register' ? '至少6位' : '请输入密码'}
                          className="flex-1 min-w-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none"
                        />
                      </div>

                      {authTab === 'register' && (
                        <div className="flex items-center px-4 min-h-[48px]">
                          <label
                            htmlFor="settings-confirm-password"
                            className="w-16 text-sm text-slate-500 shrink-0 whitespace-nowrap"
                          >
                            确认密码
                          </label>
                          <input
                            id="settings-confirm-password"
                            type="password"
                            autoComplete="new-password"
                            maxLength={128}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="再次输入密码"
                            className="flex-1 min-w-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none"
                          />
                        </div>
                      )}

                      {authTab === 'register' && localExpenseCount > 0 && (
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
                              className={`block w-6 h-6 rounded-full bg-[#fbfbfa] shadow-sm transition-transform ${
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

                  <p className="flex items-center justify-center gap-1 text-xs text-slate-400">
                    {authTab === 'login' ? (
                      <>
                        <span>还没有账号？</span>
                        <button
                          type="button"
                          disabled={busyAction === 'auth'}
                          onClick={() => handleSwitchAuthTab('register')}
                          className="min-h-[36px] px-1 text-xs font-medium text-emerald-400 active:opacity-75 disabled:opacity-45"
                        >
                          去注册
                        </button>
                      </>
                    ) : (
                      <>
                        <span>已有账号？</span>
                        <button
                          type="button"
                          disabled={busyAction === 'auth'}
                          onClick={() => handleSwitchAuthTab('login')}
                          className="min-h-[36px] px-1 text-xs font-medium text-emerald-400 active:opacity-75 disabled:opacity-45"
                        >
                          去登录
                        </button>
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <>
                  {/* Group 1: Account */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-slate-400">账号</div>
                    <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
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
                              <IosUserIcon className="w-10 h-10 text-slate-400" />
                            )}
                            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#fbfbfa] shadow-xs ring-1 ring-slate-200/80 flex items-center justify-center">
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
                          className="min-h-[32px] px-3 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold active:bg-slate-200 disabled:opacity-45 shrink-0"
                        >
                          {busyAction === 'avatar'
                            ? '上传中...'
                            : avatarUrl
                              ? '更换头像'
                              : '上传头像'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Group 2: Two-Person Sharing */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-slate-400">双人共享</div>
                    <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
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
                              <span className="text-[15px] font-medium text-slate-500 truncate max-w-[130px]">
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
                              <div className="flex items-center justify-between gap-1.5 pt-1">
                                <span className="font-num text-base font-bold tracking-[0.14em] text-slate-900">
                                  {generatedCode}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={handleCopyCode}
                                    className="min-h-[32px] px-2 inline-flex items-center gap-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-800 whitespace-nowrap"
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
                                    className="min-h-[32px] px-2 rounded-lg bg-slate-100 text-xs font-medium text-slate-600 whitespace-nowrap"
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

              {partner && chatNotifications.available && !(isIOS && !isInstalled) && (
                <div className="space-y-1.5">
                  <div className="px-1 text-xs font-medium text-slate-400">双人聊天</div>
                  <div className="bg-[#fbfbfa] rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                    <div className="text-[15px] text-slate-800">消息通知</div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="消息通知"
                      aria-checked={chatNotifications.enabled}
                      disabled={chatNotifications.busy}
                      onClick={() => void chatNotifications.toggle().catch(err => {
                        showError(err instanceof Error && /[一-鿿]/.test(err.message) ? err.message : '无法更新通知，请检查系统权限后重试');
                      })}
                      className={`relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
                        chatNotifications.enabled ? 'bg-emerald-500' : 'bg-slate-200'
                      }`}
                    >
                      <span className={`block w-6 h-6 rounded-full bg-[#fbfbfa] shadow-sm transition-transform ${
                        chatNotifications.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                      }`} />
                    </button>
                  </div>
                </div>
              )}

              {/* Optional PWA Install Group */}
              {showInstallOption && (
                <div className="space-y-1.5">
                  <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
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

              {/* Currency / AUD Mode Group */}
              <div className="space-y-1.5">
                <div className="px-1 text-xs font-medium text-slate-400">货币</div>
                <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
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
                        className={`block w-6 h-6 rounded-full bg-[#fbfbfa] shadow-sm transition-transform ${
                          audMode ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  {audMode && (
                    <div className="flex items-center justify-between px-4 min-h-[44px]">
                      <span className="text-xs text-slate-500">实时汇率</span>
                      <span className="font-num text-xs font-semibold text-emerald-600 truncate">
                        1 澳元 ≈ ¥{audRateInfo.rate.toFixed(4)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Cache Group */}
              <div className="space-y-1.5">
                <div className="px-1 text-xs font-medium text-slate-400">缓存</div>
                <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex items-center justify-between gap-2 px-4 min-h-[48px]">
                    <span className="font-num text-[15px] text-slate-800">
                      {cacheStats === null ? '计算中…' : formatCacheSize(cacheStats.bytes)}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busyAction) || !cacheStats || (cacheStats.bytes === 0 && cacheStats.count === 0)}
                      onClick={() => void handleClearImageCache()}
                      className="min-h-[32px] px-3 rounded-xl bg-slate-100 text-rose-600 text-xs font-semibold active:bg-slate-200 disabled:text-slate-300 disabled:bg-slate-100/70 shrink-0"
                    >
                      {busyAction === 'clear-cache' ? '清理中…' : '清理'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Logout Group */}
              {user && (
                <div className="bg-[#fbfbfa] rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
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
          {toast}
        </div>
      )}
    </AnimatePresence>
  );
};
