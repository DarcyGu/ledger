import React, { useEffect, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { PetCatalogItem } from '../types/pet';
import { PetAccessory, PetArtwork } from './PetArtwork';
import { PetLandscape } from './PetLandscape';
import './PetRoom.css';

interface SiameseCatSceneProps {
  level: number;
  items: PetCatalogItem[];
  interactive?: boolean;
  externalHappyKey?: number;
  petName?: string;
}

export const SiameseCatScene: React.FC<SiameseCatSceneProps> = ({
  level,
  items,
  interactive = true,
  externalHappyKey = 0,
  petName = '暹罗猫',
}) => {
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

  const itemAt = (slot: PetCatalogItem['slot']) => items.find(item => item.slot === slot)?.id;
  const bed = itemAt('bed') ?? 'bed_cream';
  const accessories = items.filter(item => item.category === 'accessory');
  const toy = itemAt('toy');
  const furniture = (['window', 'rug', 'left', 'right'] as const).map(slot => {
    const id = itemAt(slot);
    return id && (
      <div key={slot} className={`room-object room-${slot}`} data-art={id}>
        <PetArtwork id={id} />
      </div>
    );
  });

  const isKitten = level < 3;
  const isGracefulAdult = level >= 6;
  const bodyScale = isKitten ? 0.92 : isGracefulAdult ? 1.03 : 1;

  const handleTapCat = () => {
    if (!interactive) return;
    // Keep the cat under the finger while petting. Feeding still triggers a jump.
    const stayInPlace = window.matchMedia('(pointer: coarse), (max-width: 639px)').matches;
    setReaction({ bounce: !stayInPlace });
  };

  return (
    <div className="pet-room" data-furnished={!!(itemAt('left') || itemAt('right'))}>
      <PetLandscape id={itemAt('background') ?? 'bg_mint'} />
      {furniture}
      <PetArtwork id={bed} className="room-bed" />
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
              <path d="M0 0 H512 V575 H432 C425 690 382 718 305 752 V768 H0Z" />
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

          {/* Motion's CSS transform overrides an SVG transform attribute. Keep the scale
              and bounce together, anchored in scene coordinates at the paws. */}
          <motion.g
            style={{ scale: bodyScale, transformBox: 'view-box', originX: '180px', originY: '176px' }}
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
              {accessories.map(item => <PetAccessory key={item.slot} id={item.id} />)}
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
      {toy && <PetArtwork id={toy} className="room-toy" />}
    </div>
  );
};

