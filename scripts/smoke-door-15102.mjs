// 1.5.102 - the one door for the human's own words, and the table of rule x way in.
// 12-03: 「这些不应该是通用规则吗？为什么每次只补一个入口」. The same few words of the human - 「发」, 「等一下」,
// 「删掉重发」 - had been read in six places, each added where an incident happened: the bot's own chat, the same
// chat while it works, a group, the chat of a group mate, Feishu, another machine. A rule that held at one way in
// did not hold at the next. Now every message goes through AgentRuntime.humanSaid() and every turn that reads one
// through wordsGrant(); this file holds each rule at each way in, one check a cell, and checks that nothing else
// in the code reads those words - a new way in that forgets the door, or a new rule added beside it, fails here.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await cond(); } catch { v = false; }
    if (v || Date.now() > end) return v;
    await sleep(15);
  }
}
const tid = () => `t102_${Math.random().toString(36).slice(2, 10)}`;

const NOTE1 = { channel: '知乎', title: '周末读书笔记', body: '这周读完了一本讲时间的书。' };
const NOTE2 = { channel: '知乎', title: '周一早安', body: '新的一周，从一杯水开始。' };
// What the two channels put behind the human's words (as in feishu.mjs and server.mjs): longer than an order may be.
const FEISHU_TAIL = '\n\n（这条消息来自飞书，用户在手机上；回复会发回飞书。飞书这条通道能收文字、图片和语音：你回复里写到的工作区图片和视频，会作为真正的图片、视频发过去；用户发语音来时，你的文字回复也会自动附一条语音。所以别说飞书只能发文字。）';
const AFAR_TAIL = '\n\n（这条消息是用户在手机飞书里发的，由另一台机器转给你；你的回答会发回飞书。做出的图片、视频写出路径，会一起发过去。）';

