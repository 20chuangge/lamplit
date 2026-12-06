// 1.5.101, from two bots' records on 12-03.
// A scheduled post's draft waited on its card from 08:30; the 11:30 and 14:30 runs were told a question was open and
// made no card; at 15:12 the human typed 「发、」 instead of pressing the card - the card closed, its text was not
// given to the bot, which took another draft from a file and showed a second card. One post out of three, not the
// one meant. And the bot read the hour from `date` on a server in another timezone.
// And in a group: a member's draft waited on its card since the night before, the human answered 「发」 in the
// group - the coordinator passed it on with 「先做成预览卡片」, and the same post came up on a second card.
// The same evening a description was typed whole at the first try - and typed again: a list of tag suggestions was
// still open over the form, the click meant for 「Edit cover」 pressed a suggestion and changed the last tag. Then a
// time picker took 「20:00」 by the server's clock.
// Called from smoke.mjs as a stage; `--case browser` runs the real-browser part in a process of its own.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);

// A form whose controls sit several boxes deep, and a list of suggestions the page lays over whatever `lay(id, part)`
// names - over all of it (part 1) or over its left part. Escape puts the list away.
const PAGE = `<!doctype html><title>t15101</title>
<style>body{margin:0;font:16px sans-serif}.sec{padding:20px}#list{display:none;position:absolute;background:#fff;border:1px solid #333;z-index:9}</style>
<div id="app"><div class="form">
<div class="sec"><div class="row"><div class="cell"><div class="inner"><button id="cover" style="width:160px;height:40px">Edit cover</button></div></div></div></div>
<div class="sec"><div class="row"><div class="cell"><div class="inner"><button id="wide" style="width:400px;height:60px">Wide button</button></div></div></div></div>
<div class="sec"><label id="sw" style="position:relative;display:inline-block;width:60px;height:30px"><input id="swin" type="checkbox" style="width:60px;height:30px;margin:0;opacity:0"><span style="position:absolute;inset:0;background:#ccc;border-radius:15px"></span></label></div>
</div></div>
<div id="list" role="listbox"><div class="opt" style="width:100%;height:100%">#tag suggestion 12K posts</div></div>
<script>
window.pressed = [];
const list = document.getElementById('list');
document.getElementById('cover').addEventListener('click', () => window.pressed.push('cover'));
document.getElementById('wide').addEventListener('click', () => window.pressed.push('wide'));
document.getElementById('swin').addEventListener('change', (e) => window.pressed.push('switch:' + e.target.checked));
list.addEventListener('click', () => window.pressed.push('tag'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') list.style.display = 'none'; });
window.lay = (id, part) => {
  const r = document.getElementById(id).getBoundingClientRect();
  list.style.display = 'block';
  list.style.left = (r.left + scrollX) + 'px';
  list.style.top = (r.top + scrollY) + 'px';
  list.style.width = Math.round(r.width * part) + 'px';
  list.style.height = r.height + 'px';
  return 'laid';
};
</script>`;

async function browserCase() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: process.env.ASSIST_DATA_DIR, botId: 't101', bot: { id: 't101' } };
  const call = async (name, a = {}) => { try { return await reg.get(name).run(a, ctx); } catch (err) { return { ok: false, error: { code: err.code, message: err.message } }; } };
  const pressed = async () => (await call('browser_eval', { expression: 'JSON.stringify(window.pressed)' })).value;
  const out = {};
  try {
    out.opened = (await call('browser_open', { url })).ok === true;
    await call('browser_eval', { expression: "window.lay('cover', 1)" });
    const under = await call('browser_click', { selector: '#cover' });
    out.under = { ok: under.ok, code: under.error?.code || '', message: String(under.error?.message || '').slice(0, 400), pressed: await pressed() };
    await call('browser_press', { keys: 'Escape' });
    const free = await call('browser_click', { selector: '#cover' });
    out.free = { ok: free.ok, name: free.clicked?.name || '', pressed: await pressed() };
    await call('browser_eval', { expression: "window.lay('wide', 0.6)" });
    const half = await call('browser_click', { selector: '#wide' });
    out.half = { ok: half.ok, code: half.error?.code || '', pressed: await pressed() };
    await call('browser_press', { keys: 'Escape' });
    const sw = await call('browser_click', { selector: '#swin' });
    out.sw = { ok: sw.ok, code: sw.error?.code || '', pressed: await pressed() };
    await call('browser_eval', { expression: "window.lay('cover', 1)" });
    const through = await call('browser_click', { selector: '#cover', anyway: true });
    out.through = { ok: through.ok, pressed: await pressed() };
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await cond(); } catch { v = false; }
    if (v || Date.now() > end) return v;
    await sleep(20);
  }
}

