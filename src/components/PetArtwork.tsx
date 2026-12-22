import { useId, useRef } from 'react';
import { useCachedImageUrl } from '../hooks/useCachedImageUrl';

declare const __PET_ARTWORK_VERSIONS__: Record<string, string> | undefined;

export const PET_ARTWORK_VERSIONS: Record<string, string> =
  typeof __PET_ARTWORK_VERSIONS__ !== 'undefined' && __PET_ARTWORK_VERSIONS__
    ? __PET_ARTWORK_VERSIONS__
    : {};

export function petArtworkUrl(id: string) {
  const version = PET_ARTWORK_VERSIONS[id];
  return version ? `/assets/pet/${id}.webp?v=${version}` : `/assets/pet/${id}.webp`;
}

// The shop, room and cat share a single set of transparent cutouts.
export function PetArtwork({ id, className }: { id: string; className?: string }) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const { src } = useCachedImageUrl(petArtworkUrl(id), { cache: 'pet', lazyRef: imgRef });
  return (
    <img
      ref={imgRef}
      className={className}
      src={src ?? undefined}
      style={!src ? { visibility: 'hidden' } : undefined}
      data-art={id}
      alt=""
      draggable={false}
    />
  );
}

// Anchors in the original 512 × 768 portrait. The accessories follow the cat
// as it breathes or jumps. Rotate around the bridge of the nose or hat brim.
const placements = {
  acc_santa_hat: { x: 117, y: -42, width: 400, height: 243, transform: 'rotate(3 256 106)' },
  acc_bow: { x: 179, y: 318, width: 155, height: 118, transform: 'rotate(-3 257 337)' },
  acc_scarf: { x: 79, y: 258, width: 352, height: 258, transform: 'rotate(-2 258 330)' },
  acc_glasses: { x: 142, y: 168, width: 231, height: 97, transform: 'rotate(-5 257 217)' },
  acc_beret: { x: 149, y: -20, width: 213, height: 135, transform: 'rotate(11 255 92)' },
  acc_crown: { x: 168, y: -19, width: 178, height: 120, transform: 'rotate(-9 257 85)' },
};

export function PetAccessory({ id }: { id: string }) {
  const key = useId();
  const { src } = useCachedImageUrl(petArtworkUrl(id), { cache: 'pet' });
  const anchor = placements[id as keyof typeof placements];
  if (!anchor || !src) return null;
  const image = <image href={src} {...anchor} preserveAspectRatio="none" />;
  if (id === 'acc_scarf' || id === 'acc_santa_hat') {
    // Tuck the brim behind the exposed ear and the collar behind the chin.
    const visiblePart = id === 'acc_santa_hat'
      ? 'M80 -60H540V240H210C215 133 202 72 80 43Z'
      : 'M65 265C130 305 175 333 257 330S378 288 440 257V530H65Z';
    return (
      <g className="room-wearable">
        <clipPath id={key}>
          <path d={visiblePart} />
        </clipPath>
        <g clipPath={`url(#${key})`}>{image}</g>
      </g>
    );
  }
  return (
    <g className="room-wearable">
      {id === 'acc_bow' && (
        <>
          <linearGradient id={key}>
            <stop stopColor="#440f0a" stopOpacity=".1" />
            <stop offset=".04" stopColor="#661810" />
            <stop offset=".22" stopColor="#b32428" />
            <stop offset=".74" stopColor="#98201d" />
            <stop offset=".96" stopColor="#550c11" />
            <stop offset="1" stopColor="#3d0b0c" stopOpacity=".1" />
          </linearGradient>
          <path d="M113 316Q245 383 397 306L398 325Q253 409 113 335Z" fill={`url(#${key})`} />
        </>
      )}
      {image}
    </g>
  );
}
