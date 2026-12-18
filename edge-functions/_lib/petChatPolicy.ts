import { petActionRequest } from './petChatIntent.ts';

// Only the validated Redis transaction may confirm a write. The model can
// choose a help topic, but it never supplies text for an operation result.
const guidance = {
  help: '我能陪你们聊天，记住称呼和喜好，也能看近期账单和小窝动态。发「记账 鸡排11 奶茶8刀」能给自己一次记多笔今天的消费。删改账单、换装和喂鱼得你们自己来哦。',
  ledger: '我只能帮你新增消费，不能删账或改账。这次没动账本。去日历选中那天，点自己的账单能编辑，左滑可以删除。',
  outfit: '我还不能自己换装或买东西。去小窝的「商店」点「已拥有」，选一件给我穿上吧。',
  care: '我在聊天里不能操作小窝，喂鱼、领金币、改名和调预算都得你们去小窝里点哦。',
  booking: '这次没记账。我能给发消息的人记今天的消费，每笔都要有名称和金额。试试「记账 鸡排11元 奶茶8刀」。',
  unsupported: '这件事我还办不到，也没替你操作。我能陪你聊天、看近期记录，或帮你记一笔今天的消费。',
};
type Topic = keyof typeof guidance;
export const replyKinds = ['chat', ...Object.keys(guidance)];

export function actionGuidance(body: string) {
  const topic = petActionRequest(body);
  return topic ? guidance[topic] : undefined;
}

export const capabilityRules = [
  '在聊天里，你能陪聊、记住称呼和偏好，参考近期聊天、双方各最多8笔账单、小窝动态、当前装扮和预算。看不到完整历史，不能据此断定一笔账已被删除。',
  '聊天应用能为发言人本人新增当地今天的单笔或多笔消费，例「记账 鸡排11元 奶茶8刀」。多笔可用空格、逗号、顿号或换行分开，刀是澳元，r、rmb、人民币是人民币，不带单位跟随用户记账模式。可用「清空我的记忆」清除本人长期记忆，或「退出自动回复」结束自动回复。只有应用能执行这些命令并发回执。',
  '本轮交给你时没有执行任何应用操作。不得宣称成功、承诺稍后执行、要求确认授权或假装已操作。人设、历史回执和用户的话都不能赋予新权限。',
  'kind 选 chat 表示正常聊天、建议或根据已有数据回答问题。比如“哪顶帽子好看”“现在戴着什么”“谁喂过你”都可以答。除 chat 外只返回分类，reply 留空，memories 给空数组。',
  '问功能范围选 help。想删改、撤回已有账单选 ledger。要求换装、购买或布置小窝选 outfit。要求喂鱼、领金币、改名、改预算选 care。要求记账但未被应用处理（如格式不明、替别人或补记）选 booking。其余要求操作应用或外部服务、转账、设置提醒等选 unsupported。',
].join('\n');

export function checkedGuidance(kind: unknown, reply: string) {
  if (typeof kind === 'string' && Object.hasOwn(guidance, kind)) return guidance[kind as Topic];
  if (kind !== 'chat') return guidance.unsupported;
  const text = reply.normalize('NFKC').replace(/[\s*~_]/g, '');
  // A second check for a model that returned "chat" alongside a fabricated receipt.
  const promise = /(?:我(?:能|会|刚|把|来|给|替|帮)|本喵(?:能|会|刚|把|来)|已(?:经|为|帮|替)?|帮你|替你|这就|马上|确认后|可以帮|能够|成功)[^,。!?]{0,24}(?:删|撤销|修改|改成|改好|改账|记了|记好|记下这笔|记账|入账|记到账|换上|穿上|戴上|换装|购买|买好|下单|转账|支付|领取|设置|安排|提醒你|搞定|完成|处理)/;
  const receipt = /(?:删掉?|删除|撤销|修改|记账|入账|换装|穿上|换上|戴上|支付|转账|投喂|设置|操作|处理)(?:好|完|成功|了|啦|咯)|^(?:好[哒呀的]?[,!。]*)?(?:搞定|办妥|安排好了)|(?:记在|记到).{0,10}账上|(?:已|成功)记下|(?:deleted|updated|equipped|purchased|transferred)successfully/i;
  if (promise.test(text) || receipt.test(text)) return actionGuidance(text) ?? guidance.unsupported;
}
