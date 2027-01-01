import { Check } from 'lucide-react';
import type { petMenu, PetFoodId } from '../types/pet';
import { Coin } from './PetShop';

type Menu = ReturnType<typeof petMenu>;

export function PetBowl({ servings }: { servings: PetFoodId[] }) {
  const foods = [...new Set(servings)];
  return (
    <span className="pet-bowl" aria-hidden="true">
      <span className="pet-bowl-fill" data-double={foods.length > 1}>
        {foods.map(id => <img key={id} data-food={id} src={`/assets/pet/food/${id}.webp`} alt="" draggable={false} />)}
      </span>
    </span>
  );
}

interface FoodPickerProps {
  menu: Menu;
  selected: Menu[number];
  onSelect: (id: PetFoodId) => void;
  onFeed: () => void;
  busy: boolean;
  petName: string;
  balance: number;
  portions: string[];
}

export function FoodPicker({ menu, selected, onSelect, onFeed, busy, petName, balance, portions }: FoodPickerProps) {
  return (
    <>
      {portions.length > 0 && (
        <div className="pet-servings" aria-label="今日喂食">
          {portions.map((text, i) => <span key={i} className="truncate">{text}</span>)}
        </div>
      )}
      <div className="pet-menu" role="group" aria-label="选择食物">
        {menu.map(item => (
          <button key={item.id} type="button" disabled={busy}
            aria-pressed={item.id === selected.id} onClick={() => onSelect(item.id)}>
            {item.id === selected.id && <Check size={16} strokeWidth={3} aria-hidden />}
            <img src={`/assets/pet/food/${item.id}.webp`} alt="" draggable={false} />
            {item.name}
            <span className="pet-food-cost"><Coin />{item.cost}<span className="sr-only">金币</span></span>
          </button>
        ))}
      </div>
      <button type="button" className="pet-primary" disabled={busy || balance < selected.cost} onClick={onFeed}>
        {busy ? '喂食中…' : balance < selected.cost ? `还差 ${selected.cost - balance} 金币` :
          <><span className="truncate">喂给{petName}</span><span className="shrink-0">· {selected.cost} 金币</span></>}
      </button>
    </>
  );
}
