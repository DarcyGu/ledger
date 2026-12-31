import test from 'node:test';
import assert from 'node:assert/strict';
import { addressPet, localDay, parsePetBooking, petCurrencyTotals, PET_IDLE_MS } from '../edge-functions/_lib/petChatIntent.ts';
import {
  explicitMemory, formatPeriodStat, getPeriodBounds, petChatPrompt,
  recall, askPet, askPetTurns, renderWearStatus, summarizeBillsFromList, summarizeGeminiError, type ChatContext,
} from '../edge-functions/_lib/petChatAI.ts';
import { createInitialSharedPetState } from '../edge-functions/_lib/petConfig.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatMessage } from '../src/types/expense';
import { applyPetExits } from '../src/types/chatHistory';
import { PetBatchCard } from '../src/components/LedgerShareCard.tsx';
import {
  ChatModal, computeAnchoredScrollTop, computeManualDragScrollTop, computePreservedScrollTop,
  computeUnreadChatState, isTapToDismissKeyboard, petExitNotices,
  petReplyStaggerMs, resolveEntryUnreadSnapshot, resolveVisibleUnreadState,
  resolveChatViewport, shouldAutoLoadOlderHistory, shouldDismissKeyboardOnDrag, shouldForceScrollForKeyboard,
  shouldLockVerticalKeyboardDismiss,
} from '../src/components/ChatModal.tsx';
import { actionGuidance, checkedGuidance } from '../edge-functions/_lib/petChatPolicy.ts';
import {
  sendRoomMessage,
  signPetReplyRequest,
  validatePetReplyJobPayload,
  verifyPetReplyRequest,
} from '../edge-functions/_lib/petChat.ts';
import { onRequestPost as internalPetReply } from '../cloud-functions/api/internal/pet-reply.ts';
import type { UpstashConfig } from '../edge-functions/_lib/upstashLedger.ts';

function parsePetExpense(body: string, mentioned: boolean, audMode: boolean) {
  const items = parsePetBooking(body, mentioned, audMode)?.items;
  return items?.length === 1 ? items[0] : null;
}

test('batch entry accepts compact or spaced prices, mixed separators, decimals and full-width text without @pet', () => {
  const pair = [{ title: '鸡排', amount: 11, currency: 'CNY' }, { title: '奶茶', amount: 8, currency: 'CNY' }];
  for (const s of ['鸡排11 奶茶8', '鸡排 11 奶茶 8', '鸡排11，奶茶8', '鸡排 11、奶茶8', '鸡排１１　奶茶８', '鸡排11\n奶茶 8', '鸡排11; 奶茶8', '鸡排11+奶茶8', '鸡排11。奶茶8']) {
    assert.equal(parsePetBooking(s, true, false), undefined, s);
    assert.deepEqual(parsePetBooking(s, false, false)?.items, pair, s);
  }
  const items = parsePetBooking('记账 鸡排 11 刀 奶茶 8 rmb，停车费20r、车票5人民币\n咖啡4.25 面包¥2.50', false, true)!.items!;
  assert.deepEqual(items.map(x => x.currency), ['AUD', 'CNY', 'CNY', 'CNY', 'AUD', 'CNY']);
  assert.equal(petCurrencyTotals(items), '¥35.50 + A$15.25');
  assert.equal(petCurrencyTotals(parsePetBooking('早餐0.1 午餐0.2', false, false)!.items!), '¥0.30');
  assert.deepEqual(parsePetBooking('鸡排11 奶茶8刀', false, false)?.items?.map(x => x.currency), ['CNY', 'AUD']);
  const html = renderToStaticMarkup(createElement(PetBatchCard, { batch: {
    ownerId: 'a', ownerName: '阿青', date: '2026-12-18', items,
  } }));
  assert.match(html, /阿青 · 已记 6 笔/);
  assert.match(html, /¥35.50 \+ A\$15.25/);
  assert.match(html, /面包/);
});

test('never drop incomplete, unsafe or malformed parts and book the rest', () => {
  for (const s of ['鸡排11 奶茶', '鸡排 奶茶8', '鸡排11 奶茶-8', '鸡排11 奶茶0', '鸡排11 奶茶8.123',
    '鸡排11 奶茶8刀r', '鸡排11 奶茶¥8刀', '鸡排11 奶茶100000001', '鸡排11 奶茶8 12', '鸡排11 8刀',
    '鸡排11 奶茶8吗？', '鸡排11 奶茶8 换装', '帮小满记账 鸡排11 奶茶8']) {
    assert.equal(parsePetBooking('记账 ' + s, false, false)?.items, undefined, s);
  }
  assert.deepEqual(parsePetBooking('记账 转账88元', false, false)?.items, [{ title: '转账', amount: 88, currency: 'CNY' }]);
  assert.deepEqual(parsePetBooking('记账 红包88', false, false)?.items, [{ title: '红包', amount: 88, currency: 'CNY' }]);
  assert.deepEqual(parsePetBooking('记账 还款200 退款50', false, false)?.items, [
    { title: '还款', amount: 200, currency: 'CNY' },
    { title: '退款', amount: 50, currency: 'CNY' },
  ]);
  assert.deepEqual(parsePetBooking('记账 删掉午餐 11元', false, false)?.items, [{ title: '删掉午餐', amount: 11, currency: 'CNY' }]);
  assert.match(parsePetBooking('记账 鸡排11 奶茶 公交3元', false, false)?.error ?? '', /第 2 笔/);
});

test('unsupported commands never turn into a price preview, or override the real controls', () => {
  for (const text of ['删掉鸡排 11', '把上一笔账单删了', '改鸡排 11', '帮我修改昨天那笔消费']) {
    assert.match(actionGuidance(text)!, /左滑/, text);
    assert.equal(parsePetExpense(text, false, false), null, text);
  }
  for (const text of ['自己换装', '换上围巾 30', '把蝴蝶结戴上', '帮我买下那个玩偶', '戴上圣诞帽', '帮我摆放圣诞树']) {
    assert.match(actionGuidance(text)!, /商店/, text);
    assert.equal(parsePetExpense(text, false, false), null, text);
  }
  assert.match(actionGuidance('你能做什么？')!, /多笔/);
  assert.match(actionGuidance('帮我喂鱼')!, /小窝/);
  for (const s of ['改到 10', '投喂 10', '帮阿青记账 午饭 20', 'delete coffee 12', '增加金币 10']) {
    assert.equal(parsePetExpense(s, false, false), null, s);
  }
  for (const text of ['你现在戴着什么？', '你觉得哪顶帽子好看？', '我昨天换装了', '刚才谁给你喂鱼了？', '清空我的记忆', '最近买过什么']) {
    assert.equal(actionGuidance(text), undefined, text);
  }
  assert.equal(parsePetExpense('记账 围巾 30', false, false)?.amount, 30);
});

test('an unsupported intent ignores generated wording and a false chat receipt is blocked', () => {
  assert.match(checkedGuidance('ledger', '已经删除啦')!, /不能删账/);
  assert.match(checkedGuidance('outfit', '')!, /商店/);
  assert.match(checkedGuidance('booking', '我记下啦')!, /没记账/);
  for (const text of ['我已经替你删掉那笔啦！', '本喵刚刚换上了新帽子。', '给你记到账上了！', '已 处 理 完 毕',
    '好的，我这就帮你转账。', '我可以帮你修改账单', '搞定啦！', '我会明天提醒你']) {
    assert.ok(checkedGuidance('chat', text), text);
  }
  for (const text of ['我觉得围巾更适合我。', '刚才小满喂了我三条小鱼干。', '我记得你喜欢拿铁呀。']) {
    assert.equal(checkedGuidance('chat', text), undefined, text);
  }
});

test('only equipped accessories describe the pet, never the bed or a requested item', () => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  assert.equal(renderWearStatus('我头上还戴着藤编小篮呢！饭团那笔还在。', pet), '我现在没戴任何饰品呀。饭团那笔还在。');
  pet.unlockedItems = ['acc_bow', 'acc_scarf'];
  pet.equippedAccessories = ['acc_bow'];
  assert.equal(renderWearStatus('{穿戴}。饭团那笔还在。', pet), '我现在戴着蝴蝶结。饭团那笔还在。');
  assert.equal(renderWearStatus('我现在戴着红围巾。', pet), '我现在戴着蝴蝶结。');
  pet.unlockedItems = ['acc_santa_hat', 'decor_christmas_tree'];
  pet.equippedAccessories = ['acc_santa_hat'];
  pet.equippedDecorations = ['decor_christmas_tree'];
  assert.equal(renderWearStatus('{穿戴}', pet), '我现在戴着圣诞帽。');
});

test('mentions are exact tokens, not emails, prefixes, or partner messages', () => {
  assert.deepEqual(addressPet('＠小瑶，鸡排 11', '小瑶', '小满'), { mentioned: true, body: '鸡排 11', other: false });
  assert.equal(addressPet('hi @a.b', 'a.b', '小满').body, 'hi');
  assert.equal(addressPet('hi @axb', 'a.b', '小满').mentioned, false);
  assert.equal(addressPet('hi@cat', 'cat', '小满').mentioned, false);
  assert.equal(addressPet('@小瑶瑶', '小瑶', '小满').mentioned, false);
  assert.equal(addressPet('@小满 下午见', '小瑶', '小满').other, true);
});

