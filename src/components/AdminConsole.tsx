import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ImagePlus,
  Link2,
  LogOut,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdminPetCatalogItem,
  RuntimeConfig,
  RuntimeConfigBundle,
  RuntimeConfigSection,
  ThinkingLevel,
} from '../../edge-functions/_lib/runtimeConfig';
import { sanitizePetImageUrl } from '../../edge-functions/_lib/petConfig';
import type { PetItemPlacement } from '../../edge-functions/_lib/petPlacements';
import { setCachedPetCatalog, setCachedPetPlacements } from '../hooks/usePetPlacements';
import { PetArtwork } from './PetArtwork';
import { AdminPlacementEditor } from './AdminPlacementEditor';
import { AdminUsersPanel } from './AdminUsersPanel';

type NavKey = 'ai' | 'users' | 'pet' | 'placements' | 'rules' | 'transfer' | 'account';

interface AdminStatusResponse {
  initialized: boolean;
  envManaged: boolean;
  username: string;
  storageMode: 'upstash-redis' | 'memory';
  authenticated: boolean;
  updatedAt: string | null;
  secretsConfigured?: {
    petGeminiKey: boolean;
    geminiKey: boolean;
    upstashRedis: boolean;
    supabaseRealtime: boolean;
  };
}

interface AdminConfigResponse {
  config: RuntimeConfig;
  defaults: RuntimeConfig;
  bundle: RuntimeConfigBundle;
  storageMode: 'upstash-redis' | 'memory';
  envManaged: boolean;
  username: string;
}

const NAV_ITEMS: Array<{ key: NavKey; label: string }> = [
  { key: 'ai', label: 'AI 与开关' },
  { key: 'users', label: '用户管理' },
  { key: 'pet', label: '宠物商店' },
  { key: 'placements', label: '素材位置' },
  { key: 'rules', label: '规则与文案' },
  { key: 'transfer', label: '导入导出' },
  { key: 'account', label: '账号与安全' },
];

const CATEGORY_LABELS: Record<AdminPetCatalogItem['category'], string> = {
  background: '背景',
  bed: '猫窝',
  accessory: '饰品',
  toy: '玩具',
  decor: '家具',
};

const SLOT_OPTIONS: Array<{ value: AdminPetCatalogItem['slot']; label: string }> = [
  { value: 'background', label: '背景' },
  { value: 'bed', label: '猫窝' },
  { value: 'neck', label: '颈部' },
  { value: 'head', label: '头部' },
  { value: 'eyes', label: '眼部' },
  { value: 'toy', label: '玩具' },
  { value: 'left', label: '左侧家具' },
  { value: 'right', label: '右侧家具' },
  { value: 'window', label: '窗户' },
];

const GUIDANCE_FIELDS: Array<{ key: keyof RuntimeConfig['copy']['guidance']; label: string }> = [
  { key: 'help', label: '能力说明' },
  { key: 'ledger', label: '删改账拦截' },
  { key: 'outfit', label: '换装拦截' },
  { key: 'care', label: '小窝操作拦截' },
  { key: 'booking', label: '误@记账提示' },
  { key: 'unsupported', label: '不支持操作兜底' },
];

const THINKING_OPTIONS: Array<{ value: ThinkingLevel; label: string }> = [
  { value: 'minimal', label: '极简 (minimal)' },
  { value: 'low', label: '轻量 (low)' },
  { value: 'medium', label: '均衡 (medium)' },
  { value: 'high', label: '深度 (high)' },
];

