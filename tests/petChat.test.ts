import test from 'node:test';
import assert from 'node:assert/strict';
import { addressPet, localDay, parsePetBooking, petCurrencyTotals, PET_IDLE_MS } from '../edge-functions/_lib/petChatIntent.ts';
import { explicitMemory, recall, askPet, renderWearStatus, type ChatContext } from '../edge-functions/_lib/petChatAI.ts';
import { createInitialSharedPetState } from '../edge-functions/_lib/petConfig.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PetBatchCard } from '../src/components/LedgerShareCard.tsx';
import { petExitNotices } from '../src/components/ChatModal.tsx';
import { actionGuidance, checkedGuidance } from '../edge-functions/_lib/petChatPolicy.ts';

function parsePetExpense(body: string, mentioned: boolean, audMode: boolean) {
  const items = parsePetBooking(body, mentioned, audMode)?.items;
  return items?.length === 1 ? items[0] : null;
}

test('batch entry accepts compact or spaced prices, mixed separators, decimals and full-width text', () => {
  const pair = [{ title: '鸡排', amount: 11, currency: 'CNY' }, { title: '奶茶', amount: 8, currency: 'CNY' }];
  for (const s of ['鸡排11 奶茶8', '鸡排 11 奶茶 8', '鸡排11，奶茶8', '鸡排 11、奶茶8', '鸡排１１　奶茶８', '鸡排11\n奶茶 8', '鸡排11; 奶茶8']) {
    assert.deepEqual(parsePetBooking(s, true, false)?.items, pair, s);
  }
  assert.equal(parsePetBooking('鸡排11 奶茶8', false, false), undefined);
  const items = parsePetBooking('记账 鸡排 11 刀 奶茶 8 rmb，停车费20r、车票5人民币\n咖啡4.25 面包¥2.50', false, true)!.items!;
  assert.deepEqual(items.map(x => x.currency), ['AUD', 'CNY', 'CNY', 'CNY', 'AUD', 'CNY']);
  assert.equal(petCurrencyTotals(items), '¥35.50 + A$15.25');
  assert.equal(petCurrencyTotals(parsePetBooking('早餐0.1 午餐0.2', true, false)!.items!), '¥0.30');
  assert.deepEqual(parsePetBooking('鸡排11 奶茶8刀', true, false)?.items?.map(x => x.currency), ['CNY', 'AUD']);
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
    '鸡排11 删掉奶茶8', '鸡排11 昨天奶茶8', '鸡排11 奶茶8吗？', '鸡排11 奶茶8 换装', '帮小满记账 鸡排11 奶茶8']) {
    assert.equal(parsePetBooking(s, true, false)?.items, undefined, s);
  }
  assert.match(parsePetBooking('鸡排11 奶茶 公交3元', true, false)?.error ?? '', /第 2 笔/);
});

test('unsupported commands never turn into a price preview, or override the real controls', () => {
  for (const text of ['删掉鸡排 11', '把上一笔账单删了', '改鸡排 11', '帮我修改昨天那笔消费', '记账 删掉午餐 11元']) {
    assert.match(actionGuidance(text)!, /左滑/, text);
    assert.equal(parsePetExpense(text, true, false), null, text);
  }
  for (const text of ['自己换装', '换上围巾 30', '把蝴蝶结戴上', '帮我买下那个玩偶']) {
    assert.match(actionGuidance(text)!, /商店/, text);
    assert.equal(parsePetExpense(text, true, false), null, text);
  }
  assert.match(actionGuidance('你能做什么？')!, /多笔/);
  assert.match(actionGuidance('帮我喂鱼')!, /小窝/);
  for (const s of ['改到 10', '投喂 10', '帮阿青记账 午饭 20', 'delete coffee 12', '增加金币 10']) {
    assert.equal(parsePetExpense(s, true, false), null, s);
  }
  for (const text of ['你现在戴着什么？', '你觉得哪顶帽子好看？', '我昨天换装了', '刚才谁给你喂鱼了？', '清空我的记忆', '最近买过什么']) {
    assert.equal(actionGuidance(text), undefined, text);
  }
  assert.equal(parsePetExpense('围巾 30', true, false)?.amount, 30);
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
});

test('mentions are exact tokens, not emails, prefixes, or partner messages', () => {
  assert.deepEqual(addressPet('＠小瑶，鸡排 11', '小瑶', '小满'), { mentioned: true, body: '鸡排 11', other: false });
  assert.equal(addressPet('hi @a.b', 'a.b', '小满').body, 'hi');
  assert.equal(addressPet('hi @axb', 'a.b', '小满').mentioned, false);
  assert.equal(addressPet('hi@cat', 'cat', '小满').mentioned, false);
  assert.equal(addressPet('@小瑶瑶', '小瑶', '小满').mentioned, false);
  assert.equal(addressPet('@小满 下午见', '小瑶', '小满').other, true);
});

test('only a direct mention or an explicit follow-up command is bookable', () => {
  assert.deepEqual(parsePetExpense('鸡排 11', true, false), { title: '鸡排', currency: 'CNY', amount: 11 });
  assert.deepEqual(parsePetExpense('鸡排 １１.５０', true, true), { title: '鸡排', currency: 'AUD', amount: 11.5 });
  for (const variant of ['11r', '11RMB', '11rmb', '11人民币', '11元', '¥11']) {
    assert.deepEqual(parsePetExpense('吃饭' + variant, true, true), { title: '吃饭', currency: 'CNY', amount: 11 });
  }
  for (const variant of ['11刀', '11澳元', '11AUD', 'A$11']) {
    assert.deepEqual(parsePetExpense('记账 吃饭' + variant, false, false), { title: '吃饭', currency: 'AUD', amount: 11 });
  }
  assert.equal(parsePetExpense('鸡排 11', false, false), null);
  assert.equal(parsePetExpense('鸡排11刀', false, false), null);
  for (const s of ['11r', '鸡排 -1', '鸡排 0', '鸡排 ¥11刀', '鸡排 1.111', '昨天鸡排 11', '晚饭 11点',
    '我喜欢 11', '你猜 11', '明晚见 11', '预算 11', '鸡排11刀吗', '花了 11', '鸡排 11 咖啡 12', '别记账 鸡排 11']) {
    assert.equal(parsePetExpense(s, true, true), null, s);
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
  assert.match(petExitNotices(messages, 605000).get('c')!, /10 分钟/);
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
  assert.equal(quotes.length, 12);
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
    assert.equal(request.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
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
