import React, { useEffect, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import './PetRoom.css';

interface SiameseCatSceneProps {
  level: number;
  equippedAccessories?: string[];
  equippedDecorations?: string[];
  interactive?: boolean;
  externalHappyKey?: number;
  petName?: string;
}

export const SiameseCatScene: React.FC<SiameseCatSceneProps> = ({
  level,
  equippedAccessories = [],
  equippedDecorations = [],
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

  const hasWindow = equippedDecorations.includes('decor_window_moon');
  const hasLamp = equippedDecorations.includes('decor_lamp_warm');
  const hasPlant = equippedDecorations.includes('decor_plant_monstera');
  const hasBed = equippedDecorations.includes('decor_bed_cozy');
  const hasRug = equippedDecorations.includes('decor_rug_cream');

  const hasScarf = equippedAccessories.includes('acc_scarf');
  const hasBow = equippedAccessories.includes('acc_bow');
  const hasGlasses = equippedAccessories.includes('acc_glasses');
  const hasBeret = equippedAccessories.includes('acc_beret');
  const hasCrown = equippedAccessories.includes('acc_crown');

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
    <div className="pet-room">
      <div className="room-backdrop" aria-hidden="true">
        <svg className="room-leaf-shadow" viewBox="0 0 240 240" fill="currentColor">
          <path d="M250 6Q161 31 62 98M190 28Q180 83 141 130M224 13Q222 119 182 180"
            fill="none" stroke="currentColor" strokeWidth="3" />
          <path d="M81 86Q53 72 4 110Q52 113 81 86M108 70Q60 65 43 18Q95 26 108 70
            M143 50Q135 12 81 -2Q98 37 143 50M152 47Q100 82 110 141Q148 110 152 47
            M155 111Q110 133 118 195Q152 164 155 111M180 74Q167 131 188 152Q208 92 180 74
            M213 98Q242 82 250 41Q213 57 213 98M191 161Q159 167 145 231Q188 208 191 161
            M201 142Q192 191 226 223Q236 168 201 142" />
        </svg>
        {hasWindow && <div className="room-window" />}
      </div>
      {hasPlant && (
        <div className="room-plant" aria-hidden="true">
          <i /><i /><i /><i /><i /><i /><i />
          <div className="room-pot" />
        </div>
      )}
      {(hasLamp || hasBed) && (
        <svg className="room-furniture" viewBox="0 0 360 220" aria-hidden="true">
          <defs>
            <radialGradient id="lampGlowGrad">
              <stop stopColor="#fbbf24" stopOpacity="0.28" />
              <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
          </defs>
          {/* Decor: Cozy Cat Tree / Bed */}
          {hasBed && (
            <g transform="translate(-209 0)">
              <rect x="228" y="162" width="66" height="8" rx="4" fill="#4a3b34" />
              <rect x="242" y="122" width="8" height="42" rx="2" fill="#a88b6d" />
              <rect x="276" y="102" width="8" height="62" rx="2" fill="#a88b6d" />
              <rect x="226" y="118" width="38" height="7" rx="3.5" fill="#5a473e" />
              <ellipse cx="245" cy="116" rx="16" ry="4.5" fill="#e7dccb" />
              <rect x="256" y="96" width="44" height="7" rx="3.5" fill="#5a473e" />
              <path d="M261 96 C261 86, 295 86, 295 96 Z" fill="#e9dfd0" />
            </g>
          )}

          {/* Decor: Floor Lamp & Warm Ambient Light */}
          {hasLamp && (
            <g>
              <ellipse cx="272" cy="118" rx="95" ry="86" fill="url(#lampGlowGrad)" />
              <ellipse cx="308" cy="170" rx="15" ry="4" fill="#3a3a4a" />
              <path
                d="M308 170 L308 66 Q308 42 284 44 L274 46"
                fill="none"
                stroke="#64687d"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <path d="M262 60 L286 60 L281 45 L267 45 Z" fill="#fef3c7" />
              <ellipse cx="274" cy="60" rx="11" ry="2.6" fill="#fbbf24" opacity="0.65" />
            </g>
          )}
        </svg>
      )}
      {hasRug && <div className="room-rug" aria-hidden="true" />}
      <div className="room-cushion" aria-hidden="true" />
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
            </svg>

            {/* Neck Accessory: Scarf (under bow tie if both equipped) */}
            {hasScarf && (
              <g transform="translate(0 -21)">
                <path
                  d="M158 130 C166 138, 194 138, 202 130 C204 137, 194 144, 180 144 C166 144, 156 137, 158 130 Z"
                  fill="#d97706"
                />
                <path
                  d="M186 138 L195 138 L198 158 C195 161, 188 160, 186 156 Z"
                  fill="#b45309"
                />
                <line x1="164" y1="136" x2="195" y2="136" stroke="#fbbf24" strokeWidth="1" opacity="0.55" />
              </g>
            )}

            {/* Neck Accessory: Velvet Bow Tie */}
            {hasBow && (
              <g transform="translate(180 116)">
                <path d="M-2 0 L-13 -6 L-13 6 Z" fill="#e11d48" />
                <path d="M2 0 L13 -6 L13 6 Z" fill="#e11d48" />
                <circle cx="0" cy="0" r="3.2" fill="#be123c" />
              </g>
            )}

            <g transform="translate(180 87.6) rotate(-5) scale(0.76) translate(-180 -104)">
              {/* Head Accessory: Round Gold-Wire Glasses */}
              {hasGlasses && (
                <g fill="none" stroke="#fbbf24" strokeWidth="1.6">
                  <circle cx="167" cy="104" r="8.2" />
                  <circle cx="193" cy="104" r="8.2" />
                  <path d="M175.2 103.5 Q180 101 184.8 103.5" />
                  <line x1="158.8" y1="103" x2="149" y2="100" />
                  <line x1="201.2" y1="103" x2="211" y2="100" />
                </g>
              )}

              {/* Head Accessory: Cream Artist Beret */}
              {hasBeret && (
                <g transform="translate(177 71) rotate(-10)">
                  <ellipse cx="0" cy="4" rx="18" ry="6.5" fill="#e2d9cb" />
                  <path d="M-19 3 C-20 -7, 18 -8, 19 3 Z" fill="#f3ede2" />
                  <line x1="0" y1="-5" x2="1" y2="-9" stroke="#7c6855" strokeWidth="2" strokeLinecap="round" />
                </g>
              )}

              {/* Head Accessory: Mini Gold Crown (shifts slightly up if beret is also worn) */}
              {hasCrown && (
                <g transform={`translate(180 ${hasBeret ? 62 : 70})`}>
                  <path
                    d="M-11 4 L-13 -7 L-5 -1 L0 -10 L5 -1 L13 -7 L11 4 Z"
                    fill="#fbbf24"
                    stroke="#f59e0b"
                    strokeWidth="1"
                    strokeLinejoin="round"
                  />
                  <circle cx="0" cy="-11" r="1.6" fill="#fef3c7" />
                </g>
              )}
            </g>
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
    </div>
  );
};

interface PetItemPreviewIconProps {
  itemId: string;
  className?: string;
}

export const PetItemPreviewIcon: React.FC<PetItemPreviewIconProps> = ({
  itemId,
  className = 'w-12 h-12',
}) => {
  return (
    <div
      className={`${className} rounded-xl bg-[#24242f] border border-slate-300/60 flex items-center justify-center shrink-0 overflow-hidden`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" className="w-full h-full">
        <rect x="0" y="0" width="48" height="48" fill="#24242f" />

        {itemId === 'acc_bow' && (
          <g transform="translate(24 24)">
            <path d="M-2 0 L-15 -8 L-15 8 Z" fill="#e11d48" />
            <path d="M2 0 L15 -8 L15 8 Z" fill="#e11d48" />
            <circle cx="0" cy="0" r="4" fill="#be123c" />
          </g>
        )}

        {itemId === 'acc_scarf' && (
          <g>
            <path
              d="M10 18 C17 24, 31 24, 38 18 C39 24, 31 29, 24 29 C17 29, 9 24, 10 18 Z"
              fill="#d97706"
            />
            <path
              d="M27 24 L34 24 L36 38 C33 40, 28 39, 27 36 Z"
              fill="#b45309"
            />
            <line x1="14" y1="22" x2="34" y2="22" stroke="#fbbf24" strokeWidth="1.2" opacity="0.6" />
          </g>
        )}

        {itemId === 'acc_glasses' && (
          <g fill="none" stroke="#fbbf24" strokeWidth="2.1">
            <circle cx="16.5" cy="24" r="6.8" />
            <circle cx="31.5" cy="24" r="6.8" />
            <path d="M23.3 23.5 Q24 21.5 24.7 23.5" />
            <line x1="9.7" y1="23" x2="6" y2="20" />
            <line x1="38.3" y1="23" x2="42" y2="20" />
          </g>
        )}

        {itemId === 'acc_beret' && (
          <g transform="translate(24 25) rotate(-10)">
            <ellipse cx="0" cy="4" rx="14" ry="5.5" fill="#e2d9cb" />
            <path d="M-15 3 C-16 -6, 14 -7, 15 3 Z" fill="#f3ede2" />
            <line x1="0" y1="-4" x2="1" y2="-8" stroke="#9a836d" strokeWidth="2" strokeLinecap="round" />
          </g>
        )}

        {itemId === 'acc_crown' && (
          <g transform="translate(24 26)">
            <path
              d="M-13 6 L-15 -7 L-6 0 L0 -11 L6 0 L15 -7 L13 6 Z"
              fill="#fbbf24"
              stroke="#f59e0b"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <circle cx="0" cy="-12" r="2" fill="#fef3c7" />
          </g>
        )}

        {itemId === 'decor_rug_cream' && (
          <g>
            <ellipse cx="24" cy="25" rx="17" ry="9" fill="#d9ceb8" />
            <ellipse
              cx="24"
              cy="25"
              rx="13"
              ry="6.5"
              fill="none"
              stroke="#b8a586"
              strokeWidth="1.4"
              strokeDasharray="3 2"
            />
          </g>
        )}

        {itemId === 'decor_plant_monstera' && (
          <g>
            <path d="M23 26 C17 19, 12 16, 15 10 C19 8, 24 14, 24 26 Z" fill="#2f7d60" />
            <path d="M24 26 C23 16, 27 8, 33 10 C37 13, 32 21, 25 26 Z" fill="#3b9674" />
            <path d="M17 26 L31 26 L29 39 L19 39 Z" fill="#c07d5b" />
            <rect x="16" y="24" width="16" height="3.5" rx="1.5" fill="#cf8b68" />
          </g>
        )}

        {itemId === 'decor_lamp_warm' && (
          <g>
            <circle cx="23" cy="20" r="14" fill="#fbbf24" opacity="0.16" />
            <ellipse cx="29" cy="39" rx="7" ry="2.2" fill="#4b4f64" />
            <path
              d="M29 39 L29 17 Q29 11 23 11 L20 12"
              fill="none"
              stroke="#787d96"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path d="M14 19 L25 19 L22 12 L17 12 Z" fill="#fef3c7" />
          </g>
        )}

        {itemId === 'decor_window_moon' && (
          <g>
            <path
              d="M12 37 L12 20 A12 12 0 0 1 36 20 L36 37 Z"
              fill="#121726"
              stroke="#4a4e66"
              strokeWidth="2.2"
            />
            <circle cx="21" cy="19" r="4.5" fill="#fef3c7" />
            <circle cx="23" cy="17.8" r="3.8" fill="#121726" />
            <circle cx="30" cy="17" r="1.1" fill="#fde68a" />
            <line x1="12" y1="27" x2="36" y2="27" stroke="#4a4e66" strokeWidth="1.5" />
            <line x1="24" y1="8" x2="24" y2="37" stroke="#4a4e66" strokeWidth="1.5" />
          </g>
        )}

        {itemId === 'decor_bed_cozy' && (
          <g>
            <rect x="10" y="37" width="28" height="4" rx="2" fill="#4a3b34" />
            <rect x="16" y="23" width="3.5" height="14" rx="1" fill="#a88b6d" />
            <rect x="29" y="16" width="3.5" height="21" rx="1" fill="#a88b6d" />
            <rect x="10" y="22" width="15" height="3.5" rx="1.5" fill="#5a473e" />
            <rect x="22" y="15" width="17" height="3.5" rx="1.5" fill="#5a473e" />
            <path d="M24 15 C24 10, 37 10, 37 15 Z" fill="#e9dfd0" />
          </g>
        )}
      </svg>
    </div>
  );
};

