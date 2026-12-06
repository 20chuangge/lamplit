// 1.5.95: a scheduled run's draft waits for the human and one click sends it (12-02: 「发前给我看」 stopped with
// 「当时没人在…没有在等你」 and wanted the whole run again); the run is told which of its slots it is; a card and
// what waits on the human say the same; and four design questions - a hand-off always says how it stands, a board
// row at work says what it is at, the daily briefing's settings live in 设置, the demo asks once with a real card.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export async function fix1595Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const S = await import('../src/server.mjs');
  const M = await import('../src/model.mjs');
  const server = await readText('../src/server.mjs');
  const side = await readText('../public/app/main/04b-sidebar.js');
  const groups = await readText('../public/app/main/03-groups.js');
  const chat = await readText('../public/app/main/05-chat.js');
  const live = await readText('../public/app/main/06-live.js');
  const rts = await readText('../public/app/main/07-skills-routines.js');
  const wiring = await readText('../public/app/main/12-wiring.js');
  const page = await readText('../public/index.html');
  const css = await readText('../public/app/style.css');
  const en = await readText('../public/i18n-en.js');
  const modelSrc = await readText('../src/model.mjs');

  // --- 1. the draft a scheduled run left: it waits, one click sends it, the same post is not shown twice ---------
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix95-'));
  const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
  const cards = [];
  const posted = [];
  const said = [];
  const asked = [];
  const reg = T.createRegistry({ workspaceDir: ws, config: {}, getXAccount: () => ({ allows: () => true }) });
  reg.get('x_post').run = async (a) => { posted.push(a.text); return { ok: true, id: '1' }; };
  const post = (id, text) => ({ content: '', toolCalls: [{ id, name: 'x_post', arguments: { text } }] });
  const script = [post('p1', 'The 20:30 post'), post('p2', 'The 20:30 post'), { content: '发好了。', toolCalls: [] }, post('p3', 'Another text'), { content: '没发。', toolCalls: [] }];
  let n = 0;
  const model = { provider: 'fake', model: 'fake', complete: async (msgs) => { asked.push(String(msgs.at(-1)?.content || '')); const s = script[Math.min(n, script.length - 1)]; n += 1; return s; } };
  const bot = { id: 'd95', name: '测', role: '', tools: ['x_post'], skills: [], policy: {} };
  const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { sendAsk: true } }, registry: reg, model,
    bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
    approvals: q, bus: { emit: (e) => { if (e.type === 'approval.request') { cards.push(e); if (cards.length > 1) setTimeout(() => q.decide(e.approvalId, 'deny'), 5); } } } });
  rt.record = async (_id, rec) => { if (rec.kind === 'assistant') said.push(rec.text); };

  const run = await rt.runTurn({ botId: 'd95', text: '发今天 20:30 的帖', source: 'routine', unattended: true });
  const rec = q.pendingRecords()[0];
  const parked = { status: run.status, note: said.at(-1), rec: rec?.status, kind: rec?.draft?.kind, channel: rec?.draft?.channel };
  check('DRAFT95-1 a scheduled run that wrote a post stops on its draft and says the card is the question: 「点卡片上的发送按钮，就照框里的字发出去」 - not 「当时没人在…没有在等你」 and a second run; the card is kept as one that waits',
    parked.status === 'needs_approval' && parked.note === A.PARKED_DRAFT_NOTE && parked.rec === 'awaiting_human' && parked.kind === 'post' && parked.channel === 'X' && posted.length === 0
    && !A.PARKED_DRAFT_NOTE.includes('没有在等你') && A.PARKED_DRAFT_NOTE.includes('不发了'), JSON.stringify(parked));

  q.decide(rec.id, 'rerun', '照草稿发');
  const sent = await rt.sendParkedDraft({ botId: 'd95', args: { channel: rec.draft.channel, body: JSON.parse(rec.args).text } });
  const afterSend = { status: sent.status, posted: [...posted], cards: cards.length, go: asked[1] };
  const other = await rt.runTurn({ botId: 'd95', text: '再发一条别的', source: 'chat' });
  check('DRAFT95-2 the send button starts a turn with the human\'s go and the text as it stood on the card; the channel\'s own tool then sends that same text without a second card (one post, one card), and a different text asks again',
    afterSend.status === 'success' && afterSend.posted.join() === 'The 20:30 post' && afterSend.cards === 1 && /^发。.*照原文发到「X」，一字不改/.test(afterSend.go || '') && afterSend.go.includes('The 20:30 post')
    && other.status === 'success' && posted.length === 1 && cards.length === 2, JSON.stringify({ afterSend, cards: cards.length, posted }));

  const go = A.parkedDraftGoText({ channel: '小红书', title: '标题', body: '正文', topics: ['a', 'b'], files: ['x.mp4'] });
  check('DRAFT95-3 over HTTP the card takes 「send」 only when it is a post\'s draft that still waits and its bot is free; a text too long or empty leaves the card open (checked before it closes); the answer goes through the inbox route to another machine too; the page offers 「发到「X」」 and 「不发了」 on such a card and sends the boxes as they stand',
    go.includes('照原文发到「小红书」') && go.includes('标题\n\n正文') && go.includes('话题：a、b') && go.includes('带上这些文件：x.mp4')
    && server.includes("if (parked.draft?.kind !== 'post') throw httpError(400, 'NOT_A_DRAFT'") && server.includes("if (state.runtime.isWorking(parked.botId)) throw httpError(400, 'BOT_BUSY'")
    && server.includes("if (applied.error) throw httpError(400, 'DRAFT_INVALID', applied.error);") && server.indexOf("throw httpError(400, 'DRAFT_INVALID', '草稿是空的，没有发');") < server.indexOf("? state.approvals.decide(params.id, 'rerun', '照草稿发', by, { decidedOn: viaMachine })")
    && (server.match(/'approve', 'deny', 'rerun', 'dismiss', 'send'\]/g) || []).length === 1
    && live.includes("const parkedDraft = data.draft?.kind === 'post';") && live.includes('card.appendChild(draftBox(data, { resolved: resolved || (parked && !parkedPost) }));') && live.includes("data.draft?.kind === 'post' ? '定时任务写好了草稿，等你看' : '定时任务停在了这一步'")
    && live.includes("decideParked(data.approvalId, parkedDraft ? 'send' : 'rerun', card, [rerun, drop])")
    && live.includes("const edits = decision === 'send' ? draftEdits(card, card.cardData || {}) : null;") && live.includes("'已经开始发了：照框里的字发，发完它会告诉你。'")
    && en.includes('"已经开始发了：照框里的字发，发完它会告诉你。"'), go);

  // --- 2. the card and what waits say the same ---------------------------------------------------------------------
  const q2 = new AP.ApprovalQueue({ timeoutMs: 60000 });
  const draft = { channel: 'X', kind: 'post', fields: [{ key: 'text', label: '正文', value: 'hi' }] };
  const p1 = q2.request({ turnId: 't1', botId: 'b', toolName: 'x_post', args: { text: 'hi' }, risk: 'HIGH', reason: 'x', unattended: true, draft });
  const p2 = q2.request({ turnId: 't2', botId: 'b', toolName: 'shell', args: {}, risk: 'MEDIUM', reason: 'x', unattended: true });
  const p3 = q2.request({ turnId: 't3', botId: 'other', toolName: 'x_post', args: { text: 'hi' }, risk: 'HIGH', reason: 'x', unattended: true, draft });
  const closed = q2.cancelOrphans('b');
  const left = q2.pendingRecords().map((r) => r.id);
  check('CARD95-4 a new message to a bot closes the draft a scheduled run of it left (the message is the answer: 「发」, 「改成…」), so its send button cannot send the post a second time; a parked step that is not a draft, and another bot\'s draft, stay. A card of a bot on another machine that the history drew as 「已收起」 while it still waits there gets its buttons (12-02: the card said 已收起, the header 「1 个操作等你确认」), and one that no longer waits there loses them',
    closed.length === 1 && closed[0].id === p1.record.id && closed[0].status === 'dismissed' && closed[0].note === AP.NEW_MESSAGE_NOTE
    && left.includes(p2.record.id) && left.includes(p3.record.id) && left.length === 2
    && groups.includes("if (drawn && item.status === 'awaiting_human' && !drawn.classList.contains('parked-open') && !drawn.dataset.decision) { drawn.replaceWith(buildApprovalCard(inboxCardData(item))); continue; }")
    && groups.includes("closeAnsweredElsewhere(open, '这张卡已经不在等你了。');") && live.includes('if (isRemoteId(state.botId) && !isGroupMode()) appendRemoteCards(); // 1.5.95')
    && live.includes("card.classList.remove('parked-open'); // 1.5.95"), JSON.stringify({ closed: closed.map((c) => [c.id, c.status]), left }));

  // --- 3. which run of the task this is ----------------------------------------------------------------------------
  const slot = S.routineSlotNote({ name: 'X 发帖', timezone: 'Asia/Shanghai' }, new Date('2026-12-02T12:30:00Z'));
  const slotLa = S.routineSlotNote({ name: 'X 发帖', timezone: 'America/Los_Angeles' }, new Date('2026-12-02T12:30:00Z'));
  check('SLOT95-5 a scheduled run is told which run it is by the task\'s own clock - 「在 12/02周三 20:30（Asia/Shanghai） 的这一轮」 - and not to go by the machine\'s date command (12-02: on a server in another timezone the 20:30 run wrote the 11:00 subject); a task with no timezone still gets a time',
    slot.includes('「X 发帖」') && slot.includes('20:30') && slot.includes('（Asia/Shanghai）') && slot.includes('不要用机器上的 date 命令') && slotLa.includes('04:30')
    && /\d\d:\d\d/.test(S.routineSlotNote({ name: 'a' })) && server.includes("hiddenNote: [routineSlotNote(routine), changeNote(strict)].filter(Boolean).join('\\n\\n'),"), `${slot} | ${slotLa}`);

  // --- 4. a hand-off always says how it stands -----------------------------------------------------------------------
  const grab = (name) => side.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0] || '';
  let F = {};
  try {
    F = new Function('toolNameLabel', `const HANDOFF_WORDS = { done: '做完了', doing: '在做', failed: '没做成', waiting: '等你', handed: '已交接' }; const plainBotId = (id) => String(id || '').split('@')[0]; const STEP_LATE_S = 600;
      ${grab('handoffWord')}; ${grab('handoffStanding')}; ${grab('boardTaskFor')}; ${grab('boardDoingWords')}; return { handoffWord, handoffStanding, boardTaskFor, boardDoingWords };`)((t) => ({ shell: '运行命令' }[t] || t));
  } catch { /* shown below */ }
  const hs = F.handoffStanding ? [
    F.handoffStanding('', {}), F.handoffStanding('doing', {}), F.handoffStanding('done', {}),
    F.handoffStanding('done', { task: { status: 'failed' } }), F.handoffStanding('', { task: { status: 'waiting_human' } }), F.handoffStanding('', { task: { status: 'doing' } }), F.handoffStanding('doing', { task: { status: 'done' } }),
    F.handoffStanding('done', { task: { status: 'skipped' } }),
    F.handoffStanding('done', { last: true, att: { failed: { status: 'error' } } }), F.handoffStanding('', { last: true, att: { needsYou: true } }), F.handoffStanding('', { last: true, att: { asking: { count: 1 } } }),
    F.handoffStanding('doing', { last: true, att: { working: true, failed: { status: 'error' } } }), F.handoffStanding('', { last: false, att: { failed: { status: 'error' } } }),
  ] : [];
  const plan = { tasks: [{ id: 't1', owner: 'a', status: 'done' }, { id: 't2', owner: 'b@cloud', status: 'failed' }, { id: 't3', owner: 'a', status: 'doing' }] };
  const rows = F.boardTaskFor ? [F.boardTaskFor(plan, 'a', 0)?.id, F.boardTaskFor(plan, 'a', 1)?.id, F.boardTaskFor(plan, 'a', 2), F.boardTaskFor(plan, 'b', 3)?.id, F.boardTaskFor(plan, 'b@cloud', 0)?.id, F.boardTaskFor(null, 'a', 0), F.boardTaskFor(plan, 'nobody', 0)] : [];
  check('HAND95-6 a hand-off\'s line always ends in how it stands: 在做 / 做完了 / 没做成 / 等你, and 已交接 when nothing more is known (before: only the first two, and nothing when it was neither - a failed one looked like one never begun). The board\'s row of the one who took it is the real result when there is one; the newest hand-off also takes what the chat waits on or failed at, an older one does not; a row called off keeps what the messages say',
    JSON.stringify(hs) === JSON.stringify(['handed', 'doing', 'done', 'failed', 'waiting', 'doing', 'done', 'done', 'failed', 'waiting', 'waiting', 'doing', 'handed'])
    && JSON.stringify(rows) === JSON.stringify(['t1', 't3', null, 't2', 't2', null, null])
    && ['done', 'doing', 'failed', 'waiting', 'handed'].map(F.handoffWord).join() === '做完了,在做,没做成,等你,已交接' && F.handoffWord('') === ''
    && groups.includes('  groupHandoffStandings(items); // 1.5.95') && chat.includes('chatHandoffStandings(items); // 1.5.95')
    && groups.includes('if (handoffWord(progress)) head.appendChild(el(\'span\', `handoff-state ${progress}`, handoffWord(progress)));')
    && ['failed', 'waiting', 'handed'].every((k) => css.includes(`.handoff-state.${k} {`)) && en.includes('"已交接": "handed over",'), JSON.stringify({ hs, rows }));

  // --- 5. a board row at work says what it is at -------------------------------------------------------------------
  const now = Date.now();
  const active = new Map([['t1', { botId: 'art', working: true, steps: 12, startedAt: now - 300000, step: { name: 'shell', startedAt: now - 45000 } }], ['t2', { botId: 'pub', working: true, steps: 3, startedAt: now - 900000, step: null }]]);
  const working = S.groupWorking(active, new Set(['art', 'pub']), new Map(), now);
  const words = F.boardDoingWords ? [
    F.boardDoingWords({ tool: 'shell', steps: 12, since: 300, stepSince: 45 }), F.boardDoingWords({ tool: '', steps: 0, since: 20, stepSince: 0 }),
    F.boardDoingWords({ tool: 'shell', steps: 30, since: 2000, stepSince: 725 }), F.boardDoingWords(null),
  ] : [];
  check('BOARD95-7 a board row in work says what its owner is at and for how long - 「正在运行命令 · 第 12 步 · 已 5 分钟」 - from what the group already asks every few seconds (no message in the group for it); a single step that has taken ten minutes says so in amber, with what to do in its tip. The hub tells how long the step it is on has taken',
    working[0].stepSince === 45 && working[1].stepSince === 0 && working[0].since === 300
    && JSON.stringify(words) === JSON.stringify([{ text: '正在运行命令 · 第 12 步 · 已 5 分钟', late: false }, { text: '正在想', late: false }, { text: '正在运行命令 · 第 30 步 · 这一步已经 12 分钟了，可能卡住了', late: true }, { text: '', late: false }])
    && groups.includes("if (!solo && t.status === 'doing' && !away) { row.dataset.owner = t.owner; boardDoing(row); } // 1.5.95") && side.includes('      drawBoardDoing(); // 1.5.95')
    && css.includes('.plan-task-text small.plan-doing.late {'), JSON.stringify({ working, words }));

  // --- 6. the daily briefing's settings live in 设置 → 主动 ----------------------------------------------------------
  const sec = page.slice(page.indexOf('<section class="dsec" id="sec-initiative">'), page.indexOf('<section class="dsec" id="sec-memory">'));
  const pane = page.slice(page.indexOf('id="pane-activity"'), page.indexOf('id="routine-form-card"'));
  check('BRIEF95-8 the daily briefing\'s switch, time, 「同时发到飞书」 and 「现在试一次」 are in 设置 → 主动, under the short daily note, and are this machine\'s; the 任务 panel keeps one line - 「每日简报：每天 08:30 · 去设置」 - and for a chat on another machine says that machine\'s and that it is changed there (never this machine\'s in its place)',
    ['brief-on', 'brief-time', 'brief-feishu', 'brief-try', 'brief-note', 'brief-vs-nudge'].every((id) => sec.includes(`id="${id}"`) && !pane.includes(`id="${id}"`))
    && sec.indexOf('id="nudge-card"') < sec.indexOf('id="briefing-card"') && pane.includes('<div class="brief-line tiny muted" id="brief-line" hidden></div>')
    && rts.includes("const b = machine ? await api('/api/briefing').catch(() => null) : shown;") && rts.includes('briefLine($(\'brief-line\'), shown, machine);')
    && rts.includes("const b = await api('/api/briefing', { method: 'PUT',") && rts.includes("go.addEventListener('click', (event) => { event.preventDefault(); openSettings('sec-initiative'); });")
    && rts.includes("if (machine) { line.appendChild(el('span', null, '在那台机器的设置里改')); return; }")
    && wiring.includes('const res = await api(`/api/routines/${encodeURIComponent(b.routineId)}/test`, { method: \'POST\', body: {} }); // this machine\'s (1.5.95)')
    && !page.includes('data-open-initiative'), '');

  // --- 7. the demo asks once, with a real card ------------------------------------------------------------------------
  const tidy = M.demoPlan('看看我的下载文件夹，按类型整理');
  const move = tidy.find((s) => s.tool === 'shell');
  check('DEMO95-9 the tidy demo a new user sees first asks before it moves its sample files, with a real card (「允许这一次」 moves them, 「不要」 leaves them and the step is not ticked off as done) - at 标准 it used to move them unasked and only tell about the card. The mark on that step can only add a question: a step that already asks is unchanged, and no other step carries it',
    move?.ask === true && tidy.filter((s) => s.ask).length === 1 && /点「允许这一次」我就移，点「不要」就不动/.test(move.say || '')
    && modelSrc.includes('...(step.ask ? { demoAsk: true } : {}), // 1.5.95') && modelSrc.includes("{ tool: 'task_step', args: { step: step0.args.step, status: 'skipped', note: '你没同意，这一步没做' } }")
    && (await readText('../src/agent.mjs')).includes("if (call.demoAsk === true && verdict.decision === DECISION.AUTO) verdict = { ...verdict, decision: DECISION.ASK, reason: '演示：真用的时候，动你自己的文件之前就是这样先问你' };")
    && !modelSrc.includes('所以没有问你就移了'), JSON.stringify(move?.say || ''));

  try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* a temp folder */ }
}
