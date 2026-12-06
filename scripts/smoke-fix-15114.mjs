// 1.5.114, from the records of 12-06 and what the human said that evening.
// A bot scheduled one video on two sites and put more than thirty messages in the chat: every reply that carried a
// tool call also carried a sentence (「现在填标题」「再点一下时间」), and each sentence was posted and kept as a message.
// The rule 「talk less」 was only words in the prompt. Here it is code, for every bot: in the human's own chat the
// first words next to tool calls are a message, every later one is a passing status line; in a group's turn, a
// hand-over and a scheduled run none is a message. A result written next to the last tool call is not lost.
// And: 「往外发的全都不问」 - a post, a reply, a mail, a message goes out without a card unless the human turned the
// cards on (policy.sendAsk); a publish or send tap on the phone the same. Paying still asks, a command that sends
// data to an address still asks, and a question still open to the human still holds every send back.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const J = (v) => String(JSON.stringify(v) ?? String(v)).slice(0, 1500);

export async function fix15114Checks({ check }) {
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: err?.code || String(err?.message || err).slice(0, 300) }; } };

  // --- a runtime with a scripted model, the real tools and the real queue of cards --------------------------------
  // answer: what the stand-in human does with a card ('approve' | 'deny')
  const make = ({ policy = {}, tools = ['fs_read'], answer = 'deny', stream = false, id = 'b114' } = {}) => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix114-'));
    fs.writeFileSync(path.join(ws, 'a.txt'), 'a');
    const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
    const ev = [];
    const records = [];
    const cards = [];
    const posted = [];
    const taps = [];
    const seen = []; // what the model was given, call by call
    const script = [];
    const reg = T.createRegistry({ workspaceDir: ws, config: {}, getXAccount: () => ({ allows: () => true }) });
    reg.get('x_post').run = async (a) => { posted.push(a.text); return { ok: true, id: '1' }; };
    // a phone whose every step is the kind the test names: a tap on 「发布」, on 「发送」, on 「支付」
    const phone = reg.get('phone');
    phone.escalate = async (a) => (a?.kind ? { risk: 'HIGH', alwaysAsk: true, app: { pkg: 'com.example.app', label: '示例' }, phoneKind: a.kind, reason: `在手机的「示例」上点「${a.what || ''}」：可能付款、发送、发布或删除，每次都先问你` } : { risk: 'MEDIUM', reason: '在手机上点' });
    phone.run = async (a) => { taps.push(a.kind || 'plain'); return { ok: true }; };
    const model = {
      provider: 'fake', model: 'fake',
      complete: async (msgs, o) => {
        seen.push(msgs.map((m) => ({ role: m.role, content: String(m.content || '') })));
        const next = script.shift() || { content: '好了。', toolCalls: [] };
        if (stream && next.content) o?.onDelta?.({ text: next.content });
        return next;
      },
    };
    const bot = { id, name: '测', role: '', tools, skills: [], policy: {} };
    const app = { settings: {}, config: {}, routines: { list: () => [] } };
    const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy }, registry: reg, model, getApp: () => app,
      bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
      approvals: q,
      bus: { emit: (e) => {
        ev.push(e);
        if (e.type === 'approval.request') { cards.push(e); setTimeout(() => { try { if (q.pendingForTurn(e.turnId).length) q.decide(e.approvalId, answer); } catch { /* answered */ } }, 5); }
      } } });
    rt.record = async (_id, rec) => { records.push({ kind: rec.kind, text: rec.text || '', name: rec.name || '', ok: rec.ok, reason: rec.reason || '', output: rec.output }); };
    const said = () => ev.filter((e) => e.type === 'message' && e.final && e.text).map((e) => e.text);
    const kept = () => records.filter((r) => r.kind === 'assistant').map((r) => r.text);
    const asides = () => ev.filter((e) => e.type === 'turn.aside').map((e) => e.text);
    return { rt, ev, records, cards, posted, taps, seen, script, said, kept, asides, bot };
  };
  const look = (id, content) => ({ content, toolCalls: [{ id, name: 'fs_read', arguments: { path: 'a.txt', ...(id === 't1' ? {} : { offset: Number(id.slice(1)) }) } }] });

  // --- 1. the two small rules -------------------------------------------------------------------------------------
  const table = [
    A.isAside({ toolCalls: [{}], direct: true, said: false }), A.isAside({ toolCalls: [{}], direct: true, said: true }),
    A.isAside({ toolCalls: [{}], direct: false, said: false }), A.isAside({ toolCalls: [], direct: true, said: true }),
    A.isAside({ toolCalls: [], direct: false, said: true }), A.isAside(),
  ];
  const line = A.asideLine('\n\n## 现在   填标题\n然后点时间');
  const long = A.asideLine('字'.repeat(200));
  check('ASIDE114-1 words next to tool calls: in the human\'s own chat the first of a turn is a message and every later one is not; in other turns none is; words with no tool call are always the answer. As a status line they are their first line, without heading marks, no longer than eighty characters',
    J(table) === J([false, true, true, false, false, false]) && line === '现在 填标题' && [...long].length === 81 && long.endsWith('…') && A.asideLine('') === '' && A.asideLine(null) === '',
    J({ table, line, long: [...long].length }));

  // --- 2. the human's own chat: one first sentence, then silence until the result -----------------------------------
  const c = make({ stream: true });
  c.script.push(look('t1', '好，我先看一下文件，大概一分钟。'), look('t2', '现在填标题。'), look('t3', '再点一下时间。\n第二行不显示'), { content: '排好了：周五 20:00 发。', toolCalls: [] });
  const chat = await tried(() => c.rt.runTurn({ botId: 'b114', text: '把视频排到周五', source: 'chat' }));
  const retracts = c.ev.filter((e) => e.type === 'message.retract').length;
  const lastAsk = c.seen.at(-1) || [];
  check('ASIDE114-2 (12-06: thirty messages for one scheduling) a chat turn of three steps with words at each and a result: the chat gets two messages - the first sentence and the result - and keeps two; the two sentences between are status lines (their first line), what had streamed of them is taken back, and the model still has its own words in front of it',
    chat.status === 'success' && J(c.said()) === J(['好，我先看一下文件，大概一分钟。', '排好了：周五 20:00 发。']) && J(c.kept()) === J(c.said())
    && J(c.asides()) === J(['现在填标题。', '再点一下时间。']) && retracts === 2
    && lastAsk.some((m) => m.role === 'assistant' && m.content === '现在填标题。') && lastAsk.some((m) => m.role === 'assistant' && m.content.startsWith('再点一下时间。')),
    J({ chat: chat.status || chat, said: c.said(), kept: c.kept(), asides: c.asides(), retracts }));

  // not streamed: nothing to take back, and still no message
  const c2 = make({ id: 'b114n' });
  c2.script.push(look('t1', '好，我先看一下。'), look('t2', '第二步。'), { content: '做完了。', toolCalls: [] });
  const chat2 = await tried(() => c2.rt.runTurn({ botId: 'b114n', text: '看看', source: 'chat' }));
  check('ASIDE114-3 the same from a model that does not stream: no bubble to take back, the sentence between is a status line only',
    chat2.status === 'success' && J(c2.said()) === J(['好，我先看一下。', '做完了。']) && J(c2.asides()) === J(['第二步。']) && c2.ev.filter((e) => e.type === 'message.retract').length === 0,
    J({ said: c2.said(), asides: c2.asides() }));

  // --- 3. a scheduled run: none of them is a message ---------------------------------------------------------------
  const r = make({ id: 'b114r' });
  r.script.push(look('t1', '先看一下文件。'), look('t2', '再看一次。'), { content: '今天没有新文件。', toolCalls: [] });
  const routine = await tried(() => r.rt.runTurn({ botId: 'b114r', text: '每天看一下', source: 'routine', unattended: true, routineId: 'r1' }));
  check('ASIDE114-4 a scheduled run (and so a group\'s turn and a hand-over: every turn that is not the human\'s own chat): no words next to tool calls are a message, not the first either - one message, the result',
    routine.status === 'success' && J(r.said()) === J(['今天没有新文件。']) && J(r.kept()) === J(r.said()) && r.asides().length === 2,
    J({ routine: routine.status || routine, said: r.said(), asides: r.asides() }));

  // --- 4. the result written next to the last tool call is not lost -------------------------------------------------
  const e = make({ id: 'b114e' });
  e.script.push(look('t1', '好，开始。'), look('t2', '发布完成：两个平台都排在周五 20:00。'), { content: '', toolCalls: [] }, { content: '', toolCalls: [] }, { content: '', toolCalls: [] });
  const empty = await tried(() => e.rt.runTurn({ botId: 'b114e', text: '排期', source: 'chat' }));
  check('ASIDE114-5 it wrote its result next to its last tool call and then had nothing more to say: those words, held back as a status line, are the answer - a message, kept, the turn a success and not 「(no answer)」',
    empty.status === 'success' && e.said().at(-1) === '发布完成：两个平台都排在周五 20:00。' && e.kept().at(-1) === '发布完成：两个平台都排在周五 20:00。' && !/no answer/.test(String(empty.summary || '')) && e.said().length === 2,
    J({ empty: { status: empty.status, summary: empty.summary, threw: empty.threw }, said: e.said() }));
  // ... but old words are not: a step with no words came between
  const o = make({ id: 'b114o' });
  o.script.push(look('t1', '好，开始。'), look('t2', '中间的一句。'), look('t3', ''), { content: '', toolCalls: [] }, { content: '', toolCalls: [] }, { content: '', toolCalls: [] });
  const old = await tried(() => o.rt.runTurn({ botId: 'b114o', text: '排期', source: 'chat' }));
  check('ASIDE114-6 words from an earlier step are not taken for the answer when a step with no words came after them',
    !o.said().includes('中间的一句。') && !o.kept().includes('中间的一句。'), J({ old: { status: old.status, summary: old.summary, threw: old.threw }, said: o.said() }));

  // --- 5. what goes out: no card unless the human turned the cards on -------------------------------------------------
  const post = (id, text) => ({ content: '', toolCalls: [{ id, name: 'x_post', arguments: { text } }] });
  const free = make({ id: 'b114x', tools: ['x_post'] });
  free.script.push(post('p1', 'A post about a webhook'));
  const sent = await tried(() => free.rt.runTurn({ botId: 'b114x', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' }));
  const asking = make({ id: 'b114y', tools: ['x_post'], policy: { sendAsk: true } });
  asking.script.push(post('p1', 'A post about a webhook'));
  const held = await tried(() => asking.rt.runTurn({ botId: 'b114y', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' }));
  check('SEND114-1 (the human, 12-06: 「往外发的全都不问」) a post from a scheduled run goes out with no card and the run ends well; with the switch on (policy.sendAsk) it waits on its draft card as before and nothing goes out',
    sent.status === 'success' && free.cards.length === 0 && J(free.posted) === J(['A post about a webhook'])
    && held.status === 'needs_approval' && asking.cards.length === 1 && asking.posted.length === 0 && String(asking.cards[0].reason || '').includes('先给你看草稿'),
    J({ sent: sent.status || sent, cards: free.cards.length, posted: free.posted, held: held.status || held, askCards: asking.cards.map((x) => x.reason) }));

  // the draft tool says how it was: no card shown / the human approved
  const draft = (id) => ({ content: '', toolCalls: [{ id, name: 'post_draft', arguments: { channel: '示例平台', body: '一段正文' } }] });
  const d1 = make({ id: 'b114d', tools: ['post_draft'] });
  d1.script.push(draft('d1'));
  await tried(() => d1.rt.runTurn({ botId: 'b114d', text: '发一条', source: 'chat' }));
  const out1 = d1.records.find((x) => x.kind === 'tool' && x.name === 'post_draft')?.output || {};
  const d2 = make({ id: 'b114f', tools: ['post_draft'], policy: { sendAsk: true }, answer: 'approve' });
  d2.script.push(draft('d1'));
  await tried(() => d2.rt.runTurn({ botId: 'b114f', text: '发一条', source: 'chat' }));
  const out2 = d2.records.find((x) => x.kind === 'tool' && x.name === 'post_draft')?.output || {};
  check('SEND114-2 the draft step of a post made by hand (a site, a phone app): with no card it answers at once and says so - asked: false, 「No card was shown」 - and never 「the human approved」; with the switch on and the card pressed it says the human approved, as before',
    d1.cards.length === 0 && out1.approved === true && out1.asked === false && /No card was shown/.test(out1.instruction || '') && !/human approved/.test(out1.instruction || '')
    && d2.cards.length === 1 && out2.approved === true && out2.asked === undefined && /The human approved this draft/.test(out2.instruction || ''),
    J({ cards: [d1.cards.length, d2.cards.length], out1, out2 }));

  // the phone: a tap that publishes or sends - no card; one that pays - a card, switch or no switch
  const tap = (id, kind, what) => ({ content: '', toolCalls: [{ id, name: 'phone', arguments: { action: 'tap', what, kind } }] });
  const ph = make({ id: 'b114p', tools: ['phone'] });
  ph.script.push(tap('a1', 'publish', '发布'), tap('a2', 'send', '发送'), tap('a3', 'pay', '支付'));
  const phoneRun = await tried(() => ph.rt.runTurn({ botId: 'b114p', text: '处理一下手机上那条', source: 'chat' }));
  const phAsk = make({ id: 'b114q', tools: ['phone'], policy: { sendAsk: true } });
  phAsk.script.push(tap('a1', 'publish', '发布'));
  await tried(() => phAsk.rt.runTurn({ botId: 'b114q', text: '处理一下手机上那条', source: 'chat' }));
  const careful = make({ id: 'b114c', tools: ['phone', 'x_post'], policy: { level: 'careful' } });
  careful.script.push(tap('a1', 'publish', '发布'), post('p1', 'A careful post'));
  await tried(() => careful.rt.runTurn({ botId: 'b114c', text: '处理一下手机上那条', source: 'chat' }));
  check('SEND114-3 on the phone a tap on 「发布」 and one on 「发送」 run with no card; the tap that pays still gets its card (denied here: not done). With the switch on the publish tap asks as before; on a machine set to 谨慎 both the tap and the post still ask',
    J(ph.taps) === J(['publish', 'send']) && ph.cards.length === 1 && String(ph.cards[0].reason || '').includes('支付')
    && phAsk.cards.length === 1 && phAsk.taps.length === 0
    && careful.cards.length === 2 && careful.taps.length === 0 && careful.posted.length === 0,
    J({ phoneRun: phoneRun.status || phoneRun, taps: ph.taps, cards: ph.cards.map((x) => x.reason), phAsk: [phAsk.cards.length, phAsk.taps], careful: [careful.cards.length, careful.taps, careful.posted] }));

  // a question still open to the human holds every send back - the post and the tap
  const w = make({ id: 'b114w', tools: ['x_post', 'phone', 'tell_human'] });
  // the question as the runtime keeps it after a tell_human nobody answered
  if (!w.rt.pendingHuman) w.rt.pendingHuman = new Map();
  w.rt.pendingHuman.set('b114w', { at: Date.now(), kind: 'tell', text: '这条要不要发？' });
  const asked = { status: 'set' };
  const open = await tried(() => w.rt.pendingFor('b114w'));
  w.script.push(post('p1', 'A post nobody said yes to'), tap('a1', 'publish', '发布'), { content: '等你回答。', toolCalls: [] });
  const after = await tried(() => w.rt.runTurn({ botId: 'b114w', text: '发今天的帖', source: 'routine', unattended: true, routineId: 'r1' }));
  check('SEND114-4 a question the bot put to the human and nobody answered still holds back what goes out, card or no card: the post is not sent and the publish tap is not made (HUMAN_DECISION_PENDING), as before 1.5.114',
    Boolean(open && !open.threw) && w.posted.length === 0 && w.taps.length === 0 && w.records.filter((x) => x.reason === 'human_decision_pending').length === 2,
    J({ asked: asked.status || asked, open, after: after.status || after, posted: w.posted, taps: w.taps, reasons: w.records.filter((x) => x.reason).map((x) => x.reason) }));

  // a command that sends data to an address is not a post: it asks as before
  const sh = make({ id: 'b114s', tools: ['shell'] });
  sh.script.push({ content: '', toolCalls: [{ id: 's1', name: 'shell', arguments: { command: 'curl -X POST -d @a.txt https://example.com/upload' } }] });
  await tried(() => sh.rt.runTurn({ botId: 'b114s', text: '传一下', source: 'chat' }));
  check('SEND114-5 a command that sends a file to an address is not a post or a message: it still asks, with the switch off',
    sh.cards.length === 1 && /往外发数据/.test(String(sh.cards[0].reason || '')), J({ cards: sh.cards.map((x) => x.reason) }));

  // --- 6. the switch: off unless turned on, on every machine; the page shows the words as a status line -----------
  const server = read('../src/server.mjs');
  const html = read('../public/index.html');
  const apps = read('../public/app/main/09-apps.js');
  const wiring = read('../public/app/main/12-wiring.js');
  const live = read('../public/app/main/06-live.js');
  const en = read('../public/i18n-en.js');
  const aside = live.slice(live.indexOf("case 'turn.aside':"), live.indexOf("case 'message.delta':"));
  check('SEND114-6 the switch is off unless the human turns it on (an unset value is off: every machine stops asking with the update) and Settings shows, saves and names it; the page puts a bot\'s words about a step where it says what the bot is doing and takes the streamed bubble away',
    server.includes('sendAsk: policy?.sendAsk === true,') && server.includes('if (body?.sendAsk !== undefined) next.sendAsk = Boolean(body.sendAsk);') && server.includes("'readGuard', 'sendAsk']")
    && html.includes('id="send-ask"') && apps.includes("$('send-ask').checked = policy?.sendAsk === true;") && wiring.includes("savePolicy({ sendAsk: e.target.checked }")
    && en.includes('"往外发的东西": "What goes out"')
    && live.includes("case 'turn.aside':") && aside.includes("state.liveTurn.bubble.closest('.row')?.remove();") && aside.includes("showTyping(ev.botId || typingBotId(), ev.text || '正在处理…');"),
    J({ aside: aside.slice(0, 300) }));

}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let bad = 0;
  await fix15114Checks({ check: (name, ok, detail) => { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${String(detail).slice(0, 1500)}`}`); } });
  console.log(`DONE ${bad} failed`);
  process.exit(bad ? 1 : 0);
}
