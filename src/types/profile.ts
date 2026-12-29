export interface PublicProfile {
  id: string;
  username: string;
  nickname?: string;
  avatar?: string | null;
}

// Keep the login handle separate from the name used in conversations.
export function publicProfile({ id, username, nickname, avatar }: PublicProfile): PublicProfile {
  return { id, username, ...(nickname ? { nickname } : {}), avatar: avatar ?? null };
}

export type ProfileChange = { nickname: string } | { username: string; password: string };

export interface PasswordChange {
  currentPassword: string;
  newPassword: string;
}

export function validatePasswordChange(input: unknown): PasswordChange | { error: string } {
  const { currentPassword, newPassword } = (input ?? {}) as Partial<PasswordChange>;
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 128) {
    return { error: '请输入当前密码' };
  }
  if (typeof newPassword !== 'string' || !newPassword.trim()) return { error: '请输入新密码' };
  if (newPassword.length < 6 || newPassword.length > 128) return { error: '新密码需为 6–128 位' };
  if (currentPassword === newPassword) return { error: '新密码不能与当前密码相同' };
  return { currentPassword, newPassword };
}

export function validateProfileChange(input: unknown): ProfileChange | { error: string } {
  if (!input || typeof input !== 'object') return { error: '请填写个人资料' };
  const data = input as Record<string, unknown>;
  if ('nickname' in data && !('username' in data)) {
    const nickname = typeof data.nickname === 'string' ? data.nickname.trim() : '';
    if (!nickname || Array.from(nickname).length > 20) return { error: '昵称需要 1–20 个字' };
    if (/[@＠\p{Cc}\p{Zl}\p{Zp}]/u.test(nickname)) return { error: '昵称不能包含 @ 或换行' };
    return { nickname };
  }
  const username = typeof data.username === 'string' ? data.username.trim() : '';
  if ('nickname' in data || !/^[a-zA-Z0-9_一-龥-]{2,32}$/.test(username)) {
    return { error: '用户名需为 2–32 位汉字、字母、数字、下划线或短横线' };
  }
  if (typeof data.password !== 'string' || !data.password || data.password.length > 128) {
    return { error: '请输入当前密码' };
  }
  return { username, password: data.password };
}
