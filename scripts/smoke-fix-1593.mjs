// 1.5.93: 「上一步停」 sent to a working bot got 「收到，这一步做完就看。」 twice (12-02) - the opposite of what was
// asked - and a card said 「应该只是查看 · 风险高」. The words and the card are checked here; the turn that is cut
// short and the short lines are checked with a scripted runtime in smoke.mjs (STOP93-2, ACK93-3).
export async function fix1593Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const agent = await readText('../src/agent.mjs');
  const cards = await readText('../public/app/main/07b-cards.js');

  const step = ['上一步停', '这一步停掉', '刚才那个别做了', '把上一步停了', '那个取消吧', '上一步停。', '停，按这个字体来', '算了，换个方法做', '先停一下，改成竖版', '上一步停，按这个字体来'];
  const whole = ['停', '停下', '别做了', '取消', 'stop'];
  const neither = ['为什嘛卡住了', '停下来先告诉我做到哪了', '取消订单的邮件帮我找一下', '停止服务器然后重启', '不要删文件', '按照这个字体来', '上一步的结果发我', '这个字体不对', `停，${'很长的话'.repeat(20)}`];
  const got = { step: step.map((t) => A.stopsStepWords(t)), whole: whole.map((t) => [A.isStopWords(t), A.stopsStepWords(t)].join()), neither: neither.map((t) => A.stopsStepWords(t)) };
  check('STOP93-1 words that stop the step at hand are known: the step named (「上一步停」, 「刚才那个别做了」) or a stop followed by what to do instead (「停，按这个字体来」, 「算了，换个方法做」); a bare 「停」 still stops everything and is not one of them; a sentence that only has the word in it (「停止服务器然后重启」, 「不要删文件」, 「停下来先告诉我做到哪了」) is neither; for a member on another machine nothing changes (1.5.94: a group\'s turn on this machine is cut like a chat\'s)',
    got.step.every(Boolean) && got.whole.every((x) => x === 'true,false') && got.neither.every((x) => x === false)
    && agent.includes('const cut = stoppedOnCard && !this.approvals.pendingForTurn?.(busy.turnId)?.length && stopsStepWords(said) ? stoppedOnCard : null;')
    && agent.includes('const stoppedOnCard = busy && !busy.remote ? this.active.get(busy.turnId) : null;'),
    JSON.stringify(got));

  check('CARD93-4 a card does not say 「应该只是查看 · 风险高」: a guess that the command only looks is left out beside 风险高, the other labels are as they were',
    cards.includes("  if (level[0] === 'danger' && words === '应该只是查看') tag.textContent = level[1];")
    && cards.includes("const tag = el('span', `approval-risk ${level[0]}`, words ? `${words} · ${level[1]}` : level[1]);"));
}
