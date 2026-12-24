import React, { useState } from 'react';
import { Copy, ImagePlus, Library, Move, Plus, Search, Trash2 } from 'lucide-react';
import {
  PET_CATALOG, PET_CATEGORIES, PET_SLOTS, PET_CATALOG_MAP, maskOf, templateOf, defaultItem,
  sanitizePetImageUrl, type Listing, type PetCatalogCategory, type PetCatalogSlot, type PetArt,
} from '../../edge-functions/_lib/petConfig';
import type { RuntimeConfig, AdminPetCatalogItem as Item } from '../../edge-functions/_lib/runtimeConfig';
import { slotLabels } from './AdminPlacementEditor';
import { PetArtwork } from './PetArtwork';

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
    if (file.size <= 600 * 1024 && Math.max(img.naturalWidth, img.naturalHeight) <= 2048) {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error('无法读取该图片'));
        reader.readAsDataURL(file);
      });
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持画布压缩');
    for (const size of [1536, 1280, 1024, 768, 512, 360]) {
      const scale = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // Browsers without a WebP encoder fall back to PNG, preserving alpha.
      const data = canvas.toDataURL('image/webp', 0.9);
      if (data.length - data.indexOf(',') - 1 <= 800 * 1024) return data;
    }
    throw Error('图片过大，请缩小后重试');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

