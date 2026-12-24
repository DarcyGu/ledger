import { listedItem, defaultItem } from '../../edge-functions/_lib/petConfig';
import { useState } from 'react';
import { Check, PackageOpen, ShoppingBag } from 'lucide-react';
import {
  PET_CATEGORIES, PET_CATALOG, ownsPetItem,
  type PetCatalogCategory, type PetCatalogItem, type SharedPetState,
} from '../types/pet';
import { PetArtwork } from './PetArtwork';

interface PetShopProps {
  pet: SharedPetState;
  catalog?: PetCatalogItem[];
  equipped: PetCatalogItem[];
  preview: PetCatalogItem | null;
  busy: boolean;
  onPreview: (item: PetCatalogItem | null) => void;
  onEquip: (item: PetCatalogItem, equip: boolean) => void;
  onPurchase: () => void;
}

export function Coin() {
  return <span className="pet-coin" aria-hidden="true" />;
}

const categories = Object.keys(PET_CATEGORIES) as PetCatalogCategory[];

export function PetShop({ pet, catalog = PET_CATALOG, equipped, preview, busy, onPreview, onEquip, onPurchase }: PetShopProps) {
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [category, setCategory] = useState<PetCatalogCategory>(preview?.category ?? 'background');
  const [lastItemId, setLastItemId] = useState<string>();
  const visible = catalog.filter(item =>
    item.category === category
    && (ownedOnly ? ownsPetItem(pet, item) : listedItem(item)));
  const isActive = (item: PetCatalogItem) => equipped.some(active => active.id === item.id);
  // Keep the action on the same item after a purchase or removal. Several
  // pieces of furniture or accessories can be in use at the same time.
  const selected = preview ?? visible.find(item => item.id === lastItemId) ?? visible.find(isActive);
  const active = selected && isActive(selected);
  const owned = selected && ownsPetItem(pet, selected);
  const replacement = selected && equipped.find(item => item.slot === selected.slot && item.id !== selected.id);
  const missing = selected && !owned ? selected.price - pet.coins : 0;
  const fixed = active && defaultItem(selected);

  function selectTab(nextOwned: boolean, nextCategory: PetCatalogCategory) {
    onPreview(null);
    setLastItemId(undefined);
    setOwnedOnly(nextOwned);
    setCategory(nextCategory);
  }

  return (
    <section className="pet-shop" aria-label="小窝装扮">
      <div className="shop-mode" role="group" aria-label="浏览范围">
        <button type="button" aria-pressed={!ownedOnly} disabled={busy}
          onClick={() => selectTab(false, category)}><ShoppingBag size={16} />商店</button>
        <button type="button" aria-pressed={ownedOnly} disabled={busy}
          onClick={() => selectTab(true, category)}><PackageOpen size={17} />已拥有</button>
      </div>
      <div className="shop-categories" role="group" aria-label="商品分类">
        {categories.map(key => (
          <button key={key} type="button" aria-pressed={category === key} disabled={busy}
            onClick={() => selectTab(ownedOnly, key)}>{PET_CATEGORIES[key]}</button>
        ))}
      </div>
      <div className="shop-inventory" key={category + ownedOnly}>
        {visible.length ? (
          <div className="shop-grid">
            {visible.map(item => (
              <button type="button" className="shop-tile" key={item.id} disabled={busy}
                aria-pressed={item.id === selected?.id} onClick={() => onPreview(item)}>
                <span className="shop-picture" data-category={category}>
                  <PetArtwork id={item.id} imageUrl={item.imageUrl} className={category === 'background' ? 'room-panorama' : undefined} />
                  {item.id === selected?.id && <span className="shop-check"><Check size={13} strokeWidth={3} /></span>}
                </span>
                <span className="shop-name">{item.name}</span>
                {isActive(item) ? <span className="text-emerald-600">使用中</span>
                  : ownsPetItem(pet, item) ? <span>已拥有</span>
                  : <span className="pet-price"><Coin />{item.price}<span className="sr-only">金币</span></span>}
              </button>
            ))}
          </div>
        ) : (
          <div className="shop-empty">
            <PackageOpen size={28} strokeWidth={1.5} />
            还没有{PET_CATEGORIES[category]}
            <button type="button" className="text-emerald-600" onClick={() => selectTab(false, category)}>去商店看看</button>
          </div>
        )}
      </div>
      {!!visible.length && (
        <div className="shop-footer">
          {selected ? (
            <>
              <div className="min-w-0" aria-live="polite">
                <div className="truncate text-base font-semibold">{selected.name}</div>
                <div className="truncate text-xs text-slate-500">
                  {missing > 0 ? `还差 ${missing} 金币`
                    : !owned ? `购买后剩余 ${pet.coins - selected.price} 金币`
                    : active ? (fixed ? '默认装扮' : '正在使用')
                    : replacement ? `替换${replacement.name}` : '已拥有，免费使用'}
                </div>
              </div>
              <button className="pet-primary" type="button" disabled={busy || fixed || missing > 0}
                onClick={() => {
                  setLastItemId(selected.id);
                  if (owned) onEquip(selected, !active);
                  else onPurchase();
                }}>
                {busy ? '处理中…' : fixed ? '使用中' : missing > 0 ? '金币不足'
                  : !owned ? <><Coin />{selected.price} 购买并使用</>
                  : active ? '收起' : '使用'}
              </button>
            </>
          ) : <span className="shop-hint">轻点{PET_CATEGORIES[category]}，在小窝里预览</span>}
        </div>
      )}
    </section>
  );
}