// A small real group - the runtime's own loop, the real queue of cards, a scripted model - and a phone whose
// 「发布」 and a page whose 「删帖」 ask every time, as the real ones do.
async function rig({ cardMs = 350 } = {}) {
  const A = await import('../src/agent.mjs');
  const { ApprovalQueue } = await import('../src/approvals.mjs');
  const toolsMod = await import('../src/tools.mjs');
  const groupsMod = await import('../src/groups.mjs');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'door102-'));
  const bots = new Map([
    ['d2lead', { id: 'd2lead', name: '主理人', role: '协调', persona: 'WHO:lead', tools: ['fs_list', 'bot_message'], skills: [], policy: {} }],
    ['d2pub', { id: 'd2pub', name: '发布', role: '发布', persona: 'WHO:pub', tools: ['phone', 'fs_list'], skills: [], policy: {} }],
    ['d2copy', { id: 'd2copy', name: '文案', role: '文案', persona: 'WHO:copy', tools: ['fs_list'], skills: [], policy: {} }],
  ]);
  const group = { id: `d2g_${Math.random().toString(36).slice(2, 8)}`, name: 'd2 测试组', coordinatorId: 'd2lead', members: [...bots.values()].map(({ id, name, role, tools }) => ({ id, name, role, tools })) };
  const r = { A, group, ws, plan: {}, gate: {}, atGate: {}, calls: [], ev: [], tapped: [] };
  const use = (name, args) => ({ content: '', toolCalls: [{ id: `c_${Math.random().toString(36).slice(2, 9)}`, name, arguments: args }] });
  const say = (t) => ({ content: t, toolCalls: [] });
  const model = {
    provider: 'fake', model: 'fake',
    complete: async (messages, opts = {}) => {
      const who = /WHO:(\w+)/.exec(String(messages[0]?.content || ''))?.[1] || '?';
      r.calls.push({ who, all: messages.map((m) => String(m.content || '')).join('\n') });
      // the one line a bot at work says back in passing: no tools there
      if (Array.isArray(opts.tools) && opts.tools.length === 0) return say('收到。');
      const n = messages.filter((m) => m.role === 'tool').length;
      const steps = r.plan[who] || [];
      if (r.gate[who] && n === 0) { r.atGate[who] = true; await r.gate[who].promise; }
      if (n >= steps.length) return say('好了。');
      const s = steps[n];
      if (s === 'look') return use('fs_list', { path: '.' });
      return s.post ? use('post_draft', s.post) : use('phone', { action: 'tap', what: s });
    },
  };
  const phoneStub = {
    name: 'phone', risk: () => ({ risk: 'MEDIUM' }),
    escalate: async (args) => (args.what === '删帖'
      ? { risk: 'HIGH', alwaysAsk: true, webKind: 'delete', reason: '在网页上点「删帖」：删除每次都先问你' }
      : { risk: 'HIGH', alwaysAsk: true, app: { pkg: 'com.xingin.xhs', label: '小红书' }, phoneKind: 'publish', reason: `在手机的「小红书」上点「${args.what}」：发布每次都先问你` }),
    run: async (args) => { r.tapped.push(args.what); return { ok: true }; },
  };
  let rtRef = null;
  const registry = toolsMod.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => rtRef });
  const realGet = registry.get.bind(registry);
  registry.get = (name) => (name === 'phone' ? { ...(realGet(name) || {}), ...phoneStub } : realGet(name));
  const q = new ApprovalQueue({ timeoutMs: cardMs });
  const rt = new A.AgentRuntime({
    // the machine's level lets a risky step run (放手, as on a machine given to the bots): what is left to ask is what always asks
    config: { workspaceDir: ws, policy: { level: 'auto', sendAsk: true } }, registry, model,
    bots: { getBot: async (id) => bots.get(id) || [...bots.values()].find((b) => b.name === id) || null, listBots: async () => [...bots.values()] },
    groups: groupsMod, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
    approvals: q, bus: { emit: (e) => r.ev.push(e) },
  });
  rtRef = rt;
  rt.record = async () => {};
  rt.gatherMs = 0;
  rt.ackMs = 40;
  rt.taskDelayMs = 40;
  rt.humanGoFile = path.join(ws, 'human-go.json');
  rt.groupForRun = async (id) => (id === group.id ? { group } : null);
  rt.groups = { ...groupsMod, listGroups: async () => [{ id: group.id, name: group.name, coordinatorId: group.coordinatorId, members: group.members.map((m) => m.id) }] };
  Object.assign(r, {
    rt, q,
    cards: () => r.ev.filter((e) => e.type === 'approval.request').length,
    drafts: () => rt.parkedDrafts('d2pub').length,
    sawPub: (...words) => r.calls.some((c) => c.who === 'pub' && words.every((w) => c.all.includes(w))),
    sawLead: (...words) => r.calls.some((c) => c.who === 'lead' && words.every((w) => c.all.includes(w))),
    // work that reaches 发布 from a mate - not the human's own turn
    work: () => rt.runTurn({ botId: 'd2pub', text: '按刚才说的做', source: 'bot', fromBotId: 'd2lead', depth: 1 }),
    // a scheduled run of 发布 leaves a draft on its card
    park: async (note) => {
      r.plan.pub = [{ post: note }];
      await rt.runTurn({ botId: 'd2pub', text: '发今天的', source: 'routine', unattended: true, routineId: 'r1' });
      r.plan.pub = [];
    },
    // 发布 at work on something and stopped before its next step
    busyStart: async (start) => {
      let open;
      r.gate.pub = { promise: new Promise((res) => { open = res; }) };
      r.gate.pub.open = open;
      r.atGate.pub = false;
      const p = start();
      await until(() => r.atGate.pub);
      return { done: p }; // not the promise itself: an async function would wait for it
    },
    release: () => { const g = r.gate.pub; r.gate.pub = null; g?.open(); },
    // an item of 发布 on a planned board waits for the human
    board: () => {
      const plan = { id: `pl_${Math.random().toString(36).slice(2, 8)}`, groupId: group.id, auto: false, status: 'waiting', coordinatorId: 'd2lead', tasks: [{ id: 'k1', title: '发小红书', owner: 'd2pub', status: 'waiting_human' }] };
      rt.plans = new Map([[plan.id, plan]]);
      rt.readBoards = async () => {};
      rt.boardChanged = async () => {};
      rt.runPlan = async () => {};
      rt.groupPlan = async () => plan;
      return plan;
    },
    done: () => fs.rmSync(ws, { recursive: true, force: true }),
  });
  return r;
}