function formatTime(iso: string | null): string {
  if (!iso) return '未保存过';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function makeAuthHeaders(token: string | null): HeadersInit {
  return {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

const DEFAULT_SLOT_FOR_CATEGORY: Record<AdminPetCatalogItem['category'], AdminPetCatalogItem['slot']> = {
  background: 'background',
  bed: 'bed',
  accessory: 'head',
  toy: 'toy',
  decor: 'right',
};

async function compressPetImageToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
    throw new Error('请选择 PNG、WebP 或 JPG 格式图片');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片'));
      el.src = objectUrl;
    });
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持画布压缩');
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const webp = canvas.toDataURL('image/webp', 0.88);
    if (webp.startsWith('data:image/webp;base64,')) {
      return webp;
    }
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const AdminConsole: React.FC = () => {
  // Keep admin token strictly in React memory (never persisted to browser storage).
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nav, setNav] = useState<NavKey>('ai');
  const [draft, setDraft] = useState<RuntimeConfig | null>(null);
  const [bundleJson, setBundleJson] = useState('');
  const [dirty, setDirty] = useState(false);

  // Auth form states
  const [loginUsername, setLoginUsername] = useState('darcy');
  const [loginPassword, setLoginPassword] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Action feedback
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [importText, setImportText] = useState('');
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // New catalog item draft
  const [newItemId, setNewItemId] = useState('');
  const [newItemName, setNewItemName] = useState('');
  const [newItemCategory, setNewItemCategory] = useState<AdminPetCatalogItem['category']>('accessory');
  const [newItemSlot, setNewItemSlot] = useState<AdminPetCatalogItem['slot']>('head');
  const [newItemPrice, setNewItemPrice] = useState('500');
  const [newItemImageUrl, setNewItemImageUrl] = useState('');
  const [uploadingImageFor, setUploadingImageFor] = useState<string | null>(null);
  const [editingUrlItemId, setEditingUrlItemId] = useState<string | null>(null);
  const [editingUrlValue, setEditingUrlValue] = useState('');
  const rowImageInputRef = useRef<HTMLInputElement | null>(null);
  const rowImageTargetIdRef = useRef<string | null>(null);
  const newItemImageInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null);

  const showNotice = useCallback((kind: 'success' | 'error', text: string) => {
    setNotice({ kind, text });
  }, []);

  const fetchStatus = useCallback(async (activeToken: string | null) => {
    const res = await fetch('/api/admin/status', {
      headers: makeAuthHeaders(activeToken),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('无法连接管理后台接口');
    return (await res.json()) as AdminStatusResponse;
  }, []);

  const fetchConfig = useCallback(async (activeToken: string) => {
    const res = await fetch('/api/admin/config', {
      headers: makeAuthHeaders(activeToken),
      cache: 'no-store',
    });
    if (res.status === 401) {
      setToken(null);
      setDraft(null);
      return null;
    }
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || '读取配置失败');
    }
    const data = (await res.json()) as AdminConfigResponse;
    setDraft(data.config);
    setBundleJson(JSON.stringify(data.bundle, null, 2));
    setCachedPetPlacements(data.config.pet.placements);
    setCachedPetCatalog(data.config.pet.catalog);
    setDirty(false);
    return data;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void fetchStatus(null)
      .then((s) => {
        if (cancelled) return;
        setStatus(s);
        setLoginUsername(s.username || 'darcy');
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchStatus]);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    if (setupPassword.length < 6) {
      setAuthError('密码长度至少 6 位');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setAuthError('两次输入的密码不一致');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        headers: makeAuthHeaders(null),
        body: JSON.stringify({ password: setupPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || '初始化失败');
        return;
      }
      setToken(data.token);
      setSetupPassword('');
      setSetupConfirm('');
      const [nextStatus] = await Promise.all([fetchStatus(data.token), fetchConfig(data.token)]);
      setStatus(nextStatus);
      showNotice('success', '管理员密码已设置并登录');
    } catch {
      setAuthError('网络异常，请重试');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    if (!loginUsername.trim() || !loginPassword) {
      setAuthError('请输入账号和密码');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: makeAuthHeaders(null),
        body: JSON.stringify({ username: loginUsername.trim(), password: loginPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || '账号或密码错误');
        return;
      }
      setToken(data.token);
      setLoginPassword('');
      const [nextStatus] = await Promise.all([fetchStatus(data.token), fetchConfig(data.token)]);
      setStatus(nextStatus);
    } catch {
      setAuthError('网络异常，请重试');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/admin/logout', { method: 'POST', headers: makeAuthHeaders(token) }).catch(() => {});
    }
    setToken(null);
    setDraft(null);
    setDirty(false);
    setNotice(null);
    const nextStatus = await fetchStatus(null).catch(() => null);
    if (nextStatus) setStatus(nextStatus);
  };

  const updateDraft = (updater: (prev: RuntimeConfig) => RuntimeConfig) => {
    setDraft((prev) => {
      if (!prev) return prev;
      setDirty(true);
      setNotice(null);
      return updater(prev);
    });
  };

  const handleSave = async () => {
    if (!token || !draft || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/config', {
        method: 'PUT',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({ config: draft }),
      });
      if (res.status === 401) {
        setToken(null);
        setDraft(null);
        setAuthError('登录已过期，请重新登录');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        config?: RuntimeConfig;
        bundle?: RuntimeConfigBundle;
        error?: string;
      };
      if (!res.ok || !data.config) {
        showNotice('error', data.error || '保存失败');
        return;
      }
      setDraft(data.config);
      if (data.bundle) setBundleJson(JSON.stringify(data.bundle, null, 2));
      setCachedPetPlacements(data.config.pet.placements);
      setCachedPetCatalog(data.config.pet.catalog);
      setDirty(false);
      showNotice('success', `已保存（版本 ${data.config.version}），最多 30 秒内全端生效`);
    } catch {
      showNotice('error', '保存失败，请检查网络');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (section: RuntimeConfigSection | 'all') => {
    if (!token || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/config/reset', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({ section }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        config?: RuntimeConfig;
        bundle?: RuntimeConfigBundle;
        error?: string;
      };
      if (!res.ok || !data.config) {
        showNotice('error', data.error || '重置失败');
        return;
      }
      setDraft(data.config);
      if (data.bundle) setBundleJson(JSON.stringify(data.bundle, null, 2));
      setCachedPetPlacements(data.config.pet.placements);
      setCachedPetCatalog(data.config.pet.catalog);
      setDirty(false);
      setConfirmResetAll(false);
      showNotice('success', section === 'all' ? '已恢复全部默认配置' : '已恢复该模块默认配置');
    } catch {
      showNotice('error', '重置失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const handleExportDownload = () => {
    const content = bundleJson || JSON.stringify(draft, null, 2);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `daxi-runtime-config-v${draft?.version ?? 0}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(bundleJson);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      showNotice('error', '无法复制，请直接下载 JSON 文件');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setImportText(text);
  };

  const handleImportSubmit = async () => {
    if (!token || busy || !importText.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      showNotice('error', 'JSON 格式错误，请检查引号或逗号');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/config/import', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify(parsed),
      });
      const data = (await res.json().catch(() => ({}))) as {
        config?: RuntimeConfig;
        bundle?: RuntimeConfigBundle;
        error?: string;
      };
      if (!res.ok || !data.config) {
        showNotice('error', data.error || '导入失败');
        return;
      }
      setDraft(data.config);
      if (data.bundle) setBundleJson(JSON.stringify(data.bundle, null, 2));
      setCachedPetPlacements(data.config.pet.placements);
      setCachedPetCatalog(data.config.pet.catalog);
      setImportText('');
      setDirty(false);
      showNotice('success', `配置导入成功（版本 ${data.config.version}）`);
    } catch {
      showNotice('error', '导入失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || busy) return;
    setNotice(null);
    if (newPassword.length < 6) {
      showNotice('error', '新密码长度至少 6 位');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      showNotice('error', '两次输入的新密码不一致');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/password', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        showNotice('error', data.error || '修改密码失败');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showNotice('success', '密码已修改，其他已登录会话已失效');
    } catch {
      showNotice('error', '修改密码失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const uploadPetAssetFile = async (file: File, targetKey: string): Promise<string | null> => {
    if (!token) return null;
    setUploadingImageFor(targetKey);
    setNotice(null);
    try {
      const dataUrl = await compressPetImageToDataUrl(file);
      const res = await fetch('/api/admin/pet-assets', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({ dataUrl }),
      });
      if (res.status === 401) {
        setToken(null);
        setDraft(null);
        setAuthError('登录已过期，请重新登录');
        return null;
      }
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        showNotice('error', data.error || '图片上传失败');
        return null;
      }
      return data.url;
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : '图片上传失败');
      return null;
    } finally {
      setUploadingImageFor(null);
    }
  };

  const handleRowImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = rowImageTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;
    const uploadedUrl = await uploadPetAssetFile(file, targetId);
    if (!uploadedUrl) return;
    updateDraft((prev) => ({
      ...prev,
      pet: {
        ...prev.pet,
        catalog: prev.pet.catalog.map((it) =>
          it.id === targetId ? { ...it, imageUrl: uploadedUrl } : it,
        ),
      },
    }));
    showNotice('success', '图片已上传，记得点右上角「保存更改」生效');
  };

  const handleNewItemImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const uploadedUrl = await uploadPetAssetFile(file, '__new__');
    if (uploadedUrl) {
      setNewItemImageUrl(uploadedUrl);
      showNotice('success', '新物品图片已上传，填写名称后点击「添加物品」即可');
    }
  };

  const handleAddCatalogItem = () => {
    const id = newItemId.trim().toLowerCase();
    const name = newItemName.trim();
    if (!/^[a-z0-9_]{2,48}$/.test(id)) {
      showNotice('error', '物品 ID 仅支持 2-48 位小写字母、数字和下划线');
      return;
    }
    if (!name) {
      showNotice('error', '请输入物品名称');
      return;
    }
    if (draft?.pet.catalog.some((i) => i.id === id)) {
      showNotice('error', '该物品 ID 已存在');
      return;
    }
    const trimmedUrl = newItemImageUrl.trim();
    let cleanImageUrl: string | undefined;
    if (trimmedUrl) {
      cleanImageUrl = sanitizePetImageUrl(trimmedUrl);
      if (!cleanImageUrl) {
        showNotice('error', '图片链接需为上传生成的地址或 https:// 开头链接');
        return;
      }
    }
    const price = Math.max(0, Math.round(Number(newItemPrice) || 0));
    updateDraft((prev) => ({
      ...prev,
      pet: {
        ...prev.pet,
        catalog: [
          ...prev.pet.catalog,
          {
            id,
            name,
            category: newItemCategory,
            slot: newItemSlot,
            price,
            enabled: true,
            ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
          },
        ],
      },
    }));
    setNewItemId('');
    setNewItemName('');
    setNewItemPrice('500');
    setNewItemImageUrl('');
    setSelectedPlacementId(id);
    showNotice('success', `已添加「${name}」，可点「调位置」调整大小坐标后保存`);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#14141b] text-[#fbfbfa] flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-4">
          <div className="h-6 w-32 bg-[#222230] rounded animate-pulse" />
          <div className="h-48 w-full bg-[#1c1c26] border border-[#2b2b3a] rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#14141b] text-[#fbfbfa] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
          <h1 className="text-lg font-semibold">无法打开管理后台</h1>
          <p className="text-sm text-slate-400">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-medium whitespace-nowrap"
          >
            重新加载
          </button>
        </div>
      </div>
    );
  }

  if (!token || !draft) {
    const needsSetup = status && !status.initialized;
    return (
      <div className="min-h-screen bg-[#14141b] text-[#fbfbfa] flex flex-col justify-center items-center p-6">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回达西记账</span>
            </a>
            <h1 className="text-2xl font-semibold tracking-tight">达西记账 · 管理后台</h1>
            <p className="text-sm text-slate-400">
              {needsSetup
                ? `首次使用请为管理员账号「${status?.username || 'darcy'}」设置初始密码。设置后可随时在后台修改。`
                : '登录以管理 AI 模型、宠物商店数值、业务规则与系统文案。'}
            </p>
          </div>

          <div className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6">
            {needsSetup ? (
              <form onSubmit={handleSetup} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-400">管理员账号</label>
                  <input
                    type="text"
                    value={status?.username || 'darcy'}
                    disabled
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-slate-300 font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="admin-setup-pass" className="block text-xs text-slate-400">
                    设置初始密码（至少 6 位）
                  </label>
                  <input
                    id="admin-setup-pass"
                    type="password"
                    autoComplete="new-password"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="请输入初始密码"
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="admin-setup-confirm" className="block text-xs text-slate-400">
                    确认密码
                  </label>
                  <input
                    id="admin-setup-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    placeholder="再次输入密码"
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                {authError && (
                  <p className="text-xs text-rose-400">{authError}</p>
                )}
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {authBusy ? '正在初始化…' : '完成初始化并进入后台'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="admin-user" className="block text-xs text-slate-400">
                    管理员账号
                  </label>
                  <input
                    id="admin-user"
                    type="text"
                    autoComplete="username"
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="admin-pass" className="block text-xs text-slate-400">
                    密码
                  </label>
                  <input
                    id="admin-pass"
                    type="password"
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="请输入管理员密码"
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                {authError && (
                  <p className="text-xs text-rose-400">{authError}</p>
                )}
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {authBusy ? '登录中…' : '登录后台'}
                </button>
              </form>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <span>存储：{status?.storageMode === 'upstash-redis' ? 'Upstash Redis' : '本地内存'}</span>
            {status?.envManaged && <span>密码由环境变量 ADMIN_PASSWORD 托管</span>}
          </div>
        </div>
      </div>
    );
  }

  const currentNavLabel = NAV_ITEMS.find((i) => i.key === nav)?.label ?? '';

  return (
    <div className="min-h-screen bg-[#14141b] text-[#fbfbfa] flex flex-col md:flex-row">
      {/* Sidebar (Desktop) */}
      <aside className="hidden md:flex md:w-60 shrink-0 flex-col bg-[#181822] border-r border-[#2b2b3a]">
        <div className="h-14 px-5 flex items-center border-b border-[#2b2b3a]">
          <span className="text-sm font-semibold tracking-tight whitespace-nowrap">达西记账 · 后台</span>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = nav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => { setNav(item.key); setNotice(null); }}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#242434] text-[#fbfbfa] font-medium'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-[#1e1e2c]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="p-4 border-t border-[#2b2b3a] space-y-3 text-xs text-slate-400">
          <div className="flex items-center justify-between">
            <span className="font-mono">{status?.username || 'darcy'}</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>退出</span>
            </button>
          </div>
          <a
            href="/"
            className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>返回前台记账</span>
          </a>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-14 px-4 md:px-6 flex items-center justify-between gap-4 border-b border-[#2b2b3a] bg-[#181822] shrink-0">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-500 hidden sm:inline whitespace-nowrap">管理后台</span>
            <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
            <span className="font-medium text-[#fbfbfa] truncate">{currentNavLabel}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="md:hidden px-3 py-1.5 rounded-lg text-xs text-slate-300 border border-[#2b2b3a] whitespace-nowrap shrink-0"
            >
              退出
            </button>
            {((nav !== 'users' && nav !== 'account') || dirty) && (
              <button
                type="button"
                disabled={busy || !dirty}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{busy ? '保存中…' : dirty ? '保存更改' : '已保存'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Mobile Tabs */}
        <div className="md:hidden flex items-center gap-1 px-3 py-2 border-b border-[#2b2b3a] overflow-x-auto no-scrollbar bg-[#181822]">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => { setNav(item.key); setNotice(null); }}
              className={`px-3 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 ${
                nav === item.key ? 'bg-[#242434] text-[#fbfbfa] font-medium' : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Viewport Content */}
        <main className={`flex-1 p-4 md:p-8 w-full space-y-6 ${nav === 'placements' || nav === 'users' ? 'max-w-6xl' : 'max-w-5xl'}`}>
          {/* Quiet Metadata Strip */}
          {nav !== 'users' && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 tabular-nums">
              <span>配置版本 {draft.version}</span>
              <span aria-hidden="true">·</span>
              <span>存储：{status?.storageMode === 'upstash-redis' ? 'Upstash Redis' : '本地内存（重启会重置）'}</span>
              <span aria-hidden="true">·</span>
              <span>最近更新：{formatTime(draft.updatedAt)}</span>
              {dirty && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-400">有未保存的更改</span>
                </>
              )}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className={`px-4 py-2.5 rounded-lg border text-sm ${
                notice.kind === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* Section 1: AI & Feature Switches */}
          {nav === 'ai' && (
            <div className="space-y-6">
              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">功能开关</h2>
                    <p className="text-xs text-slate-400 mt-1">出现额度耗尽或故障时，可一键暂停对应功能，不影响记账。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleReset('ai')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>恢复默认</span>
                  </button>
                </div>

                <div className="divide-y divide-[#2b2b3a]">
                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">宠物 AI 聊天回复</div>
                      <div className="text-xs text-slate-400">关闭后双人聊天仍正常发送，快捷记账仍可用，只是宠物不再自动回复。</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.ai.chatReplyEnabled}
                      onClick={() => updateDraft((p) => ({ ...p, ai: { ...p.ai, chatReplyEnabled: !p.ai.chatReplyEnabled } }))}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                        draft.ai.chatReplyEnabled ? 'bg-emerald-500' : 'bg-slate-600'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          draft.ai.chatReplyEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">每日零点消费点评</div>
                      <div className="text-xs text-slate-400">控制定时任务是否生成并发送昨日账本点评消息。</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.ai.dailyDigestEnabled}
                      onClick={() => updateDraft((p) => ({ ...p, ai: { ...p.ai, dailyDigestEnabled: !p.ai.dailyDigestEnabled } }))}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                        draft.ai.dailyDigestEnabled ? 'bg-emerald-500' : 'bg-slate-600'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          draft.ai.dailyDigestEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold">模型与思考深度</h2>
                  <p className="text-xs text-slate-400 mt-1">切换模型名或备用降级顺序，无需重新部署代码。</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="block text-xs text-slate-400">
                      聊天模型顺序（每行一个，失败时按顺序降级重试，最多 6 个）
                    </label>
                    <textarea
                      rows={3}
                      value={draft.ai.chatModels.join('\n')}
                      onChange={(e) => {
                        const list = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
                        updateDraft((p) => ({ ...p, ai: { ...p.ai, chatModels: list.length ? list : [''] } }));
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">每日点评模型</label>
                    <input
                      type="text"
                      value={draft.ai.dailyModel}
                      onChange={(e) => updateDraft((p) => ({ ...p, ai: { ...p.ai, dailyModel: e.target.value } }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">每日点评思考深度</label>
                    <select
                      value={draft.ai.dailyThinking}
                      onChange={(e) => updateDraft((p) => ({ ...p, ai: { ...p.ai, dailyThinking: e.target.value as ThinkingLevel } }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    >
                      {THINKING_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2">
                  <label className="block text-xs text-slate-400">
                    额外宠物人设/语气说明（可选，会附加到系统提示末尾，不会覆盖查账与安全边界）
                  </label>
                  <textarea
                    rows={4}
                    maxLength={1200}
                    value={draft.ai.petPersonaExtra}
                    onChange={(e) => updateDraft((p) => ({ ...p, ai: { ...p.ai, petPersonaExtra: e.target.value } }))}
                    placeholder="例如：语气更活泼简短，多用一点口语感叹词。"
                    className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <div className="text-right text-xs text-slate-500 tabular-nums">
                    {draft.ai.petPersonaExtra.length} / 1200
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* Section 1.5: User Management */}
          {nav === 'users' && (
            <AdminUsersPanel
              token={token}
              onUnauthorized={() => {
                setToken(null);
                setDraft(null);
                setAuthError('登录已过期，请重新登录');
              }}
              onNotice={showNotice}
            />
          )}

          {/* Section 2: Pet Economy & Shop Catalog */}
          {nav === 'pet' && (
            <div className="space-y-6">
              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">数值参数</h2>
                    <p className="text-xs text-slate-400 mt-1">调整投喂消耗、经验曲线和每日预算范围。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleReset('pet')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>恢复默认</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
                  {([
                    ['feedCostCoins', '单次投喂金币'],
                    ['feedGainExp', '单次投喂经验'],
                    ['expPerLevel', '1级所需经验'],
                    ['expIncrementPerLevel', '每级递增经验'],
                    ['minDailyBudgetCny', '最低每日预算(¥)'],
                    ['maxDailyBudgetCny', '最高每日预算(¥)'],
                    ['maxPetNameLength', '宠物名最大字数'],
                  ] as const).map(([field, label]) => (
                    <div key={field} className="space-y-1.5">
                      <label className="block text-xs text-slate-400">{label}</label>
                      <input
                        type="number"
                        value={draft.pet[field]}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          updateDraft((p) => ({
                            ...p,
                            pet: { ...p.pet, [field]: Number.isFinite(num) ? num : 0 },
                          }));
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono tabular-nums text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl overflow-hidden">
                <input
                  ref={rowImageInputRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="hidden"
                  onChange={handleRowImageSelected}
                />
                <input
                  ref={newItemImageInputRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="hidden"
                  onChange={handleNewItemImageSelected}
                />

                <div className="p-6 pb-4">
                  <h2 className="text-base font-semibold">商店物品目录</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    可随时上传图片新增物品、点击「上架/下架」开关控制商店是否售卖（已购买玩家仍可在「已拥有」中使用），当前共 {draft.pet.catalog.length} 件。
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-y border-[#2b2b3a] text-xs text-slate-400 text-left">
                        <th className="py-2.5 px-4 font-medium">素材 / ID</th>
                        <th className="py-2.5 px-4 font-medium">名称</th>
                        <th className="py-2.5 px-4 font-medium">分类</th>
                        <th className="py-2.5 px-4 font-medium">槽位</th>
                        <th className="py-2.5 px-4 font-medium text-right">价格(金币)</th>
                        <th className="py-2.5 px-4 font-medium text-center">图片</th>
                        <th className="py-2.5 px-4 font-medium text-center">上架状态</th>
                        <th className="py-2.5 px-4 font-medium text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2b2b3a]">
                      {draft.pet.catalog.map((item, idx) => (
                        <tr key={item.id} className={`hover:bg-[#222230]/50 ${!item.enabled ? 'opacity-70' : ''}`}>
                          <td className="py-2 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <span className="w-9 h-9 rounded-lg bg-[#14141b] border border-[#2b2b3a] overflow-hidden flex items-center justify-center shrink-0">
                                <PetArtwork
                                  id={item.id}
                                  imageUrl={item.imageUrl}
                                  className={item.category === 'background' ? 'w-full h-full object-cover' : 'w-8 h-8 object-contain'}
                                />
                              </span>
                              <span className="font-mono text-xs text-slate-400">{item.id}</span>
                            </div>
                          </td>
                          <td className="py-2 px-4">
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) => updateDraft((p) => ({
                                ...p,
                                pet: {
                                  ...p.pet,
                                  catalog: p.pet.catalog.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it)),
                                },
                              }))}
                              className="w-28 px-2 py-1 rounded bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                            />
                          </td>
                          <td className="py-2 px-4 text-xs text-slate-300 whitespace-nowrap">{CATEGORY_LABELS[item.category]}</td>
                          <td className="py-2 px-4 text-xs text-slate-400 font-mono whitespace-nowrap">{item.slot}</td>
                          <td className="py-2 px-4 text-right">
                            <input
                              type="number"
                              min={0}
                              value={item.price}
                              onChange={(e) => updateDraft((p) => ({
                                ...p,
                                pet: {
                                  ...p.pet,
                                  catalog: p.pet.catalog.map((it, i) => (i === idx ? { ...it, price: Math.max(0, Number(e.target.value) || 0) } : it)),
                                },
                              }))}
                              className="w-20 px-2 py-1 rounded bg-[#14141b] border border-[#2b2b3a] text-xs font-mono tabular-nums text-right text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                            />
                          </td>
                          <td className="py-2 px-4 text-center whitespace-nowrap">
                            {editingUrlItemId === item.id ? (
                              <div className="inline-flex items-center gap-1">
                                <input
                                  type="text"
                                  value={editingUrlValue}
                                  onChange={(e) => setEditingUrlValue(e.target.value)}
                                  placeholder="https://... 或留空恢复默认"
                                  className="w-40 px-2 py-1 rounded bg-[#14141b] border border-emerald-500 text-xs text-[#fbfbfa] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const raw = editingUrlValue.trim();
                                    const sanitized = raw ? sanitizePetImageUrl(raw) : undefined;
                                    if (raw && !sanitized) {
                                      showNotice('error', '外链需为 https:// 开头的图片地址');
                                      return;
                                    }
                                    updateDraft((p) => ({
                                      ...p,
                                      pet: {
                                        ...p.pet,
                                        catalog: p.pet.catalog.map((it, i) => {
                                          if (i !== idx) return it;
                                          const { imageUrl: _removed, ...rest } = it;
                                          return sanitized ? { ...rest, imageUrl: sanitized } : rest;
                                        }),
                                      },
                                    }));
                                    setEditingUrlItemId(null);
                                  }}
                                  className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 text-xs"
                                >
                                  确定
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUrlItemId(null)}
                                  className="px-1.5 py-1 text-xs text-slate-400 hover:text-slate-200"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={uploadingImageFor === item.id}
                                  onClick={() => {
                                    rowImageTargetIdRef.current = item.id;
                                    rowImageInputRef.current?.click();
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#2b2b3a] bg-[#14141b] hover:border-emerald-500/50 text-xs text-slate-200 disabled:opacity-50"
                                >
                                  <ImagePlus className="w-3 h-3 text-emerald-400" />
                                  <span>{uploadingImageFor === item.id ? '上传中…' : item.imageUrl ? '换图' : '上传图'}</span>
                                </button>
                                <button
                                  type="button"
                                  title="填写外部 https 图片链接"
                                  onClick={() => {
                                    setEditingUrlItemId(item.id);
                                    setEditingUrlValue(item.imageUrl ?? '');
                                  }}
                                  className="p-1 rounded border border-[#2b2b3a] bg-[#14141b] text-slate-400 hover:text-slate-200"
                                >
                                  <Link2 className="w-3 h-3" />
                                </button>
                                {item.imageUrl && (
                                  <button
                                    type="button"
                                    title="清除自定义图片（恢复默认图）"
                                    onClick={() => updateDraft((p) => ({
                                      ...p,
                                      pet: {
                                        ...p.pet,
                                        catalog: p.pet.catalog.map((it, i) => {
                                          if (i !== idx) return it;
                                          const { imageUrl: _removed, ...rest } = it;
                                          return rest;
                                        }),
                                      },
                                    }))}
                                    className="p-1 rounded border border-[#2b2b3a] bg-[#14141b] text-slate-400 hover:text-amber-300"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-4 text-center whitespace-nowrap">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={item.enabled}
                              onClick={() => updateDraft((p) => ({
                                ...p,
                                pet: {
                                  ...p.pet,
                                  catalog: p.pet.catalog.map((it, i) => (i === idx ? { ...it, enabled: !it.enabled } : it)),
                                },
                              }))}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${
                                item.enabled
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                                  : 'border-[#333344] bg-[#14141b] text-slate-400 hover:text-slate-200 hover:border-slate-500'
                              }`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  item.enabled ? 'bg-emerald-400' : 'bg-slate-500'
                                }`}
                              />
                              <span>{item.enabled ? '已上架' : '已下架'}</span>
                            </button>
                          </td>
                          <td className="py-2 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPlacementId(item.id);
                                setNav('placements');
                                setNotice(null);
                              }}
                              className="mr-2 text-xs text-emerald-400 hover:text-emerald-300 transition-colors"
                            >
                              {draft.pet.placements[item.id] ? '已调位置' : '调位置'}
                            </button>
                            <button
                              type="button"
                              title="永久删除条目（只想暂时不卖请点左侧「已上架」切换为下架）"
                              aria-label={`删除 ${item.name}`}
                              onClick={() => updateDraft((p) => {
                                const nextPlacements = { ...p.pet.placements };
                                delete nextPlacements[item.id];
                                return {
                                  ...p,
                                  pet: {
                                    ...p.pet,
                                    catalog: p.pet.catalog.filter((_, i) => i !== idx),
                                    placements: nextPlacements,
                                  },
                                };
                              })}
                              className="p-1 text-slate-500 hover:text-rose-400 transition-colors align-middle"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-4 border-t border-[#2b2b3a] space-y-3 bg-[#181822]">
                  <div className="text-xs font-medium text-slate-300">添加新物品（免重新打包，上传透明底 PNG/WebP 即可上架）</div>
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">新物品 ID</label>
                      <input
                        type="text"
                        value={newItemId}
                        onChange={(e) => setNewItemId(e.target.value)}
                        placeholder="acc_hat_new"
                        className="w-32 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs font-mono text-[#fbfbfa]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">名称</label>
                      <input
                        type="text"
                        value={newItemName}
                        onChange={(e) => setNewItemName(e.target.value)}
                        placeholder="毛线帽"
                        className="w-28 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">分类</label>
                      <select
                        value={newItemCategory}
                        onChange={(e) => {
                          const cat = e.target.value as AdminPetCatalogItem['category'];
                          setNewItemCategory(cat);
                          setNewItemSlot(DEFAULT_SLOT_FOR_CATEGORY[cat]);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa]"
                      >
                        {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">槽位</label>
                      <select
                        value={newItemSlot}
                        onChange={(e) => setNewItemSlot(e.target.value as AdminPetCatalogItem['slot'])}
                        className="px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa]"
                      >
                        {SLOT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">价格</label>
                      <input
                        type="number"
                        min={0}
                        value={newItemPrice}
                        onChange={(e) => setNewItemPrice(e.target.value)}
                        className="w-20 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs font-mono tabular-nums text-[#fbfbfa]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">素材图片（上传或填 https 链接）</label>
                      <div className="flex items-center gap-2">
                        {newItemImageUrl && (
                          <span className="w-8 h-8 rounded-md bg-[#14141b] border border-[#2b2b3a] overflow-hidden flex items-center justify-center shrink-0">
                            <img src={newItemImageUrl} alt="" className="w-full h-full object-contain" />
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={uploadingImageFor === '__new__'}
                          onClick={() => newItemImageInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2b2b3a] bg-[#14141b] hover:border-emerald-500/50 text-xs text-slate-200 whitespace-nowrap disabled:opacity-50"
                        >
                          <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{uploadingImageFor === '__new__' ? '上传中…' : '选择图片'}</span>
                        </button>
                        <input
                          type="text"
                          value={newItemImageUrl}
                          onChange={(e) => setNewItemImageUrl(e.target.value)}
                          placeholder="/api/pet/asset?... 或 https://..."
                          className="w-44 px-2.5 py-1.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs text-[#fbfbfa]"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddCatalogItem}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-xs font-medium text-white whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加物品</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* Section 2.5: Visual Placement Editor */}
          {nav === 'placements' && (
            <AdminPlacementEditor
              catalog={draft.pet.catalog}
              placements={draft.pet.placements}
              selectedId={selectedPlacementId}
              onSelectId={setSelectedPlacementId}
              onChangePlacement={(id: string, next: PetItemPlacement | null) => {
                updateDraft((p) => {
                  const nextPlacements = { ...p.pet.placements };
                  if (next === null) {
                    delete nextPlacements[id];
                  } else {
                    nextPlacements[id] = next;
                  }
                  return {
                    ...p,
                    pet: {
                      ...p.pet,
                      placements: nextPlacements,
                    },
                  };
                });
              }}
            />
          )}

          {/* Section 3: Rules & Copy */}
          {nav === 'rules' && (
            <div className="space-y-6">
              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">汇率与上传限制</h2>
                    <p className="text-xs text-slate-400 mt-1">实时汇率接口不可用时使用的兜底汇率，以及聊天媒体限制。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleReset('limits')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>恢复默认</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">兜底汇率 (AUD→CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={draft.limits.defaultAudCnyRate}
                      onChange={(e) => updateDraft((p) => ({
                        ...p,
                        limits: { ...p.limits, defaultAudCnyRate: Number(e.target.value) || 0 },
                      }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono tabular-nums text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">媒体上限 (字节)</label>
                    <input
                      type="number"
                      value={draft.limits.maxMediaBytes}
                      onChange={(e) => updateDraft((p) => ({
                        ...p,
                        limits: { ...p.limits, maxMediaBytes: Number(e.target.value) || 0 },
                      }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono tabular-nums text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">语音最长 (秒)</label>
                    <input
                      type="number"
                      value={draft.limits.maxVoiceSeconds}
                      onChange={(e) => updateDraft((p) => ({
                        ...p,
                        limits: { ...p.limits, maxVoiceSeconds: Number(e.target.value) || 0 },
                      }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono tabular-nums text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">流水单页上限</label>
                    <input
                      type="number"
                      value={draft.limits.maxCoinLedgerPageSize}
                      onChange={(e) => updateDraft((p) => ({
                        ...p,
                        limits: { ...p.limits, maxCoinLedgerPageSize: Number(e.target.value) || 0 },
                      }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm font-mono tabular-nums text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">引导话术与公告</h2>
                    <p className="text-xs text-slate-400 mt-1">宠物在拦截未授权操作或提示记账格式时回复的固定文案。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleReset('copy')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>恢复默认</span>
                  </button>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">全局公告（留空表示不显示）</label>
                    <input
                      type="text"
                      maxLength={240}
                      value={draft.copy.announcement}
                      onChange={(e) => updateDraft((p) => ({ ...p, copy: { ...p.copy, announcement: e.target.value } }))}
                      placeholder="例如：今晚 23:00 例行维护"
                      className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  {GUIDANCE_FIELDS.map(({ key, label }) => (
                    <div key={key} className="space-y-1.5">
                      <label className="block text-xs text-slate-400">{label}</label>
                      <textarea
                        rows={2}
                        maxLength={300}
                        value={draft.copy.guidance[key]}
                        onChange={(e) => updateDraft((p) => ({
                          ...p,
                          copy: {
                            ...p.copy,
                            guidance: { ...p.copy.guidance, [key]: e.target.value },
                          },
                        }))}
                        className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* Section 4: Portable JSON Export / Import */}
          {nav === 'transfer' && (
            <div className="space-y-6">
              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">导出当前配置</h2>
                    <p className="text-xs text-slate-400 mt-1">导出为标准 JSON 文件（不含任何密码或密钥），迁移到新环境时一键导入即可。</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyJson()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-200 hover:text-white whitespace-nowrap"
                    >
                      {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedJson ? '已复制' : '复制 JSON'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportDownload}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>下载 JSON</span>
                    </button>
                  </div>
                </div>
                <pre className="p-4 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs font-mono text-slate-300 overflow-x-auto max-h-72">
                  {bundleJson}
                </pre>
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold">导入配置</h2>
                    <p className="text-xs text-slate-400 mt-1">粘贴导出的 JSON 或选择文件，校验通过后覆盖当前配置。</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json,.json"
                      onChange={(e) => void handleImportFile(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-200 hover:text-white whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>选择 JSON 文件</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || !importText.trim()}
                      onClick={() => void handleImportSubmit()}
                      className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
                    >
                      校验并导入
                    </button>
                  </div>
                </div>
                <textarea
                  rows={8}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder='{"schema":"daxi-runtime-config/v1","config":{...}}'
                  className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-xs font-mono text-[#fbfbfa] placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold">全部恢复默认</h2>
                  <p className="text-xs text-slate-400 mt-1">将 AI、宠物商店、规则和文案全部还原为代码内置默认值。</p>
                </div>
                {!confirmResetAll ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetAll(true)}
                    className="px-4 py-2 rounded-lg border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 text-xs font-medium whitespace-nowrap"
                  >
                    恢复全部默认
                  </button>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleReset('all')}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-medium whitespace-nowrap"
                    >
                      确认重置
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetAll(false)}
                      className="px-4 py-2 rounded-lg border border-[#2b2b3a] text-slate-300 text-xs whitespace-nowrap"
                    >
                      取消
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Section 5: Account & Security (Read-only secret presence status) */}
          {nav === 'account' && (
            <div className="space-y-6">
              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold">修改管理员密码</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    当前账号：<span className="font-mono text-slate-200">{status?.username || 'darcy'}</span>
                    {status?.envManaged ? ' · 当前密码由部署环境变量 ADMIN_PASSWORD 托管' : ' · 密码以加盐哈希保存'}
                  </p>
                </div>

                {status?.envManaged ? (
                  <p className="text-sm text-slate-300">
                    如需修改密码，请在部署平台的环境变量 / Secrets 中更新 <span className="font-mono">ADMIN_PASSWORD</span>。
                  </p>
                ) : (
                  <form onSubmit={handleChangePassword} className="max-w-sm space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-400">原密码</label>
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-400">新密码（至少 6 位）</label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs text-slate-400">确认新密码</label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap"
                    >
                      {busy ? '更新中…' : '更新密码'}
                    </button>
                  </form>
                )}
              </section>

              <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl overflow-hidden">
                <div className="p-6 pb-4">
                  <h2 className="text-base font-semibold">服务端环境变量状态（只读）</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    出于安全考虑，API Key 等密钥不存放在网页后台或导出文件中，请在部署平台的 Secrets / 环境变量中配置或轮换。
                  </p>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-y border-[#2b2b3a] text-xs text-slate-400 text-left">
                      <th className="py-2.5 px-6 font-medium">变量名</th>
                      <th className="py-2.5 px-6 font-medium">用途</th>
                      <th className="py-2.5 px-6 font-medium text-right">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2b2b3a] text-xs">
                    {[
                      {
                        name: 'PET_GEMINI_API_KEY',
                        desc: '宠物对话与每日点评专用 Gemini 密钥',
                        ok: Boolean(status?.secretsConfigured?.petGeminiKey),
                      },
                      {
                        name: 'GEMINI_API_KEY',
                        desc: '通用 Gemini 密钥（备用回退）',
                        ok: Boolean(status?.secretsConfigured?.geminiKey),
                      },
                      {
                        name: 'UPSTASH_REDIS_REST_URL / TOKEN',
                        desc: '云端持久化存储（账本、聊天、后台配置）',
                        ok: Boolean(status?.secretsConfigured?.upstashRedis),
                      },
                      {
                        name: 'SUPABASE_URL / ANON_KEY',
                        desc: '实时双人同步推送',
                        ok: Boolean(status?.secretsConfigured?.supabaseRealtime),
                      },
                    ].map((row) => (
                      <tr key={row.name}>
                        <td className="py-3 px-6 font-mono text-slate-200 whitespace-nowrap">{row.name}</td>
                        <td className="py-3 px-6 text-slate-400">{row.desc}</td>
                        <td className={`py-3 px-6 text-right font-medium whitespace-nowrap ${row.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {row.ok ? '已配置' : '未配置'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
