import type { ChatMessage, ChatQuote } from '../types/expense.ts';
import { mediaLabel } from '../types/chatMedia.ts';
import { isLedgerReceipt } from '../../edge-functions/_lib/petChatIntent.ts';

function amount(item: { amount: number; currency: string }) {
  return (item.currency === 'AUD' ? 'A$' : '¥') + item.amount;
}

// Keep a single level, even when the source is itself a reply.
export function makeChatQuote(message: ChatMessage): ChatQuote {
  const { id, senderId, senderName, createdAt, media, share, petBatch, position } = message;
  const ledger = isLedgerReceipt(message);
  const kind = ledger ? 'ledger' : senderId.startsWith('pet:') ? 'pet' : 'user';
  const parts = [];
  if (media) parts.push('[' + mediaLabel[media.kind] + (media.seconds ? ' ' + media.seconds + '″' : '') + ']');
  if (message.text) parts.push(message.text);
  if (share) parts.push([share.ownerName, share.date, share.title, amount(share)].join(' '));
  if (petBatch) parts.push(petBatch.date, petBatch.items.map(item => item.title + ' ' + amount(item)).join('、'));
  return { id, position, senderId, senderName: ledger ? '快捷记账' : senderName, kind, createdAt, media, text: parts.join(' ') };
}
