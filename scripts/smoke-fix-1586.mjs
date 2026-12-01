// 1.5.86: what going through the product as a person showed (12-01), on the scenes the collaboration eval
// leaves behind: a group that published to three sites, a group whose member's machine dropped and came back.
// Called from smoke.mjs as a stage.

export async function fix1586Checks({ check, readText }) {
  const N = await import('../src/nudge.mjs');
  const G = await import('../src/groups.mjs');
  const A = await import('../src/agent.mjs');
  const agent = await readText('../src/agent.mjs');
  const wiring = await readText('../public/app/main/12-wiring.js');
  const run = await readText('../eval/collab/run.mjs');

  const one = N.buildNudge({ unread: [{ name: '发布', what: '' }], now: new Date(2026, 11, 1, 20, 54).getTime() });
  const all = N.buildNudge({ cards: [{ botName: '发布', what: '发一条帖子' }], unread: [{ name: '研究' }], queued: [{ machine: '书房电脑', count: 2 }], now: new Date(2026, 11, 1, 9, 0).getTime() });
  check('UX86-1 the greeting says each thing once: the first line counts what waits (「1 件做完了你还没看」), the lines under it name who - not the same count and words again one line down',
    one.split('\n')[0] === '晚上好，1 件做完了你还没看：' && one.split('\n')[1] === '- 做完了还没看：发布' && (one.match(/1 件做完了你还没看/g) || []).length === 1
    && /^早上好，1 件等你点头，1 件做完了你还没看，2 条消息在排队：/.test(all) && /\n- 等你点头：发布：发一条帖子/.test(all) && /\n- 做完了还没看：研究/.test(all) && /\n- 在排队：2 条，等「书房电脑」开机/.test(all)
    && N.buildNudge({}) === '', JSON.stringify([one, all]));

  const tool = G.publicGroupMessage({ id: 'm1', ts: 't', kind: 'tool', from: 'pub', name: 'request_takeover', args: { reason: '在打开的甲站登录页扫码登录', secret: 'x' } });
  const other = G.publicGroupMessage({ id: 'm2', ts: 't', kind: 'tool', from: 'pub', name: 'fs_write', args: { path: 'a.md', content: 'long' } });
  // Written and read back: the record itself keeps the sentence (the first try kept it only on the way out).
  const gid = 'ux86-' + Date.now().toString(36);
  const kept = await G.appendGroupMessage(gid, { kind: 'tool', from: 'pub', name: 'request_takeover', args: { reason: ' 在打开的甲站登录页扫码登录 ', secret: 'x' } });
  const keptOther = await G.appendGroupMessage(gid, { kind: 'tool', from: 'pub', name: 'fs_write', args: { path: 'a.md' } });
  const readBack = (await G.readGroupMessages(gid)).map(G.publicGroupMessage)[0]?.args?.reason || '';
  await (await import('node:fs/promises')).rm(G.groupMessagesFile(gid), { force: true }).catch(() => {});
  check('UX86-2 in a group, the card that hands the screen to the human says what they are to do (it said 「完成这一步」, with the sentence in a bubble under it): the group\'s record keeps that one sentence for the two cards the human acts on, and only that - another step\'s arguments still stay out of the group',
    tool.args?.reason === '在打开的甲站登录页扫码登录' && Object.keys(tool.args).join() === 'reason' && other.args === undefined
    && kept.args?.reason === '在打开的甲站登录页扫码登录' && Object.keys(kept.args).join() === 'reason' && keptOther.args === undefined && readBack === '在打开的甲站登录页扫码登录'
    && agent.includes("const ask = name === 'request_takeover' || name === 'request_login' ? { args: { reason: String(args?.reason || args?.site || args?.name || '').slice(0, 200) } } : {};")
    && agent.includes("await this.recordGroupMessage(ctx.group.id, { kind: 'tool', from: bot.id, name, turnId, ...ask });"), JSON.stringify([tool, other]));

  check('UX86-3 a coordinator that stopped on the same step three times tells the group so in words, with what to do next - not the English line of the log as its last word; and a bot whose turn a restart cut off speaks of itself as 「我」',
    /重复了 3 次/.test(A.STUCK_IN_GROUP) && /回一句「继续」/.test(A.STUCK_IN_GROUP) && !/[A-Za-z_]{4,}/.test(A.STUCK_IN_GROUP)
    && agent.includes('const said = /^Stopped: repeated /.test(summary) ? STUCK_IN_GROUP : stripOwnTag(summary, bot.name);')
    && agent.includes('如果我当时在等你批准，那张卡片还在「动态」里。') && !agent.includes('如果它当时在等你批准'), A.STUCK_IN_GROUP);

  check('UX86-4 a card that handed the screen over is settled once the human has answered after it: marked as done, its two buttons gone (they stayed lit on steps finished long ago, and 「我弄好了，继续」 sent a go-on to a bot that waited for nothing); the one still waiting keeps them, and a login card is left as it is',
    wiring.includes("const card = row.querySelector('.takeover-card:not(.login-card):not(.settled)');") && wiring.includes('if (!card || i > lastOfHuman) return;')
    && wiring.includes("card.querySelector('.btn-row')?.remove();") && wiring.includes("title.textContent = '已处理 · 接管屏幕';")
    && wiring.includes('.observe(messagesEl, { childList: true });'), '');

  const C = await import('../src/crossmachine.mjs');
  const live = await readText('../public/app/main/06-live.js');
  const cards = await readText('../public/app/main/07b-cards.js');
  const chat = await readText('../public/app/main/05-chat.js');
  const feishu = await readText('../src/feishu.mjs');
  const listed = C.pathsIn('改好了 3 份：交付/简历-j1.md、交付/简历-j3.md、交付/简历-j5.md；另见 交付/岗位.md');
  check('UX86-6 files a reply lists with 、 or ； are all found, not only the first (「交付/简历-j1.md、交付/简历-j3.md、交付/简历-j5.md」 showed one card and carried one file to another machine): the same rule where a reply\'s files become cards, where they are carried along to another machine, and where they go out to Feishu',
    listed.join() === '交付/简历-j1.md,交付/简历-j3.md,交付/简历-j5.md,交付/岗位.md'
    && C.pathsIn('见 a/b.md, c/d.txt').join() === 'a/b.md,c/d.txt' && C.pathsIn('没有路径的话').length === 0
    && chat.includes('（「：:，,、；;]') && feishu.includes('（「：:，,、；;]'), JSON.stringify(listed));

  check('UX86-7 an answered card in the history says which one it was - the title of what it was about and where it was going (three drafts answered in a row read the same line three times, the rest only as JSON behind 技术细节); a card that still waits, and one with its draft in boxes, are as before',
    live.includes("if (resolved && !data.draft) { const what = answeredWhat(data.args); if (what) card.appendChild(el('div', 'approval-what', what)); }")
    && cards.includes('const title = flat(a.title) || flat(a.subject) || flat(a.name);') && cards.includes("const place = flat(a.channel) || flat(a.site) || flat(a.to);"), '');

  check('UX86-8 the line that says work was given out fits how it was given: one item to one member is 「交给某某来做」, several items to one member 「都由某某来做」, and only several members get 「分别负责」 (a single item read 「分成 1 项，由评测-整理分别负责」)',
    A.boardSay(1, ['整理']) === '交给整理来做，做完我来汇总。' && A.boardSay(3, ['整理']) === '分成 3 项，都由整理来做，做完我来汇总。'
    && A.boardSay(2, ['文案', '发布']) === '分成 2 项，由文案、发布分别负责，做完我来汇总。' && agent.includes('say: boardSay(made.plan.tasks.length, owners)'), A.boardSay(1, ['整理']));

  const index = await readText('../public/index.html');
  check('UX86-9 on the real window: the words in the search box fit its width (the 「找助手或群组，也搜聊天记录」 of 1.5.84 was cut off in the sidebar), and a notice the app wrote itself (「某台机器又连上了」) has no 「朗读」 button',
    index.includes('placeholder="搜助手、群组、聊天记录"') && chat.includes('&& !system) bubble.appendChild(speakButton('), '');

  const CP = await import('../src/computer.mjs');
  const computer = await readText('../src/computer.mjs');
  check('UX86-10 a screen that cannot be captured is said in a sentence with what to do (unlock, wake the screen) - not the error text of PowerShell itself, which on a Chinese Windows is unreadable bytes with the path of the data folder in it, shown full screen where the screen should be; the raw text is kept apart for the log',
    /截不到/.test(CP.SCREEN_NOT_SEEN) && /解锁/.test(CP.SCREEN_NOT_SEEN) && !/[A-Za-z]{6,}/.test(CP.SCREEN_NOT_SEEN)
    && computer.includes("return { ok: false, reason: SCREEN_NOT_SEEN, detail: (ps.stderr || ps.stdout || 'powershell capture failed').trim().slice(0, 300) };"), CP.SCREEN_NOT_SEEN);

  const groupsPage = await readText('../public/app/main/03-groups.js');
  const sidebar = await readText('../public/app/main/04b-sidebar.js');
  check('UX86-11 work that is with a member on a machine that does not answer now is not shown as going on: the board says 「机器离线，等它回来」 instead of 「进行中」, and the line above the box says so instead of 「正在想」 (seen in the moment between the machine dropping and the coordinator noticing); work on this machine, and on a machine that answers, reads as before',
    groupsPage.includes("const away = t.status === 'doing' && ownerMachineOff(t.owner);") && groupsPage.includes("return at > 0 && machineOffline(String(owner).slice(at + 1));")
    && sidebar.includes("const doing = ownerMachineOff(w.botId) ? '它那台机器离线了，等它回来' :"), '');

  check('UX86-5 the collaboration eval can leave its hubs as a scenario ended - the group, its chat, the cards, the board - for a look in a browser before anything is cleaned up (EVAL_HOLD_FILE): how the above was found',
    run.includes('if (process.env.EVAL_HOLD_FILE) {') && run.includes('while (!fs.existsSync(flagFile) && Date.now() < until)'), '');
}
