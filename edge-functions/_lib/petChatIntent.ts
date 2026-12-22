// Shared with the composer. Only the server decides whether to commit an entry.
export const PET_IDLE_MS = 10 * 60 * 1000;
// Allow a previous generation, a full batch and recovery after a lost lease.
export const PET_REPLY_MS = 100_000;

// The app issues booking receipts even when the room has no pet.
export function ledgerSenderId(a: string, b: string) {
  return 'ledger:' + [a, b].sort().join(':');
}

export function isLedgerReceipt(message: { senderId: string; replyTo?: string; petBatch?: PetBatch; share?: unknown }) {
  // Older versions used the pet sender for single and batch booking cards.
  return message.senderId.startsWith('ledger:') ||
    (message.senderId.startsWith('pet:') && Boolean(message.petBatch || (message.replyTo && message.share)));
}

export function addressPet(text: string, pet: string, partner: string) {
  const token = (name: string) => {
    if (!name) return null;
    const escaped = name.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
    return new RegExp('(^|[\\s，,！!。])[@＠]' + escaped + '(?=$|[\\s，,。！？?!：:])', 'iu').exec(text);
  };
  const match = token(pet);
  const other = !!token(partner);
  const body = match ? (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)
    .replace(/^[\s，,：:]+/, '')).trim() : text.trim();
  return { mentioned: !!match, other, body };
}

export function localDay(now: number, timezoneOffset: unknown) {
  if (typeof timezoneOffset !== 'number' || !Number.isInteger(timezoneOffset) ||
      timezoneOffset < -840 || timezoneOffset > 720) return null;
  return new Date(now - timezoneOffset * 60000).toISOString().slice(0, 10);
}

// Check action requests before matching a price. "删掉鸡排 11" must never
// become a new expense called "删掉鸡排", even in the composer's preview.
export function petActionRequest(body: string) {
  const s = body.normalize('NFKC').replace(/\s+/g, '');
  if (/^(?:请问)?你?(?:都|还|到底|现在)?(?:能做什么|能干嘛|会做什么|能做啥|有什么功能|有哪些功能|会什么|可以做什么)[呢呀吗啊?。!]*$/.test(s)) return 'help';
  // Leave descriptions, history questions and style preferences to the conversation.
  const request = /帮|替|请|麻烦|自己|给我|把|能不能|可不可以|你能|你可以|怎么|如何|我要|记账/.test(s);
  if (!request && /^(?:今天|昨天|刚才|之前|我|谁|上次|这身|你觉得|你想|你喜欢|你现在)|好看|合适|搭配|哪个|哪件|什么颜色/.test(s)) return;
  if (s === '清空我的记忆') return;
  if (/删|撤销|撤回|移除|清空|清除|抹掉|取消|作废|改|编辑|调整/.test(s)) {
    if (/聊天|消息|对话|记忆|账号|账户/.test(s)) return 'unsupported';
    if (/预算|金币|名字|昵称/.test(s)) return 'care';
    if (/账|消费|开销|支出|金额|那笔|这笔|一笔|条目|明细|记录|一条|这条|那条|\d/.test(s) ||
        /把.+删|^(?:请)?(?:帮我|替我)?(?:删|撤销|改账)/.test(s)) return 'ledger';
  }
  if (/换装|换衣服|穿上|戴上|摘下|脱下|换上|换掉|换下|卸下|装扮自己/.test(s) ||
      /(?:换|穿|戴|摘|脱|装备|布置|摆放|收起|解锁|买下|购买|帮.{0,4}买|自己买).{0,15}(?:衣服|衣裳|饰品|围巾|帽|眼镜|蝴蝶结|项圈|皇冠|装扮|造型|背景|家具|圣诞树|猫窝|玩具|玩偶)/.test(s)) return 'outfit';
  if (/(?:领|收|加|扣|花|送|充).{0,8}金币|改名|(?:设|调|改).{0,6}预算|^(?:请|帮我|给我|你|自己)*(?:喂(?:猫|鱼|小鱼干|自己|一|几|\d)|投喂)|自己.{0,5}吃.{0,6}鱼干/.test(s)) return 'care';
  if (/转账|付款|支付给|发红包|设置闹钟|定时提醒|提醒我|代付|下单|导出账单|清空|删除|撤销|帮我.{0,5}发消息/.test(s)) return 'unsupported';
}

export type PetEntry = { title: string; amount: number; currency: 'AUD' | 'CNY' };
export type PetBatch = { ownerId: string; ownerName: string; date: string; items: PetEntry[] };
export type PetBooking = { items: PetEntry[]; error?: never } | { items?: never; error: string };
const command = /^(?:今天\s*)?(?:请)?(?:(?:帮我|给我|帮忙|顺便)?(?:记账|记帐|记一笔|记一下|记下|记个账|记个帐|记录一笔)[\s:：，,]*|(?:帮我|给我|帮忙|顺便)记[\s:：，,]+|记\s*[:：]\s*)/u;
const standaloneMetricReject = /^(?:空调|温度|室温|湿度|电量|楼层|房间|房号|座位|车次|航班|排号|号楼|单元|体重|身高|血压|心率|分数|排名)/;

export function isExplicitBookingCommand(body: string): boolean {
  return command.test(body.normalize('NFKC').trim());
}

