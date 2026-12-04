// 1.5.104, from three machines' records of 12-03 and 12-04.
// A nightly run worked a site for sixteen minutes, sent a reply there, and ended with nothing from the model: kept as a
// success, 「(no answer)」, not a word to the human. A turn that used up its half hour said so in English in a Chinese
// chat. A draft card was answered, the post went out, and 「已暂停 · 等你批准」 still stood above the human's own words.
// A look at a picture came back empty twice in a day and the bot went on without having seen the page. A 「sleep 40」
// to wait for an upload was killed at 30 s without a word why. And the chat part of the page stood one line under its
// cap: its tail (a tool call in the chat) is a part of its own now.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

/** The source of a top-level function of the page, by name. */
function fnSource(text, name) {
  const at = text.indexOf(`\nfunction ${name}(`);
  if (at < 0) return '';
  const open = text.indexOf(') {', at) + 2;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') { depth -= 1; if (depth === 0) return text.slice(at + 1, i + 1); }
  }
  return '';
}

export async function fix15104Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1200);
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const V = await import('../src/vision.mjs');
  const PS = await import('./page-source.mjs');
  const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

  // --- 1. where a turn stopped, in words ----------------------------------------------------------------------
  const receipts = [
    { name: 'browser_click', ok: true, did: '在 old.example 点了「发布」', out: true, carried: true },
    { name: 'browser_open', ok: true, did: '打开了 site.example/me', out: false },
    { name: 'browser_type', ok: true, did: '在 site.example/me 在「Add a reply」里输入了「hello」', out: false },
    { name: 'browser_click', ok: true, did: '在 site.example/me 点了「发送」', out: true },
    { name: 'browser_click', ok: false, did: '', out: false },
    { name: 'browser_click', ok: true, did: '在 site.example/me 点了「Activity」', out: false },
  ];
  const where = A.whereItStopped(receipts);
  const up = A.timeUpLine(30 * 60 * 1000, 81, receipts);
  const none = A.noAnswerLine(12, []);
  check('END104-1 where a turn stopped is said from its own record: what went out first, then the last steps - not a step of an earlier turn, not one that failed, nothing twice; a turn out of time says the minutes and the steps in the human\'s language and how to go on; one the model left without an answer begins like every model error',
    where.startsWith('已经发出去的：在 site.example/me 点了「发送」。最后几步：') && !where.includes('old.example') && where.split('点了「发送」').length === 2 && where.includes('点了「Activity」')
      && up.startsWith('这一轮做满了 30 分钟的上限（做了 81 步），没做完') && up.includes('已经发出去的：') && up.endsWith('回一句「继续」我接着做。') && !/Turn hit|budget/.test(up)
      && none.startsWith('模型出错了：做了 12 步之后没有交回结果') && none.includes('继续') && A.whereItStopped([]) === '' && A.whereItStopped(null) === '',
    J({ where, up, none }));

  // --- 2. the same, in real turns -------------------------------------------------------------------------------
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix104-'));
  const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
  const bot = { id: 'e104', name: '测', role: '', tools: ['fs_list', 'tell_human'], skills: [], policy: {} };
  const mk = (complete) => {
    const ev = [];
    let ref = null;
    const reg = T.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => ref });
    const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model: { provider: 'fake', model: 'fake', complete }, getApp: () => ({ settings: {}, config: {}, routines: { list: () => [] } }),
      bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit: (e) => ev.push(e) } });
    ref = rt;
    rt.record = async () => {};
    return { rt, ev };
  };
  const list = (id) => ({ content: '', toolCalls: [{ id, name: 'fs_list', arguments: { path: '.' } }] });
  const empty = { content: '', toolCalls: [] };
  const n = { work: 0, idle: 0, told: 0, late: 0 };
  const work = mk(async () => { n.work += 1; return n.work === 1 ? list('w1') : empty; });
  const worked = await work.rt.runTurn({ botId: 'e104', text: '看一下评论', source: 'routine', unattended: true, routineId: 'r104' });
  const kept = work.rt.unfinished?.get('e104');
  const idle = mk(async () => { n.idle += 1; return empty; });
  const idled = await idle.rt.runTurn({ botId: 'e104', text: '你好', source: 'chat' });
  const told = mk(async () => { n.told += 1; return n.told === 1 ? { content: '', toolCalls: [{ id: 't1', name: 'tell_human', arguments: { text: '评论里有人问价格，要不要回？', blocking: false } }] } : empty; });
  const toldRun = await told.rt.runTurn({ botId: 'e104', text: '看一下评论', source: 'chat' });
  const late = mk(async () => { n.late += 1; return n.late === 1 ? list('l1') : n.late === 2 ? empty : { content: '看完了，没有新评论。', toolCalls: [] }; });
  const lateRun = await late.rt.runTurn({ botId: 'e104', text: '看一下评论', source: 'chat' });
  check('END104-2 steps were done and then the model handed nothing back, asked twice more: the turn is not a success with 「(no answer)」 - it failed, says after how many steps and how to go on, the page hears the error, and a 「继续」 finds it; an answer that comes at the second ask ends the turn as ever',
    worked.status === 'failed' && worked.summary.startsWith('模型出错了：做了 1 步之后没有交回结果') && worked.summary.includes('继续') && n.work === 4
      && work.ev.some((e) => e.type === 'error' && e.message === worked.summary) && kept?.status === 'failed'
      && lateRun.status === 'success' && lateRun.summary === '看完了，没有新评论。' && n.late === 3,
    J({ worked: [worked.status, worked.summary], asks: n.work, kept: kept?.status, late: [lateRun.status, lateRun.summary] }));
  check('END104-3 it stays as it was where nothing was lost: a turn with no step at all, and a turn that told the human itself what it found (tell_human) before the model fell silent',
    idled.status === 'success' && idled.summary === '(no answer)' && toldRun.status === 'success' && toldRun.summary === '(no answer)' && !told.ev.some((e) => e.type === 'error'),
    J({ idled: [idled.status, idled.summary], told: [toldRun.status, toldRun.summary] }));

  // out of time: the clock is moved past the turn's half hour while its first step runs
  {
    const realNow = Date.now;
    let k = 0;
    const slow = mk(async () => { k += 1; if (k === 1) { Date.now = () => realNow() + 31 * 60 * 1000; return list('s1'); } return { content: '好了。', toolCalls: [] }; });
    let out = null;
    try { out = await slow.rt.runTurn({ botId: 'e104', text: '整理一下文件', source: 'chat' }); } finally { Date.now = realNow; }
    check('END104-4 a turn that used up its time stops before the next step and says so in the human\'s language: how many minutes, how many steps, 「继续」 - not 「Turn hit its 1800s budget after 1 step(s).」',
      out?.status === 'timeout' && out.summary.startsWith('这一轮做满了 30 分钟的上限（做了 1 步），没做完') && out.summary.includes('继续') && !/[A-Za-z]{4,}/.test(out.summary) && k === 1 && slow.rt.unfinished?.get('e104')?.status === 'timeout',
      J(out));
  }

  // --- 3. the line at the foot of a chat --------------------------------------------------------------------------
  const chat = await readText('../public/app/main/05-chat.js');
  const live = await readText('../public/app/main/06-live.js');
  const side = await readText('../public/app/main/04b-sidebar.js');
  {
    const mkNode = (cls) => ({ cls: cls || '', dataset: {}, kids: [], text: '', parent: null,
      appendChild(kid) { this.kids.push(kid); kid.parent = this; return kid; },
      remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((x) => x !== this); } });
    const messagesEl = mkNode('messages');
    messagesEl.querySelectorAll = (sel) => (sel === '.status-line[data-status]' ? messagesEl.kids.filter((x) => /\bstatus-line\b/.test(x.cls) && 'status' in x.dataset) : []);
    const box = { state: {}, messagesEl, group: false,
      el: (_tag, cls, text) => { const node = mkNode(cls); node.text = text || ''; return node; },
      isGroupMode: () => box.group, isRemoteId: (id) => String(id).includes('@'),
      remoteOf: (id) => (String(id).includes('@') ? { botId: String(id).split('@')[0], machine: String(id).split('@')[1] } : null),
      groupById: () => null, groupMembers: () => [], reasonLabel: (s) => s, statusWords: (s) => s };
    vm.createContext(box);
    vm.runInContext([fnSource(chat, 'statusLine'), fnSource(chat, 'cardWaitsHere'), fnSource(chat, 'staleStatusGone'), fnSource(side, 'openChatApprovals')].join('\n'), box);
    const foot = (status, state) => {
      messagesEl.kids = [];
      box.state = state;
      messagesEl.appendChild(mkNode('status-line')); // 「这条消息没能渲染」: not a turn's result, never touched
      messagesEl.appendChild(box.statusLine({ status, summary: 'x' }));
      return (now) => { box.staleStatusGone(now); return messagesEl.kids.length - 1; };
    };
    const card = { id: 'ap1', botId: 'b1' };
    const far = { id: 'ap2', botId: 'b9', machine: 'M' };
    const r = {
      answered: foot('needs_approval', { botId: 'b1', approvals: [], approvalsReadAt: 200, cardAskedAt: 100 })(),
      waits: foot('needs_approval', { botId: 'b1', approvals: [card], approvalsReadAt: 200, cardAskedAt: 100 })(),
      otherBots: foot('needs_approval', { botId: 'b1', approvals: [{ id: 'ap3', botId: 'b2' }], approvalsReadAt: 200 })(),
      staleList: foot('needs_approval', { botId: 'b1', approvals: [], approvalsReadAt: 100, cardAskedAt: 200 })(),
      notRead: foot('needs_approval', { botId: 'b1', approvals: [] })(),
      farAnswered: foot('needs_approval', { botId: 'b9@M', approvals: [card], inbox: { items: [], loaded: true }, inboxReadAt: 200 })(),
      farWaits: foot('needs_approval', { botId: 'b9@M', approvals: [], inbox: { items: [far], loaded: true }, inboxReadAt: 200 })(),
      farNotRead: foot('needs_approval', { botId: 'b9@M', approvals: [], inbox: { items: [], loaded: false } })(),
      failedStays: foot('failed', { botId: 'b1', approvals: [], approvalsReadAt: 200 })(),
      timeoutStays: foot('timeout', { botId: 'b1', approvals: [], approvalsReadAt: 200 })(),
      workStarts: foot('needs_approval', { botId: 'b1', approvals: [card], approvalsReadAt: 200 })(true),
      workAfterTimeout: foot('timeout', { botId: 'b1', approvals: [], approvalsReadAt: 200 })(true),
    };
    box.group = true;
    r.group = foot('needs_approval', { botId: 'b1', approvals: [], approvalsReadAt: 200 })(true);
    box.group = false;
    const want = { answered: 0, waits: 1, otherBots: 0, staleList: 1, notRead: 1, farAnswered: 0, farWaits: 1, farNotRead: 1, failedStays: 1, timeoutStays: 1, workStarts: 0, workAfterTimeout: 0, group: 1 };
    check('PAGE104-5 「已暂停 · 等你批准」 at the foot of a chat stands only while a card waits there: gone once the card is answered - this machine\'s or another\'s -, kept while one waits, and kept while that is not known (the list not read yet, or read before the turn that stopped to ask); 「运行失败」 and 「超时了」 stay; when work starts or the human sends, every such line goes; a line that is no turn\'s result is never touched',
      JSON.stringify(r) === JSON.stringify(want), J(r));
    check('PAGE104-6 that is looked at wherever it can change: when the chat is drawn, when the human sends, when work starts (whoever started it), when the count of waiting cards is read again - and a turn that stops to ask is only believed answered by a list read after it',
      chat.includes('    staleStatusGone(); // 1.5.104') && live.includes('  dropNextSteps();\n  staleStatusGone(true);')
        && live.includes("forEach((n) => n.remove());\n  staleStatusGone(true);") && live.includes('function updateApprovalsPill() {\n  staleStatusGone();')
        && live.includes("    state.approvals = await api('/api/approvals?status=pending');\n    state.approvalsReadAt = Date.now();")
        && live.includes("  if (ev.status === 'needs_approval') state.cardAskedAt = Date.now();") && live.includes('  state.inboxReadAt = Date.now();'));
  }

  // --- 4. a look that came back empty -----------------------------------------------------------------------------
  {
    const service = { baseUrl: 'https://vision.invalid/v1', apiKey: 'k', model: 'look-1' };
    const answer = (content, finish = 'stop', tokens = 10) => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: tokens, completion_tokens: 5, total_tokens: tokens + 5 } }) });
    const run = async (answers) => {
      const sent = [];
      const fetchImpl = async (_url, init) => { sent.push(JSON.parse(init.body)); return answers[sent.length - 1] || answers.at(-1); };
      try { return { sent, out: await V.describeImage(service, Buffer.from('img'), 'image/png', '页面上有什么？', { fetchImpl }) }; } catch (err) { return { sent, err }; }
    };
    const second = await run([answer('', 'length'), answer('一个登录页')]);
    const never = await run([answer('', 'length'), answer('', 'length')]);
    const blank = await run([answer('  '), answer('')]);
    const first = await run([answer('一个表格')]);
    const down = await run([answer(''), { ok: false, status: 500, text: async () => 'boom' }]);
    check('LOOK104-7 a look that comes back with nothing in it is asked for once more with more room, and the second answer is the answer (both asks are counted for the cost page); empty twice is said, and why when the room ran out before a word; an answer at the first ask is asked once',
      second.out?.text === '一个登录页' && second.sent.length === 2 && second.sent[0].max_tokens === V.VISION_MAX_TOKENS && second.sent[1].max_tokens === V.VISION_MAX_TOKENS_AGAIN && V.VISION_MAX_TOKENS_AGAIN > V.VISION_MAX_TOKENS
        && second.sent[1].model === 'look-1' && second.out.usage?.prompt_tokens === 20 && second.out.usage?.total_tokens === 30
        && never.err?.code === 'VISION_EMPTY' && never.sent.length === 2 && never.err.message.includes('问了两次') && never.err.message.includes('输出上限')
        && blank.err?.code === 'VISION_EMPTY' && !blank.err.message.includes('输出上限') && down.err?.code === 'VISION_EMPTY' && down.sent.length === 2
        && first.out?.text === '一个表格' && first.sent.length === 1 && first.out.usage?.total_tokens === 15,
      J({ second: [second.out, second.sent.map((s) => s.max_tokens)], never: never.err?.message, blank: blank.err?.message, first: first.sent.length }));
  }

  // --- 5. a command killed at its time limit says why -------------------------------------------------------------
  {
    const reg = T.createRegistry({ workspaceDir: ws, config: {} });
    const sh = reg.get('shell');
    const killed = await sh.run({ command: `"${process.execPath}" -e "setTimeout(()=>{},60000)"`, timeoutMs: 1500 }, { workspaceDir: ws });
    const fine = await sh.run({ command: `"${process.execPath}" -e "console.log(1)"`, timeoutMs: 15000 }, { workspaceDir: ws });
    check('SHELL104-8 a command killed at its time limit is told why and what to do instead - the limit it had, timeoutMs for a longer one, and for waiting on a web page the snapshot that waits for words, not a sleep; a command that ended by itself carries no such line',
      killed.timedOut && !killed.ok && /longer than its 2 s/.test(killed.hint || '') && /timeoutMs/.test(killed.hint) && /wait_for/.test(killed.hint)
        && fine.ok && fine.hint === undefined && /its 30 s/.test(T.shellTimeoutHint(undefined)),
      J({ killed: [killed.timedOut, killed.hint], fine: [fine.ok, fine.hint] }));
  }

  // --- 6. the chat part and its tail --------------------------------------------------------------------------------
  {
    const raw = (rel) => fs.readFileSync(path.join(pub, rel), 'utf8');
    const chatRaw = raw('app/main/05-chat.js');
    const toolsRaw = raw('app/main/05a-tools.js');
    const index = raw('index.html').replace(/\r\n/g, '\n');
    const at = PS.MAIN_PARTS.indexOf('app/main/05-chat.js');
    check('SPLIT104-9 the chat part has room again: its tail - a tool call in the chat (the plain names of tools, what a call is about, the takeover card, the chip) - is a part of its own, loaded right after it, so the page read in order is what it was; a check written for the chat part reads both',
      chatRaw.split('\n').length < 1800 && toolsRaw.startsWith("'use strict';") && toolsRaw.includes('const TOOL_TEXT = {') && !chatRaw.includes('const TOOL_TEXT = {')
        && toolsRaw.includes('function describeTool(') && toolsRaw.includes('function toolChip(') && !chatRaw.includes('function toolChip(')
        && PS.MAIN_PARTS[at + 1] === 'app/main/05a-tools.js' && index.includes('<script defer src="app/main/05-chat.js"></script>\n<script defer src="app/main/05a-tools.js"></script>\n<script defer src="app/main/05b-folder.js"></script>')
        && chat === PS.chatPartText(pub) && chat.includes('function statusLine(') && chat.includes('function toolChip(') && chat.split("'use strict';").length === 2,
      J({ chatLines: chatRaw.split('\n').length, toolLines: toolsRaw.split('\n').length, next: PS.MAIN_PARTS[at + 1] }));
  }

  fs.rmSync(ws, { recursive: true, force: true });
}
