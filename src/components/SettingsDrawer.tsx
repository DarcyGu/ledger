import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bell, Camera, Check, ChevronLeft, ChevronRight, Copy, DollarSign, Download,
  HardDrive, LoaderCircle, UserRoundPlus, UsersRound, X,
} from 'lucide-react';
import type { AuthUser } from '../api/client';
import type { useChatNotifications } from '../hooks/useChatNotifications';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import type { ExchangeRateInfo, PartnerInfo } from '../types/expense';
import { validatePasswordChange, validateProfileChange, type PasswordChange, type ProfileChange } from '../types/profile';
import { compressAvatarFile } from '../utils/avatar';
import {
  clearImageCachesForAccount, formatCacheSize, getImageCacheStats, pruneStalePetImageCache,
  type ChatImageCacheStats,
} from '../utils/chatImageCache';
import { PET_ARTWORK_VERSIONS } from './PetArtwork';
import { ToastProvider, useToast } from './BottomToast';
import { GuestIcon, InitialAvatar } from './IosIcons';
import { AuthScreen, PasswordRow } from './AuthScreen';

interface SettingsDrawerProps {
  chatNotifications: ReturnType<typeof useChatNotifications>;
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser | null;
  partner: PartnerInfo | null;
  localExpenseCount: number;
  audMode: boolean;
  audRateInfo: ExchangeRateInfo;
  onUpdateAvatar: (avatar: string | null) => Promise<void>;
  onUpdateProfile: (change: ProfileChange) => Promise<void>;
  onChangePassword: (change: PasswordChange) => Promise<void>;
  onToggleAudMode: (enabled: boolean) => void;
  onLogin: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onRegister: (username: string, password: string, syncLocal: boolean) => Promise<void>;
  onCreatePairCode: () => Promise<{ code: string; expiresInSeconds: number }>;
  onJoinPairCode: (code: string) => Promise<void>;
  onUnpairPartner: () => Promise<void>;
  onLogout: () => Promise<void>;
}

type Screen = 'settings' | 'auth' | 'profile' | 'username' | 'password' | 'partner';
type PanelProps = SettingsDrawerProps & { pwa: ReturnType<typeof usePWAInstall> };
type Confirmation = 'unpair' | 'logout' | 'cache';

// The sheet starts below the viewport. Keep focus on the safe action without
// scrolling the surrounding dialog to reveal it mid-animation.
function focusCancel(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}

function Portrait({ account }: { account: AuthUser }) {
  return account.avatar ? <img src={account.avatar} alt="" draggable={false} />
    : <InitialAvatar name={account.nickname || account.username} />;
}

function SwitchRow({ title, checked, disabled, icon, subtitle, toggle }: {
  title: string; checked: boolean; disabled?: boolean; icon: ReactNode; subtitle?: string; toggle: () => void;
}) {
  return (
    <div className="settings-row">
      {icon}<span className="settings-grow">{title}{subtitle && <small>{subtitle}</small>}</span>
      <button className="grid shrink-0 place-items-center rounded-full" type="button" role="switch"
        aria-checked={checked} aria-label={title} disabled={disabled} onClick={toggle}>
        <span className="settings-switch" />
      </button>
    </div>
  );
}

