import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { validateProfileChange } from '../types/profile';

type Credentials = (username: string, password: string, syncLocal: boolean) => Promise<void>;

interface AuthScreenProps {
  localExpenseCount: number;
  onLogin: Credentials;
  onRegister: Credentials;
  busy: boolean;
  submit: (action: () => Promise<void>, success?: string) => Promise<void>;
}

export function PasswordRow({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="settings-row settings-password">
      <label htmlFor={props.id}>{label}</label>
      <input {...props} type={visible ? 'text' : 'password'} maxLength={128} autoCapitalize="none" spellCheck={false} />
      <button type="button" aria-label={(visible ? '隐藏' : '显示') + label}
        onMouseDown={e => e.preventDefault()} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff /> : <Eye />}
      </button>
    </div>
  );
}

export function AuthScreen({ localExpenseCount, onLogin, onRegister, busy, submit }: AuthScreenProps) {
  const [register, setRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [sync, setSync] = useState(true);
  const [error, setError] = useState('');

  async function authenticate(form: HTMLFormElement) {
    if (busy) return;
    const name = username.trim();
    const fields = new FormData(form);
    const password = String(fields.get('password') ?? '');
    if (!name || !password) return setError('请输入用户名和密码');
    if (register) {
      const check = validateProfileChange({ username: name, password });
      if ('error' in check) return setError(check.error);
      if (password.length < 6) return setError('密码至少需要 6 位');
      if (password !== fields.get('confirm')) return setError('两次输入的密码不一致');
    }
    setError('');
    const upload = register && localExpenseCount > 0 && sync;
    try {
      if (register) {
        await submit(() => onRegister(name, password, upload), upload ? '已同步本机账单' : '注册成功');
      } else {
        await submit(() => onLogin(name, password, false));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    }
  }

  return (
    <form onSubmit={event => { event.preventDefault(); void authenticate(event.currentTarget); }}
      onInput={() => setError('')} aria-busy={busy}>
      <header className="settings-welcome">
        <h2>{register ? '创建账号' : '欢迎回来'}</h2>
        <p>{register ? '注册后，可以邀请搭档一起记账。' : '登录后，在所有设备上同步账单。'}</p>
      </header>
      <fieldset disabled={busy} className="settings-group settings-fields" key={String(register)}>
        <label className="settings-row">用户名
          <input name="username" autoComplete="username" maxLength={32} spellCheck={false} autoCapitalize="none"
            value={username} onChange={e => setUsername(e.target.value)} enterKeyHint="next"
            placeholder={register ? '2–32 位字符' : '请输入用户名'} />
        </label>
        <PasswordRow label="密码" name="password" id="settings-password"
          autoComplete={register ? 'new-password' : 'current-password'} enterKeyHint={register ? 'next' : 'go'}
          placeholder={register ? '至少 6 位' : '请输入密码'} />
        {register && <PasswordRow label="确认密码" name="confirm" id="settings-confirm"
          autoComplete="new-password" placeholder="再次输入密码" enterKeyHint="go" />}
        {register && localExpenseCount > 0 && (
          <button type="button" role="switch" aria-checked={sync} className="settings-row"
            onClick={() => setSync(!sync)}>
            <span className="settings-grow">同步本机的 {localExpenseCount} 笔账单</span>
            <span className="settings-switch" />
          </button>
        )}
      </fieldset>
      {error && <p role="alert" className="settings-note">{error}</p>}
      <button className="settings-wide settings-primary" type="submit" disabled={busy}>
        {busy ? (register ? '正在注册…' : '正在登录…') : register ? '注册' : '登录'}
      </button>
      <button type="button" className="settings-alt" disabled={busy}
        onClick={() => { setRegister(!register); setError(''); }}>
        {register ? '已有账号？' : '还没有账号？'}<strong>{register ? '登录' : '注册'}</strong>
      </button>
    </form>
  );
}
