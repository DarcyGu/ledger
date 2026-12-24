export type MediaKind = 'photo' | 'sticker' | 'voice';
export const mediaTypes = ['image/jpeg', 'image/webp', 'image/png', 'image/gif', 'audio/mp4', 'audio/webm', 'audio/ogg'] as const;
export type MediaMime = typeof mediaTypes[number];
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 60;
export const MAX_PHOTOS = 9;

export interface ChatMedia {
  id: string;
  kind: MediaKind;
  mime: MediaMime;
  width?: number;
  height?: number;
  seconds?: number;
  thumbnail?: boolean;
}

export interface OutgoingMedia {
  media: ChatMedia;
  file?: Blob;
  thumb?: Blob;
  letPetSee?: boolean;
}

export interface ChatDraft {
  quote?: import('./expense').ChatQuote;
  text: string;
  operationId: string;
  attachment?: OutgoingMedia;
}

export interface MediaLibrary {
  stickers: ChatMedia[];
  played: string[];
}

export const mediaLabel = { photo: '照片', sticker: '表情', voice: '语音' };
