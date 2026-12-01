// 1.5.89: one word for a bot in everything a person reads (「助手」), and work that could not be done is not
// shown as done. The second came from the collaboration eval with a real model (12-02): a member ended its turn
// with 「摸底没做成，卡在一个我改不了的开关上…」, the board said 完成 and started what depended on it.
// Called from smoke.mjs as a stage.
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function fix1589Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const agent = await readText('../src/agent.mjs');
  const tools = await readText('../src/tools.mjs');
  const feishu = await readText('../src/feishu.mjs');
  const index = await readText('../public/index.html');

  const could = ['摸底没做成，卡在一个我改不了的开关上：浏览器不让打开本机地址', '今天这篇没发出去，卡在浏览器的本机地址限制', '发不了：账号被限流', '没能打开后台，页面一直转圈。后面的都没做', 'I could not open the page.'];
  const did = ['丙站版写好了，存在 交付/丙站版.md', '【今日】D21 20:00 准点发出，已回填；App 分享短链仍未取到', '海报做好了，按参考图的风格', '按你说的，丙站今天先不发，稿子都留着。', '已经发出去了，但封面没能换成新的', '三个选题在 交付/选题.md。第二个没查到数据来源', ''];
  check('BOARD89-1 a closing line that opens by saying the work could not be done is told from a result: 「没做成」「没发出去」「发不了」「没能打开…」 at the start of the first sentence; a result that goes on to name one thing it did not get, a line that says it was done, and a line that says the human asked for it to wait are results',
    could.every((t) => A.saysCouldNot(t)) && did.every((t) => !A.saysCouldNot(t)), JSON.stringify({ could: could.map((t) => A.saysCouldNot(t)), did: did.map((t) => A.saysCouldNot(t)) }));

  check('BOARD89-2 work that ended in the ordinary way but could not be done shows on the board as 没做成, not 完成 - on a board the coordinator planned and on one made of hand-overs alike - so nothing that depends on it starts as if it were there; a member can also say so outright with the finish tool (done: false), which does not depend on its wording',
    agent.includes("task.status = res?.status === 'success' && !empty && !res.notDone && !res.couldNot ? 'done' : 'failed';")
    && agent.includes("&& (this.couldNotTurns?.has(turnId) || saysCouldNot(said))) { row.status = 'failed'; row.result = said.slice(0, 4000); }")
    && agent.includes("(this.couldNotTurns?.has(turnId) || saysCouldNot(summary)) ? { couldNot: true } : {}) };")
    && agent.includes("if (name === 'task_finish' && ok && result?.couldNot) {")
    && tools.includes("done: { type: 'boolean', description: 'false when the work could not be done; leave out (or true) when it was.' },")
    && tools.includes("...(args?.done === false ? { couldNot: true } : {}) };"), '');

  // --- one word ---------------------------------------------------------------------------------------
  const left = [];
  // The old word, written by its code points so that a rename run over this file cannot turn the search into its opposite.
  const OLD = '机器人';
  const KEEP = /im:message|@机器人|发给机器人的单聊|接收群聊中|飞书机器人|机器人列表|有哪些机器人|机器人发消息、工作通知/;
  const look = (rel, { code = false } = {}) => {
    const text = fsSync.readFileSync(path.join(REPO, rel), 'utf8');
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.includes(OLD) || KEEP.test(line)) return;
      if (code && /^\s*(\/\/|\*|\/\*|<!--)/.test(line)) return;
      left.push(`${rel}:${i + 1}`);
    });
  };
  look('public/index.html');
  for (const f of fsSync.readdirSync(path.join(REPO, 'public/app/main')).filter((x) => x.endsWith('.js'))) look(`public/app/main/${f}`, { code: true });
  for (const f of fsSync.readdirSync(path.join(REPO, 'src')).filter((x) => x.endsWith('.mjs'))) look(`src/${f}`, { code: true });
  look('mobile/android/app/src/main/res/values/strings.xml', { code: true });
  check('WORD89-3 one word for a bot in what a person reads: 「助手」 on every page, card, notice and message of the app, the server and the phone app (the older word stood beside it in 98 places, as if they were two things); it stays where it is another product\'s own term - Feishu\'s permission names and 「飞书机器人」, DingTalk\'s - and in comments',
    left.length === 0 && index.includes('单独的飞书机器人') && /读取用户发给机器人的单聊消息/.test(index), left.slice(0, 12).join(' '));

  check('WORD89-4 what people already type in Feishu to see who is there still works, with the new word beside it: 「机器人列表」「有哪些机器人」 and 「助手列表」「有哪些助手」',
    feishu.includes(String.raw`if (/^(助手列表|有哪些助手|机器人列表|有哪些机器人|\/bots)$/i.test(said)) {`), '');
}
