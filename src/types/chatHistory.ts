import type { ChatMessage } from './expense';

export const CHAT_PAGE_SIZE = 40;
export const CHAT_BATCH_SIZE = 200;

// Keep the exit separate from message data so a delayed or replayed message
// cannot restore an ended session. The anchor may itself be a pet reply.
export function applyPetExits(messages: ChatMessage[], afterIds: ReadonlySet<string>): ChatMessage[] {
  if (!afterIds.size) return messages;
  return messages.map(m => afterIds.has(m.id) ? { ...m, petUntil: 0, petPending: false } : m);
}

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