test('@pet mentions never book while direct commands, currency units, and batches work without casual chat false positives', () => {
  assert.equal(parsePetExpense('鸡排 11', true, false), null);
  assert.equal(parsePetExpense('记账 鸡排 11', true, false), null);
  assert.equal(parsePetExpense('鸡排11元', true, false), null);
  assert.deepEqual(parsePetExpense('记账 鸡排 11', false, false), { title: '鸡排', currency: 'CNY', amount: 11 });
  assert.deepEqual(parsePetExpense('记账 鸡排11', false, false), { title: '鸡排', currency: 'CNY', amount: 11 });
  assert.deepEqual(parsePetExpense('记账 咖啡4.5', false, true), { title: '咖啡', currency: 'AUD', amount: 4.5 });
  assert.deepEqual(parsePetExpense('记账：鸡排11', false, false), { title: '鸡排', currency: 'CNY', amount: 11 });
  assert.deepEqual(parsePetExpense('记：咖啡4.5刀', false, false), { title: '咖啡', currency: 'AUD', amount: 4.5 });
  assert.deepEqual(parsePetExpense('今天记账 鸡排11', false, false), { title: '鸡排', currency: 'CNY', amount: 11 });
  assert.deepEqual(parsePetExpense('记账 鸡排 １１.５０', false, true), { title: '鸡排', currency: 'AUD', amount: 11.5 });
  for (const variant of ['11r', '11RMB', '11rmb', '11人民币', '11元', '¥11', '11块钱']) {
    assert.deepEqual(parsePetExpense('吃饭' + variant, false, true), { title: '吃饭', currency: 'CNY', amount: 11 });
  }
  for (const variant of ['11刀', '11澳元', '11AUD', 'A$11', 'AU$11']) {
    assert.deepEqual(parsePetExpense('吃饭' + variant, false, false), { title: '吃饭', currency: 'AUD', amount: 11 });
  }
  // Bare unitless single entries and casual numeric sentences stay inert without 记账.
  assert.equal(parsePetExpense('鸡排 11', false, false), null);
  assert.equal(parsePetExpense('鸡排11', false, false), null);
  assert.equal(parsePetExpense('房间 502', false, false), null);
  assert.equal(parsePetBooking('空调 26 湿度 60', false, false), undefined);
  assert.equal(parsePetBooking('Win11 Mate60', false, false), undefined);
  assert.equal(parsePetBooking('Win11 真好用', false, false), undefined);
  assert.equal(parsePetBooking('鸡排11 真好吃', false, false), undefined);
  assert.match(parsePetBooking('鸡排11元 奶茶', false, false)?.error ?? '', /第 2 笔/);
  for (const s of ['11r', '鸡排 -1', '鸡排 0', '鸡排 ¥11刀', '鸡排 1.111', '晚饭 11点',
    '鸡排11刀吗', '鸡排 11 咖啡 12', '别记账 鸡排 11']) {
    assert.equal(parsePetExpense('记账 ' + s, false, true), null, s);
  }
  // Casual chat without 记账 still stays blocked by the word blacklists.
  for (const s of ['预算 11', '转账88元', '红包88', 'delete coffee 12']) {
    assert.equal(parsePetExpense(s, false, false), null, s);
  }
});

test('Sydney vs Beijing midnight uses the sender timezone, no fabricated date on missing offset', () => {
  const time = Date.parse('2026-12-31T13:30:00Z');
  assert.equal(localDay(time, -660), '2027-01-01');
  assert.equal(localDay(time, -480), '2026-12-31');
  assert.equal(localDay(time, null), null);
  assert.equal(localDay(time, -841), null);
});

test('mode ends at 10 minutes after the last human, persists as a divider, and has no unread message', () => {
  assert.equal(PET_IDLE_MS, 600000);
  const message = (id: string, time: number, senderId = 'u', petUntil?: number) => ({
    id, createdAt: new Date(time).toISOString(), senderId, senderName: id, isMine: false, petUntil,
  });
  const messages = [message('a', 0, 'u', PET_IDLE_MS), message('b', 5000, 'v', 605000), message('c', 9000, 'pet:u:v')];
  assert.equal(petExitNotices(messages, 604999).size, 0);
  assert.equal(petExitNotices(messages, 605000).get('c'), '自动回复模式已退出');
  assert.equal(petExitNotices([...messages, message('d', 606000)], 606000).size, 1);
  assert.equal(petExitNotices([...messages, message('stop', 9999, 'u', 0)], 606000).size, 1);
});

test('persona and relevant old memories survive recent chat turnover', () => {
  const persona = explicitMemory('以后你是温柔的小管家。还记得我吗？', 1)!;
  assert.equal(persona.quote, '以后你是温柔的小管家。');
  assert.equal(explicitMemory('请记住我的密码', 2), undefined);
  const facts = [persona, { topic: '旅行', quote: '海边散步', at: 2 },
    ...Array.from({ length: 60 }, (_, i) => ({ topic: '其他', quote: '玩具' + i, at: 3 + i }))];
  const quotes = recall(facts, '海边').map(f => f.quote);
  assert.ok(quotes.includes('海边散步') && quotes.includes(persona.quote));
  assert.equal(quotes.length, 62);
  assert.equal(recall(facts, '海边', 12).length, 12);
});

test('speaking boundaries survive a tsundere persona and can be changed without replacing that persona', async t => {
  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-19', question: '不要三句话不离小鱼干', names: ['阿青', '小满'], ids: ['a', 'b'],
    chat: [], bills: [[], []], memories: [[], []], sharedMemories: [{ topic: '人设', quote: '高冷傲娇', at: 1 }],
  };
  const turns = [ctx.question, '听话'].map((question, i) => ({ id: String(i), question, senderId: 'b', at: i + 2 }));
  const replies = await askPetTurns(undefined, ctx, turns);
  for (const answer of replies) {
    assert.equal(answer!.messages.length, 1);
    assert.doesNotMatch(answer!.text, /哼|才没有|才不用|鱼干|奖励|抱抱|生气/);
    assert.equal(answer!.facts[0].target, 'shared');
    assert.equal(answer!.forgetTopics.length, 0);
    ctx.sharedMemories!.push(answer!.facts[0]);
  }
  const topic = replies[0]!.facts[0].topic;
  assert.notEqual(topic, replies[1]!.facts[0].topic);
  assert.equal(explicitMemory('以后别总提小鱼干了', 1)?.topic, topic);
  assert.equal(explicitMemory('别老说小鱼干', 1)?.topic, topic);
  assert.equal(explicitMemory('不要提醒我喝水', 1), undefined);
  assert.equal(explicitMemory('不要三句话不离小鱼干', 2)?.target, 'shared');
  assert.equal(explicitMemory('妈妈说她不想再提小鱼干', 1), undefined);
  assert.equal(explicitMemory('不要总提我的密码', 1), undefined);
  const prompt = petChatPrompt({ ...ctx, question: '今天好累' });
  const payload = JSON.parse(prompt.contents[0].parts[0].text);
  assert.equal(payload.共同记忆[0].内容, '高冷傲娇');
  assert.deepEqual(payload.猫的说话习惯.map((r: any) => r.内容).sort(), ['听话', ctx.question].sort());

  const calls = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const prompt = JSON.parse(String(init.body));
    const q = JSON.parse(prompt.contents[0].parts[0].text).当前消息;
    const replies = q === '今天好累' ? ['我陪你歇一会儿。', '奖励我一条小鱼干吧！'] : ['我喜欢小鱼干呀。'];
    const text = JSON.stringify({ kind: 'chat', replies, memories: [], forgetTopics: [topic] });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
  const response = await askPet('test', { ...ctx, question: '今天好累' }, 4);
  assert.deepEqual(response.messages, ['我陪你歇一会儿。']);
  assert.deepEqual(response.forgetTopics, []);
  assert.match((await askPet('test', { ...ctx, question: '喜欢小鱼干吗？' }, 5)).text, /小鱼干/);
  const allow = await askPet('test', { ...ctx, question: '以后可以提小鱼干了' }, 6);
  assert.deepEqual(allow.forgetTopics, [{ topic, target: 'shared' }]);
  assert.equal(calls.mock.callCount(), 2);
});

test('a correction in a mixed batch applies from that turn on and repairs only the offending answer', async t => {
  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-19', question: '你最想玩什么', names: ['阿青', '小满'], ids: ['a', 'b'],
    chat: [], bills: [[], []], memories: [[], []],
  };
  const turns = [ctx.question, '麻薯，以后别老提毛线球了', '听话', '那你今天想干嘛'].map((question, i) =>
    ({ id: String(i), question, senderId: i % 2 ? 'b' : 'a', at: i + 1 }));
  const seen: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const prompt = JSON.parse(String(init.body));
    const ids = JSON.parse(prompt.contents[0].parts[0].text).待回复消息.map((row: any) => row.id);
    seen.push(ids);
    const answers = ids.map((id: string) => ({
      id, kind: 'chat', replies: [seen.length === 1 ? '我想玩毛线球。' : '想去窗边晒太阳。'], memories: [],
    }));
    const text = JSON.stringify({ answers });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
  const result = await askPetTurns('test', ctx, turns);
  assert.deepEqual(seen, [['m1', 'm2', 'm3', 'm4'], ['m4']]);
  assert.match(result[0]!.text, /毛线球/);
  assert.match(result[1]!.facts[0].topic, /毛线球/);
  assert.match(result[2]!.facts[0].topic, /不顶嘴/);
  assert.equal(result[3]!.text, '想去窗边晒太阳。');
});

