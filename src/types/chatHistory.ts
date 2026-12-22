export const CHAT_PAGE_SIZE = 40;
export const CHAT_BATCH_SIZE = 200;

export interface ChatCursor {
  // Absolute positions between list entries. A new message does not shift older pages.
  before: number | null;
  after: number;
  moreAfter: boolean;
  moreUnread: boolean;
}

export interface ChatQuery {
  before?: number;
  after?: number;
  // Only bootstrap and unread catch-up include a read watermark.
  readAt?: number;
}
