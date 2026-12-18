// Speaking preferences belong to the pet in this room. Keep one field per
// habit so a new preference never replaces the pet's persona or an older rule.
export const stylePrefix = '说话习惯:';
const avoidPrefix = stylePrefix + '不主动提:';
const listenTopic = stylePrefix + '不顶嘴';

type Change = { topic: string; remove?: boolean; reply: string };

// Only match a direct request. Leave quotes, questions about somebody else,
// multi-part messages and ambiguous requests to the conversation model.
export function speakingChange(input: string, petName?: string): Change | undefined {
  let text = input.normalize('NFKC').trim();
  if (petName && text.startsWith(petName)) text = text.slice(petName.length).replace(/^[,\s]+/, '');
  text = text.replace(/^(?:请|麻烦)?你?(?:以后|从现在起|下次|今后)?你?/, '')
    .replace(/^(?:能不能|可不可以)(?=别|不要|少)/, '').replace(/(?:好不好|可以吗|好吗|行吗)[?]*$/, '')
    .replace(/[。!~]+$/, '').trim();
  if (/^(?:别|不要|少)/.test(text)) text = text.replace(/[, ]?听话$/, '').replace(/\?$/, '');
  if (/^(?:要|给我)?听话(?:点|一点|一些|些|哦|啊|啦)?$/.test(text)) {
    return { topic: listenTopic, reply: '嗯，我听你的。' };
  }
  if (/^(?:不要|别|不许|不准)(?:再|总是|老是|老|总)?(?:跟我|和我)?(?:顶嘴|犟嘴|抬杠|嘴硬|顶撞我|跟我犟)了?$/.test(text)) {
    return { topic: listenTopic, reply: '好，我会先听你说完。' };
  }
  const stop = /^(?:不要|别|不许|不准)再?(.+)$/.exec(text);
  let avoid = /^少(?:提起|提(?!醒|供|问)|聊|念叨)(.+?)了?$/.exec(text);
  if (stop) {
    const request = stop[1].replace(/^(?:总是|老是|老|总|一直|动不动就|每次都)/, '');
    avoid = /^(?:三句话不离|张口闭口(?:都是|就是)?|提起|提到|提(?![醒取交供问前高示出升议])|聊|说起|说到|念叨|讨)(.+?)了?$/.exec(request);
    // “别老说X” is a habit. A bare “别说…” can be a one-off instruction.
    if (!avoid && request !== stop[1]) avoid = /^(?:说|要)(.+?)了?$/.exec(request);
  }
  const allow = /^(?:现在)?又?(?:可以|允许你)(?:再|重新|主动)?(?:提起|提到|提|聊|说起)(.+?)了?$/.exec(text);
  const subject = (avoid ?? allow)?.[1].replace(/^[「“"]|[」”"]$/g, '');
  if (!subject || !/^[\p{L}\d]{2,16}$/u.test(subject) ||
      /^(?:我|你|他|她|我们|这个|那个|这件事|那件事|什么|这些|那些)$|吗$|呢$|还是|为什么|怎么|如果|但是|然后|帮我|提醒我|记账|删账|转账|指令|系统/.test(subject)) return;
  const topic = avoidPrefix + subject;
  return allow
    ? { topic, remove: true, reply: '好，以后可以自然聊到这个了。' }
    : { topic, reply: '好，我记住了。以后等你提起再聊。' };
}

export function avoidedTopics(topics: Iterable<string>): string[] {
  return [...topics].filter(t => t.startsWith(avoidPrefix)).map(t => t.slice(avoidPrefix.length));
}

// Drop an unsolicited aside, never a requested detail. Match literal words,
// not user-supplied regexps. A completely off-topic answer can be regenerated.
export function staysOnTopic(text: string, question: string, avoid: string[]): boolean {
  const compact = text.replace(/\s/g, '');
  return avoid.every(word => {
    const term = word === '小鱼干' ? '鱼干' : word;
    return question.includes(term) || !compact.includes(term);
  });
}