test('one minimal-thinking call has per-speaker context and only stores verbatim memories', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid2', actorName: '小满', partnerId: 'uid1', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-18', question: '家里有一只金鱼', names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[{ date: '2026-12-17', title: '饭团', amount: 8 }], []],
    memories: [[], [{ topic: '称呼', quote: '叫我团子', at: 1 }]],
    chat: [{ senderId: 'uid2', senderName: '小满', id: 'one', text: '验证码 222222', createdAt: pet.createdAt, isMine: false }],
  };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /gemini-3\.5-flash-lite:generateContent$/);
    const request = JSON.parse(String(init.body));
    assert.equal(request.generationConfig.thinkingConfig.thinkingLevel, 'low');
    assert.equal(request.generationConfig.maxOutputTokens, 1200);
    assert.ok(request.generationConfig.responseJsonSchema.required.includes('kind'));
    const text = request.contents[0].parts[0].text;
    assert.doesNotMatch(text, /uid1|uid2|222222|test-secret/);
    const data = JSON.parse(text);
    assert.equal(data.主人[0].近期账单[0][1], '饭团');
    assert.equal(data.主人[1].记忆[0], '叫我团子');
    assert.equal(data.小窝.动态[0][0], '乙方');
    assert.deepEqual(data.小窝.房间布置, [['背景', '林间小屋'], ['猫窝', '藤编小篮']]);
    assert.match(data.小窝.当前佩戴, /没戴任何饰品/);
    const reply = { kind: 'chat', reply: '乙方也想看金鱼。', memories: [
      { topic: '宠物', quote: ctx.question }, { topic: '伪造', quote: '家里有小狗' },
    ] };
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(reply) }] } }] });
  });
  const result = await askPet('test-secret', ctx, 100);
  assert.equal(result.text, '小满也想看金鱼。');
  assert.deepEqual(result.facts.map(f => f.quote), [ctx.question]);
});

test('period bounds and integer-cent summaries handle cross-year, zero entries and mixed currencies', () => {
  const janBounds = getPeriodBounds('2026-01-04');
  assert.equal(janBounds.yesterday, '2026-01-03');
  assert.equal(janBounds.weekStart, '2025-12-29');
  assert.equal(janBounds.weekEnd, '2026-01-04');
  assert.equal(janBounds.thisMonth, '2026-01');
  assert.equal(janBounds.prevMonth, '2025-12');
  assert.equal(janBounds.thisYear, '2026');

  const summary = summarizeBillsFromList([
    { date: '2026-01-04', title: '无消费', amount: 0, currency: 'CNY' },
    { date: '2026-01-04', title: '咖啡', amount: 4.5, currency: 'AUD' },
    { date: '2026-01-04', title: '鸡排', amount: 0.1, currency: 'CNY' },
    { date: '2026-01-04', title: '奶茶', amount: 0.2, currency: 'CNY' },
    { date: '2026-01-03', title: '打车', amount: 18, currency: 'CNY' },
    { date: '2025-12-30', title: '火锅', amount: 120, currency: 'CNY' },
  ], '2026-01-04');

  assert.deepEqual(summary.today, { count: 3, cnyCents: 30, audCents: 450 });
  assert.deepEqual(summary.yesterday, { count: 1, cnyCents: 1800, audCents: 0 });
  assert.deepEqual(summary.week, { count: 5, cnyCents: 13830, audCents: 450 });
  assert.deepEqual(summary.month, { count: 4, cnyCents: 1830, audCents: 450 });
  assert.deepEqual(summary.prevMonth, { count: 1, cnyCents: 12000, audCents: 0 });
  assert.deepEqual(summary.year, { count: 4, cnyCents: 1830, audCents: 450 });

  assert.deepEqual(formatPeriodStat(summary.today, 4.8), {
    笔数: 3, 人民币: 0.3, 澳元: 4.5, 折合人民币: 21.9,
  });
  assert.deepEqual(formatPeriodStat({ count: 0, cnyCents: 0, audCents: 0 }, 4.8), {
    笔数: 0, 合计: 0,
  });
});

test('petChatPrompt exposes pre-aggregated stats, FX rate, anti-refusal rule and query_ledger tool', () => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 10 });
  const req = petChatPrompt({
    pet, day: '2026-12-18', question: '今天一共花了多少？',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[
      { date: '2026-12-18', title: '咖啡', amount: 4.5, currency: 'AUD' },
      { date: '2026-12-18', title: '鸡排', amount: 11, currency: 'CNY' },
      { date: '2026-12-18', title: '银行卡密码123', amount: 50, currency: 'CNY' },
    ], []],
    chat: [], memories: [[], []], rate: 4.8,
    queryLedger: async () => ({}),
  });
  const payload = JSON.parse(req.contents[0].parts[0].text);
  assert.equal(payload.参考汇率.AUD兑CNY, 4.8);
  assert.deepEqual(payload.主人[0].消费统计.今日, { 笔数: 3, 人民币: 61, 澳元: 4.5, 折合人民币: 82.6 });
  assert.equal(payload.主人[0].近期账单[2][1], '[隐私已隐藏]');
  assert.match(req.systemInstruction.parts[0].text, /严禁推脱计算/);
  assert.equal(req.tools?.[0]?.functionDeclarations?.[0]?.name, 'query_ledger');
});

test('personal totals use the exact aggregate for each speaker without a model, even across a year boundary', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const day = '2027-01-01';
  const ctx: ChatContext = {
    pet, day, question: '我昨天花了多少', names: ['阿青', '小满'], ids: ['a', 'b'],
    chat: [], bills: [[], []], rate: 4.8, memories: [[{topic: '关系', quote: '我是你爸爸', at: 1}], []],
    summaries: [
      summarizeBillsFromList([
        {date: '2026-12-31', title: '鸡排', amount: 11},
        {date: '2026-12-31', title: '咖啡', amount: 4.5, currency: 'AUD'},
        {date: day, title: '无消费', amount: 0},
      ], day),
      summarizeBillsFromList([{date: '2026-12-31', title: '饭团', amount: 9.9}], day),
    ],
  };
  const calls = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected model call'); });
  const out = await askPetTurns(undefined, ctx, [
    { id: '1', senderId: 'a', question: ctx.question, at: 2 },
    { id: '2', senderId: 'b', question: '昨天我花了多少钱？', at: 3 },
    { id: '3', senderId: 'b', question: '今天一共花了多少', at: 4 },
    { id: '4', senderId: 'a', question: '我今天消费了多少？', at: 5 },
  ]);
  assert.match(out[0]!.text, /爸爸昨天.*11 元人民币.*4\.5 澳元.*32\.6 元/);
  assert.match(out[1]!.text, /小满昨天.*9\.9 元人民币/);
  assert.match(out[2]!.text, /还没有消费记录/);
  assert.match(out[3]!.text, /无消费.*0 元/);
  assert.equal(calls.mock.callCount(), 0);
});

test('ledger reads tolerate missing or misclassified kinds without allowing invented writes', () => {
  const q = '上周喝咖啡花了多少？';
  for (const kind of [undefined, 'unsupported', 'ledger', 'booking']) {
    assert.equal(checkedGuidance(kind, '上周喝咖啡花了 35 元。', q), undefined);
    assert.ok(checkedGuidance(kind, '我已经替你删除了 35 元那笔消费。', q));
  }
  assert.ok(checkedGuidance('unsupported', '你花了 35 元。', '帮我转账'));
  assert.match(checkedGuidance('chat', '我可以帮你记一笔今天的消费。')!, /没记账/);
  for (const kind of ['ledger', 'unsupported', 'help']) {
    assert.doesNotMatch(checkedGuidance(kind, '')!, /帮你记一笔|帮你新增/);
  }
});

test('mixed chat preserves the calculated total even when Gemini only returns the other message', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-19', question: '在吗', names: ['阿青', '小满'], ids: ['a', 'b'],
    chat: [], bills: [[], [{date: '2026-12-18', title: '奶茶', amount: 8}]], memories: [[], []],
  };
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      answers: [{ id: 'm1', kind: 'chat', replies: ['在呀'], memories: [] }],
    }) }] } }],
  }));
  const out = await askPetTurns('test', ctx, [
    { id: '1', senderId: 'a', question: '在吗', at: 1 },
    { id: '2', senderId: 'b', question: '我昨天花了多少', at: 2 },
  ]);
  assert.equal(out[0]!.text, '在呀');
  assert.match(out[1]!.text, /小满昨天.*8 元/);
  assert.equal(calls.mock.callCount(), 1);
});

test('smart queries distinguish the previous calendar week from a rolling week and a named weekday', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const queries: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const req = JSON.parse(String(init.body));
    const question = JSON.parse(req.contents[0].parts[0].text).当前消息;
    const args = { owner: 'me', keyword: '咖啡', startDate: '2026-12-13', endDate: '2026-12-19' };
    if (question.includes('上周三')) args.startDate = args.endDate = '2026-12-09';
    const part = req.tools ? { functionCall: { name: 'query_ledger', args } }
      : { text: JSON.stringify({ replies: ['喝咖啡花了 38 元。'], memories: [] }) };
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [part] } }] });
  });
  for (const question of ['上周我喝咖啡花了多少钱？', '上周三喝咖啡花了多少钱？', '最近七天喝咖啡花了多少？']) {
    const result = await askPet('test', {
      pet, day: '2026-12-19', question, names: ['阿青', '小满'], ids: ['a', 'b'],
      bills: [[], []], chat: [], memories: [[], []],
      queryLedger: async q => { queries.push(q); return { 人民币: 38 }; },
    }, Date.now());
    assert.match(result.text, /38 元/);
  }
  assert.deepEqual(queries, [
    { owner: 'me', keyword: '咖啡', startDate: '2026-12-07', endDate: '2026-12-13' },
    { owner: 'me', keyword: '咖啡', startDate: '2026-12-09', endDate: '2026-12-09' },
    { owner: 'me', keyword: '咖啡', startDate: '2026-12-13', endDate: '2026-12-19' },
  ]);
});

