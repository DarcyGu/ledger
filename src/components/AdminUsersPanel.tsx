import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyRound,
  Link2,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
  Unlink2,
  UserPlus,
  X,
} from 'lucide-react';
import type { AdminUserSummary, AdminUsersListResult } from '../../edge-functions/_lib/adminUsers';

interface AdminUsersPanelProps {
  token: string;
  onUnauthorized: () => void;
  onNotice: (kind: 'success' | 'error', text: string) => void;
}

type RowActionState =
  | { kind: 'password'; userId: string }
  | { kind: 'pair'; userId: string }
  | { kind: 'unpair'; userId: string }
  | { kind: 'delete'; userId: string }
  | null;

function authHeaders(token: string): HeadersInit {
  return {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
    Authorization: `Bearer ${token}`,
  };
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSafeAvatar(src: string | null): src is string {
  return Boolean(src && /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(src));
}

export const AdminUsersPanel: React.FC<AdminUsersPanelProps> = ({
  token,
  onUnauthorized,
  onNotice,
}) => {
  const [data, setData] = useState<AdminUsersListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Create user form
  const [showCreate, setShowCreate] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Per-row inline action drawer
  const [rowAction, setRowAction] = useState<RowActionState>(null);
  const [resetPass, setResetPass] = useState('');
  const [resetRevokeSessions, setResetRevokeSessions] = useState(true);
  const [pairTargetId, setPairTargetId] = useState('');
  const [deleteExpenses, setDeleteExpenses] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/users', {
        headers: authHeaders(token),
        cache: 'no-store',
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as Partial<AdminUsersListResult> & { error?: string };
      if (!res.ok || !Array.isArray(body.users) || !body.stats) {
        setError(body.error || '读取用户列表失败');
        return;
      }
      setData({ users: body.users, stats: body.stats });
    } catch {
      setError('网络异常，无法读取用户列表');
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized, token]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    const all = data?.users ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((u) =>
      u.username.toLowerCase().includes(q)
      || u.id.toLowerCase().includes(q)
      || (u.partnerUsername?.toLowerCase().includes(q) ?? false));
  }, [data?.users, search]);

  const pairs = useMemo(() => {
    const all = data?.users ?? [];
    const byId = new Map(all.map((u) => [u.id, u]));
    const seen = new Set<string>();
    const out: Array<{ key: string; a: AdminUserSummary; b: AdminUserSummary; active: boolean; anyDisabled: boolean }> = [];
    for (const u of all) {
      if (!u.partnerId) continue;
      const key = [u.id, u.partnerId].sort().join(':');
      if (seen.has(key)) continue;
      const other = byId.get(u.partnerId);
      if (!other) continue;
      seen.add(key);
      out.push({
        key,
        a: u,
        b: other,
        active: u.pairDailyDigestActive,
        anyDisabled: u.disabled || other.disabled,
      });
    }
    return out;
  }, [data?.users]);

  const openAction = (next: RowActionState) => {
    setRowAction(next);
    setResetPass('');
    setResetRevokeSessions(true);
    setPairTargetId('');
    setDeleteExpenses(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    if (!newUsername.trim() || newPassword.length < 6) {
      onNotice('error', '请输入合法账号（2-32位）和至少 6 位密码');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ username: newUsername.trim(), password: newPassword }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { user?: AdminUserSummary; error?: string };
      if (!res.ok) {
        onNotice('error', body.error || '创建用户失败');
        return;
      }
      setNewUsername('');
      setNewPassword('');
      setShowCreate(false);
      onNotice('success', `已创建账号「${body.user?.username ?? ''}」`);
      await loadUsers();
    } catch {
      onNotice('error', '网络异常，创建失败');
    } finally {
      setCreating(false);
    }
  };

  const mutateUser = async (
    userId: string,
    payload: Record<string, unknown>,
    successMsg: (body: Record<string, unknown>) => string,
  ) => {
    setBusyId(userId);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        onNotice('error', typeof body.error === 'string' ? body.error : '操作失败');
        return;
      }
      openAction(null);
      onNotice('success', successMsg(body));
      await loadUsers();
    } catch {
      onNotice('error', '网络异常，操作失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (user: AdminUserSummary) => {
    setBusyId(user.id);
    try {
      const qs = deleteExpenses ? '?deleteExpenses=1' : '';
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}${qs}`, {
        method: 'DELETE',
        headers: authHeaders(token),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotice('error', body.error || '删除用户失败');
        return;
      }
      openAction(null);
      onNotice(
        'success',
        deleteExpenses
          ? `已删除账号「${user.username}」及其账单数据`
          : `已删除账号「${user.username}」（已保留历史账单哈希）`,
      );
      await loadUsers();
    } catch {
      onNotice('error', '网络异常，删除失败');
    } finally {
      setBusyId(null);
    }
  };

  const stats = data?.stats;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
            <span>共 <strong className="text-[#fbfbfa] font-medium">{stats?.totalUsers ?? '—'}</strong> 位用户</span>
            <span aria-hidden="true">·</span>
            <span>已配对 <strong className="text-[#fbfbfa] font-medium">{stats?.pairedUsers ?? '—'}</strong> 人</span>
            <span aria-hidden="true">·</span>
            <span>已停用 <strong className={stats && stats.disabledUsers > 0 ? 'text-rose-400 font-medium' : 'text-[#fbfbfa] font-medium'}>{stats?.disabledUsers ?? '—'}</strong> 人</span>
            <span aria-hidden="true">·</span>
            <span>日报生效 <strong className="text-emerald-400 font-medium">{stats ? Math.floor(stats.digestActiveUsers / 2) : '—'}</strong> 对</span>
            <span aria-hidden="true">·</span>
            <span>在线会话 <strong className="text-emerald-400 font-medium">{stats?.totalActiveSessions ?? '—'}</strong> 个</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>新建用户</span>
            </button>
          </div>
        </div>

        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索账号名、配对对象或用户 ID…"
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {showCreate && (
          <form onSubmit={handleCreate} className="pt-3 border-t border-[#2b2b3a] flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] text-slate-400">新账号名（2-32位）</label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="例如：darcy"
                className="w-40 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] text-slate-400">初始密码（至少 6 位）</label>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="请输入密码"
                className="w-44 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {creating ? '创建中…' : '确认创建'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              取消
            </button>
          </form>
        )}
      </section>

      {/* Per-Pair Daily Digest Control */}
      {pairs.length > 0 && (
        <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">配对日报推送</h2>
              <p className="text-xs text-slate-400 mt-0.5">规则：只有双方账号均正常且都开启日报时，才会在零点推送（同时受「AI 与开关」中的总开关控制）。</p>
            </div>
          </div>
          <div className="divide-y divide-[#2b2b3a]">
            {pairs.map((pair) => {
              const pairBusy = busyId === pair.a.id || busyId === pair.b.id;
              const bothOn = pair.a.dailyDigestEnabled && pair.b.dailyDigestEnabled;
              const statusText = pair.anyDisabled
                ? '含已停用账号，暂停推送'
                : pair.active
                  ? '双方已开启，会推送'
                  : !pair.a.dailyDigestEnabled && !pair.b.dailyDigestEnabled
                    ? '双方已关闭'
                    : `仅 ${pair.a.dailyDigestEnabled ? pair.a.username : pair.b.username} 开启，暂不推送`;
              return (
                <div key={pair.key} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#fbfbfa]">
                      {pair.a.username} <span className="text-slate-500 font-normal">↔</span> {pair.b.username}
                    </div>
                    <div className={`text-xs mt-0.5 ${pair.active ? 'text-emerald-400' : 'text-slate-400'}`}>
                      {statusText}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={pairBusy}
                      onClick={() => void mutateUser(
                        pair.a.id,
                        { action: 'set_pair_daily_digest', enabled: !bothOn },
                        () => (bothOn
                          ? `已关闭「${pair.a.username} ↔ ${pair.b.username}」整对日报推送`
                          : `已开启「${pair.a.username} ↔ ${pair.b.username}」整对日报推送`),
                      )}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap ${
                        bothOn
                          ? 'border-[#2b2b3a] text-slate-300 hover:text-white'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                      }`}
                    >
                      {bothOn ? '整对关闭日报' : '整对开启日报'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Users Table */}
      <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl overflow-hidden">
        {error ? (
          <div className="p-6 text-sm text-rose-400 flex items-center justify-between gap-4">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-200 whitespace-nowrap"
            >
              重试
            </button>
          </div>
        ) : loading && !data ? (
          <div className="p-6 space-y-3">
            <div className="h-9 bg-[#222230] rounded animate-pulse" />
            <div className="h-9 bg-[#222230] rounded animate-pulse" />
            <div className="h-9 bg-[#222230] rounded animate-pulse" />
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            {search.trim() ? '未找到匹配的用户账号' : '当前还没有注册用户'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#2b2b3a] text-xs text-slate-400 text-left">
                  <th className="py-2.5 px-4 font-medium">用户</th>
                  <th className="py-2.5 px-4 font-medium text-right">账单</th>
                  <th className="py-2.5 px-4 font-medium">配对对象</th>
                  <th className="py-2.5 px-4 font-medium text-center">日报推送</th>
                  <th className="py-2.5 px-4 font-medium">最近活跃</th>
                  <th className="py-2.5 px-4 font-medium text-right">会话</th>
                  <th className="py-2.5 px-4 font-medium text-center">状态</th>
                  <th className="py-2.5 px-4 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b2b3a]">
                {filteredUsers.map((user) => {
                  const isBusy = busyId === user.id;
                  const activeAction = rowAction?.userId === user.id ? rowAction.kind : null;
                  const pairCandidates = (data?.users ?? []).filter(
                    (other) => other.id !== user.id && !other.partnerId,
                  );

                  return (
                    <React.Fragment key={user.id}>
                      <tr className={`hover:bg-[#222230]/40 ${user.disabled ? 'opacity-70' : ''}`}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5 min-w-[140px]">
                            <div className="w-8 h-8 rounded-full bg-[#242434] border border-[#2b2b3a] overflow-hidden flex items-center justify-center text-xs font-semibold text-slate-200 shrink-0">
                              {isSafeAvatar(user.avatar) ? (
                                <img src={user.avatar} alt="" className="w-full h-full object-cover" />
                              ) : (
                                user.username.slice(0, 1).toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[#fbfbfa] truncate">{user.username}</div>
                              <div className="text-[11px] font-mono text-slate-500 truncate" title={user.id}>
                                {user.id.slice(0, 8)}… · {formatDateTime(user.createdAt).slice(0, 10)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-200 whitespace-nowrap">
                          {user.expenseCount}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {user.partnerUsername ? (
                            <span className="text-slate-200">{user.partnerUsername}</span>
                          ) : (
                            <span className="text-slate-500">未配对</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={user.dailyDigestEnabled}
                              aria-label={`${user.username} 日报推送开关`}
                              disabled={isBusy}
                              onClick={() => void mutateUser(
                                user.id,
                                { action: 'set_daily_digest', enabled: !user.dailyDigestEnabled },
                                () => (user.dailyDigestEnabled
                                  ? `已关闭「${user.username}」的日报开关（该配对将暂停推送）`
                                  : `已开启「${user.username}」的日报开关`),
                              )}
                              className={`relative w-9 h-5 rounded-full transition-colors disabled:opacity-40 ${
                                user.dailyDigestEnabled ? 'bg-emerald-500' : 'bg-slate-600'
                              }`}
                            >
                              <span
                                className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                                  user.dailyDigestEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                            <span className={`text-[10px] ${
                              user.pairDailyDigestActive ? 'text-emerald-400' : 'text-slate-500'
                            }`}>
                              {!user.partnerId
                                ? '未配对'
                                : user.disabled
                                  ? '已停用'
                                  : !user.dailyDigestEnabled
                                    ? '已关闭'
                                    : user.pairDailyDigestActive
                                      ? '会推送'
                                      : '等对方开启'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDateTime(user.lastVerifiedAt)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-300 whitespace-nowrap">
                          {user.activeSessions}
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <span className={`text-xs font-medium ${user.disabled ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {user.disabled ? '已停用' : '正常'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openAction(activeAction === 'password' ? null : { kind: 'password', userId: user.id })}
                              className="inline-flex items-center gap-1 text-slate-300 hover:text-white disabled:opacity-40"
                              title="重置密码"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>改密</span>
                            </button>
                            {user.partnerId ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openAction(activeAction === 'unpair' ? null : { kind: 'unpair', userId: user.id })}
                                className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 disabled:opacity-40"
                                title="解除配对"
                              >
                                <Unlink2 className="w-3.5 h-3.5" />
                                <span>解绑</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy || pairCandidates.length === 0}
                                onClick={() => openAction(activeAction === 'pair' ? null : { kind: 'pair', userId: user.id })}
                                className="inline-flex items-center gap-1 text-slate-300 hover:text-emerald-300 disabled:opacity-35"
                                title="手动配对"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>配对</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy || user.activeSessions === 0}
                              onClick={() => void mutateUser(
                                user.id,
                                { action: 'revoke_sessions' },
                                (body) => `已将「${user.username}」的 ${Number(body.revokedSessions ?? 0)} 个会话踢下线`,
                              )}
                              className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 disabled:opacity-35"
                              title="踢下线所有设备"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>下线</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void mutateUser(
                                user.id,
                                { action: 'set_disabled', disabled: !user.disabled },
                                () => (user.disabled
                                  ? `已重新启用账号「${user.username}」`
                                  : `已停用账号「${user.username}」，其登录会话已失效`),
                              )}
                              className={`font-medium disabled:opacity-40 ${
                                user.disabled ? 'text-emerald-400 hover:text-emerald-300' : 'text-amber-400 hover:text-amber-300'
                              }`}
                            >
                              {user.disabled ? '启用' : '停用'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openAction(activeAction === 'delete' ? null : { kind: 'delete', userId: user.id })}
                              className="p-1 text-slate-500 hover:text-rose-400 disabled:opacity-40"
                              aria-label={`删除 ${user.username}`}
                              title="删除账号"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {activeAction && (
                        <tr className="bg-[#181822]">
                          <td colSpan={8} className="px-4 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              {activeAction === 'password' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="text-slate-300">为 <strong className="text-white">{user.username}</strong> 设置新密码：</span>
                                  <input
                                    type="password"
                                    autoComplete="new-password"
                                    value={resetPass}
                                    onChange={(e) => setResetPass(e.target.value)}
                                    placeholder="至少 6 位"
                                    className="w-40 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                                  />
                                  <label className="inline-flex items-center gap-1.5 text-slate-400 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={resetRevokeSessions}
                                      onChange={(e) => setResetRevokeSessions(e.target.checked)}
                                      className="accent-emerald-500"
                                    />
                                    <span>同时踢下线所有设备</span>
                                  </label>
                                  <button
                                    type="button"
                                    disabled={isBusy || resetPass.length < 6}
                                    onClick={() => void mutateUser(
                                      user.id,
                                      { action: 'reset_password', password: resetPass, revokeSessions: resetRevokeSessions },
                                      (body) => `已重置「${user.username}」的密码${Number(body.revokedSessions ?? 0) > 0 ? `，并下线 ${body.revokedSessions} 个会话` : ''}`,
                                    )}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-medium disabled:opacity-40 whitespace-nowrap"
                                  >
                                    确认重置
                                  </button>
                                </div>
                              )}

                              {activeAction === 'pair' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="text-slate-300">将 <strong className="text-white">{user.username}</strong> 与以下账号配对：</span>
                                  <select
                                    value={pairTargetId}
                                    onChange={(e) => setPairTargetId(e.target.value)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa]"
                                  >
                                    <option value="">请选择未配对账号</option>
                                    {pairCandidates.map((c) => (
                                      <option key={c.id} value={c.id}>{c.username}</option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={isBusy || !pairTargetId}
                                    onClick={() => void mutateUser(
                                      user.id,
                                      { action: 'pair', partnerId: pairTargetId },
                                      (body) => `已将「${user.username}」与「${String(body.partnerUsername ?? '')}」配对`,
                                    )}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-medium disabled:opacity-40 whitespace-nowrap"
                                  >
                                    确认配对
                                  </button>
                                </div>
                              )}

                              {activeAction === 'unpair' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="text-slate-300">
                                    确认解除 <strong className="text-white">{user.username}</strong> 与 <strong className="text-white">{user.partnerUsername}</strong> 的配对关系？（双方个人账单保留）
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void mutateUser(
                                      user.id,
                                      { action: 'unpair' },
                                      () => `已解除「${user.username}」的配对关系`,
                                    )}
                                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium disabled:opacity-40 whitespace-nowrap"
                                  >
                                    确认解绑
                                  </button>
                                </div>
                              )}

                              {activeAction === 'delete' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="text-rose-300">
                                    确认删除账号 <strong className="text-white">{user.username}</strong>？该操作不可恢复。
                                  </span>
                                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={deleteExpenses}
                                      onChange={(e) => setDeleteExpenses(e.target.checked)}
                                      className="accent-rose-500"
                                    />
                                    <span>同时清空该用户的 {user.expenseCount} 条账单记录</span>
                                  </label>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDelete(user)}
                                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium disabled:opacity-40 whitespace-nowrap"
                                  >
                                    确认删除
                                  </button>
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => openAction(null)}
                                className="p-1 text-slate-400 hover:text-white"
                                aria-label="取消操作"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