// A small real group: the runtime's own loop, a scripted model, the real tools and the real queue of cards.
async function groupRig({ script }) {
  const { AgentRuntime } = await import('../src/agent.mjs');
  const { ApprovalQueue } = await import('../src/approvals.mjs');
  const toolsMod = await import('../src/tools.mjs');
  const groupsMod = await import('../src/groups.mjs');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix101g-'));
  const bots = new Map([
    ['g101lead', { id: 'g101lead', name: '主理人', role: '协调', persona: 'WHO:lead', tools: ['fs_list', 'bot_message'], skills: [], policy: {} }],
    ['g101pub', { id: 'g101pub', name: '发布', role: '发布', persona: 'WHO:pub', tools: ['fs_list'], skills: [], policy: {} }],
    ['g101copy', { id: 'g101copy', name: '文案', role: '文案', persona: 'WHO:copy', tools: ['fs_list'], skills: [], policy: {} }],
  ]);
  const group = { id: `g101g_${Math.random().toString(36).slice(2, 8)}`, name: 'g101 内容组', coordinatorId: 'g101lead', members: [...bots.values()].map(({ id, name, role, tools }) => ({ id, name, role, tools })) };
  const ev = [];
  const calls = [];
  const model = {
    provider: 'fake', model: 'fake',
    complete: async (messages) => {
      const sys = String(messages[0]?.content || '');
      const who = /WHO:(\w+)/.exec(sys)?.[1] || '?';
      const last = String(messages[messages.length - 1]?.content || '');
      const all = messages.map((m) => String(m.content || '')).join('\n');
      calls.push({ who, last, all });
      return script({ who, last, all, messages });
    },
  };
  // A card nobody answers is turned down after a moment: a test that shows one more card ends, and fails.
  const q = new ApprovalQueue({ timeoutMs: 400 });
  let rtRef = null;
  const rt = new AgentRuntime({
    config: { workspaceDir: ws, policy: { sendAsk: true } }, registry: toolsMod.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => rtRef }), model,
    bots: { getBot: async (id) => bots.get(id) || [...bots.values()].find((b) => b.name === id) || null, listBots: async () => [...bots.values()] },
    groups: groupsMod, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
    approvals: q, bus: { emit: (e) => ev.push(e) },
  });
  rtRef = rt;
  rt.record = async () => {};
  rt.gatherMs = 0;
  rt.ackMs = 100;
  rt.taskDelayMs = 50;
  rt.groupForRun = async (id) => (id === group.id ? { group } : null);
  rt.groups = { ...groupsMod, listGroups: async () => [{ id: group.id, name: group.name, coordinatorId: group.coordinatorId, members: group.members.map((m) => m.id) }] };
  return { rt, q, ev, calls, group, done: () => fs.rmSync(ws, { recursive: true, force: true }) };
}