test('askPet executes query_ledger functionCall turn, sanitizes dates, preserves thoughtSignature and replaces owner tokens', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 10 });
  const seenQueries: unknown[] = [];
  let turn = 0;

  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    turn++;
    const body = JSON.parse(String(init.body));
    if (turn === 1) {
      assert.equal(body.contents.length, 1);
      assert.equal(body.tools[0].functionDeclarations[0].name, 'query_ledger');
      return Response.json({
        candidates: [{
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [{
              thoughtSignature: 'sig-abc-123',
              functionCall: {
                id: 'call-1',
                name: 'query_ledger',
                args: { owner: 'both', startDate: '2026-12-31', endDate: '2026-01-01', keyword: ' 咖啡 ' },
              },
            }],
          },
        }],
      });
    }
    assert.equal(body.contents.length, 3);
    assert.equal(body.contents[1].parts[0].thoughtSignature, 'sig-abc-123');
    assert.deepEqual(body.contents[2].parts[0].functionResponse, {
      id: 'call-1',
      name: 'query_ledger',
      response: {
        result: { 查询对象: '双方', 两人合并: { 笔数: 6, 人民币: 128 } },
      },
    });
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: {
          parts: [{
            text: JSON.stringify({
              kind: 'chat',
              reply: '你和乙方今年一共喝了6笔咖啡，总共花了128元人民币！',
              memories: [],
            }),
          }],
        },
      }],
    });
  });

  const res = await askPet('test-secret', {
    pet, day: '2026-12-18', question: '我和小满今年一共花了多少咖啡？',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], chat: [], memories: [[], []],
    queryLedger: async (q) => {
      seenQueries.push(q);
      return { 查询对象: '双方', 两人合并: { 笔数: 6, 人民币: 128 } };
    },
  }, 200);

  assert.equal(turn, 2);
  assert.deepEqual(seenQueries, [{ owner: 'both', startDate: '2026-01-01', endDate: '2026-12-31', keyword: '咖啡' }]);
  assert.equal(res.text, '你和小满今年一共喝了6笔咖啡，总共花了128元人民币！');
  assert.equal(checkedGuidance('chat', '你今天一共花了52元人民币和12.5澳元（折合人民币约110.75元）。'), undefined);
});

test('partner relationship memories target the partner, both owners keep all >12 memories and names stay bound', async t => {
  const rel = explicitMemory('小满是你妈', 10, '小满')!;
  assert.deepEqual(rel, { topic: '伴侣关系', quote: '小满是你妈', at: 10, target: 'partner' });
  assert.equal(explicitMemory('小满是你妈吗？', 10, '小满'), undefined);

  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid2', actorName: '小满', partnerId: 'uid1', partnerDailyBudget: 10 });
  const myFacts = Array.from({ length: 18 }, (_, i) => ({ topic: '习惯' + i, quote: '小满习惯' + i, at: i + 1 }));
  const partnerFacts = Array.from({ length: 16 }, (_, i) => ({ topic: '喜好' + i, quote: '阿青喜好' + i, at: i + 1 }));

  const req = petChatPrompt({
    pet, day: '2026-12-18', question: '我是谁？',
    names: ['小满', '阿青'], ids: ['uid2', 'uid1'],
    bills: [[], []], chat: [], memories: [[rel, ...myFacts], partnerFacts],
  });
  const payload = JSON.parse(req.contents[0].parts[0].text);
  assert.equal(payload.主人[0].名字, '小满');
  assert.equal(payload.主人[1].名字, '阿青');
  assert.equal(payload.主人[0].记忆.length, 19);
  assert.equal(payload.主人[1].记忆.length, 16);
  assert.ok(payload.主人[0].记忆.includes('小满是你妈'));

  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{
          text: JSON.stringify({
            kind: 'chat',
            reply: '你当然是我妈妈呀！',
            memories: [{ topic: '称呼', quote: '以后每天叫我老妈', target: 'partner' }],
          }),
        }],
      },
    }],
  }));
  const res = await askPet('test-secret', {
    pet, day: '2026-12-18', question: '以后每天叫我老妈',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], chat: [], memories: [[], [rel]],
  }, 300);
  assert.equal(res.text, '你当然是我妈妈呀！');
  assert.equal(res.facts[0]?.topic, '称呼');
});

test('askPet recovers from transient 503/429 and malformed output retries', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 10 });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    if (calls === 2) return new Response(null, { status: 429 });
    if (calls === 3) {
      return Response.json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"kind":"chat"' }] } }] });
    }
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: {
          parts: [{
            text: '```json\n{"kind":"chat","reply":"这回收到啦！","memories":[{"topic":"家庭","quote":"我们家养了一只暹罗猫","target":"shared"}]}\n```',
          }],
        },
      }],
    });
  });

  const res = await askPet('test-secret', {
    pet, day: '2026-12-18', question: '我们家养了一只暹罗猫',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], chat: [], memories: [[], []],
  }, 400);

  assert.equal(calls, 4);
  assert.equal(res.text, '这回收到啦！');
  assert.deepEqual(res.facts, [{ topic: '事实:家庭', quote: '我们家养了一只暹罗猫', at: 400, target: 'shared' }]);
});

test('askPet distinguishes hard quota_exhausted vs rate_limited 429 responses', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-18', question: '你好呀',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], chat: [], memories: [[], []],
  };

  let hardCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    hardCalls++;
    return Response.json({
      error: {
        code: 429,
        message: 'You exceeded your current quota, please check your plan and billing details.',
        status: 'RESOURCE_EXHAUSTED',
      },
    }, { status: 429 });
  });
  await assert.rejects(() => askPet('test-secret', ctx, 500), { message: 'quota_exhausted' });
  assert.equal(hardCalls, 1);

  let burstCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    burstCalls++;
    return Response.json({
      error: {
        code: 429,
        message: 'Resource has been exhausted (e.g. check quota).',
        status: 'RESOURCE_EXHAUSTED',
      },
    }, { status: 429 });
  });
  await assert.rejects(() => askPet('test-secret', ctx, 501), { message: 'rate_limited' });
  assert.equal(burstCalls, 3);
});

test('deep chat window, relative time, reply threading, pending messages and role hints stay intact', () => {
  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 50 });
  const now = Date.parse('2026-12-18T12:00:00Z');
  const makeMsg = (id: string, senderId: string, text: string, minsAgo: number, extra: Record<string, unknown> = {}) => ({
    id,
    senderId,
    senderName: senderId === 'uid1' ? '阿青' : senderId === 'uid2' ? '小满' : '麻薯',
    text,
    createdAt: new Date(now - minsAgo * 60000).toISOString(),
    isMine: senderId === 'uid1',
    ...extra,
  });

  const history = [
    makeMsg('early-1', 'uid1', '周六我们计划去墨尔本大洋路自驾', 300),
    ...Array.from({ length: 50 }, (_, i) =>
      makeMsg('mid-' + i, i % 2 === 0 ? 'uid2' : 'pet:uid1:uid2', '日常聊天气' + i, 200 - i * 3)),
    makeMsg('share-1', 'uid2', '刚买的', 10, {
      share: { kind: 'expense', date: '2026-12-18', ownerId: 'uid2', ownerName: '小满', title: '草莓盒', amount: 18, currency: 'AUD' },
    }),
    makeMsg('batch-1', 'pet:uid1:uid2', '给阿青记好 2 笔啦。', 5, {
      petBatch: { ownerId: 'uid1', ownerName: '阿青', date: '2026-12-18', items: [{ title: '鸡排', amount: 11, currency: 'CNY' }] },
    }),
    makeMsg('tail-1', 'uid1', '海底捞好像要排好久', 2, { replyTo: 'share-1' }),
    makeMsg('tail-2', 'uid1', '要不改吃潮汕牛肉火锅？', 1),
  ];

  const req = petChatPrompt({
    pet, day: '2026-12-18', question: '就定那家吧',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []],
    memories: [
      [{ topic: '关系', quote: '我是你爸爸', at: now - 86400000 }],
      [{ topic: '关系', quote: '小满是你妈妈', at: now - 86400000 }],
    ],
    chat: history,
    now,
  });
  const payload = JSON.parse(req.contents[0].parts[0].text);
  assert.equal(payload.主人[0].已知称呼或关系, '爸爸');
  assert.equal(payload.主人[1].已知称呼或关系, '妈妈');
  assert.equal(payload.当前发言人, '甲方(阿青·爸爸)');
  assert.ok(payload.更早对话摘录.some((row: string[]) => row[2].includes('墨尔本大洋路')));
  assert.equal(payload.刚才的聊天.length, 48);
  assert.match(JSON.stringify(payload.刚才的聊天), /分享账单卡片/);
  assert.match(JSON.stringify(payload.刚才的聊天), /快捷记账回执/);
  assert.equal(payload.刚才的聊天.at(-3).说话人, '应用（快捷记账）');
  assert.equal(payload.待回应的连续消息.length, 2);
  assert.match(payload.刚才的聊天.at(-2).回复上条, /草莓盒/);
});

test('explicitMemory handles polite requests, merges multi-facts, normalizes topics and validates forgetTopics', async t => {
  const polite = explicitMemory('以后每天叫我老爸好吗？', 100, '小满');
  assert.equal(polite?.topic, '称呼');
  assert.equal(polite?.quote, '以后每天叫我老爸好吗？');
  assert.equal(explicitMemory('小满是你妈吗？', 100, '小满'), undefined);
  assert.equal(checkedGuidance('chat', '好哒，已记下你不吃香菜啦！'), undefined);
  assert.ok(checkedGuidance('chat', '好哒，已记下这笔11元啦！'));

  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 50 });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{
          text: JSON.stringify({
            kind: 'chat',
            reply: '知道啦，以后叫你老爸！而且改喝热美式、那家日料不去了我都记下啦～',
            memories: [
              { topic: '昵称', quote: '以后每天叫我老爸好吗' },
              { topic: '饮品偏好', quote: '改喝热美式了' },
              { topic: '避雷餐厅', quote: '不去日料店A了', sourceQuote: '那家以后不去了' },
              { topic: '伪造记忆', quote: '中了一百万' },
            ],
            forgetTopics: ['嘱咐:我最喜欢冰拿铁', '不存在的主题'],
          }),
        }],
      },
    }],
  }));

  const res = await askPet('test-secret', {
    pet, day: '2026-12-18',
    question: '以后每天叫我老爸好吗？我改喝热美式了，那家以后不去了',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []],
    memories: [[{ topic: '嘱咐:我最喜欢冰拿铁', quote: '我最喜欢冰拿铁', at: 10 }], []],
    chat: [],
  }, 500);

  assert.equal(res.facts.length, 3);
  assert.equal(res.facts[0].topic, '称呼');
  assert.equal(res.facts[1].quote, '改喝热美式了');
  assert.equal(res.facts[2].quote, '不去日料店A了');
  assert.deepEqual(res.forgetTopics, [{ topic: '嘱咐:我最喜欢冰拿铁', target: 'me' }]);
});