type Config = RuntimeConfig['pet'];
type Asset = { id: string; url: string; bytes: number; references: string[] };
interface Props {
  config: Config;
  token: string;
  selected: string | null;
  select: (id: string | null) => void;
  change: (updater: (prev: Config) => Config) => void;
  adjust: (id: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}
const states: Record<Listing, string> = { draft: '草稿', listed: '上架', unlisted: '下架', archived: '归档' };
const statusOf = (item: Item) => item.status ?? (item.enabled ? 'listed' : 'unlisted');
const input = 'w-full min-w-0 text-sm px-3 py-2 rounded-lg bg-[#14141b] border border-[#343443] text-slate-100 disabled:opacity-60';
const action = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/5 text-slate-200 text-xs hover:bg-white/10 disabled:opacity-40';
const primary = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-sm font-medium text-white disabled:opacity-40';
const newId = () => 'item_' + Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');

export function AdminCatalog({ config, token, selected, select, change, adjust, busy, setBusy }: Props) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState('');
  const [library, setLibrary] = useState<Asset[] | null>(null);
  const [error, setError] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const items = config.catalog.filter(i => (!category || i.category === category)
    && (!filter || filter === statusOf(i)) && (i.id + ' ' + i.name).toLowerCase().includes(query.trim().toLowerCase()));
  const item = items.find(i => i.id === selected) ?? items[0];
  const api = '/api/admin/pet-assets';
  const headers = { Authorization: 'Bearer ' + token, 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };
  const choose = (id: string | null) => { select(id); setLink(null); setError(''); setLibrary(null); };
  const patch = (values: Partial<Item>, reset = false) => {
    change(prev => {
      const placements = { ...prev.placements };
      if (reset) delete placements[item.id];
      return { ...prev, placements, catalog: prev.catalog.map(i => i.id === item.id ? { ...i, ...values } : i) };
    });
  };
  const art = (values: PetArt) => patch({ art: { ...item.art, ...values } });
  const add = (source?: Item) => {
    const kind = (category || 'accessory') as PetCatalogCategory;
    const id = newId();
    const template = source && PET_CATALOG_MAP.get(templateOf(source));
    const copy: Item = {
      id, name: source ? source.name.slice(0, 20) + ' 副本' : '新' + PET_CATEGORIES[kind],
      category: source?.category ?? kind, slot: source?.slot ?? PET_SLOTS[kind][0],
      price: source?.price ?? 300, status: 'draft', enabled: false, imageUrl: source?.imageUrl ?? (source && PET_CATALOG_MAP.has(source.id) ? '/assets/pet/' + source.id + '.webp' : undefined),
      ...(source ? { art: { ...source.art, template: template?.id } } : {}),
    };
    change(prev => ({ ...prev, catalog: [...prev.catalog, copy],
      placements: source && prev.placements[source.id]
        ? { ...prev.placements, [id]: { ...prev.placements[source.id] } } : prev.placements }));
    setFilter(''); setQuery(''); choose(id);
  };
  const remove = () => {
    if (!confirm('删除「' + item.name + '」及其位置参数？保存后生效，图片仍在素材库中。')) return;
    change(prev => {
      const placements = { ...prev.placements };
      delete placements[item.id];
      return { ...prev, placements, catalog: prev.catalog.filter(i => i.id !== item.id) };
    });
    choose(null);
  };
  const assetRequest = async (method: 'GET' | 'POST' | 'DELETE', file?: File, id?: string) => {
    select(item.id); setBusy(true); setError('');
    try {
      const body = file ? JSON.stringify({ dataUrl: await compressPetImageToDataUrl(file) }) : undefined;
      const response = await fetch(api + (id ? '?id=' + id : ''), { method, headers, body, cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '素材操作失败');
      if (file) {
        patch({ imageUrl: result.url });
        setLibrary(null); setLink(null);
      } else if (id) setLibrary(list => list?.filter(a => a.id !== id) ?? []);
      else setLibrary(result.assets);
    } catch (e) { setError(e instanceof Error ? e.message : '网络异常，请重试'); }
    finally { setBusy(false); }
  };
  function option<T extends string>(label: string, value: T, choices: Partial<Record<T, string>>, save: (v: T) => void, disabled = false) {
    return <label className="text-xs space-y-1 text-slate-400"><span>{label}</span>
      <select className={input} value={value} disabled={disabled} onChange={e => save(e.target.value as T)}>
        {Object.entries(choices).map(([v, text]) => <option key={v} value={v}>{String(text)}</option>)}
      </select></label>;
  }
  const builtIn = item && PET_CATALOG_MAP.has(item.id);
  const fixed = item && defaultItem(item);
  const draft = item && statusOf(item) === 'draft';
  const heading = item && slotLabels[item.slot];
  const changeDefault = () => {
    change(prev => ({ ...prev, catalog: prev.catalog.map(i => i.slot !== item.slot ? i
      : { ...i, isDefault: !fixed && i.id === item.id }) }));
  };
  const canPreview = builtIn || !!item?.imageUrl;
  const setSlot = (category: PetCatalogCategory, slot: PetCatalogSlot) => {
    patch({ category, slot, art: undefined }, true); setCategory(''); select(item.id);
  };
  return <fieldset disabled={busy} className="min-w-0 rounded-xl border border-[#2b2b3a] bg-[#1c1c26]">
    <div className="flex flex-wrap items-center gap-3 p-4 border-b border-[#2b2b3a]">
      <h2 className="font-semibold mr-auto">商店商品 <span className="ml-1 text-sm font-normal text-slate-400">{items.length} / {config.catalog.length}</span></h2>
      <label className="flex items-center gap-2 px-2 bg-[#14141b] rounded-lg text-slate-400"><Search size={15} />
        <input className="py-2 w-32 text-sm" type="search" placeholder="搜索名称或编号" value={query}
          onChange={e => { setQuery(e.target.value); choose(null); }} /></label>
      <select aria-label="筛选分类" className={input + ' !w-auto'} value={category} onChange={e => { setCategory(e.target.value); choose(null); }}>
        <option value="">全部分类</option>
        {Object.entries(PET_CATEGORIES).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
      <select aria-label="筛选状态" className={input + ' !w-auto'} value={filter} onChange={e => { setFilter(e.target.value); choose(null); }}>
        <option value="">全部状态</option>
        {Object.entries(states).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
      <button className={primary} onClick={() => add()}><Plus size={16}/>新增商品</button>
    </div>
    <div className="grid md:grid-cols-[minmax(210px,32%)_1fr]">
      <div className="p-2 space-y-1 border-r border-[#2b2b3a] max-h-56 md:max-h-[640px] overflow-auto">
        {items.map(i => <button key={i.id} className={'flex w-full items-center text-left gap-3 p-2 rounded-lg ' +
          (i.id === item.id ? 'bg-emerald-500/15 text-emerald-200' : 'hover:bg-white/5')} onClick={() => choose(i.id)}>
          <span className="size-12 shrink-0 rounded-lg overflow-hidden bg-white/5">
            {(i.imageUrl || PET_CATALOG_MAP.has(i.id)) && <PetArtwork id={i.id} imageUrl={i.imageUrl} className="w-full h-full object-contain" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{i.name || '未命名'}</span>
            <span className="text-xs text-slate-400">{slotLabels[i.slot]} · {i.price} 金币</span>
          </span>
          <span className="text-xs shrink-0">{defaultItem(i) ? '默认' : states[statusOf(i)]}</span>
        </button>)}
      </div>
      {!item ? <p className="p-8 text-sm text-slate-400">没有符合条件的商品</p> :
        <div className="p-5 min-w-0 space-y-4">
          <div className="flex gap-2 items-center flex-wrap">
            <h3 className="text-sm font-semibold mr-auto">{PET_CATEGORIES[item.category]} · {heading}</h3>
            <button className={action} onClick={() => add(item)}><Copy size={14} />复制为草稿</button>
            {!fixed && <button className={action + ' text-red-300'} onClick={remove}><Trash2 size={14} />删除</button>}
            <button className={primary} disabled={!canPreview} onClick={() => adjust(item.id)}><Move size={15} />调位置</button>
          </div>
          <div className="flex items-center gap-4">
            <div className="size-28 shrink-0 bg-slate-800 rounded-xl overflow-hidden flex items-center justify-center text-xs text-slate-400">
              {canPreview ? <PetArtwork id={item.id} imageUrl={item.imageUrl} className="w-full h-full object-contain"/> : '待添加图片'}
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap gap-2">
                <label className={action + ' cursor-pointer'}><ImagePlus size={14}/>上传图片<input className="hidden" type="file" accept="image/png,image/webp,image/jpeg" onChange={e => {
                  const file = e.target.files?.[0]; e.target.value = '';
                  if (file) void assetRequest('POST', file);
                }} /></label>
                <button className={action} onClick={() => library ? setLibrary(null) : void assetRequest('GET')}><Library size={14}/>素材库</button>
                <button className={action} onClick={() => setLink(link === null ? item.imageUrl ?? '' : null)}>图片链接</button>
                {item.imageUrl && (builtIn || draft) && <button className={action} onClick={() => patch({ imageUrl: undefined })}>{builtIn ? '恢复原图' : '移除图片'}</button>}
              </div>
              <p className="text-xs text-slate-400">支持 PNG、WebP、JPEG。除背景外建议用透明底图。</p>
              <p className="font-mono text-[11px] text-slate-500 break-all">{item.id}</p>
            </div>
          </div>
          {link !== null && <div className="flex gap-2"><input className={input} value={link} placeholder="https://" onChange={e => setLink(e.target.value)} />
            <button className={action + ' shrink-0'} onClick={() => {
              const url = sanitizePetImageUrl(link);
              if (!url) { setError('请输入有效的 HTTPS 图片地址'); return; }
              const test = new Image(); test.referrerPolicy = 'no-referrer';
              test.onload = () => { patch({ imageUrl: url }); setError(''); setLink(null); };
              test.onerror = () => setError('图片加载失败，请检查地址');
              test.src = url;
            }}>应用图片</button></div>}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          {library && <div className="grid grid-cols-2 md:grid-cols-3 gap-2 p-3 rounded-lg bg-black/20">
            {!library.length && <span className="text-xs text-slate-400 col-span-full">暂无上传素材</span>}
            {library.map(a => {
              const used = a.references.length > 0 || config.catalog.some(i => i.imageUrl === a.url);
              return <div key={a.id} className="space-y-1 text-xs">
                <button className="w-full" onClick={() => { patch({ imageUrl: a.url }); setLibrary(null); setLink(null); }}>
                  <img src={a.url} className="w-full object-contain h-20" alt="使用此素材" loading="lazy"/>
                </button>
                <span className="block text-slate-400">{Math.ceil(a.bytes / 1024)} KB · {a.references.join('、') || '未发布'}</span>
                {!used && <button className="text-red-300" onClick={() => confirm('永久删除这张未引用的图片？') && void assetRequest('DELETE', undefined, a.id)}>清理图片</button>}
              </div>;
            })}
          </div>}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-400 space-y-1"><span>商品名称</span>
              <input className={input} value={item.name} maxLength={24} onChange={e => { setQuery(''); patch({ name: e.target.value }); select(item.id); }} /></label>
            <label className="text-xs text-slate-400 space-y-1"><span>价格（金币）</span>
              <input type="number" className={input} min={0} max={999999} disabled={fixed} value={item.price}
                onChange={e => patch({ price: Number(e.target.value) })} /></label>
            {option('分类', item.category, PET_CATEGORIES, v => setSlot(v, PET_SLOTS[v][0]), !draft)}
            {option('位置', item.slot, Object.fromEntries(PET_SLOTS[item.category].map(k => [k, slotLabels[k]])), v => setSlot(item.category, v), !draft)}
            {option('销售状态', statusOf(item), draft ? states : { listed: '上架', unlisted: '下架', archived: '归档' },
              v => { setFilter(''); select(item.id); patch({ status: v, enabled: v === 'listed' }); }, fixed)}
            {option('位置模板', item.art?.template ?? '', { '': '原始位置', ...Object.fromEntries(PET_CATALOG.filter(i => i.slot === item.slot).map(i => [i.id, i.name])) },
              (v: string) => patch({ art: { template: v || undefined } }, true))}
            {item.category === 'accessory' && option('遮挡与细节', maskOf(item), { none: '不遮挡', hat: '单耳帽檐', scarf: '下巴遮挡', bow: '颈部丝带' }, v => art({ mask: v }))}
            {item.category === 'background' && option('标题颜色', item.art?.theme ?? (templateOf(item) === 'bg_snow' ? 'dark' : 'light'),
              { light: '深色字', dark: '浅色字' }, v => art({ theme: v }))}
            {['decor','bed','toy'].includes(item.category) && <>
              {option('图层', item.art?.layer ?? (item.category === 'toy' ? 'front' : 'back'), { back: '猫后面', front: '猫前面' }, v => art({ layer: v }))}
              {option('阴影', item.art?.shadow ?? (templateOf(item) === 'decor_lamp_warm' ? 'glow' : 'normal'), { normal: '自然', glow: '暖光', none: '无' }, v => art({ shadow: v }))}
            </>}
            {item.slot === 'window' && <label className="text-sm"><input className="mr-2" type="checkbox" checked={item.art?.hanging ?? (templateOf(item) === 'decor_window_moon')} onChange={e => art({ hanging: e.target.checked })} />悬挂绳</label>}
          </div>
          {item.price === 0 && statusOf(item) === 'listed' && (!fixed || !['background', 'bed'].includes(item.slot)) &&
            <label className="flex gap-2 text-sm items-center"><input type="checkbox" checked={fixed} onChange={changeDefault} />
              设为该位置的默认商品</label>}
          <p className="text-xs leading-5 text-slate-400">{fixed ? '默认商品免费，所有小窝自动使用。' : '草稿仅后台可见。下架和归档都保留已拥有的物品。'}选择位置模板会重置当前商品的位置和效果。保存后生效。</p>
        </div>}
    </div>
  </fieldset>;
}
