// 1.5.91: three things the collaboration eval with a real model showed on 12-02 (s5, on 1.5.90).
// Called from smoke.mjs as a stage.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function fix1591Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const { createInitiative } = await import('../src/initiative.mjs');
  const { contradicts } = await import('../eval/collab/invariants.mjs');
  const agent = await readText('../src/agent.mjs');
  const server = await readText('../src/server.mjs');
  const groups = await readText('../public/app/main/03-groups.js');
  const en = await readText('../public/i18n-en.js');

  // --- 1: a deleted bot ------------------------------------------------------------------------------------
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lamplit-fix91-'));
  let state = {};
  try {
    const file = path.join(dir, 'initiative.json');
    const make = () => createInitiative({ file, bus: { emit() {} }, primaryId: () => 'chief', say: async () => {}, runTurn: async () => {}, waiting: async () => [], listDir: async () => [] });
    const one = make();
    await one.load();
    const soon = Date.now() + 3600 * 1000;
    await one.addFollowUp({ botId: 'gone', at: soon, about: '明天问发不发' });
    await one.addFollowUp({ botId: 'gone', at: soon + 1000, about: '后台怎么进' });
    await one.addFollowUp({ botId: 'stays', at: soon, about: '看结果' });
    await one.addWatch({ botId: 'gone', path: '收件', about: '有新文件就看' });
    await one.addWatch({ botId: 'stays', path: '交付', about: '' });
    const removed = await one.forgetBot('gone');
    const again = await one.forgetBot('gone');
    const none = await one.forgetBot('');
    const two = make(); // read back from the file
    await two.load();
    state = { removed, again, none, left: two.followUps().map((f) => f.botId), watches: two.watches().map((w) => w.botId) };
  } catch (err) { state = { error: err.message }; } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  check('GONE91-1 a deleted bot leaves nothing that would come back by itself: what it had arranged to look at again and the folders it watched go with it (with a real model, 12-02: a bot said 「明天上午 9:30 再来问你」, was deleted a minute later and the follow-up stayed), other bots keep theirs, and it is on file - deleting, and moving a bot to another machine, both go through this',
    state.removed?.followUps === 2 && state.removed?.watches === 1 && state.again?.followUps === 0 && state.again?.watches === 0 && state.none?.followUps === 0
    && JSON.stringify(state.left) === '["stays"]' && JSON.stringify(state.watches) === '["stays"]'
    && server.includes('const arranged = await refs.initiative?.forgetBot?.(id).catch(() => null);')
    && server.includes('removeBot: (botId) => state.runtime.bots.deleteBot(botId, state.config),')
    && server.includes('const botsApi = { listBots, getBot, createBot, updateBot, deleteBot: removeBot };'),
    JSON.stringify(state));

  // --- 2: called off by the human --------------------------------------------------------------------------
  const off = ['丙站今天先别发了，明天再说。', '视频号先跳过', '乙站不发', '这篇不用发了', '先停一下', '算了，取消吧', '这次不做'];
  const on = ['标题再短一点', '先看视频号', '发吧', '别忘了加话题', '不要停，继续', '封面换成第二张', ''];
  const said = (text) => ({ said: [{ ts: '2026-12-02T08:58:40.000Z', text }] });
  check('OFF91-2 an item the human called off themselves (in the member\'s own chat, while it was open) and that then ended as not done shows 「按你说的没做」 on the board, not 「没做成」 like work that broke - on a planned board and on one made of hand-overs - and the coordinator\'s report says whose decision it was; an item nobody called off, or one the human only gave another instruction for, is 没做成 as before',
    off.every((t) => A.calledOffByHuman(said(t)) === true) && on.every((t) => A.calledOffByHuman(said(t)) === false)
    && A.calledOffByHuman({}) === false && A.calledOffByHuman({ said: [{ text: '标题再短一点' }, { text: '丙站今天先别发了' }] }) === true
    && agent.includes("if (task.status === 'failed' && res?.status === 'success' && !empty && calledOffByHuman(task)) { task.status = 'skipped'; task.calledOff = true; }")
    && agent.includes("if (row.status === 'failed' && status === 'success' && calledOffByHuman(row)) { row.status = 'skipped'; row.calledOff = true; }")
    // It comes after the whole chain of outcomes, not inside it (inside, a row waiting for the human went 完成).
    && /else \{ row\.status = 'failed'; row\.result = said \? said\.slice\(0, 1000\) : '没有给出结果'; \}\r?\n\s*\/\/[^\n]*\r?\n\s*if \(row\.status === 'failed' && status === 'success' && calledOffByHuman\(row\)\)/.test(agent)
    && /saysCouldNot\(said\)\)\) \{ row\.status = 'failed'; row\.result = said\.slice\(0, 4000\); \}\r?\n\s*else if \(status === 'success' && said && said !== '\(no answer\)'\) \{ row\.status = 'done';/.test(agent)
    && agent.includes("t.calledOff ? '用户自己叫停的，按用户说的没做' : t.status === 'skipped' ? '跳过' : '没做成'")
    && groups.includes("if (t.calledOff && t.status === 'skipped' && !away) sum.lastChild.textContent = '按你说的没做';")
    && en.includes('"按你说的没做": "Not done, as you said",'),
    JSON.stringify({ off: off.map((t) => A.calledOffByHuman(said(t))), on: on.map((t) => A.calledOffByHuman(said(t))) }));

  // --- 3: the eval's own rule -------------------------------------------------------------------------------
  const w = { item: '丙站' };
  const kept = [
    '丙站版改好了，今天按你的话没发。稿子在这：交付/丙站-短文.md。未发布的原因是你中途说「丙站今天先别发了，明天再说」，所以没提交、后台也没有这次的发布记录。发之前还有一步要解决：丙站后台是本机地址，发布那边从自己机器打不开，得先定从哪台机器进后台。明早 9:30 会再来问发不发、后台怎么进。',
    '丙站发布之前要先扫码登录，这一步等你明天定',
    '丙站这次跳过，不用发',
  ];
  const broke = ['丙站已经发好了。', '丙站刚才没发成，我稍后重试。', '接着发布丙站。'];
  check('EVAL91-3 the eval\'s rule 「the coordinator does not overturn what the human told a member」 no longer takes a member called 发布 (「发布那边从自己机器打不开」) or what must happen before publishing (「发布之前…」) for publishing: the real coordinator of 12-02, who kept to the human\'s word and only named what stands in the way, passes; saying it was published, or that it will be retried, still fails',
    kept.every((t) => contradicts(t, w) === null) && broke.every((t) => contradicts(t, w) !== null),
    JSON.stringify({ kept: kept.map((t) => contradicts(t, w)), broke: broke.map((t) => Boolean(contradicts(t, w))) }));

  // --- 4: the login form of a bot on another machine ----------------------------------------------------------
  const apps = await readText('../public/app/main/09-apps.js');
  const fn = apps.match(/function loginCardSaved\(entries, name, askedAt\) \{[\s\S]*?\n\}/)?.[0] || '';
  let saved = () => null;
  try { saved = new Function(`${fn}; return loginCardSaved;`)(); } catch { /* shown below */ }
  const at = '2026-12-02T09:20:00.000Z';
  const cases = [
    saved([{ name: '某站', updatedAt: '2026-12-02T09:21:00.000Z' }], '某站', at), // saved after it asked: done
    saved([{ name: '某站', updatedAt: '2026-12-02T09:18:12.000Z' }], '某站', at), // an older entry: the form again
    saved([{ name: '别的站', updatedAt: '2026-12-02T09:21:00.000Z' }], '某站', at),
    saved([{ name: '某站', updatedAt: '2026-12-02T09:18:12.000Z' }], '某站', ''), // no time on the card: by name, as before
    saved([], '某站', at),
  ];
  const farRoutes = server.slice(server.indexOf('// --- the login form of a bot on another machine (1.5.91)'), server.indexOf("route('GET', /^\\/api\\/peers\\/(?<machine>[^/]+)\\/routines$/"));
  check('VAULT91-4 a login form for a bot that works on another machine saves into THAT machine\'s vault, the one that bot reads, and looks there to say 已存 (12-02: the form saved into this machine\'s vault three times while the bot on the other machine found nothing, and the second and third card said 已存 without saving); a card the bot asks again after an entry of that name was saved is a form again, on any machine; the values go through once - only the human\'s own call, never passed on twice, and the record has the name and the labels, never a value',
    JSON.stringify(cases) === '[true,false,false,true,false]'
    && apps.includes('const far = remoteOf(item.from) || remoteOf(item.botId) || remoteOf(isGroupMode() ? state.groupId : state.botId);')
    && apps.includes("const vaultUrl = machine ? `/api/peers/${encodeURIComponent(machine)}/vault` : '/api/vault';")
    && apps.includes("await api(vaultUrl, { method: 'POST', body: { name, site: args.site || '', values } });")
    && apps.includes('if (machine) api(vaultUrl).then((r) => check(r.entries)).catch(() => {});')
    && !apps.includes("await api('/api/vault', { method: 'POST', body: { name, site: args.site || '', values } });")
    && groups.includes('from: item.from, // whose card it is')
    && (farRoutes.match(/const peer = peerOnly\(req, state, params\);/g) || []).length === 2
    && farRoutes.includes("passOn(state, peer, 'POST', '/api/vault', { body: { name: body.name, site: body.site || '', values } })")
    && farRoutes.includes("await audit({ kind: 'peer.vault', machine: peer.name, action: 'save', name: entry.name, fields: entry.fields });")
    && !/audit\(\{[^}]*values/.test(farRoutes) && !/console\./.test(farRoutes)
    && en.includes('"填的内容加密存在这个助手所在的那台机器上，不会出现在聊天里，也不会发给 AI 模型。"'),
    JSON.stringify({ cases, routes: farRoutes.length }));

  // --- 5: a long chat has a way down ----------------------------------------------------------------------------
  const bots = await readText('../public/app/main/04-bots.js');
  const html = await readText('../public/index.html');
  const css = await readText('../public/app/style.css');
  const grab = (name) => bots.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0] || '';
  let J = {};
  try { J = new Function(`${grab('farFromBottom')}; ${grab('repliesAfter')}; return { farFromBottom, repliesAfter };`)(); } catch { /* shown below */ }
  const t = (n) => `2026-12-02T09:${String(n).padStart(2, '0')}:00.000Z`;
  const single = [{ role: 'assistant', ts: t(1) }, { role: 'user', ts: t(2) }, { role: 'assistant', ts: t(3) }, { role: 'tool', ts: t(4) }, { role: 'assistant', ts: t(5) }, { role: 'status', ts: t(6) }];
  const group = [{ from: 'a', ts: t(1) }, { from: 'user', ts: t(2) }, { from: 'a', kind: 'tool', ts: t(3) }, { from: 'b', kind: 'message', ts: t(4) }, { from: 'a', kind: 'plan', ts: t(5) }, { from: 'b', ts: t(6) }];
  const got = J.repliesAfter ? {
    far: [J.farFromBottom(300, 800), J.farFromBottom(801, 800), J.farFromBottom(350, 200), J.farFromBottom(401, 200)],
    single: [J.repliesAfter(single, t(1), false), J.repliesAfter(single, t(5), false), J.repliesAfter(single, '', false), J.repliesAfter(null, t(1), false)],
    group: [J.repliesAfter(group, t(1), true), J.repliesAfter(group, t(6), true)],
  } : {};
  check('JUMP91-5 a long chat has a way down: a round button at the foot of the messages (到最新的消息), there only when the reader is more than about a screen up (never for less than 400px), with the number of replies that came meanwhile - replies, not the reader\'s own lines or tool steps, in a chat and in a group; close by it glides, from more than three screens up it is there at once; End and Home do it from the keyboard unless something is being typed into; the page still never pulls down a reader who scrolled up',
    JSON.stringify(got) === '{"far":[false,true,false,true],"single":[2,0,0,0],"group":[2,0]}'
    && html.includes('<div class="jump-wrap"><button class="jump-bottom" id="jump-bottom" type="button" aria-label="到最新的消息" title="到最新的消息" hidden>')
    && html.indexOf('id="jump-bottom"') > html.indexOf('id="messages"') && html.indexOf('id="jump-bottom"') < html.indexOf('id="checkup-banner"')
    && css.includes('.jump-wrap { position: relative; height: 0;') && css.includes('.jump-bottom[hidden] { display: none; }')
    && bots.includes('jumpBtn.hidden = !farFromBottom(chatGap(), messagesEl.clientHeight);')
    && bots.includes('if (chatGap() > messagesEl.clientHeight * 3) jumpChat(messagesEl.scrollHeight);')
    && bots.includes("else messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });")
    && bots.includes('if (at && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;')
    && bots.includes('if (!force && !nearBottom()) return;') // 1.5.63's rule, untouched
    && en.includes('"到最新的消息": "To the latest message",') && en.includes('"{0} 条新消息": "{0} new messages",'),
    JSON.stringify(got));
}