test('shared relationship facts bind both owners, prompt forbids denying reality, and stagger delay scales naturally', () => {
  const sharedDivorce = explicitMemory('记住我们已经离了', 200, '小满');
  assert.deepEqual(sharedDivorce, {
    topic: '嘱咐:记住我们已经离了',
    quote: '记住我们已经离了',
    at: 200,
    target: 'shared',
  });

  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 50 });
  const req = petChatPrompt({
    pet, day: '2026-12-18', question: '你爸妈离婚了',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], memories: [[sharedDivorce!], [sharedDivorce!]], chat: [],
  });
  const sys = req.systemInstruction.parts[0].text;
  assert.match(sys, /绝对尊重主人告知的事实/);
  assert.match(sys, /严禁质疑主人在“瞎说”“逗我”“开玩笑”“骗人”/);

  assert.equal(petReplyStaggerMs('好呀'), 650);
  assert.equal(petReplyStaggerMs('妈妈不要难过呀，小麻薯一直陪着你'), 898);
  assert.equal(petReplyStaggerMs('这是一条非常非常长的话，用来测试多条消息分批发送的最大间隔上限控制效果到底好不好'), 1300);

  const personaFact = explicitMemory('改一下你的人设 高冷傲娇', 300, '小满');
  assert.deepEqual(personaFact, {
    topic: '人设',
    quote: '改一下你的人设 高冷傲娇',
    at: 300,
    target: 'shared',
  });
  assert.equal(explicitMemory('恢复默认人设', 301, '小满'), undefined);
});

test('askPet fails over to gemini-3.1-flash-lite when gemini-3.5-flash-lite keeps returning 503', async t => {
  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 50 });
  const hitModels: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const m = /models\/([^:]+):generateContent$/.exec(url);
    hitModels.push(m?.[1] ?? url);
    if (hitModels.length < 3) return new Response(null, { status: 503 });
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify({ kind: 'chat', reply: '备用线路接到啦！', memories: [] }) }] },
      }],
    });
  });

  const res = await askPet('test-secret', {
    pet, day: '2026-12-18', question: '在吗',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []], memories: [[], []], chat: [],
  }, 600);

  assert.deepEqual(hitModels, ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.equal(res.text, '备用线路接到啦！');
});

test('newer nickname overrides older relation hint, natural persona phrases share cleanly, and persona reset clears aliases', async t => {
  assert.equal(explicitMemory('你性格真好', 10, '小满'), undefined);
  assert.deepEqual(explicitMemory('以后高冷一点', 20, '小满'), {
    topic: '人设', quote: '以后高冷一点', at: 20, target: 'shared',
  });
  assert.deepEqual(explicitMemory('性格变温柔点', 21, '小满'), {
    topic: '人设', quote: '性格变温柔点', at: 21, target: 'shared',
  });
  assert.deepEqual(explicitMemory('用傲娇的语气说话', 22, '小满'), {
    topic: '人设', quote: '用傲娇的语气说话', at: 22, target: 'shared',
  });

  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'uid1', actorName: '阿青', partnerId: 'uid2', partnerDailyBudget: 50 });
  const req = petChatPrompt({
    pet, day: '2026-12-18', question: '恢复默认人设',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []],
    memories: [
      [
        { topic: '关系', quote: '我是你爸爸', at: 100 },
        { topic: '称呼', quote: '以后每天叫我老爹好不好？', at: 200 },
        { topic: '人设', quote: '高冷傲娇', at: 150 },
      ],
      [
        { topic: '关系', quote: '小满是你妈妈', at: 100 },
        { topic: '语气', quote: '傲娇语气', at: 150 },
      ],
    ],
    chat: [],
  });
  const payload = JSON.parse(req.contents[0].parts[0].text);
  assert.equal(payload.主人[0].已知称呼或关系, '老爹');
  assert.equal(payload.当前发言人, '甲方(阿青·老爹)');
  assert.equal(payload.主人[1].已知称呼或关系, '妈妈');

  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{
          text: JSON.stringify({
            kind: 'chat',
            reply: '知道啦老爹（阿青），那本喵就变回平时软乎乎的小麻薯啦！',
            memories: [],
            forgetTopics: ['人设设定'],
          }),
        }],
      },
    }],
  }));

  const res = await askPet('test-secret', {
    pet, day: '2026-12-18', question: '恢复默认人设',
    names: ['阿青', '小满'], ids: ['uid1', 'uid2'],
    bills: [[], []],
    memories: [
      [{ topic: '人设', quote: '高冷傲娇', at: 150 }],
      [{ topic: '人设', quote: '高冷傲娇', at: 150 }, { topic: '语气', quote: '傲娇', at: 150 }],
    ],
    chat: [],
  }, 700);

  assert.equal(res.text, '知道啦老爹，那本喵就变回平时软乎乎的小麻薯啦！');
  assert.deepEqual(res.forgetTopics, [
    { topic: '人设', target: 'me' },
    { topic: '人设', target: 'partner' },
    { topic: '语气', target: 'partner' },
  ]);

  assert.match(checkedGuidance('booking', '已记账 鸡排 11元啦！') ?? '', /没记账/);
  assert.match(checkedGuidance('booking', '已经帮你记在阿青的账上啦 11元') ?? '', /没记账/);
});

test('computeUnreadChatState accurately isolates first unread message and unread count like WeChat', () => {
  const baseTime = 1700000000000;
  const msg = (id: string, offsetSec: number, isMine = false, senderId = 'partner') => ({
    id,
    senderId,
    senderName: senderId === 'pet' ? '麻薯' : isMine ? '我' : '搭档',
    text: '消息 ' + id,
    createdAt: new Date(baseTime + offsetSec * 1000).toISOString(),
    isMine,
  });

  // Zero or invalid lastReadAt defaults to no unread divider
  assert.deepEqual(computeUnreadChatState([msg('m1', 10), msg('m2', 20)], 0), {
    unreadMessages: [], firstUnreadId: undefined, unreadCount: 0,
  });
  assert.deepEqual(computeUnreadChatState([msg('m1', 10)], null), {
    unreadMessages: [], firstUnreadId: undefined, unreadCount: 0,
  });

  // All messages read
  const readList = [msg('m1', 10), msg('m2', 20)];
  assert.deepEqual(computeUnreadChatState(readList, baseTime + 30000), {
    unreadMessages: [], firstUnreadId: undefined, unreadCount: 0,
  });

  // Multiple unread messages: detects firstUnreadId and count, ignores own messages
  const mixedList = [
    msg('old-1', 10),
    msg('old-2', 20),
    msg('unread-1', 40),
    msg('mine-1', 45, true),
    msg('unread-2', 50, false, 'pet:u1:u2'),
    msg('unread-3', 60),
  ];
  const result = computeUnreadChatState(mixedList, baseTime + 25000);
  assert.equal(result.unreadCount, 3);
  assert.equal(result.firstUnreadId, 'unread-1');
  assert.deepEqual(result.unreadMessages.map(m => m.id), ['unread-1', 'unread-2', 'unread-3']);
});

test('ChatModal attaches a single exit notice to the last row without adding a bubble or unread', () => {
  const now = Date.now();
  const human = {
    id: 'm1', senderId: 'me', senderName: '我', isMine: true, text: '@麻薯',
    createdAt: new Date(now).toISOString(), petUntil: now + PET_IDLE_MS,
  };
  const reply = {
    id: 'm2', senderId: 'pet:me:p', senderName: '麻薯', isMine: false, text: '喵～',
    createdAt: new Date(now + 1).toISOString(),
  };
  const render = (messages: ChatMessage[]) => renderToStaticMarkup(createElement(ChatModal, {
    isOpen: true, isLoading: false, messages, myAvatar: null, petName: '麻薯',
    partner: { id: 'p', username: '小满' }, onClose: () => {}, onSendMessage: () => {}, onExitPetChat: async () => {},
  }));
  const active = render([human]);
  assert.match(active, /自动回复中/);
  assert.match(active, /aria-label="退出自动回复"/);
  assert.doesNotMatch(active, /闲置|10 分钟/);
  for (const rows of [[human], [human, reply], [human, { ...reply, senderId: 'ledger:me:p' }]]) {
    const ended = applyPetExits(rows, new Set([rows.at(-1)!.id]));
    assert.deepEqual(ended.map(m => m.text), rows.map(m => m.text));
    assert.equal(computeUnreadChatState(ended, now - 1).unreadCount, computeUnreadChatState(rows, now - 1).unreadCount);
    const html = render(ended);
    assert.doesNotMatch(html, /退出自动回复|自动回复中/);
    assert.equal(html.match(/自动回复模式已退出/g)?.length, 1);
    assert.equal(petExitNotices(ended, now + PET_IDLE_MS).size, 1);
    assert.match(render([...ended, { ...human, id: 'm3' }]), /aria-label="退出自动回复"/);
  }
  assert.doesNotMatch(render([{ ...human, petUntil: now - 1 }]), /aria-label="退出自动回复"|10 分钟/);
});

