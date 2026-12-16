import { PetArtwork } from './PetArtwork';

export function PetLandscape({ id }: { id: string }) {
  if (id !== 'bg_mint') return <PetArtwork id={id} className="room-panorama" />;

  return (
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
    </div>
  );
}