// Keep the full input accounted for. A malformed or unfinished item must
// invalidate the entire booking rather than disappearing between matches.
export function parsePetBooking(body: string, mentioned: boolean, audMode: boolean): PetBooking | undefined {
  if (mentioned) return;
  const input = body.normalize('NFKC').trim();
  const explicit = command.test(input);
  if (!explicit && petActionRequest(input)) return;
  const line = input
    .replace(command, '')
    .replace(/^今天\s*(?=\p{L})/u, '')
    .replace(/(?<=\d|元|块|刀|澳元|澳币|AUD|人民币|RMB|CNY|R)[ \t]*\+[ \t]*(?=\p{L})/giu, ',')
    .replace(/[。!！]$/, '')
    .trim();
  if (!line || /[?？]/.test(line)) return;
  const parts: string[] = [];
  for (const chunk of line.split(/(?:[,、;。\n\r]+(?![ \t]*\d))/u)) {
    const segment = chunk.trim();
    if (!segment) continue;
    let start = 0;
    // A space after an amount ends an item. Spaces before its price or
    // currency stay inside that item (e.g. "鸡排 11 刀 奶茶 8 RMB").
    for (const m of segment.matchAll(/\d+(?:\.\d+)?(?:[ \t]*(?:刀|澳元|澳币|AUD|人民币|元|块钱?|RMB|CNY|R))?(?=\s|$)/giu)) {
      const end = m.index + m[0].length;
      parts.push(segment.slice(start, end).trim());
      start = end;
    }
    if (segment.slice(start).trim()) parts.push(segment.slice(start).trim());
  }
  if (!parts.length) return;
  const allowCompact = mentioned || explicit || parts.length > 1;
  const parsed = parts.map(p => parseItem(p, audMode, allowCompact, mentioned || explicit, explicit));
  const invalid = parsed.findIndex(item => !item);
  if (invalid >= 0) {
    const hasCurrencyHint = parsed.some(item => item?.hasUnit);
    if (explicit || mentioned || (parts.length > 1 && hasCurrencyHint)) {
      return { error: '第 ' + (invalid + 1) + ' 笔没看懂，这次都没记。请检查名称和金额，比如「记账 鸡排11 奶茶8刀」或「鸡排11元」。' };
    }
    return;
  }
  const results = parsed as { entry: PetEntry; hasUnit: boolean }[];
  if (!mentioned && !explicit && parts.length === 1 && !results[0].hasUnit) return;
  return { items: results.map(r => r.entry) };
}

function parseItem(
  line: string,
  audMode: boolean,
  allowCompact: boolean,
  addressed: boolean,
  explicit = false,
): { entry: PetEntry; hasUnit: boolean } | null {
  if (!explicit && petActionRequest(line)) return null;
  const m = /^([\p{L}][\p{L}·&' ]{0,22}?)\s*[:，,]?\s*(AU?\$|¥|AUD|RMB|CNY)?\s*(\d{1,9}(?:\.\d{1,2})?)\s*(刀|澳元|澳币|AUD|人民币|元|块钱?|RMB|CNY|R)?[。!]?$/iu.exec(line);
  if (!m || (m[2] && m[4])) return null;
  const title = m[1].trim();
  if (/\p{Script=Han}\s+\p{Script=Han}/u.test(title)) return null;
  const amount = Number(m[3]);
  const unit = (m[2] || m[4] || '').toUpperCase();
  if (!amount || amount > 100000000 || /^0\d/.test(m[3])) return null;
  if (!explicit) {
    if (/删|撤回|修改|改到|改为|调整|重置|移除|编辑|帮|替|把|记账|记一笔|设置|解锁|金币|换装|投喂|^(?:改|查|请)|\b(?:delete|remove|update|edit|equip|transfer|refund|cancel)\b/iu.test(title)) return null;
    if (/我|你|他|她|吗|呢|吧|啥|谁|哪|不|没|别|不要|想|能否|如果|怎么|多少|还剩|可能|大概|约|之前|昨天|前天|明天|后天|上周|下周|去年|预算|余额|收入|工资|红包|还款|退款|转账|欠|记得|记住|喜欢|叫|年龄|生日|电话|号码|时间|几点|地址|密码|验证码|订单号|等到|计划|改成|删除|取消|撤销|清空|花了|一共|共计|合计|总计|目标|共花|第|^今天$|^现在$|^测试$|^价格$|^无消费$|^记账$/.test(title)) return null;
    if (/^(?:[今明昨][晚早年月]|[上下这本每][周月年]|周|星期|晚上|早上|中午|现在|刚才|还有|已经|为什么|请问|猜|是)|^(?:这|那|哪)(?:个|件|种|套|家|款)|(?:真|好|太|超|挺|蛮)(?:好吃|好喝|便宜|贵|香|棒|赞|不错)|(?:见面|见|几岁|点钟|倒计时|还要|编号|身高|体重|分数|排名|总共|等于|成本是|价格是)$/.test(title)) return null;
  }
  if (!addressed && !unit && standaloneMetricReject.test(title)) return null;
  if (!addressed && !unit && !/[\s:,]\d/.test(line) && !/\p{Script=Han}/u.test(title)) return null;
  if (!allowCompact && !unit && !/[\s:,]\d/.test(line)) return null;
  const currency: 'AUD' | 'CNY' = unit ? (/^(刀|澳元|澳币|AUD|AU?\$)$/.test(unit) ? 'AUD' : 'CNY') : audMode ? 'AUD' : 'CNY';
  return { entry: { title, amount, currency }, hasUnit: !!unit };
}

export function petCurrencyTotals(items: PetEntry[]) {
  const cents = { CNY: 0, AUD: 0 };
  for (const item of items) cents[item.currency] += Math.round(item.amount * 100);
  return [
    cents.CNY ? '¥' + (cents.CNY / 100).toFixed(2) : '',
    cents.AUD ? 'A$' + (cents.AUD / 100).toFixed(2) : '',
  ].filter(Boolean).join(' + ');
}