test('ChatModal renders unread divider and correct unread count above first unread message', () => {
  const baseTime = 1700000000000;
  const msgs = [
    { id: 'm1', senderId: 'p', senderName: '小满', text: '你好呀', createdAt: new Date(baseTime + 1000).toISOString(), isMine: false },
    { id: 'm2', senderId: 'p', senderName: '小满', text: '今天吃了啥', createdAt: new Date(baseTime + 2000).toISOString(), isMine: false },
    { id: 'm3', senderId: 'p', senderName: '小满', text: '在吗', createdAt: new Date(baseTime + 3000).toISOString(), isMine: false },
  ];
  const htmlWithUnread = renderToStaticMarkup(createElement(ChatModal, {
    isOpen: true,
    onClose: () => {},
    messages: msgs,
    isLoading: false,
    myAvatar: null,
    partner: { id: 'p', username: '小满', avatar: null },
    lastReadAt: baseTime + 1500,
    onSendMessage: async () => {},
  }));
  assert.match(htmlWithUnread, /以下为新消息/);

  const htmlAllRead = renderToStaticMarkup(createElement(ChatModal, {
    isOpen: true,
    onClose: () => {},
    messages: msgs,
    isLoading: false,
    myAvatar: null,
    partner: { id: 'p', username: '小满', avatar: null },
    lastReadAt: baseTime + 5000,
    onSendMessage: async () => {},
  }));
  assert.doesNotMatch(htmlAllRead, /以下为新消息/);
});

test('entry unread snapshot ignores messages arriving during live chat', () => {
  const baseTime = 1700000000000;
  const msg = (id: string, offsetSec: number, isMine = false, senderId = 'partner') => ({
    id,
    senderId,
    senderName: senderId === 'pet:u1:u2' ? '麻薯' : isMine ? '我' : '小满',
    text: '消息 ' + id,
    createdAt: new Date(baseTime + offsetSec * 1000).toISOString(),
    isMine,
  });

  // Entering with no unread messages: live partner and pet messages never show divider.
  const initialRead = [msg('m1', 10), msg('m2', 20)];
  const emptySnap = resolveEntryUnreadSnapshot(initialRead, baseTime + 25000);
  const afterLiveChat = [...initialRead, msg('m3', 30), msg('m4', 35, false, 'pet:u1:u2')];
  assert.deepEqual(resolveVisibleUnreadState(afterLiveChat, emptySnap), {
    unreadMessages: [],
    firstUnreadId: undefined,
    unreadCount: 0,
  });

  // Entering with 2 unread messages: snapshot stays frozen even when new messages arrive.
  const withUnread = [msg('m1', 10), msg('m2', 30), msg('m3', 40)];
  const unreadSnap = resolveEntryUnreadSnapshot(withUnread, baseTime + 20000);
  const afterMoreLive = [...withUnread, msg('m4', 50), msg('m5', 55, false, 'pet:u1:u2')];
  const visible = resolveVisibleUnreadState(afterMoreLive, unreadSnap);
  assert.equal(visible.firstUnreadId, 'm2');
  assert.equal(visible.unreadCount, 2);
  assert.deepEqual(visible.unreadMessages.map(m => m.id), ['m2', 'm3']);
});

test('summarizeGeminiError extracts status/reason/message, redacts keys, and askPet maps region 400 to location_unsupported', async t => {
  const sample = JSON.stringify({
    error: {
      code: 400,
      status: 'INVALID_ARGUMENT',
      message: 'API key AQ.Abcdef1234567890.xyz and AIzaSyD1234567890abc are invalid',
      details: [{ reason: 'API_KEY_INVALID' }],
    },
  });
  const summary = summarizeGeminiError(sample);
  assert.match(summary, /INVALID_ARGUMENT/);
  assert.match(summary, /\[API_KEY_INVALID\]/);
  assert.doesNotMatch(summary, /AQ\.Abcdef/);
  assert.doesNotMatch(summary, /AIzaSyD/);
  assert.match(summary, /\[REDACTED\]/);

  const warns: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => { warns.push(args); });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    error: {
      code: 400,
      status: 'FAILED_PRECONDITION',
      message: 'User location is not supported for the API use.',
    },
  }), { status: 400, headers: { 'Content-Type': 'application/json' } }));

  const baseCtx: ChatContext = {
    pet: createInitialSharedPetState({ name: '麻薯', actorId: 'u1', actorName: '阿青', partnerId: 'u2', partnerDailyBudget: 50 }),
    day: '2026-12-18',
    question: '在吗',
    names: ['阿青', '小满'],
    ids: ['u1', 'u2'],
    bills: [[], []],
    chat: [],
    memories: [[], []],
  };

  await assert.rejects(() => askPet('AQ.testkey1234567890', baseCtx, Date.now()), { message: 'location_unsupported' });
  assert.ok(warns.some(args => args[0] === '[pet-chat] Gemini error' && args[1] === 400 && /FAILED_PRECONDITION/.test(String(args[3]))));
});

test('pet reply HMAC signing, verification, and payload validation enforce integrity and freshness', async () => {
  const env = { SESSION_SECRET: 'super-secret-signing-key' };
  const tokenHash = 'a'.repeat(64);
  const msgId = 'msg-12345678-1234-4234-8234-123456789012';
  const rawJob = {
    tokenHash,
    me: { id: 'u1', username: '阿青' },
    partner: { id: 'u2', username: '小满' },
    input: {
      id: msgId,
      senderId: 'evil-spoof',
      senderName: 'Spoof',
      isMine: true,
      text: '@麻薯 在吗',
      createdAt: '2026-12-18T12:00:00.000Z',
    },
    question: '在吗',
    day: '2026-12-18',
  };

  const validated = validatePetReplyJobPayload(rawJob);
  assert.ok(validated);
  assert.equal(validated.input.senderId, 'u1');
  assert.equal(validated.input.senderName, '阿青');
  assert.equal(validated.input.isMine, false);

  assert.equal(validatePetReplyJobPayload({ ...rawJob, tokenHash: 'short' }), null);
  assert.equal(validatePetReplyJobPayload({ ...rawJob, partner: { id: 'u1', username: '阿青' } }), null);
  assert.equal(validatePetReplyJobPayload({ ...rawJob, day: '2026/12/18' }), null);
  assert.equal(validatePetReplyJobPayload({ ...rawJob, input: { ...rawJob.input, id: 'bad-id' } }), null);
  assert.equal(validatePetReplyJobPayload({ ...rawJob, input: { ...rawJob.input, createdAt: 'not-a-date' } }), null);

  const nowMs = 1_766_059_200_000;
  assert.equal(await signPetReplyRequest({}, validated, String(nowMs)), null);
  const signed = await signPetReplyRequest(env, validated, String(nowMs));
  assert.ok(signed);

  const goodHeaders = new Headers({
    'x-pet-reply-ts': signed.ts,
    'x-pet-reply-sig': signed.sig,
  });
  assert.equal(await verifyPetReplyRequest(env, goodHeaders, validated, nowMs), true);

  // Tampered signature, tokenHash, user id, or expired timestamp must fail.
  const flippedChar = signed.sig[0] === '0' ? '1' : '0';
  const badSigHeaders = new Headers({
    'x-pet-reply-ts': signed.ts,
    'x-pet-reply-sig': flippedChar + signed.sig.slice(1),
  });
  assert.equal(await verifyPetReplyRequest(env, badSigHeaders, validated, nowMs), false);
  assert.equal(await verifyPetReplyRequest(env, goodHeaders, { ...validated, tokenHash: 'b'.repeat(64) }, nowMs), false);
  assert.equal(await verifyPetReplyRequest(env, goodHeaders, { ...validated, me: { id: 'u3', username: '陌生人' } }, nowMs), false);
  assert.equal(await verifyPetReplyRequest(env, goodHeaders, validated, nowMs + 121_000), false);
  assert.equal(await verifyPetReplyRequest({}, goodHeaders, validated, nowMs), false);
});

test('internal pet-reply Cloud Function rejects wrong method, missing config, bad payload, and bad signature', async () => {
  const env = {
    UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'redis-token',
    SESSION_SECRET: 'cloud-secret',
  };
  const validBody = {
    tokenHash: 'c'.repeat(64),
    me: { id: 'u1', username: '阿青' },
    partner: { id: 'u2', username: '小满' },
    input: { id: 'msg-12345678-1234-4234-8234-123456789012', text: '在吗', createdAt: '2026-12-18T12:00:00.000Z' },
    question: '在吗',
    day: '2026-12-18',
  };

  const getRes = await internalPetReply({
    request: new Request('https://app.example.com/api/internal/pet-reply', { method: 'GET' }),
    env,
  });
  assert.equal(getRes.status, 405);

  const noCfgRes = await internalPetReply({
    request: new Request('https://app.example.com/api/internal/pet-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    }),
    env: {},
  });
  assert.equal(noCfgRes.status, 503);

  const badJsonRes = await internalPetReply({
    request: new Request('https://app.example.com/api/internal/pet-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    }),
    env,
  });
  assert.equal(badJsonRes.status, 400);

  const badPayloadRes = await internalPetReply({
    request: new Request('https://app.example.com/api/internal/pet-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validBody, tokenHash: 'bad' }),
    }),
    env,
  });
  assert.equal(badPayloadRes.status, 400);

  const badSigRes = await internalPetReply({
    request: new Request('https://app.example.com/api/internal/pet-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pet-reply-ts': String(Date.now()),
        'x-pet-reply-sig': '0'.repeat(64),
      },
      body: JSON.stringify(validBody),
    }),
    env,
  });
  assert.equal(badSigRes.status, 403);
});