// The ways in. `say`: what the way in itself does with one message of the human (the calls its route makes; the
// routes are pinned to these calls in DOOR102-ways below). `busy`: 发布 is at work when the words come. `later`:
// 发布 acts in work that comes out of it, not in the turn that read the words. `keeps`: by design this way in does
// not answer a draft card (said why in the check's name).
const WAYS = {
  'own chat, free': {
    say: async (r, text) => {
      const heard = await r.rt.humanSaid({ botId: 'd2pub', text });
      if (heard.line) return { line: heard.line };
      return r.rt.runTurn({ botId: 'd2pub', text, source: 'chat', heard });
    },
  },
  'own chat, at work': {
    busy: 'chat',
    say: async (r, text) => r.rt.aside({ botId: 'd2pub', text, source: 'chat', busy: r.rt.busyTurn('d2pub', { any: true }) }),
  },
  'Feishu, free': {
    say: async (r, text) => {
      const heard = await r.rt.humanSaid({ botId: 'd2pub', text });
      if (heard.line) return { line: heard.line };
      return r.rt.runTurn({ botId: 'd2pub', text: text + FEISHU_TAIL, source: 'feishu', heard });
    },
  },
  'Feishu, at work': {
    busy: 'chat',
    say: async (r, text) => r.rt.aside({ botId: 'd2pub', text, source: 'feishu', busy: r.rt.busyTurn('d2pub', { any: true }) }),
  },
  'group': {
    later: true,
    say: async (r, text) => {
      const n = r.calls.length;
      await r.rt.routeGroupMessage({ group: r.group, text, turnId: tid(), fromHuman: true });
      await until(() => r.calls.length > n && !r.rt.isWorking('d2lead'));
      await sleep(40);
      return {};
    },
  },
  'group, member at work': {
    busy: 'work',
    say: async (r, text) => {
      const n = r.calls.length;
      await r.rt.routeGroupMessage({ group: r.group, text, turnId: tid(), fromHuman: true });
      await until(() => r.calls.length > n && !r.rt.isWorking('d2lead'));
      await sleep(40);
      return {};
    },
  },
  'chat of a group mate': {
    later: true, mate: true,
    say: async (r, text) => {
      const heard = await r.rt.humanSaid({ botId: 'd2lead', text });
      if (heard.line) return { line: heard.line };
      return r.rt.runTurn({ botId: 'd2lead', text, source: 'chat', heard });
    },
  },
  'answer to a board item': {
    later: true, keeps: 'an answer to what a board item asked is not an answer to a draft card',
    say: async (r, text) => { r.board(); return r.rt.answerInChat('d2pub', text); },
  },
  'another machine, Feishu there': {
    say: async (r, text) => {
      const heard = await r.rt.humanSaid({ botId: 'd2pub', text, cards: true });
      if (heard.line) return { line: heard.line };
      return r.rt.runTurn({ botId: 'd2pub', text: text + AFAR_TAIL, source: 'peer', heard, depth: 1, fromBotId: '飞书里的用户' });
    },
  },
  'another machine, group there': {
    later: true, keeps: 'said in a group on another machine, the cards of this machine are answered where the human sees them',
    say: async (r, text) => r.rt.humanSaid({ botId: 'd2pub', text, cards: false }),
  },
};

