import React, { useEffect, useId, useState, type CSSProperties } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { PetPlacementsMap } from '../../edge-functions/_lib/petPlacements';
import { usePetPlacements } from '../hooks/usePetPlacements';
import type { PetCatalogItem } from '../types/pet';
import { PetAccessory, PetArtwork } from './PetArtwork';

interface SiameseCatSceneProps {
  items: PetCatalogItem[];
  interactive?: boolean;
  externalHappyKey?: number;
  petName?: string;
  placements?: PetPlacementsMap;
}

function getBackgroundStyle(id: string, placements: PetPlacementsMap): CSSProperties | undefined {
  const override = placements[id];
  if (!override || override.kind !== 'background') return undefined;
  return { objectPosition: `${override.posX}% ${override.posY}%` };
}

function getBedStyle(id: string, placements: PetPlacementsMap): CSSProperties | undefined {
  const override = placements[id];
  if (!override || override.kind !== 'bed') return undefined;
  const style = { '--depth': String(override.depth) } as CSSProperties;
  if (override.offsetX !== 0 || override.offsetY !== 0 || override.scale !== 1) {
    style.transform = `translate(${override.offsetX}cqw, ${override.offsetY}cqh) scale(${override.scale})`;
    style.transformOrigin = 'center bottom';
  }
  return style;
}

function getPropStyle(id: string, placements: PetPlacementsMap): CSSProperties | undefined {
  const override = placements[id];
  if (!override || override.kind !== 'prop') return undefined;
  if (override.offsetX === 0 && override.offsetY === 0 && override.scale === 1) return undefined;
  return {
    transform: `translate(${override.offsetX}cqw, ${override.offsetY}cqh) scale(${override.scale})`,
    transformOrigin: 'center bottom',
  };
}

export const SiameseCatScene: React.FC<SiameseCatSceneProps> = ({
  items,
  interactive = true,
  externalHappyKey = 0,
  petName = '暹罗猫',
  placements: placementsProp,
}) => {
  const placements = usePetPlacements(placementsProp);
  const prefersReducedMotion = useReducedMotion();
  const catId = useId();
  const [reaction, setReaction] = useState<{ bounce: boolean } | null>(null);
  const isHappy = reaction !== null;

  useEffect(() => {
    if (externalHappyKey !== 0) setReaction({ bounce: true });
  }, [externalHappyKey]);

  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), 1100);
    return () => window.clearTimeout(timer);
  }, [reaction]);

  const itemAt = (slot: PetCatalogItem['slot']) => items.find(item => item.slot === slot);
  const bgItem = itemAt('background');
  const bedItem = itemAt('bed');
  const background = bgItem?.id ?? 'bg_mint';
  const bed = bedItem?.id ?? 'bed_wicker';
  const accessories = items.filter(item => item.category === 'accessory');
  // Only the viewer's right ear is tucked under the Santa hat.
  const portraitTop = itemAt('head')?.id === 'acc_santa_hat'
    ? 'M0 0H252V68Q330 62 391 108L427 165H512'
    : 'M0 0H512';
  const toyItem = itemAt('toy');
  const toy = toyItem?.id;
  const furniture = (['window', 'left', 'right'] as const).map(slot => {
    const item = itemAt(slot);
    return item && (
      <div key={slot} className={`room-object room-${slot}`} data-art={item.id} style={getPropStyle(item.id, placements)}>
        <PetArtwork id={item.id} imageUrl={item.imageUrl} />
      </div>
    );
  });

  const handleTapCat = () => {
    if (!interactive) return;
    // Keep the cat under the finger while petting. Feeding still triggers a jump.
    const stayInPlace = window.matchMedia('(pointer: coarse), (max-width: 639px)').matches;
    setReaction({ bounce: !stayInPlace });
  };

  return (
    <div className="pet-room">
      <PetArtwork
        id={background}
        imageUrl={bgItem?.imageUrl}
        className="room-panorama"
        style={getBackgroundStyle(background, placements)}
      />
      {furniture}
      <PetArtwork
        id={bed}
        imageUrl={bedItem?.imageUrl}
        className="room-bed"
        style={getBedStyle(bed, placements)}
      />
      <button
        type="button"
        className="room-cat"
        aria-label={`摸摸${petName}`}
        onClick={handleTapCat}
        disabled={!interactive}
      >
        <svg viewBox="136 50 88 132" className="block w-full h-full overflow-visible" aria-hidden="true">
          <defs>
            {/* Cat layers use the portrait's native 512 × 768 coordinates. */}
            <image id={catId} href="/assets/siamese/seal-point.png" width="512" height="768" />
            <clipPath id={`${catId}-body`}>
              <path d={`${portraitTop} V575 H432 C425 690 382 718 305 752 V768 H0Z`} />
            </clipPath>
            <clipPath id={`${catId}-tail`}>
              <path d="M429 578 C426 678 306 646 302 700 L311 768 H512 V578Z" />
            </clipPath>
            <radialGradient id={`${catId}-feather`}>
              <stop offset="0.62" stopColor="white" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </radialGradient>
            <mask id={`${catId}-eyes`} maskUnits="userSpaceOnUse" x="128" y="152" width="256" height="128">
              <ellipse cx="200" cy="224" rx="56" ry="44" fill={`url(#${catId}-feather)`} />
              <ellipse cx="314" cy="214" rx="56" ry="44" fill={`url(#${catId}-feather)`} />
            </mask>
          </defs>

          <motion.g
            animate={
              prefersReducedMotion
                ? undefined
                : reaction?.bounce
                  ? { y: [0, -10, 0, -4, 0] }
                  : { y: [0, -1.5, 0] }
            }
            transition={
              reaction?.bounce
                ? { duration: 0.6, ease: 'easeOut' }
                : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }
            }
          >
            <svg x="136" y="50" width="88" height="132" viewBox="0 0 512 768" overflow="visible">
              <use href={`#${catId}`} clipPath={`url(#${catId}-body)`} />
              <motion.g
                style={{ transformBox: 'view-box', originX: '410px', originY: '647px' }}
                animate={
                  prefersReducedMotion
                    ? undefined
                    : { rotate: isHappy ? [null, 10, -4, 6, 0] : [0, 4, 0, -3, 0] }
                }
                transition={{
                  duration: isHappy ? 0.8 : 4.2,
                  repeat: isHappy ? 0 : Infinity,
                  ease: 'easeInOut',
                }}
              >
                <use href={`#${catId}`} clipPath={`url(#${catId}-tail)`} />
              </motion.g>
              {isHappy && (
                <image
                  href="/assets/siamese/slow-blink.png"
                  x="128"
                  y="152"
                  width="256"
                  height="128"
                  mask={`url(#${catId}-eyes)`}
                />
              )}
              {accessories.map(item => (
                <PetAccessory key={item.slot} id={item.id} imageUrl={item.imageUrl} placement={placements[item.id]} />
              ))}
            </svg>
          </motion.g>

          {/* Happy Tap Purr Bubble */}
          {isHappy && (
            <motion.g
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: [0, 1, 0], y: -12 }}
              transition={{ duration: 1, ease: 'easeOut' }}
            >
              <text
                x="215"
                y="78"
                fill="#94542f"
                fontSize="9"
                fontWeight="600"
              >
                呼噜~
              </text>
            </motion.g>
          )}
        </svg>
      </button>
      {toy && <PetArtwork id={toy} imageUrl={toyItem?.imageUrl} className="room-toy" style={getPropStyle(toy, placements)} />}
    </div>
  );
};