test('sendRoomMessage keeps ordinary sends on edge and dispatches signed petPending jobs without cookies', async t => {
  const cfg: UpstashConfig = { url: 'https://redis.invalid', token: 'redis-token' };
  const env = {
    UPSTASH_REDIS_REST_URL: cfg.url,
    UPSTASH_REDIS_REST_TOKEN: cfg.token,
    SESSION_SECRET: 'edge-cloud-secret',
  };
  const petState = createInitialSharedPetState({
    name: '麻薯',
    actorId: 'u1',
    actorName: '阿青',
    partnerId: 'u2',
    partnerDailyBudget: 50,
  });
  const pendingCalls: Array<{ url: string; headers: Headers; body: string }> = [];
  let redisEvalCount = 0;

  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(cfg.url)) {
      redisEvalCount++;
      const cmd = JSON.parse(String(init?.body ?? '[]')) as unknown[];
      if (cmd[0] === 'EVAL') {
        const script = String(cmd[1]);
        if (script.includes("return {'ok', me.username, partner.username, room}")) {
          return Response.json({ result: ['ok', '阿青', '小满', JSON.stringify(petState)] });
        }
        if (script.includes("redis.call('RPUSH', KEYS[5], cjson.encode(item))")) {
          const payload = JSON.parse(String(cmd[cmd.length - 1]));
          const message = {
            ...payload.message,
            ...(payload.mentioned ? { petPending: true, petUntil: payload.untilMs } : {}),
          };
          return Response.json({
            result: ['ok', JSON.stringify({ digest: payload.digest, message })],
          });
        }
      }
      return Response.json({ result: 1 });
    }
    if (url === 'https://app.example.com/api/internal/pet-reply') {
      pendingCalls.push({
        url,
        headers: new Headers(init?.headers),
        body: String(init?.body ?? ''),
      });
      return Response.json({ ok: true });
    }
    throw new Error('Unexpected fetch URL: ' + url);
  });

  const rawSecret = 'S'.repeat(43);
  const makeCtx = () => {
    const tasks: Promise<unknown>[] = [];
    const req = new Request('https://app.example.com/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: `daxi_session=u1.${rawSecret}`,
        'x-ledger-user': 'u1',
      },
    });
    return {
      ctx: { request: req, env, waitUntil: (p: Promise<unknown>) => { tasks.push(p); } },
      flush: async () => { await Promise.all(tasks); },
    };
  };

  // Ordinary chat message must not invoke the internal Cloud Function.
  const plain = makeCtx();
  const plainRes = await sendRoomMessage(cfg, plain.ctx, {
    partnerId: 'u2',
    text: '晚上吃什么？',
    sentAt: Date.now(),
    timezoneOffset: -480,
  });
  assert.equal(plainRes.status, 201);
  await plain.flush();
  assert.equal(pendingCalls.length, 0);
  assert.ok(redisEvalCount >= 2);

  // @pet message dispatches a signed POST to /api/internal/pet-reply with no raw cookie.
  const petMsg = makeCtx();
  const petRes = await sendRoomMessage(cfg, petMsg.ctx, {
    partnerId: 'u2',
    text: '@麻薯 你好呀',
    sentAt: Date.now(),
    timezoneOffset: -480,
  });
  assert.equal(petRes.status, 201);
  await petMsg.flush();
  assert.equal(pendingCalls.length, 1);
  assert.equal(pendingCalls[0].headers.get('cookie'), null);
  assert.ok(!pendingCalls[0].body.includes(rawSecret));

  const dispatchedJob = validatePetReplyJobPayload(JSON.parse(pendingCalls[0].body));
  assert.ok(dispatchedJob);
  assert.equal(await verifyPetReplyRequest(env, pendingCalls[0].headers, dispatchedJob), true);
});

test('chat ignores an old keyboard height and offset unless typing, closing the keyboard, or zooming', () => {
  const frame = {
    layoutHeight: 852, visibleHeight: 493, offsetTop: 112, scale: 1, focused: false, dismissing: false,
  };
  assert.deepEqual(resolveChatViewport(frame), {
    constrained: false, keyboardOpen: false, trackingCollapse: false, top: 0, height: 852,
  });
  assert.deepEqual(resolveChatViewport({ ...frame, focused: true }), {
    constrained: true, keyboardOpen: true, trackingCollapse: false, top: 112, height: 493,
  });
  assert.deepEqual(resolveChatViewport({ ...frame, dismissing: true, visibleHeight: 790 }), {
    constrained: true, keyboardOpen: false, trackingCollapse: true, top: 112, height: 790,
  });
  assert.deepEqual(resolveChatViewport({ ...frame, dismissing: true, visibleHeight: 852 }), resolveChatViewport(frame));
  assert.deepEqual(resolveChatViewport({ ...frame, scale: 2 }), {
    constrained: true, keyboardOpen: false, trackingCollapse: false, top: 112, height: 493,
  });
});

test('chat pins its header if the keyboard pans before reporting a smaller viewport', () => {
  const frame = { layoutHeight: 852, scale: 1, focused: true, dismissing: false };
  for (const [visibleHeight, offsetTop] of [[852, 0], [852, 21], [678, 36], [493, 49], [493, 0]]) {
    const viewport = resolveChatViewport({ ...frame, visibleHeight, offsetTop });
    assert.equal(viewport.top - offsetTop, 0);
    assert.equal(viewport.height, visibleHeight);
  }
  const closed = resolveChatViewport({ ...frame, focused: false, visibleHeight: 852, offsetTop: 21 });
  assert.equal(closed.top, 0);
});

test('chat keyboard force-scroll only triggers on open transition and tap-dismiss excludes drags, selections and buttons', () => {
  assert.equal(shouldForceScrollForKeyboard(false, true), true);
  assert.equal(shouldForceScrollForKeyboard(false, false), false);
  assert.equal(shouldForceScrollForKeyboard(true, true), false);
  assert.equal(shouldForceScrollForKeyboard(true, false), false);

  assert.equal(isTapToDismissKeyboard({ startX: 100, startY: 200, endX: 100, endY: 200, hasSelection: false, isInteractiveTarget: false }), true);
  assert.equal(isTapToDismissKeyboard({ startX: 100, startY: 200, endX: 106, endY: 208, hasSelection: false, isInteractiveTarget: false }), true);
  assert.equal(isTapToDismissKeyboard({ startX: 100, startY: 200, endX: 100, endY: 215, hasSelection: false, isInteractiveTarget: false }), false);
  assert.equal(isTapToDismissKeyboard({ startX: 100, startY: 200, endX: 100, endY: 200, hasSelection: true, isInteractiveTarget: false }), false);
  assert.equal(isTapToDismissKeyboard({ startX: 100, startY: 200, endX: 100, endY: 200, hasSelection: false, isInteractiveTarget: true }), false);

  assert.equal(shouldDismissKeyboardOnDrag({ startX: 100, startY: 200, currentX: 100, currentY: 208, hasSelection: false }), false);
  assert.equal(shouldDismissKeyboardOnDrag({ startX: 100, startY: 200, currentX: 100, currentY: 209, hasSelection: false }), true);
  assert.equal(shouldDismissKeyboardOnDrag({ startX: 100, startY: 200, currentX: 100, currentY: 230, hasSelection: true }), false);

  // Vertical keyboard-dismiss locks only vertical drags without active selection, sparing right-swipes.
  assert.equal(shouldLockVerticalKeyboardDismiss(0, 8, false), false);
  assert.equal(shouldLockVerticalKeyboardDismiss(2, 12, false), true);
  assert.equal(shouldLockVerticalKeyboardDismiss(2, -12, false), true);
  assert.equal(shouldLockVerticalKeyboardDismiss(20, 5, false), false);
  assert.equal(shouldLockVerticalKeyboardDismiss(0, 20, true), false);

  // Anchored collapse keeps distance from bottom fixed as clientHeight grows with closing keyboard.
  assert.equal(computeAnchoredScrollTop(1500, 330, 0), 1170);
  assert.equal(computeAnchoredScrollTop(1500, 720, 0), 780);
  assert.equal(computeAnchoredScrollTop(1500, 330, 250), 920);
  assert.equal(computeAnchoredScrollTop(1500, 720, 250), 530);
  assert.equal(computeAnchoredScrollTop(500, 720, 100), 0);
  assert.equal(computeAnchoredScrollTop(1500, 720, 2000), 0);

  // Continuous drag handoff scrolls 1:1 with finger and clamps to valid bounds.
  assert.equal(computeManualDragScrollTop(500, 40, 1500, 720), 460);
  assert.equal(computeManualDragScrollTop(500, -40, 1500, 720), 540);
  assert.equal(computeManualDragScrollTop(20, 100, 1500, 720), 0);
  assert.equal(computeManualDragScrollTop(750, -100, 1500, 720), 780);
});

