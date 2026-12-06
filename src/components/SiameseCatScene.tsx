import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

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
  const [tapCount, setTapCount] = useState(0);
  const [isHappy, setIsHappy] = useState(false);

  useEffect(() => {
    if (tapCount === 0 && externalHappyKey === 0) return;
    setIsHappy(true);
    const timer = window.setTimeout(() => setIsHappy(false), 1100);
    return () => window.clearTimeout(timer);
  }, [tapCount, externalHappyKey]);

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
    setTapCount((c) => c + 1);
  };

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox="0 0 360 220"
        role="img"
        aria-label={`${petName}的极简暹罗猫小窝`}
        onClick={handleTapCat}
        className={`w-full h-auto block ${interactive ? 'cursor-pointer' : ''}`}
      >
        <defs>
          <radialGradient id="roomAmbient" cx="50%" cy="42%" r="65%">
            <stop offset="0%" stopColor="#2e2e3d" />
            <stop offset="100%" stopColor="#20202a" />
          </radialGradient>

          <radialGradient id="lampGlowGrad" cx="50%" cy="22%" r="68%">
            <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.28" />
            <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>

          <radialGradient id="siameseMaskGrad" cx="50%" cy="54%" r="54%">
            <stop offset="0%" stopColor="#2a1e19" />
            <stop offset="58%" stopColor="#3d2d26" />
            <stop offset="86%" stopColor="#5c453a" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#f5ece0" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="siameseBodyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f7efe3" />
            <stop offset="70%" stopColor="#efe2d0" />
            <stop offset="100%" stopColor="#e2d0b9" />
          </linearGradient>

          <linearGradient id="siamesePawGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#efe2d0" />
            <stop offset="38%" stopColor="#5e473c" />
            <stop offset="100%" stopColor="#352720" />
          </linearGradient>
        </defs>

        {/* Room Background & Floor */}
        <rect x="0" y="0" width="360" height="220" fill="url(#roomAmbient)" />
        <rect x="0" y="158" width="360" height="62" fill="#2b2b38" />
        <line x1="0" y1="158" x2="360" y2="158" stroke="#363646" strokeWidth="1.5" />

        {/* Subtle wall accent when window not equipped */}
        {!hasWindow && (
          <g opacity="0.45">
            <rect
              x="38"
              y="46"
              width="52"
              height="64"
              rx="6"
              fill="#1e1e28"
              stroke="#3a3a4a"
              strokeWidth="1.5"
            />
            <circle cx="64" cy="72" r="10" fill="#2f2f3f" />
            <path d="M46 98 L60 82 L70 92 L78 84 L84 98 Z" fill="#2b2b3a" />
          </g>
        )}

        {/* Decor: Window with Moon & Stars */}
        {hasWindow && (
          <g>
            <path
              d="M32 108 L32 62 A32 32 0 0 1 96 62 L96 108 Z"
              fill="#121726"
              stroke="#3f4254"
              strokeWidth="3"
            />
            <circle cx="54" cy="56" r="9.5" fill="#fef3c7" />
            <circle cx="58.5" cy="53.5" r="8.2" fill="#121726" />
            <circle cx="77" cy="48" r="1.4" fill="#fde68a" opacity="0.9" />
            <circle cx="82" cy="68" r="1.1" fill="#e2e8f0" opacity="0.75" />
            <circle cx="46" cy="80" r="1" fill="#e2e8f0" opacity="0.65" />
            <line x1="32" y1="84" x2="96" y2="84" stroke="#3f4254" strokeWidth="2.2" />
            <line x1="64" y1="30" x2="64" y2="108" stroke="#3f4254" strokeWidth="2" />
            <rect x="28" y="107" width="72" height="4.5" rx="2" fill="#46495c" />
          </g>
        )}

        {/* Decor: Cozy Cat Tree / Bed */}
        {hasBed && (
          <g>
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

        {/* Decor: Potted Monstera Plant */}
        {hasPlant && (
          <g>
            <path
              d="M66 134 C54 118, 42 110, 48 98 C55 92, 68 104, 68 134 Z"
              fill="#2f7d60"
            />
            <path
              d="M68 134 C66 112, 74 92, 86 96 C94 102, 84 122, 70 134 Z"
              fill="#3b9674"
            />
            <path
              d="M70 134 C78 122, 92 116, 94 124 C95 132, 80 136, 70 134 Z"
              fill="#276951"
            />
            <path d="M55 134 L81 134 L77 162 L59 162 Z" fill="#c07d5b" />
            <rect x="53" y="131" width="30" height="5" rx="2.5" fill="#cf8b68" />
          </g>
        )}

        {/* Decor: Cream Oval Rug */}
        {hasRug ? (
          <g>
            <ellipse cx="180" cy="186" rx="76" ry="17" fill="#d9ceb8" />
            <ellipse
              cx="180"
              cy="186"
              rx="66"
              ry="13"
              fill="none"
              stroke="#c4b59a"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          </g>
        ) : (
          <ellipse cx="180" cy="182" rx="44" ry="8.5" fill="#181820" opacity="0.45" />
        )}

        {/* Centerpiece: Minimalist Round-Faced Vector Siamese Cat */}
        <motion.g
          transform={`translate(180 176) scale(${bodyScale}) translate(-180 -176)`}
          animate={
            prefersReducedMotion
              ? undefined
              : isHappy
                ? { y: [0, -10, 0, -4, 0] }
                : { y: [0, -1.5, 0] }
          }
          transition={
            isHappy
              ? { duration: 0.6, ease: 'easeOut' }
              : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }
          }
        >
          {/* Tail (swaying gently) */}
          <motion.path
            d="M206 164 C228 164, 240 150, 236 134 C234 126, 227 125, 228 131"
            fill="none"
            stroke="#3a2b24"
            strokeWidth="8.5"
            strokeLinecap="round"
            style={{ transformOrigin: '206px 164px' }}
            animate={
              prefersReducedMotion
                ? undefined
                : { rotate: isHappy ? [-6, 10, -4, 6, 0] : [0, 4, 0, -3, 0] }
            }
            transition={{
              duration: isHappy ? 0.8 : 4.2,
              repeat: isHappy ? 0 : Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Hind Haunch & Back */}
          <ellipse cx="184" cy="154" rx="31" ry="26" fill="url(#siameseBodyGrad)" />

          {/* Main Torso */}
          <path
            d="M153 158 C152 132, 164 118, 180 118 C196 118, 208 132, 207 158 C207 174, 195 178, 180 178 C165 178, 153 174, 153 158 Z"
            fill="url(#siameseBodyGrad)"
          />

          {/* Soft Cream Chest Highlight */}
          <ellipse cx="180" cy="147" rx="14" ry="18" fill="#fbf6ef" opacity="0.72" />

          {/* Front Left & Right Legs with Seal-Brown Points */}
          <path
            d="M163 148 L161 175 C161 179, 169 179, 171 175 L173 148 Z"
            fill="url(#siamesePawGrad)"
          />
          <ellipse cx="166" cy="176.5" rx="6.5" ry="4" fill="#33251f" />

          <path
            d="M187 148 L189 175 C191 179, 199 179, 199 175 L197 148 Z"
            fill="url(#siamesePawGrad)"
          />
          <ellipse cx="194" cy="176.5" rx="6.5" ry="4" fill="#33251f" />

          {/* Neck Accessory: Scarf (under bow tie if both equipped) */}
          {hasScarf && (
            <g>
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
            <g transform="translate(180 137)">
              <path d="M-2 0 L-13 -6 L-13 6 Z" fill="#e11d48" />
              <path d="M2 0 L13 -6 L13 6 Z" fill="#e11d48" />
              <circle cx="0" cy="0" r="3.2" fill="#be123c" />
            </g>
          )}

          {/* Siamese Head Group */}
          <g>
            {/* Pointed Seal-Brown Ears */}
            <path d="M150 94 L144 62 C144 59, 148 58, 151 60 L169 78 Z" fill="#3a2b24" />
            <path d="M152 89 L148 67 L164 80 Z" fill="#7c5e52" opacity="0.85" />

            <path d="M210 94 L216 62 C216 59, 212 58, 209 60 L191 78 Z" fill="#3a2b24" />
            <path d="M208 89 L212 67 L196 80 Z" fill="#7c5e52" opacity="0.85" />

            {/* Cream Base Round Head */}
            <ellipse cx="180" cy="104" rx="33" ry="28" fill="#f5ece0" />

            {/* Characteristic Seal-Brown Siamese Face Mask */}
            <ellipse cx="180" cy="107" rx="22.5" ry="18.5" fill="url(#siameseMaskGrad)" />

            {/* Sapphire-Blue Siamese Eyes */}
            {isHappy ? (
              <g fill="none" stroke="#93c5fd" strokeWidth="2.4" strokeLinecap="round">
                <path d="M161 105 Q167 99 173 105" />
                <path d="M187 105 Q193 99 199 105" />
              </g>
            ) : (
              <g>
                {/* Left Eye */}
                <ellipse cx="167" cy="104" rx="5.2" ry="5.8" fill="#60a5fa" />
                <ellipse cx="167" cy="104" rx="2.7" ry="4.2" fill="#172554" />
                <circle cx="165.4" cy="101.8" r="1.4" fill="#ffffff" />

                {/* Right Eye */}
                <ellipse cx="193" cy="104" rx="5.2" ry="5.8" fill="#60a5fa" />
                <ellipse cx="193" cy="104" rx="2.7" ry="4.2" fill="#172554" />
                <circle cx="191.4" cy="101.8" r="1.4" fill="#ffffff" />
              </g>
            )}

            {/* Nose & Minimal Mouth */}
            <path d="M177.2 111.5 L182.8 111.5 L180 115 Z" fill="#211612" />
            <path
              d="M175 117.2 Q177.5 119.5 180 116.5 Q182.5 119.5 185 117.2"
              fill="none"
              stroke="#241914"
              strokeWidth="1.35"
              strokeLinecap="round"
            />

            {/* Delicate Whiskers */}
            <g stroke="#d6c6b2" strokeWidth="1" strokeLinecap="round" opacity="0.8">
              <line x1="154" y1="111" x2="138" y2="108" />
              <line x1="154" y1="115" x2="137" y2="116" />
              <line x1="206" y1="111" x2="222" y2="108" />
              <line x1="206" y1="115" x2="223" y2="116" />
            </g>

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
              <g transform="translate(175 74) rotate(-10)">
                <ellipse cx="0" cy="4" rx="18" ry="6.5" fill="#e2d9cb" />
                <path d="M-19 3 C-20 -7, 18 -8, 19 3 Z" fill="#f3ede2" />
                <line x1="0" y1="-5" x2="1" y2="-9" stroke="#7c6855" strokeWidth="2" strokeLinecap="round" />
              </g>
            )}

            {/* Head Accessory: Mini Gold Crown (shifts slightly up if beret is also worn) */}
            {hasCrown && (
              <g transform={`translate(180 ${hasBeret ? 65 : 73})`}>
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
              x="218"
              y="78"
              fill="#fbbf24"
              fontSize="12"
              fontWeight="600"
            >
              呼噜~
            </text>
          </motion.g>
        )}
      </svg>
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