function InvitePartner({ busy, onCreatePairCode, onJoinPairCode, run }: Pick<SettingsDrawerProps,
  'onCreatePairCode' | 'onJoinPairCode'> & {
    busy: string; run: (key: string, task: () => Promise<void>, success?: string) => void;
  }) {
  const [code, setCode] = useState<{ value: string; expires: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const codeLabel = useRef<HTMLElement>(null);
  const [input, setInput] = useState('');
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => setCode(null), Math.max(0, code.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [code]);
  const create = () => run('create', async () => {
    const result = await onCreatePairCode();
    setCopied(false);
    setCopyFailed(false);
    setCode({ value: result.code, expires: Date.now() + result.expiresInSeconds * 1000 });
  });
  return (
    <>
      <header className="settings-welcome">
        <h2>一起记账</h2>
        <p>绑定后，双方可以查看彼此的账单、聊天和共同养宠物。</p>
      </header>
      <h3 className="settings-label">邀请搭档</h3>
      <div className="settings-group settings-fields">
        {code ? (
          <>
            <div className="settings-row">
              <strong ref={codeLabel} className="settings-grow settings-code">{code.value}</strong>
              <button className="settings-link" type="button" disabled={!!busy} onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code.value);
                  setCopyFailed(false);
                  setCopied(true);
                } catch {
                  if (codeLabel.current) document.getSelection()?.selectAllChildren(codeLabel.current);
                  setCopyFailed(true);
                }
              }}>{copied ? <Check /> : <Copy />}{copied ? '已复制' : '复制'}</button>
            </div>
            <div className="settings-row">
              <small className="settings-grow">有效至 {new Date(code.expires).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</small>
              <button type="button" className="settings-link" disabled={!!busy} onClick={create}>换一个</button>
            </div>
          </>
        ) : (
          <button className="settings-row settings-link" type="button" disabled={!!busy} onClick={create}>
            <UserRoundPlus />{busy === 'create' ? '正在生成…' : '生成我的配对码'}
          </button>
        )}
      </div>
      {code && copyFailed && <p className="settings-note" role="status">请长按上方配对码复制。</p>}
      <h3 className="settings-label">已有对方的配对码</h3>
      <form className="settings-group" onSubmit={e => {
        e.preventDefault();
        if (input.length === 6) run('join', () => onJoinPairCode(input), '绑定成功');
      }}>
        <div className="settings-row">
          <input className="settings-code" autoComplete="off" spellCheck={false} autoCapitalize="characters"
            aria-label="输入对方配对码" placeholder="输入 6 位配对码" value={input} disabled={!!busy}
            onChange={e => setInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} />
          <button type="submit" className="settings-link" disabled={!!busy || input.length !== 6}>
            {busy === 'join' ? '正在绑定…' : '绑定'}
          </button>
        </div>
      </form>
    </>
  );
}