test('ChatModal renders sending indicator and red retry button for optimistic messages and ignores them in petExitNotices', () => {
  const baseTime = 1700000000000;
  const msgs = [
    {
      id: 'm1',
      senderId: 'me',
      senderName: '我',
      text: '已发送',
      createdAt: new Date(baseTime).toISOString(),
      isMine: true,
      petUntil: baseTime + 60_000,
    },
    {
      id: 'tmp-op-sending',
      senderId: 'me',
      senderName: '我',
      text: '发送中消息',
      createdAt: new Date(baseTime + 1000).toISOString(),
      isMine: true,
      deliveryStatus: 'sending' as const,
      operationId: 'op-sending-1234',
    },
    {
      id: 'tmp-op-failed',
      senderId: 'me',
      senderName: '我',
      text: '失败消息',
      createdAt: new Date(baseTime + 2000).toISOString(),
      isMine: true,
      deliveryStatus: 'failed' as const,
      operationId: 'op-failed-1234',
      sendError: '网络异常',
    },
  ];

  const html = renderToStaticMarkup(createElement(ChatModal, {
    isOpen: true,
    onClose: () => {},
    messages: msgs,
    isLoading: false,
    myAvatar: null,
    partner: { id: 'p', username: '小满', avatar: null },
    onSendMessage: () => {},
    onRetryMessage: () => {},
  }));

  assert.match(html, /发送中消息/);
  assert.match(html, /aria-label="正在发送"/);
  assert.match(html, /失败消息/);
  assert.match(html, /aria-label="发送失败，点击重新发送"/);
  assert.match(html, /bg-destructive/);

  // Optimistic messages must not move or swallow pet exit notices from confirmed messages.
  const notices = petExitNotices(msgs, baseTime + 120_000);
  assert.equal(notices.get('m1'), '自动回复模式已退出');
  assert.equal(notices.has('tmp-op-sending'), false);
  assert.equal(notices.has('tmp-op-failed'), false);
});

test('sendRoomMessage falls back to runPetReplyJob when /api/internal/pet-reply returns 200 HTML instead of JSON', async t => {
  const cfg = { url: 'https://redis.example.com', token: 'tok' };
  const env = {
    UPSTASH_REDIS_REST_URL: cfg.url,
    UPSTASH_REDIS_REST_TOKEN: cfg.token,
    SESSION_SECRET: 'hmac-secret-test',
    PET_GEMINI_API_KEY: 'MY_TEST_PLACEHOLDER',
  };
  let htmlFallbackHit = false;
  let localFailureMarked = false;
  let queued: Record<string, unknown>;
  const pet = createInitialSharedPetState({
    name: '麻薯', actorId: 'u1', actorName: '阿青', partnerId: 'u2', partnerDailyBudget: 50,
  });

  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === cfg.url) {
      const cmd = JSON.parse(String(init?.body ?? '[]')) as unknown[];
      if (cmd[0] === 'EVAL') {
        const script = String(cmd[1]);
        if (script.includes('return {\'ok\', me.username, partner.username, room}')) {
          return Response.json({ result: ['ok', '阿青', '小满', JSON.stringify(pet)] });
        }
        if (script.includes("redis.call('RPUSH', KEYS[5], cjson.encode(item))")) {
          const payload = JSON.parse(String(cmd[cmd.length - 1])) as {
            digest: string;
            message: Record<string, unknown>;
            untilMs: number;
          };
          queued = { ...payload.message, question: '你好', sessionKey: 'session', day: '2026-12-18' };
          return Response.json({
            result: ['ok', JSON.stringify({
              digest: payload.digest,
              message: { ...payload.message, petPending: true, petUntil: payload.untilMs },
            })],
          });
        }
        if (script.includes("local turns = {}")) {
          return Response.json({ result: ['ok', JSON.stringify([queued]), '阿青', '小满'] });
        }
        if (script.includes("local function scan(key)")) {
          return Response.json({
            result: ['ok', JSON.stringify(pet), [], [], [], [], [], '0', '0', [], [], [], [queued.id]],
          });
        }
        if (script.includes("local answers = cjson.decode")) {
          localFailureMarked = JSON.parse(String(cmd.at(-1)))[0].failure === 'missing_key';
          return Response.json({ result: ['ok', 0] });
        }
      }
      return Response.json({ result: 1 });
    }
    if (url === 'https://app.example.com/api/internal/pet-reply') {
      htmlFallbackHit = true;
      return new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    throw new Error('Unexpected fetch URL: ' + url);
  });

  const tasks: Promise<unknown>[] = [];
  const res = await sendRoomMessage(cfg, {
    request: new Request('https://app.example.com/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: `daxi_session=u1.${'S'.repeat(43)}`,
        'x-ledger-user': 'u1',
      },
    }),
    env,
    waitUntil: (p: Promise<unknown>) => { tasks.push(p); },
  }, {
    partnerId: 'u2',
    text: '@麻薯',
    sentAt: Date.now(),
    timezoneOffset: -480,
  });

  assert.equal(res.status, 201);
  await Promise.all(tasks);
  assert.equal(htmlFallbackHit, true);
  assert.equal(localFailureMarked, true);
});





test('a batch binds each fact to its source and subject and handles same-topic deletion independently', async t => {
  const pet = createInitialSharedPetState({ name: '小瑶', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const ctx: ChatContext = {
    pet, day: '2026-12-19', question: '我是你爸爸', ids: ['a', 'b'], names: ['阿青', '小满'],
    chat: [], bills: [[], []], memories: [
      [{ topic: '事实:工作', quote: '我是老师', at: 1 }], [{ topic: '事实:工作', quote: '我是医生', at: 2 }],
    ],
  };
  const questions = ['我是你爸爸', '妈妈爱吃草莓', '忘掉我的工作', '我爱吃橙子', '叫我小满'];
  const turns = questions.map((question, i) => ({ id: 'actual-id-' + i, question, at: i + 10, senderId: i < 3 ? 'a' : 'b' }));
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data = JSON.parse(body.contents[0].parts[0].text);
    assert.equal(data.待回复消息.length, 5);
    assert.doesNotMatch(body.contents[0].parts[0].text, /actual-id-/);
    const answers = data.待回复消息.map(({ id }: {id: string}, i: number) => ({
      id, kind: 'chat', replies: ['好呀'], forgetTopics: i === 2 ? ['工作'] : [],
      memories: i === 1 ? [{ topic: '伪造', quote: '我是你爸爸' }] : [],
    }));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ answers }) }] } }] });
  });
  const replies = await askPetTurns('test', ctx, turns);
  assert.deepEqual(replies.map(r => r!.facts.map(f => f.target)), [['me'], ['partner'], [], ['partner'], ['partner']]);
  assert.deepEqual(replies[2]!.forgetTopics, [{ topic: '事实:工作', target: 'me' }]);
});

test('bare quote @pet mentions instruct direct reply to quoted text, image/sticker, or voice messages', () => {
  const pet = createInitialSharedPetState({ name: '麻薯', actorId: 'a', actorName: '阿青', partnerId: 'b', partnerDailyBudget: 10 });
  const quote = {
    id: 'msg-1', senderId: 'b', senderName: '小满', kind: 'user' as const,
    createdAt: '2026-12-19T12:00:00.000Z', text: '[表情]',
  };
  const baseCtx: ChatContext = {
    pet, day: '2026-12-19', question: '', quote, ids: ['a', 'b'], names: ['阿青', '小满'],
    chat: [], bills: [[], []], memories: [[], []],
  };

  for (const question of ['', '  ', '？']) {
    const req = petChatPrompt({ ...baseCtx, question }, Date.parse('2026-12-19T12:01:00.000Z'), undefined, true);
    const data = JSON.parse(req.contents[0].parts[0].text);
    assert.match(data.任务说明, /仅引用了这条消息并@你/);
    assert.match(req.systemInstruction.parts[0].text, /没有额外文字/);
    assert.match(req.systemInstruction.parts[0].text, /所引用的原消息/);
  }

  const withText = petChatPrompt({ ...baseCtx, question: '这是谁呀' });
  assert.equal(JSON.parse(withText.contents[0].parts[0].text).任务说明, undefined);

  const batchReq = petChatPrompt(baseCtx, Date.parse('2026-12-19T12:01:00.000Z'), [
    { id: 'm1', senderId: 'a', question: '', at: 100, quote },
    { id: 'm2', senderId: 'a', question: '看看这张', at: 101, quote },
  ], true);
  const batchData = JSON.parse(batchReq.contents[0].parts[0].text);
  assert.match(batchData.待回复消息[0].任务说明, /仅引用了这条消息并@你/);
  assert.equal(batchData.待回复消息[1].任务说明, undefined);
});

test('shouldAutoLoadOlderHistory triggers at most once per gesture and honors cooldown and loading state', () => {
  const base = {
    top: 80,
    previousTop: 150,
    historyStatus: 'idle' as const,
    loading: false,
    hasOlder: true,
    gestureLocked: false,
    now: 2000,
    cooldownUntil: 1000,
    initialized: true,
  };
  assert.equal(shouldAutoLoadOlderHistory(base), true);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, gestureLocked: true }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, now: 1200, cooldownUntil: 1650 }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, loading: true }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, historyStatus: 'loading' }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, historyStatus: 'failed' }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, initialized: false }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, hasOlder: false }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, top: 100, previousTop: 150 }), false);
  assert.equal(shouldAutoLoadOlderHistory({ ...base, top: 80, previousTop: 60 }), false);
});

test('computePreservedScrollTop keeps original messages stationary when older messages prepend', () => {
  assert.equal(computePreservedScrollTop({
    currentScrollTop: 80,
    bubbleOffsetTop: 2584,
    savedOffsetTop: 84,
    scrollHeight: 5500,
    clientHeight: 700,
  }), 2580);
  // Negative rubber-band overscroll on iOS still preserves exact visual position without staying negative.
  assert.equal(computePreservedScrollTop({
    currentScrollTop: -24,
    bubbleOffsetTop: 2584,
    savedOffsetTop: 84,
    scrollHeight: 5500,
    clientHeight: 700,
  }), 2476);
  // Clamps cleanly within [0, maxScroll].
  assert.equal(computePreservedScrollTop({
    currentScrollTop: 0,
    bubbleOffsetTop: 40,
    savedOffsetTop: 84,
    scrollHeight: 1200,
    clientHeight: 700,
  }), 0);
  assert.equal(computePreservedScrollTop({
    currentScrollTop: 0,
    bubbleOffsetTop: 2584,
    savedOffsetTop: 84,
    scrollHeight: 2700,
    clientHeight: 700,
  }), 2000);
});
