import { useId, useRef, type CSSProperties } from 'react';
import {
  DEFAULT_ACCESSORY_PLACEMENTS,
  getDefaultPetPlacement,
  type PetAccessoryPlacement,
  type PetItemPlacement,
} from '../../edge-functions/_lib/petPlacements';
import type { PetArt } from '../../edge-functions/_lib/petConfig';
import { useCachedImageUrl } from '../hooks/useCachedImageUrl';

declare const __PET_ARTWORK_VERSIONS__: Record<string, string> | undefined;

export const PET_ARTWORK_VERSIONS: Record<string, string> =
  typeof __PET_ARTWORK_VERSIONS__ !== 'undefined' && __PET_ARTWORK_VERSIONS__
    ? __PET_ARTWORK_VERSIONS__
    : {};

export function petArtworkUrl(id: string, customImageUrl?: string) {
  if (customImageUrl) {
    const builtIn = /^\/assets\/pet\/([a-z0-9_]+)\.webp$/.exec(customImageUrl);
    if (!builtIn) return customImageUrl;
    id = builtIn[1];
  }
  const version = PET_ARTWORK_VERSIONS[id];
  return version ? `/assets/pet/${id}.webp?v=${version}` : `/assets/pet/${id}.webp`;
}

// The shop, room and cat share a single set of transparent cutouts.
export function PetArtwork({
  id,
  imageUrl,
  className,
  style,
}: {
  id: string;
  imageUrl?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const { src } = useCachedImageUrl(petArtworkUrl(id, imageUrl), { cache: 'pet', lazyRef: imgRef });
  const mergedStyle = !src
    ? { ...style, visibility: 'hidden' as const }
    : style;
  return (
    <img
      referrerPolicy="no-referrer"
      ref={imgRef}
      className={className}
      src={src ?? undefined}
      style={mergedStyle}
      data-art={id}
      alt=""
      draggable={false}
    />
  );
}

export function resolveAccessoryPlacement(
  id: string,
  placement?: PetItemPlacement | PetAccessoryPlacement,
): PetAccessoryPlacement | null {
  if (placement && placement.kind === 'accessory') return placement;
  if (DEFAULT_ACCESSORY_PLACEMENTS[id]) return DEFAULT_ACCESSORY_PLACEMENTS[id];
  return getDefaultPetPlacement(id, 'accessory') as PetAccessoryPlacement;
}

export function PetAccessory({
  id,
  imageUrl,
  placement, mask,
}: {
  mask?: PetArt["mask"];
  id: string;
  imageUrl?: string;
  placement?: PetItemPlacement | PetAccessoryPlacement;
}) {
  const key = useId();
  const { src } = useCachedImageUrl(petArtworkUrl(id, imageUrl), { cache: 'pet' });
  const anchor = resolveAccessoryPlacement(id, placement);
  if (!anchor || !src) return null;
  const image = (
    <image
      href={src}
      x={anchor.x}
      y={anchor.y}
      width={anchor.width}
      height={anchor.height}
      transform={`rotate(${anchor.rotate} ${anchor.pivotX} ${anchor.pivotY})`}
      preserveAspectRatio="none"
    />
  );
  if (mask === 'scarf' || mask === 'hat') {
    // Tuck the brim behind the exposed ear and the collar behind the chin.
    const visiblePart = mask === 'hat'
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
      {mask === 'bow' && (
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