const RULES = {
  // 「发」: publishing asks no card in the work it is said for
  go: {
    ways: Object.keys(WAYS),
    says: '「发」: the tap on 「发布」 that follows asks no card',
    run: async (r, way) => {
      r.plan.pub = ['发布'];
      const running = way.busy ? await r.busyStart(() => (way.busy === 'work' ? r.work() : r.rt.runTurn({ botId: 'd2pub', text: '把小红书那篇处理一下', source: 'chat' }))) : null;
      await way.say(r, '发');
      if (way.busy) { r.release(); await running.done; } else if (way.later) await r.work();
      return { ok: r.cards() === 0 && r.tapped.includes('发布'), got: { cards: r.cards(), tapped: r.tapped } };
    },
  },
  // 「等一下」 takes it back, also from a turn that already holds it
  stop: {
    ways: Object.keys(WAYS).filter((w) => w !== 'group, member at work'),
    says: '「等一下」 after a 「发」: the tap on 「发布」 asks again',
    run: async (r, way) => {
      r.plan.pub = ['发布'];
      let running = null;
      if (way.busy) running = await r.busyStart(() => r.rt.runTurn({ botId: 'd2pub', text: '发', source: 'chat' }));
      else await r.rt.humanSaid({ botId: 'd2pub', text: '发', cards: false });
      const stood = Boolean(r.rt.humanGoFor('d2pub'));
      await way.say(r, '等一下');
      if (way.busy) { r.release(); await running.done; } else if (way.later) await r.work();
      return { ok: stood && r.cards() === 1 && !r.tapped.includes('发布') && !r.rt.humanGoFor('d2pub'), got: { stood, cards: r.cards(), tapped: r.tapped } };
    },
  },
  // 「删掉重发」: that deletion asks no card
  order: {
    ways: Object.keys(WAYS).filter((w) => w !== 'group, member at work'),
    says: '「删掉重发」: the 「删帖」 on the page asks no card, and neither does the 「发布」 after it',
    run: async (r, way) => {
      r.plan.pub = ['删帖', '发布'];
      const running = way.busy ? await r.busyStart(() => r.rt.runTurn({ botId: 'd2pub', text: '把小红书那篇处理一下', source: 'chat' })) : null;
      await way.say(r, '删掉重发');
      if (way.busy) { r.release(); await running.done; } else if (way.later) await r.work();
      // at work the turn reads the words when it next looks at its messages: it is told there that they were the yes
      const told = !way.busy || r.sawPub('这句话已经说了删、重发');
      return { ok: r.cards() === 0 && r.tapped.join('|') === '删帖|发布' && told, got: { cards: r.cards(), tapped: r.tapped, told } };
    },
  },
  // 「发」 is the press on the one draft that waits on a card
  draft: {
    ways: Object.keys(WAYS).filter((w) => w !== 'group, member at work'),
    says: '「发」 while one draft of a scheduled run waits on its card: the card closes, the same post shows no second card, and the bot is told to send that text as it stood',
    run: async (r, way) => {
      await r.park(NOTE1);
      const base = r.cards();
      const waited = r.drafts();
      r.plan.pub = way.busy ? ['look', { post: NOTE1 }] : [{ post: NOTE1 }];
      const running = way.busy ? await r.busyStart(() => r.rt.runTurn({ botId: 'd2pub', text: '把小红书那篇处理一下', source: 'chat' })) : null;
      await way.say(r, '发');
      if (way.busy) { r.release(); await running.done; }
      if (way.keeps) return { ok: waited === 1 && r.drafts() === 1, got: { waited, drafts: r.drafts() } };
      if (way.later) await r.work();
      const told = way.mate || way.later ? r.sawLead('留在卡片上的那份草稿', '周末读书笔记') : r.sawPub('一字不改', NOTE1.body);
      return { ok: waited === 1 && r.drafts() === 0 && r.cards() === base && told, got: { waited, drafts: r.drafts(), cards: [base, r.cards()], told } };
    },
  },
  // several wait: none is picked
  pick: {
    ways: Object.keys(WAYS).filter((w) => w !== 'group, member at work'),
    says: '「发」 while two drafts wait on their cards: none is picked - both stay, and it is said that it is not clear which',
    run: async (r, way) => {
      await r.park(NOTE1);
      await r.park(NOTE2);
      const waited = r.drafts();
      const running = way.busy ? await r.busyStart(() => r.rt.runTurn({ botId: 'd2pub', text: '把小红书那篇处理一下', source: 'chat' })) : null;
      const out = await way.say(r, '发');
      if (way.busy) { r.release(); await running.done; }
      const line = r.A.parkedPickLine(2);
      const said = way.keeps ? true : way.later ? r.sawLead('看不出说的是哪一份') : (out?.line === line || out?.text === line);
      return { ok: waited === 2 && r.drafts() === 2 && said, got: { waited, drafts: r.drafts(), out: String(out?.line || out?.text || '').slice(0, 60), said } };
    },
  },
};