function SettingsPanel(props: PanelProps) {
  const { user, partner, onClose, pwa, chatNotifications, audMode, audRateInfo } = props;
  const reduced = useReducedMotion();
  const modal = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const currentUser = useRef(user);
  currentUser.current = user;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [page, setPage] = useState<Screen>('settings');
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState('');
  const [stats, setStats] = useState<ChatImageCacheStats | null>(null);
  const [iosTip, setIosTip] = useState(false);
  const [nickname, setNickname] = useState('');
  const [handle, setHandle] = useState('');
  const [fieldError, setFieldError] = useState('');
  const { toast, showSuccess, showError, clearToast } = useToast(2400);
  const displayName = user?.nickname || user?.username || '';
  const partnerName = partner?.nickname || partner?.username;
  const cacheSize = stats ? formatCacheSize(stats.bytes).replace(/(KB|MB)$/, ' $1') : '计算中…';
  const canInstall = !pwa.isInstalled && (pwa.isInstallable || pwa.isIOS);
  const screen = user ? (page === 'auth' ? 'settings' : page) : (page === 'auth' ? 'auth' : 'settings');
  const editingAccount = screen === 'username' || screen === 'password';
  const titles = { settings: '设置', profile: '个人资料', username: '修改用户名', password: '修改密码',
    auth: '达西记账', partner: partner ? '账本搭档' : '邀请搭档' };
  useBodyScrollLock(true);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    setConfirm(null);
    setPage('settings');
    setFieldError('');
    setStats(null);
    let cancelled = false;
    void pruneStalePetImageCache(PET_ARTWORK_VERSIONS)
      .then(() => getImageCacheStats(user?.id ?? null))
      .then(s => { if (!cancelled) setStats(s); })
      .catch(() => { if (!cancelled) setStats({ count: 0, bytes: 0 }); });
    return () => { cancelled = true; };
  }, [user?.id]);
  useEffect(() => { setConfirm(null); }, [partner?.id]);

  function navigate(next: Screen) {
    if (busy) return;
    clearToast();
    setFieldError('');
    if (next === 'profile' && !editingAccount) setNickname(displayName);
    if (next === 'username') setHandle(user!.username);
    setPage(next);
  }

  function back() {
    if (busy) return;
    if (confirm) setConfirm(null);
    else if (screen === 'settings') onClose();
    else navigate(editingAccount ? 'profile' : 'settings');
  }

  async function run(key: string, task: () => Promise<void>, success?: string) {
    if (busy) return;
    setBusy(key);
    clearToast();
    setFieldError('');
    try {
      await task();
      if (success) showSuccess(success);
    } catch (err) {
      const message = err instanceof Error ? err.message : '操作失败，请稍后重试';
      // Registration can already have closed the form before local sync fails.
      if (key === 'auth' && !currentUser.current) throw err;
      if (key === 'save') setFieldError(message);
      else showError(message);
    } finally {
      setBusy('');
    }
  }

  function saveProfile(form: HTMLFormElement) {
    if (screen === 'password') {
      const fields = new FormData(form);
      const change = validatePasswordChange({
        currentPassword: fields.get('currentPassword'), newPassword: fields.get('newPassword'),
      });
      if ('error' in change) return setFieldError(change.error);
      if (change.newPassword !== fields.get('confirm')) return setFieldError('两次输入的新密码不一致');
      return void run('save', async () => {
        await props.onChangePassword(change);
        if (currentUser.current?.id === user?.id) setPage('profile');
      }, '密码已修改');
    }
    const rename = screen === 'username';
    if (!rename && nickname.trim() === displayName) return navigate('settings');
    if (rename && handle.trim() === user?.username) return;
    const change = validateProfileChange(rename
      ? { username: handle, password: new FormData(form).get('password') } : { nickname });
    if ('error' in change) return setFieldError(change.error);
    void run('save', async () => {
      await props.onUpdateProfile(change);
      setPage(rename ? 'profile' : 'settings');
    }, rename ? '用户名已更新' : '昵称已保存');
  }

  const avatar = user && (
    <button className="settings-avatar" type="button" aria-label="更换头像" disabled={!!busy}
      onClick={() => picker.current?.click()}>
      <Portrait account={user} />
      <span>{busy === 'avatar' ? <LoaderCircle className="animate-spin" /> : <Camera />}</span>
    </button>
  );

  const actions = {
    unpair: {
      title: '与' + partnerName + '解除绑定？', detail: '双方的个人账单会保留，解除后将停止共享。', action: '解除绑定',
      execute: () => run('unpair', async () => { await props.onUnpairPartner(); setPage('settings'); }, '已解除绑定'),
    },
    logout: {
      title: '退出登录？', detail: '云端账单会保留，退出后可以继续使用本机账本。', action: '退出登录',
      execute: () => run('logout', async () => { await props.onLogout(); onClose(); }),
    },
    cache: {
      title: '清理图片缓存？', detail: '释放 ' + cacheSize + ' 空间，聊天记录和原图会保留。', action: '清理缓存',
      execute: () => run('cache', async () => {
        await clearImageCachesForAccount(user?.id ?? null);
        setStats({ count: 0, bytes: 0 });
      }, '缓存已清理'),
    },
  };

  return (
    <dialog ref={modal} aria-label={titles[screen]} className="settings-dialog fs-exclude"
      onCancel={e => {
        // Cancelling the avatar file picker also sends a cancel event through the dialog.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        back();
      }}>
      <motion.div className="settings-panel"
        initial={{ x: reduced ? 0 : '100%' }} animate={{ x: 0 }} exit={{ x: reduced ? 0 : '100%' }}
        transition={{ duration: reduced ? 0 : 0.27, ease: [0.23, 0.76, 0.28, 1] }}
        onTouchStart={e => {
          const t = e.touches[0];
          swipe.current = t.clientX < 38 && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchCancel={() => { swipe.current = null; }}
        onTouchEnd={e => {
          const t = e.changedTouches[0], start = swipe.current;
          swipe.current = null;
          if (start && t.clientX - start.x > 74 && Math.abs(t.clientY - start.y) < 52) back();
        }}>
        <input ref={picker} type="file" accept="image/*" hidden aria-label="选择头像图片"
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void run('avatar', async () => props.onUpdateAvatar(await compressAvatarFile(file)), '头像已更新');
          }} />
        <div className="settings-page" key={screen} inert={!!confirm}>
          {screen === 'settings' ? (
            <header className="settings-top">
              <h1>设置</h1>
              <button type="button" className="settings-round" aria-label="关闭设置" disabled={!!busy}
                onClick={back}><X /></button>
            </header>
          ) : (
            <header className="settings-nav">
              <button type="button" aria-label="返回" className="settings-round" disabled={!!busy}
                onClick={back}><ChevronLeft /></button>
              <h1>{titles[screen]}</h1>
              {(screen === 'profile' || editingAccount) && (
                <button type="submit" form="profile-form" className="settings-link"
                  disabled={!!busy || (screen === 'username' && handle.trim() === user?.username)}>
                  {busy === 'save' ? '保存中…' : screen === 'profile' ? '完成' : '保存'}
                </button>
              )}
            </header>
          )}
          {screen === 'settings' && (
            <>
              <div className="settings-group">
                {user ? (
                  <>
                    <div className="settings-person">
                      {avatar}
                      <button type="button" className="settings-account" disabled={!!busy} onClick={() => navigate('profile')}>
                        <span className="settings-grow"><strong>{displayName}</strong><small>@{user.username}</small></span>
                        <ChevronRight />
                      </button>
                    </div>
                    <button className="settings-row" type="button" disabled={!!busy} onClick={() => navigate('partner')}>
                      <UsersRound /><span className="settings-grow">账本搭档</span>
                      {partner && <span className="settings-mini"><Portrait account={partner} /></span>}
                      <span className={partner ? 'settings-value' : 'settings-invite'}>{partnerName || '邀请搭档'}</span>
                      <ChevronRight />
                    </button>
                  </>
                ) : (
                  <button className="settings-row settings-guest" type="button" onClick={() => navigate('auth')}>
                    <GuestIcon />
                    <span className="settings-grow"><strong>登录或注册</strong><small>同步账单，和搭档一起记账</small></span>
                    <ChevronRight />
                  </button>
                )}
              </div>
              {!user && <p className="settings-note">未登录时，账单仅保存在这台设备上。</p>}
              <h3 className="settings-label">偏好设置</h3>
              <div className="settings-group">
                {user && partner && chatNotifications.available && !(pwa.isIOS && !pwa.isInstalled) && (
                  <SwitchRow title="消息通知" icon={<Bell />} checked={chatNotifications.enabled}
                    disabled={chatNotifications.busy} toggle={() => void chatNotifications.toggle().catch(err =>
                      showError(err instanceof Error && /[一-鿿]/.test(err.message) ? err.message : '请检查系统通知权限'))} />
                )}
                <SwitchRow title="澳元模式" icon={<DollarSign />} checked={audMode}
                  subtitle={audMode ? '1 澳元 ≈ ¥' + audRateInfo.rate.toFixed(4) : undefined}
                  toggle={() => props.onToggleAudMode(!audMode)} />
                <button type="button" className="settings-row" disabled={!!busy || !stats} onClick={() => {
                  if (stats?.bytes || stats?.count) setConfirm('cache');
                  else showSuccess('暂无图片缓存');
                }}>
                  <HardDrive /><span className="settings-grow">清理缓存</span>
                  <span className="settings-value">{busy === 'cache' ? '清理中…' : cacheSize}</span><ChevronRight />
                </button>
                {canInstall && (
                  <button className="settings-row" type="button" onClick={() => {
                    if (pwa.isInstallable) void pwa.install().catch(() => showError('请稍后重试'));
                    else setIosTip(!iosTip);
                  }}>
                    <Download /><span className="settings-grow">添加到主屏幕
                      {iosTip && pwa.isIOS && <small>在 Safari 浏览器中点“分享”，再选择“添加到主屏幕”。</small>}
                    </span><ChevronRight />
                  </button>
                )}
              </div>
              {user && <button className="settings-wide settings-danger" type="button" disabled={!!busy}
                onClick={() => setConfirm('logout')}>{busy === 'logout' ? '正在退出…' : '退出登录'}</button>}
            </>
          )}
          {screen === 'auth' && <AuthScreen onLogin={props.onLogin} onRegister={props.onRegister}
            localExpenseCount={props.localExpenseCount} busy={!!busy}
            submit={(action, success) => run('auth', action, success)} />}
          {(screen === 'profile' || editingAccount) && user && (
            <form id="profile-form" onInput={() => setFieldError('')}
              onSubmit={e => { e.preventDefault(); saveProfile(e.currentTarget); }}>
              {screen === 'profile' ? (
                <>
                  <div className="settings-hero">{avatar}</div>
                  <fieldset className="settings-group settings-fields" disabled={!!busy}>
                    <label className="settings-row">昵称
                      <input autoComplete="off" value={nickname} placeholder="输入昵称" enterKeyHint="done"
                        onChange={e => setNickname(e.target.value)} />
                    </label>
                    <button type="button" className="settings-row" onClick={() => navigate('username')}>
                      <span className="settings-grow">用户名</span>
                      <span className="settings-value">@{user.username}</span><ChevronRight />
                    </button>
                    <button type="button" className="settings-row" onClick={() => navigate('password')}>
                      <span className="settings-grow">修改密码</span><ChevronRight />
                    </button>
                  </fieldset>
                  <p className="settings-note">搭档和宠物会看到你的昵称。登录时使用用户名。</p>
                </>
              ) : screen === 'password' ? (
                <>
                  <h3 className="settings-label">当前账号 @{user.username}</h3>
                  <input readOnly hidden autoComplete="username" value={user.username} />
                  <fieldset className="settings-group settings-fields" disabled={!!busy}>
                    <PasswordRow label="当前密码" id="current-password" name="currentPassword"
                      autoComplete="current-password" placeholder="用于验证身份" enterKeyHint="next" />
                    <PasswordRow label="新密码" id="new-password" name="newPassword"
                      autoComplete="new-password" placeholder="6–128 位" enterKeyHint="next" />
                    <PasswordRow label="确认密码" id="confirm-password" name="confirm"
                      autoComplete="new-password" placeholder="再次输入新密码" enterKeyHint="done" />
                  </fieldset>
                  <p className="settings-note">修改后，本机保持登录，其他设备需重新登录。</p>
                </>
              ) : (
                <>
                  <h3 className="settings-label">当前用户名 @{user.username}</h3>
                  <fieldset className="settings-group settings-fields" disabled={!!busy}>
                    <label className="settings-row">新用户名
                      <input value={handle} onChange={e => setHandle(e.target.value)} maxLength={32}
                        autoCapitalize="none" spellCheck={false} autoComplete="off" enterKeyHint="next" />
                    </label>
                    <input readOnly hidden autoComplete="username" value={user.username} />
                    <PasswordRow label="当前密码" id="profile-password" name="password"
                      autoComplete="current-password" placeholder="用于验证身份" enterKeyHint="done" />
                  </fieldset>
                  <p className="settings-note">可用 2–32 位汉字、字母、数字、下划线或短横线。保存后，下次请用新用户名登录。</p>
                </>
              )}
              {fieldError && <p role="alert" className="settings-note">{fieldError}</p>}
            </form>
          )}
          {screen === 'partner' && user && (partner ? (
            <>
              <div className="settings-couple"><Portrait account={user} /><Portrait account={partner} /></div>
              <p className="settings-names">{displayName} 和 {partnerName}</p>
              <p className="settings-caption">正在共享账本</p>
              <button type="button" disabled={!!busy} className="settings-wide settings-danger"
                onClick={() => setConfirm('unpair')}>{busy === 'unpair' ? '正在解除…' : '解除绑定'}</button>
            </>
          ) : <InvitePartner busy={busy} run={run} onCreatePairCode={props.onCreatePairCode}
              onJoinPairCode={props.onJoinPairCode} />)}
        </div>
        {confirm && (
          <div className="settings-shade" onClick={e => { if (e.target === e.currentTarget) back(); }}>
            <div className="settings-sheet" role="alertdialog" aria-modal="true" aria-labelledby="settings-confirm-title">
              <h2 id="settings-confirm-title">{actions[confirm].title}</h2>
              <p className="settings-note">{actions[confirm].detail}</p>
              <button className="settings-wide settings-danger" type="button" onClick={() => {
                setConfirm(null);
                actions[confirm].execute();
              }}>{actions[confirm].action}</button>
              <button ref={focusCancel} className="settings-wide" type="button" onClick={back}>取消</button>
            </div>
          </div>
        )}
      </motion.div>
      <ToastProvider>{toast}</ToastProvider>
    </dialog>
  );
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  // Capture beforeinstallprompt even while settings are closed.
  const pwa = usePWAInstall();
  return (
    <AnimatePresence>
      {props.isOpen && <SettingsPanel key="settings" {...props} pwa={pwa} />}
    </AnimatePresence>
  );
}