export async function fix15101Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1200);
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const S = await import('../src/server.mjs');
  const server = await readText('../src/server.mjs');
  const agent = await readText('../src/agent.mjs');

  // --- 1. the go, as a hand types it ---------------------------------------------------------------------------
  const yes = ['发', '发、', '发，', '发 ', '发送', '发送吧', '好，发。', '发吧.'];
  const no = ['发给我看看', '先别发', '发？', '发、然后把封面换了', '发送失败了', '好的'];
  check('GO101-1 「发、」 - the word with a slip of the finger behind it - is the go, and so is 「发送」; a question, 「先别发」, a longer sentence and a bare 「好的」 are not',
    yes.every((t) => A.GO_WORDS.test(t.trim())) && !no.some((t) => A.GO_WORDS.test(t.trim())), J({ missed: yes.filter((t) => !A.GO_WORDS.test(t.trim())), wrong: no.filter((t) => A.GO_WORDS.test(t.trim())) }));

  // --- 2. drafts of scheduled runs on their cards -----------------------------------------------------------------
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix101-'));
  const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
  const cards = [];
  const posted = [];
  const records = [];
  const asked = [];
  const reg = T.createRegistry({ workspaceDir: ws, config: {}, getXAccount: () => ({ allows: () => true }) });
  reg.get('x_post').run = async (a) => { posted.push(a.text); return { ok: true, id: '1' }; };
  const post = (id, text) => ({ content: '', toolCalls: [{ id, name: 'x_post', arguments: { text } }] });
  const script = [];
  const model = { provider: 'fake', model: 'fake', complete: async (msgs) => { asked.push(String(msgs.at(-1)?.content || '')); return script.shift() || { content: '好了。', toolCalls: [] }; } };
  const bot = { id: 'd101', name: '测', role: '', tools: ['x_post'], skills: [], policy: {} };
  const app = { settings: {}, config: {}, routines: { list: () => [{ timezone: 'Asia/Shanghai' }, { timezone: 'Asia/Shanghai' }, { timezone: 'UTC' }, { timezone: 'America/Chicago' }] } };
  const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { sendAsk: true } }, registry: reg, model, getApp: () => app,
    bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
    approvals: q, bus: { emit: (e) => { if (e.type === 'approval.request') { cards.push(e); setTimeout(() => { try { if (q.pendingForTurn(e.turnId).length) q.decide(e.approvalId, 'deny'); } catch { /* answered */ } }, 5); } } } });
  rt.record = async (_id, rec) => { records.push({ kind: rec.kind, text: rec.text || '', name: rec.name || '', ok: rec.ok, reason: rec.reason || '' }); };

  script.push(post('p1', 'Morning post about a webhook'));
  const run1 = await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
  const openAfter1 = rt.pendingFor('d101');
  script.push(post('p2', 'Noon post about a free scan'));
  const run2 = await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
  const waiting2 = rt.parkedDrafts('d101');
  const told2 = asked[1] || '';
  check('DRAFT101-2 a draft a scheduled run left on its card is not a question the next run waits on: the next run is told what waits (when, where, its first words), told to do its own work and not to repeat or send that one - and its own draft gets its own card (12-03: one card not pressed at 08:30, no card at 11:30 and 14:30, one post all day)',
    run1.status === 'needs_approval' && openAfter1?.draftCard === true && openAfter1.kind === 'approval' && run2.status === 'needs_approval' && waiting2.length === 2 && posted.length === 0
    && waiting2[0].args.body === 'Morning post about a webhook' && waiting2[1].args.body === 'Noon post about a free scan'
    && told2.includes('还没点') && told2.includes('Morning post about a webhook') && told2.includes('不要因为前面的没点就跳过这一轮') && !told2.includes('这个决定只能由用户来做')
    && !records.some((r) => r.reason === 'human_decision_pending')
    && agent.includes('const openQuestion = openAny && !openAny.draftCard ? openAny : null;') && agent.includes("const draftOnCard = status === 'needs_approval' && pausedPost && !waitingFor && !live.waitingFor;"),
    J({ run1: run1.status, openAfter1, run2: run2.status, waiting: waiting2.map((w) => w.args.body), told2: told2.slice(-400), refused: records.filter((r) => r.reason) }));

  // the very same post again while it waits on its card: not a second card
  script.push(post('p2b', 'Noon post about a free scan'));
  const cardsSame = cards.length;
  const again = await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
  check('DRAFT101-2b the very same post, written again by a later run while it still waits on its card, is not put on a second card - the run is told it waits there',
    cards.length === cardsSame && rt.parkedDrafts('d101').length === 2 && records.some((r) => r.reason === 'same_post_waiting') && again.status === 'success' && posted.length === 0,
    J({ cards: [cardsSame, cards.length], again: again.status, reasons: records.filter((r) => r.reason).map((r) => r.reason) }));

  // several wait and the message is only 「发」: one line, no model call, nothing closes
  const callsBefore = asked.length;
  const recBefore = records.length;
  const door3 = await rt.humanSaid({ botId: 'd101', text: '发' });
  const one = await rt.sayOnce({ botId: 'd101', turnId: 't-say', said: '发', answer: door3.line || '' });
  const line = records.slice(recBefore);
  check('DRAFT101-3 two such cards wait and the human types only 「发」: which one is not said - the cards stay, no model is asked, and one line says to press the card to send (the message route asks this before it closes anything)',
    one.text.includes('有 2 份') && one.text.includes('点要发的那张卡片上的发送按钮') && asked.length === callsBefore && rt.parkedDrafts('d101').length === 2
    && line.length === 2 && line[0].kind === 'user' && line[0].text === '发' && line[1].kind === 'assistant' && line[1].text === one.text
    && door3.line === A.parkedPickLine(waiting2.length) && !door3.closedDrafts
    // 1.5.102: the route asks the one door, which says this before it closes anything
    && server.includes('const heard = !h ? await state.runtime.humanSaid({ botId: bot.id, text }) : null;') && server.includes('await state.runtime.sayOnce({ botId: bot.id, turnId, said: text, answer: heard.line });')
    && agent.indexOf('if (own.length > 1 && w.go) return { ...out, line: parkedPickLine(own.length) };') < agent.indexOf('for (const card of this.approvals.cancelOrphans?.(botId) || []) {')
    && server.indexOf('const busyNow = !h && state.runtime.busyTurn?.(bot.id, { any: true });') < server.indexOf('const heard = !h ? await state.runtime.humanSaid({ botId: bot.id, text }) : null;'),
    J({ one, line, calls: [callsBefore, asked.length] }));

  // one waits and the human types 「发、」: the press on its send button
  const noon = q.pendingRecords().find((r) => JSON.parse(r.args).text.startsWith('Noon'));
  q.decide(noon.id, 'dismiss', '', 'human');
  const heard4 = await rt.humanSaid({ botId: 'd101', text: '发、' });
  const closed = heard4.closedDrafts || [];
  const cardsBefore = cards.length;
  script.push(post('p3', 'Morning post about a webhook'), { content: '发好了。', toolCalls: [] });
  const go = await rt.runTurn({ botId: 'd101', text: '发、', source: 'chat', heard: heard4 });
  const goAsked = asked.find((t) => t.startsWith('发、')) || '';
  check('DRAFT101-4 one such card waits and the human types 「发、」 in the chat instead of pressing it: the card closes, the turn is given the card\'s own text with 「照下面的原文发…一字不改，不用再给他看，也不要换成别的草稿」, and that text goes out with no second card (12-03: the card\'s text was lost, another draft was shown on a second card, the morning post never went out)',
    closed.length === 1 && closed[0].status === 'dismissed' && heard4.words.go && goAsked.includes('答的是你的定时任务留下的那张草稿卡片')
    && go.status === 'success' && posted.join('|') === 'Morning post about a webhook' && cards.length === cardsBefore && goAsked.includes('一字不改，不用再给他看，也不要换成别的草稿') && goAsked.includes('Morning post about a webhook')
    && agent.includes("if (card.status === 'dismissed' && card.draft?.kind === 'post') closedDrafts.push(card);")
    && agent.includes('const given = door.closedDrafts?.length ? this.parkedAnswer(bot.id, door.closedDrafts, parts || [door.words.text]) : {};') && server.includes('...(heard ? { heard } : {}),'),
    J({ closed: closed.map((c) => c.status), go: go.status, posted, cards: [cardsBefore, cards.length], goAsked: goAsked.slice(0, 300) }));

  // other words: the turn reads what the card held; a changed text is shown as ever
  script.push(post('p4', 'Evening post, in Chinese'));
  await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
  const closed2 = q.cancelOrphans('d101');
  const other = rt.parkedAnswer('d101', closed2, ['改成英文的']);
  const twoParts = rt.parkedAnswer('d101', closed2, ['发', '等等，先改一下']);
  const cardsBefore2 = cards.length;
  script.push(post('p5', 'Evening post, in English'), { content: '没发。', toolCalls: [] });
  const changed = await rt.runTurn({ botId: 'd101', text: '改成英文的', source: 'chat', ...other });
  check('DRAFT101-5 other words while such a card waits (「改成英文的」), or 「发」 followed by more: no go - the turn reads what the card held (its text, when it was written, that the card is closed), and a text that is not the card\'s is shown on a card as ever',
    closed2.length === 1 && !other.humanGo && other.hiddenNote.includes('Evening post, in Chinese') && other.hiddenNote.includes('卡片现在收起了') && other.hiddenNote.includes('照常先给他看')
    && !twoParts.humanGo && twoParts.hiddenNote.includes('Evening post, in Chinese')
    && cards.length === cardsBefore2 + 1 && posted.length === 1 && changed.status === 'success' && Object.keys(rt.parkedAnswer('d101', [], ['发'])).length === 0,
    J({ other, twoParts: Boolean(twoParts.humanGo), cards: [cardsBefore2, cards.length], posted, changed: changed.status }));

  // 「发」 from Feishu: the channel's note comes behind the words - read from the words alone, like in the app
  {
    script.length = 0;
    script.push(post('p6', 'Night post about a cron job'));
    await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
    const waitedF = rt.parkedDrafts('d101').length;
    const given = await rt.humanSaid({ botId: 'd101', text: '发' });
    const cardsF = cards.length;
    const postedF = posted.length;
    script.push(post('p7', 'Night post about a cron job'), { content: '发好了。', toolCalls: [] });
    const viaFeishu = await rt.runTurn({ botId: 'd101', text: '发\n\n（这条消息来自飞书，用户在手机上；回复会发回飞书。）', source: 'feishu', heard: given });
    const cardsAfterF = cards.length;
    script.push(post('p8', 'Late post one'));
    await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
    script.push(post('p9', 'Late post two'));
    await rt.runTurn({ botId: 'd101', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' });
    const two = await rt.humanSaid({ botId: 'd101', text: '发' });
    const stillTwo = rt.parkedDrafts('d101').length;
    const plainDoor = await rt.humanSaid({ botId: 'd101', text: '今天发了几条？' });
    const plain = rt.parkedAnswer('d101', plainDoor.closedDrafts || [], ['今天发了几条？']);
    const feishu = await readText('../src/feishu.mjs');
    check('FEISHU101-14 「发」 typed in Feishu is the same 「发」 (the channel puts its own note behind the words, so it was never read as one): one draft waits - its card closes and its text goes out as it stood with no second card; two wait - one line, nothing starts, the cards stay; other words close the cards and the turn reads what they held',
      waitedF === 1 && given.words.go && given.closedDrafts?.length === 1 && viaFeishu.status === 'success'
      && posted.length === postedF + 1 && posted.at(-1) === 'Night post about a cron job' && cardsAfterF === cardsF
      && two.line === A.parkedPickLine(2) && stillTwo === 2 && !plain.humanGo && String(plain.hiddenNote || '').includes('Late post one') && rt.parkedDrafts('d101').length === 0
      && feishu.includes("const heard = (await o.runtime.humanSaid?.({ botId: id, text: full })?.catch?.(() => null)) || null;")
      && feishu.includes("o.runtime.runTurn({ botId: id, ...(heard ? { heard } : {}), text: "),
      J({ waitedF, given: { go: given.words.go, closed: given.closedDrafts?.length }, viaFeishu: viaFeishu.status, posted: posted.slice(-2), cards: [cardsF, cardsAfterF], two, stillTwo, plain: Object.keys(plain) }));
  }

  // --- 2a. an answer of the model that never came is asked for again ---------------------------------------------
  {
    const mk = (complete) => {
      const r2 = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { sendAsk: true } }, registry: reg, model: { provider: 'fake', model: 'fake', complete }, getApp: () => app,
        bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit() {} } });
      r2.record = async () => {};
      r2.modelAgainMs = [5, 5];
      return r2;
    };
    const hung = (r2) => { r2.modelHungMs = 0; return r2; }; // every failed request counts as one that hung
    const TIMED_OUT = 'model request failed: The operation was aborted due to timeout';
    const n = { once: 0, never: 0, key: 0, shown: 0 };
    const once = await hung(mk(async () => { n.once += 1; if (n.once === 1) throw new Error(TIMED_OUT); return { content: '好了。', toolCalls: [] }; })).runTurn({ botId: 'd101', text: '你好', source: 'chat' });
    const never = await hung(mk(async () => { n.never += 1; throw new Error(TIMED_OUT); })).runTurn({ botId: 'd101', text: '你好', source: 'chat' });
    const key = await hung(mk(async () => { n.key += 1; throw new Error('model HTTP 401: bad key'); })).runTurn({ botId: 'd101', text: '你好', source: 'chat' });
    const shown = await hung(mk(async (_m, o) => { n.shown += 1; o.onDelta?.({ text: '写到一半' }); throw new Error(TIMED_OUT); })).runTurn({ botId: 'd101', text: '你好', source: 'chat' });
    // not reached at all, at the first step, at once: said at once; the same failure once a step was done: asked again
    n.dead = 0; n.mid = 0;
    const dead = await mk(async () => { n.dead += 1; throw new Error('model request failed: fetch failed'); }).runTurn({ botId: 'd101', text: '你好', source: 'chat' });
    const mid = await mk(async () => {
      n.mid += 1;
      if (n.mid === 1) return { content: '', toolCalls: [{ id: 'm1', name: 'fs_list', arguments: { path: '.' } }] };
      if (n.mid === 2) throw new Error('model request failed: fetch failed');
      return { content: '好了。', toolCalls: [] };
    }).runTurn({ botId: 'd101', text: '看一下文件', source: 'chat' });
    check('MODEL101-15 one request to the model that hung to its time limit, or failed while work was under way, does not end the work: it is asked again - the turn goes on; three in a row and the turn stops with the plain words as before; a wrong key is not asked twice, neither is an answer already partly on the screen, and a provider that cannot be reached at all at the first step is said at once (12-03 20:02: a post 55 steps in ended on one request without an answer)',
      once.status === 'success' && n.once === 2 && never.status === 'failed' && n.never === 3 && never.summary.includes('连不上服务商')
      && key.status === 'failed' && n.key === 1 && shown.status === 'failed' && n.shown === 1
      && dead.status === 'failed' && n.dead === 1 && mid.status === 'success' && n.mid === 3 && agent.includes('const MODEL_HUNG_MS = 20000;')
      && agent.includes('const MODEL_AGAIN_MS = [3000, 15000];') && agent.includes("const MODEL_AGAIN_CODES = new Set(['UNREACHABLE', 'PROVIDER_DOWN', 'RATE_LIMIT']);"),
      J({ once: once.status, never: [never.status, never.summary], key: key.status, shown: shown.status, dead: dead.status, mid: mid.status, n }));
  }

  // --- 2b. 「发」 said in the group while a member's draft waits on its card -----------------------------------------
  const say = (content) => ({ content, toolCalls: [] });
  const use = (name, args) => ({ content: '', toolCalls: [{ id: `c_${Math.random().toString(36).slice(2, 8)}`, name, arguments: args }] });
  const NOTE = { channel: '知乎', title: '周末读书笔记', body: '这周读完了一本讲时间的书。' };
  {
    let drafted = '';
    let scheduled = true;
    const r = await groupRig({ script: ({ who, last, messages }) => {
      const tool = messages.filter((m) => m.role === 'tool');
      if (who === 'pub' && scheduled) return tool.length ? say('草稿放在卡片上了。') : use('post_draft', NOTE);
      if (who === 'pub') { if (!tool.length) return use('post_draft', NOTE); drafted = String(tool[tool.length - 1].content || ''); return say('发出去了。'); }
      if (who === 'lead' && /任务板做完了/.test(last)) return say('发好了。');
      if (who === 'lead') return use('group_plan', { tasks: [{ title: '发这一篇', owner: '发布', brief: '按既定流程发' }] });
      return say('好。');
    } });
    const first = await r.rt.runTurn({ botId: 'g101pub', text: '定时发知乎', source: 'routine', unattended: true, routineId: 'r9' });
    const waitedBefore = r.rt.parkedDrafts('g101pub');
    const openBefore = r.rt.pendingFor('g101pub');
    scheduled = false;
    await r.rt.routeGroupMessage({ group: r.group, text: '发', turnId: 'turn_101_go', fromHuman: true });
    const ended = await until(() => r.rt.plans?.get(r.group.id)?.status === 'done', 8000);
    const all = [...r.q.records.values()];
    const leadSaw = r.calls.find((c) => c.who === 'lead' && c.last.includes('留在卡片上的那份草稿'))?.last || '';
    const pubSaw = r.calls.find((c) => c.who === 'pub' && c.all.includes('答的是你留在卡片上的那份草稿'))?.all || '';
    check('GROUP101-10 a member\'s draft waits on its card and the human answers 「发」 in the group: that is the press on the card - it closes (「你回了「发」」), the coordinator is told whose draft it answered and not to have it shown again, the member is given the card\'s own text to send as it stands, and its post_draft of that text shows no second card (12-03: the hand-off said 「先做成预览卡片」 and the same post came up on a second card)',
      first.status === 'needs_approval' && waitedBefore.length === 1 && openBefore?.draftCard === true && Boolean(ended)
      && all.length === 1 && all[0].status === 'dismissed' && all[0].note === '你回了「发」' && r.rt.parkedDrafts('g101pub').length === 0 && r.rt.pendingFor('g101pub') === null
      && leadSaw.includes('答的是「发布」留在卡片上的那份草稿（发到「知乎」，《周末读书笔记》）') && leadSaw.includes('不要让它再做预览、再出草稿卡片')
      && pubSaw.includes('一字不改，不用再给他看（不要再做预览、不要再出草稿卡片）') && pubSaw.includes('这周读完了一本讲时间的书。')
      && /"approved":true/.test(drafted) && !/ALREADY_ON_A_CARD/.test(drafted)
      && r.ev.some((e) => e.type === 'approval.decided' && e.approvalId === all[0].id && e.status === 'dismissed')
      && agent.includes('if (fromHuman && !wasHeld) await this.humanSaid({ group, text });') && agent.includes('this.goAnswersDraft(w.text, local, [group.coordinatorId]);'),
      J({ first: first.status, waited: waitedBefore.length, ended: Boolean(ended), cards: all.map((c) => [c.status, c.note]), leadSaw: leadSaw.slice(-260), pubSaw: pubSaw.slice(-200), drafted: drafted.slice(0, 200) }));
    check('GROUP101-11 a scheduled run that stops on a post\'s draft says so in words where its work is watched - no tool name, and that a 「发」 is enough',
      first.summary === A.PARKED_DRAFT_LINE && !/post_draft|高风险/.test(first.summary) && first.summary.includes('回一句「发」也行'), J({ summary: first.summary }));
    r.done();
  }
  {
    // two drafts wait: which one is not said - nothing closes, the coordinator is told to have them pick
    let n = 0;
    const r = await groupRig({ script: ({ who, messages }) => {
      if (who === 'pub') return messages.some((m) => m.role === 'tool') ? say('草稿放在卡片上了。') : use('post_draft', { ...NOTE, title: `第 ${n += 1} 篇` });
      return say('请点要发的那张卡片。');
    } });
    await r.rt.runTurn({ botId: 'g101pub', text: '定时发知乎', source: 'routine', unattended: true, routineId: 'r9' });
    await r.rt.runTurn({ botId: 'g101pub', text: '定时发知乎', source: 'routine', unattended: true, routineId: 'r9' });
    await r.rt.routeGroupMessage({ group: r.group, text: '发', turnId: 'turn_101_two', fromHuman: true });
    const leadSaw = await until(() => r.calls.find((c) => c.who === 'lead')?.last, 5000) || '';
    await until(() => !r.rt.isWorking('g101lead'), 5000);
    check('GROUP101-12 two drafts wait on cards and the human answers 「发」 in the group: nothing closes and nothing counts as passed - the coordinator is told that it is not said which, not to pick for them, and to ask for the press on the card that is meant',
      r.rt.parkedDrafts('g101pub').length === 2 && leadSaw.includes('有 2 份草稿在卡片上等他（「发布」写的）') && leadSaw.includes('不要替他挑') && ![...(r.rt.postDecisions?.values() || [])].some((d) => d.decision === 'approved'),
      J({ waiting: r.rt.parkedDrafts('g101pub').length, leadSaw: leadSaw.slice(-240) }));
    r.done();
  }
  {
    // said to the coordinator in its own chat (not in the group): the same press, for the one draft a group mate left
    const r = await groupRig({ script: ({ who, messages }) => {
      if (who === 'pub') return messages.some((m) => m.role === 'tool') ? say('草稿放在卡片上了。') : use('post_draft', NOTE);
      return say('好，交给发布。');
    } });
    await r.rt.runTurn({ botId: 'g101pub', text: '定时发知乎', source: 'routine', unattended: true, routineId: 'r9' });
    await r.rt.runTurn({ botId: 'g101lead', text: '发', source: 'chat' });
    const leadSaw = r.calls.find((c) => c.who === 'lead')?.last || '';
    const kept = r.rt.takeGoDraft('g101pub');
    const other = r.rt.goAnswersDraft('先别发', ['g101pub'], ['g101lead']);
    check('GROUP101-13 「发」 said to the coordinator in its own chat is the same press for the one draft a group mate left on a card: the card closes, the coordinator is told whose it was, and the mate is told with its next piece of work from the group; other words answer no card',
      r.rt.parkedDrafts('g101pub').length === 0 && [...r.q.records.values()][0]?.status === 'dismissed'
      && leadSaw.includes('答的是「发布」留在卡片上的那份草稿') && kept?.owner === 'g101pub' && kept.args.body === NOTE.body && other === null
      && agent.includes("const door = heard || await this.humanSaid({ botId: bot.id, text, cards: humanGo ? false : 'mates' });") && agent.includes('const answered = this.goAnswersDraft(w.text, mates, [botId]);'),
      J({ waiting: r.rt.parkedDrafts('g101pub').length, leadSaw: leadSaw.slice(-200), kept: Boolean(kept), other }));
    r.done();
  }

  // --- 3. the time of day ----------------------------------------------------------------------------------------
  const at = new Date('2026-12-03T07:12:00Z');
  const hereZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const hourIn = (zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', day: '2-digit', hour12: false }).format(at);
  const far = hourIn('Pacific/Kiritimati') !== hourIn(hereZone) ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
  const shanghai = A.nowNote('Asia/Shanghai', at);
  const farNote = A.nowNote(far, at);
  const hereNote = A.nowNote(hereZone, at);
  const none = A.nowNote('', at);
  const chatAsked = asked.find((t) => t.startsWith('改成英文的')) || '';
  const routineAsked = asked[0] || '';
  const withSet = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { sendAsk: true } }, registry: reg, model, getApp: () => ({ settings: { timezone: 'Europe/Paris' }, config: {}, routines: app.routines }),
    bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit() {} } });
  const slot = S.routineSlotNote({ name: 'X 发帖', timezone: far }, at);
  check('TIME101-6 every message that is not a scheduled run carries the time of day in the human\'s timezone - 「现在是 12/03周四 15:12（Asia/Shanghai）」 - and says not to go by the machine\'s date command (12-03: 15:12 was read as 07:12, 「已发 07:17」 went into the notes); a scheduled run keeps its own line. Where the machine\'s clock shows another hour, both say so and that a page\'s time fields go by the machine\'s (12-03: 「定时 20:00」 was set as the server\'s 20:00). With no timezone set, the one the scheduled tasks run in is the human\'s',
    shanghai.includes('现在是 12/03周四 15:12（Asia/Shanghai）') && shanghai.includes('不要用机器上的 date 命令')
    && farNote.includes('另一个钟') && farNote.includes('填之前先换算') && !hereNote.includes('另一个钟') && none.includes('按这台机器的时钟') && !none.includes('另一个钟')
    && slot.includes('另一个钟') && slot.includes('不要用机器上的 date 命令')
    && chatAsked.includes('（现在是 ') && chatAsked.includes('（Asia/Shanghai）') && !routineAsked.includes('（现在是 ')
    && rt.appTimeZone() === 'Asia/Shanghai' && withSet.appTimeZone() === 'Europe/Paris'
    && !A.todayLine('Asia/Shanghai', at).includes('look it up') && A.todayLine('Asia/Shanghai', at).includes('The time of day comes with each message'),
    J({ shanghai, farNote: farNote.slice(0, 200), hereNote, none, chatAsked: chatAsked.slice(0, 200), routineAsked: routineAsked.slice(0, 120), tz: [rt.appTimeZone(), withSet.appTimeZone()] }));

  // --- 4. a click and what lies on top (a real browser) -----------------------------------------------------------
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix101b-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 300000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-800) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  if (b.skipped) skip('CLICK101-7..8 (browser)', b.skipped);
  else {
    check('CLICK101-7 a list of suggestions lies over a button: the click meant for the button is not made - nothing on the page is pressed - and the answer names what lies on top and says to close it first (12-03: the click for 「Edit cover」 pressed a tag suggestion, the last tag of a finished description changed, and the text was typed again); once the list is put away the same click presses the button',
      b.opened && b.under?.ok === false && b.under.code === 'COVERED' && b.under.pressed === '[]' && b.under.message.includes('#tag suggestion') && b.under.message.includes('Escape')
      && b.free?.ok === true && b.free.pressed === '["cover"]', J({ under: b.under, free: b.free }));
    check('CLICK101-8 a button the list covers only in part is pressed at a point that is free; a drawn switch over its own input is one control and is pressed as ever; and anyway: true presses what lies on top when that is what is meant',
      b.half?.ok === true && b.half.pressed === '["cover","wide"]' && b.sw?.ok === true && b.sw.pressed === '["cover","wide","switch:true"]'
      && b.through?.ok === true && b.through.pressed === '["cover","wide","switch:true","tag"]', J({ half: b.half, sw: b.sw, through: b.through }));
  }
  const tools = await readText('../src/tools.mjs');
  check('CLICK101-9 the click tool says what anyway is for, and only a press is held back - resting the mouse on something (hover) is not',
    tools.includes("anyway: { type: 'boolean', description: 'true only after a click answered COVERED and you do mean to press what lies on top of the element.' },")
    && (await readText('../src/browser.mjs')).includes("if (over && !args?.hover && args?.anyway !== true) {"));
}

if (process.argv[2] === '--case') {
  const out = await browserCase().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 800) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