export async function door15102Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 900);
  const A = await import('../src/agent.mjs');
  const agent = await readText('../src/agent.mjs');
  const server = await readText('../src/server.mjs');
  const feishu = await readText('../src/feishu.mjs');

  // --- 1. what one message is ----------------------------------------------------------------------------------------
  {
    const w = (t) => A.humanWords(t);
    const of = (...p) => A.humanWordsOf(p);
    check('DOOR102-words one message of the human is read once: 「发」 a go, 「等一下」 takes it back, 「删掉重发」 an order to delete and to post again, a question or a long text none of them; sent in a row they are read in order - a later 「等一下」 takes back the 「发」 before it, a 「发」 with 「快点」 behind it stays one',
      w('发、').go && !w('发、').stop && w('等一下').stop && !w('等一下').go && w('删掉重发').del && w('删掉重发').repost && !w('删掉重发').go
      && !w('要不要删掉重发？').del && !w('今天发了几条？').go && !w(`删掉重发${'。'.repeat(90)}`).del
      && of('发', '等一下').go === false && of('发', '等一下').stop === true && of('发', '快点').go === true && of('删掉', '重发').del && of('删掉', '重发').repost && of('先别发', '发').go === true,
      J({ go: w('发、'), stop: w('等一下'), order: w('删掉重发'), row: [of('发', '等一下'), of('发', '快点')] }));
  }

  // --- 2. the table: each rule at each way in ------------------------------------------------------------------------
  for (const [rule, R] of Object.entries(RULES)) {
    for (const name of R.ways) {
      const way = WAYS[name];
      const r = await rig();
      let res;
      try { res = await R.run(r, way); } catch (err) { res = { ok: false, got: { threw: String(err?.stack || err).slice(0, 500) } }; } finally { r.done(); }
      check(`DOOR102 [${rule} x ${name}] ${R.says}${rule === 'draft' || rule === 'pick' ? (way.keeps ? ` - not here: ${way.keeps}; the card stays` : '') : ''}`, res.ok === true, J(res.got));
    }
  }

  // --- 3. beside the table ---------------------------------------------------------------------------------------------
  {
    // nothing said: both steps ask (what the cells above are measured against)
    const r = await rig();
    try {
      r.plan.pub = ['删帖', '发布'];
      await r.work();
      check('DOOR102-ask with nothing said by the human, 「删帖」 on a page and 「发布」 on the phone each ask on a card, and a card nobody answers leaves the step undone',
        r.cards() === 2 && r.tapped.length === 0, J({ cards: r.cards(), tapped: r.tapped }));
    } finally { r.done(); }
  }
  {
    // the order to delete: not for a scheduled run, and half an hour
    const r = await rig();
    try {
      await r.rt.routeGroupMessage({ group: r.group, text: '删掉重发', turnId: tid(), fromHuman: true });
      await until(() => r.calls.length > 0 && !r.rt.isWorking('d2lead'));
      const stands = r.rt.humanOrderFor('d2pub');
      const later = r.rt.humanOrderFor('d2pub', Date.now() + 31 * 60 * 1000);
      r.rt.noteHumanOrder(A.humanWords('删掉重发'), ['d2pub']);
      r.plan.pub = ['删帖'];
      const run = await r.rt.runTurn({ botId: 'd2pub', text: '例行检查', source: 'routine', unattended: true, routineId: 'r2' });
      check('DOOR102-order-scope 「删掉重发」 said in a group stands for its members for half an hour - for work that comes out of it; a scheduled run of the same bot in that time still stops on the deletion, and after half an hour nothing stands',
        stands?.del === true && later === null && run.status === 'needs_approval' && r.tapped.length === 0 && agent.includes('const HUMAN_ORDER_MS = 30 * 60 * 1000;')
        && agent.includes('const order = routineId || kickoff || ALONE_SOURCES.has(source) ? null : this.humanOrderFor(bot.id);'),
        J({ stands, later, run: run.status, tapped: r.tapped }));
    } finally { r.done(); }
  }
  {
    // the turn at work waits on its own draft card and the human types 「发」: the press on that card
    const r = await rig({ cardMs: 6000 });
    try {
      r.plan.pub = [{ post: NOTE1 }];
      const turnId = tid();
      const running = r.rt.runTurn({ botId: 'd2pub', text: '写一篇读书笔记发知乎', source: 'chat', turnId });
      await until(() => r.q.pendingForTurn(turnId).length === 1);
      const callsThen = r.calls.length;
      const out = await r.rt.aside({ botId: 'd2pub', text: '发', source: 'chat', busy: r.rt.busyTurn('d2pub', { any: true }) });
      const res = await running;
      const resolved = r.ev.filter((e) => e.type === 'approval.resolved').map((e) => e.decision);
      const readAsNew = r.calls.slice(callsThen).some((c) => c.all.includes('那张卡片已经收起，那一步没有做'));
      check('DOOR102-own-card the turn at work shows a draft on a card and the human types 「发」 instead of pressing it: that is the press - the card is passed, the turn goes on and no second card comes (before: the card closed as 已取消, the turn was told the step was not done, wrote the draft again and showed it again)',
        out?.text === A.DRAFT_GO_ACK && r.cards() === 1 && resolved.join('|') === 'approved' && res.status === 'success' && !readAsNew
        && agent.includes("if (asked.length === 1 && asked[0].draft?.kind === 'post') {"),
        J({ out: out?.text, cards: r.cards(), resolved, status: res.status, readAsNew }));
    } finally { r.done(); }
  }
  {
    // a member on another machine: the words travel with the hand-over
    const r = await rig();
    try {
      const far = { id: 'd2far@书房电脑', name: '远处的发布', role: '发布', remote: { machine: '书房电脑', botId: 'd2far' } };
      const g = { ...r.group, members: [...r.group.members, far] };
      await r.rt.humanSaid({ group: g, text: '发' });
      const kept = r.rt.saidAfar?.get(`${g.id}:${far.id}`);
      await r.rt.humanSaid({ group: g, text: '今天怎么样' });
      const still = r.rt.saidAfar?.get(`${g.id}:${far.id}`);
      // the hand-over itself, to a machine that answers at once
      const sentOut = [];
      const peer = { name: '书房电脑' };
      r.rt.getPeers = () => ({
        find: () => peer,
        json: async (_p, method, url, o = {}) => {
          if (method === 'POST') { sentOut.push(o.body?.handoff || null); return { turnId: `far${sentOut.length}` }; }
          const id = `far${sentOut.length}`;
          return { messages: [{ turnId: id, role: 'assistant', text: '好的。' }, { turnId: id, role: 'status', status: 'success' }] };
        },
      });
      let handErr = '';
      for (let i = 0; i < 2; i += 1) await r.rt.runRemoteGroupTurn({ group: g, member: far, text: '把今天那篇处理一下', role: 'task' }).catch((e) => { handErr = String(e?.message || e); });
      check('DOOR102-afar a member of the group lives on another machine: the 「发」 said in the group is kept for it and goes with the next hand-over to that machine (said), where the message route takes it through the door of that machine; Feishu passing a message to a bot on another machine sends the human\'s own words along the same way',
        kept?.text === '发' && still?.text === '发' && !handErr
        && sentOut.length === 2 && sentOut[0]?.said?.text === '发' && sentOut[0].said.direct === false && sentOut[1] && !sentOut[1].said
        && agent.includes("...(saidThere ? { said: { text: saidThere, direct: false } } : {}) },")
        && server.includes("const heardAfar = saidAfar ? await state.runtime.humanSaid?.({ botId: bot.id, text: saidAfar, cards: h.said.direct === true }).catch(() => null) : null;")
        && server.includes("...(heardAfar && h?.said?.direct === true && !heardAfar.line ? { heard: heardAfar } : {}),")
        && server.includes("said: { text: String(text || '').slice(0, 2000), direct: true } },"),
        J({ kept, still, handErr, sentOut }));
    } finally { r.done(); }
  }

  // --- 4. one door: nothing else reads the words ---------------------------------------------------------------------
  {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
    const WORDS = /GO_WORDS|STOP_GO_WORDS|saidOrders|humanWords|noteHumanGo|noteHumanOrder|goAnswersDraft|parkedAnswer|wordsGrant|takeBackGo/;
    const others = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== 'agent.mjs').filter((f) => WORDS.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    const count = (s) => agent.split(s).length - 1;
    // inside agent.mjs: the words are tested in the door's own parts, and its parts are called from the door and the turn
    const inside = {
      goTest: count('GO_WORDS.test(') - count('STOP_GO_WORDS.test('), stopTest: count('STOP_GO_WORDS.test('), orders: count('saidOrders('),
      noteGo: count('this.noteHumanGo('), noteOrder: count('this.noteHumanOrder('), takeBack: count('this.takeBackGo('),
      answers: count('this.goAnswersDraft('), grant: count('this.wordsGrant('), words: count('humanWords('), wordsOf: count('humanWordsOf('),
    };
    check('DOOR102-one-door nothing but the door reads the human\'s words: no other file of the hub names the go, the stop or the order, or calls a part of the door; in agent.mjs each is tested once in the door\'s own parts and the parts are called from humanSaid() and from the turn that reads the message - a rule added beside the door, or a second reader, changes these counts',
      others.length === 0
      && inside.goTest === 4 && inside.stopTest === 3 && inside.orders === 2 && inside.noteGo === 1 && inside.noteOrder === 1 && inside.takeBack === 1
      && inside.answers === 4 && inside.grant === 3 && inside.words === 4 && inside.wordsOf === 2,
      J({ others, inside }));
  }
  {
    check('DOOR102-ways every way in hands the message to the door: the chat route (free) and aside() (at work, also for Feishu), a group\'s route, the answers to a board item, Feishu, a turn started without a way in, and a hand-over from another machine - the calls the table above makes are the calls of the routes',
      server.includes('const heard = !h ? await state.runtime.humanSaid({ botId: bot.id, text }) : null;')
      && server.includes('await state.runtime.sayOnce({ botId: bot.id, turnId, said: text, answer: heard.line });')
      && server.includes('...(heard ? { heard } : {}),')
      && server.includes("turnId: id, source: 'chat', busy: busyThen, ...(heard ? { heard } : {}) })")
      && feishu.includes('const heard = (await o.runtime.humanSaid?.({ botId: id, text: full })?.catch?.(() => null)) || null;')
      && feishu.includes('o.runtime.runTurn({ botId: id, ...(heard ? { heard } : {}), text: ')
      && feishu.includes("const r = await o.runtime.aside({ botId: id, text: full, source: 'feishu', busy }).catch((err) => ({ text: `没能回答：${err.message}` }));")
      && agent.includes('if (fromHuman && !wasHeld) await this.humanSaid({ group, text });')
      && agent.includes('const door = heard || group?.id || busy?.remote ? null : await this.humanSaid({ botId, text: said, busy, cards: Boolean(busy) });')
      && agent.includes("const door = heard || await this.humanSaid({ botId: bot.id, text, cards: humanGo ? false : 'mates' });")
      && agent.includes('await this.humanSaid({ group, text, cards: false });') && agent.includes('await this.humanSaid({ botId, text: said, cards: false });')
      && agent.includes('const orderNow = this.wordsGrant(turnChain, bot.id, humanWords(said));')
      && agent.includes('if (live?.chain) this.wordsGrant(live.chain, botId, w);')
      && !agent.includes('saidFromChannel') && !feishu.includes('saidFromChannel'));
  }

  // --- 5. two writes of one file in the same millisecond -------------------------------------------------------------
  {
    const S = await import('../src/store.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'door102s-'));
    try {
      const f = path.join(dir, 'routines.json');
      const failed = [];
      const last = [];
      for (let round = 0; round < 6; round += 1) {
        const res = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => S.writeJsonAtomic(f, { n: i })));
        failed.push(...res.filter((x) => x.status === 'rejected').map((x) => String(x.reason?.code || x.reason?.message)));
        try { last.push(JSON.parse(fs.readFileSync(f, 'utf8')).n); } catch { last.push('half a file'); }
      }
      const left = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
      check('STORE102-1 forty writes of one file asked in the same instant, six times over: all succeed, the file holds what was asked last and no temp file is left - writes of one file go one after another in the order asked (side by side the last rename to land won, not always the newest data, and on Windows many at once ran out of retries)',
        failed.length === 0 && last.join('|') === '39|39|39|39|39|39' && left.length === 0,
        J({ failed, last, left }));

      // the temp name: the clock stands still and every write still gets its own
      const fsp = (await import('node:fs/promises')).default;
      const names = [];
      const realWrite = fsp.writeFile; const realSync = fs.writeFileSync; const realNow = Date.now;
      fsp.writeFile = (p, ...rest) => { if (String(p).endsWith('.tmp')) names.push(path.basename(String(p))); return realWrite(p, ...rest); };
      fs.writeFileSync = (p, ...rest) => { if (String(p).endsWith('.tmp')) names.push(path.basename(String(p))); return realSync(p, ...rest); };
      Date.now = () => 1700000000000;
      try {
        for (let i = 0; i < 3; i += 1) await S.writeJsonAtomic(f, { n: i });
        S.writeJsonSyncAtomic(f, { n: 3 });
      } finally { fsp.writeFile = realWrite; fs.writeFileSync = realSync; Date.now = realNow; }
      check('STORE102-2 the temp file of a write has a name of its own also within one millisecond (it was the process and the millisecond: two writes of one file shared it, the first rename took the file and the second failed - a routine deleted while a run was being recorded answered 「出错了」)',
        names.length === 4 && new Set(names).size === 4 && (await readText('../src/store.mjs')).includes('const tmp = tmpNameFor(file);'),
        J({ names }));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
}

// for running one cell of the table by hand
export { rig, WAYS, RULES };
