// 1.5.90: five things the app said twice, said wrongly or said for nothing - from walking the product as a
// person (12-01) and from the collaboration eval with a real model (12-02). Called from smoke.mjs as a stage.
import vm from 'node:vm';

export async function fix1590Checks({ check, readText }) {
  const N = await import('../src/netguard.mjs');
  const A = await import('../src/agent.mjs');
  const S = await import('../src/server.mjs');
  const agent = await readText('../src/agent.mjs');
  const server = await readText('../src/server.mjs');
  const browser = await readText('../src/browser.mjs');
  const tools = await readText('../src/tools.mjs');
  const netguard = await readText('../src/netguard.mjs');
  const cards = await readText('../public/app/main/07b-cards.js');
  const wiring = await readText('../public/app/main/12-wiring.js');
  const groups = await readText('../public/app/main/03-groups.js');
  const css = await readText('../public/app/style.css');

  // --- 1: a refused address ------------------------------------------------------------------------------
  const saved = process.env.ALLOW_PRIVATE;
  delete process.env.ALLOW_PRIVATE;
  const refusals = [];
  try {
    for (const url of ['http://localhost:8080/x', 'http://127.0.0.1/', 'http://192.168.1.20/admin']) {
      try { await N.assertPublicUrl(url); refusals.push('opened'); } catch (err) { refusals.push(`${err.code}|${err.message}`); }
    }
    try { await N.assertPublicUrl('http://nas.example/', { lookup: async () => [{ address: '10.0.0.7' }] }); refusals.push('opened'); } catch (err) { refusals.push(`${err.code}|${err.message}`); }
  } finally { if (saved === undefined) delete process.env.ALLOW_PRIVATE; else process.env.ALLOW_PRIVATE = saved; }
  const said = N.privateBlockedText('192.168.1.20');
  check('NET90-1 an address on this computer or in the home network is refused as before, and what the assistant is told no longer names a variable to set (with a real model it passed 「ALLOW_PRIVATE=1」 on to the human as if it were a switch): it says the protection is always on, to say so in plain words, and to go on another way - the same text from the browser, the fetch tool and the name check',
    refusals.length === 4 && refusals.every((r) => r.startsWith('PRIVATE_HOST_BLOCKED|') && !/ALLOW_PRIVATE/.test(r) && /always on/.test(r))
    && said.startsWith('192.168.1.20 is on this computer or inside the home network.') && /do not name an error code or a variable/.test(said) && /go on with what can be done another way/.test(said)
    && ![browser, tools].some((t) => /Set ALLOW_PRIVATE=1|set ALLOW_PRIVATE=1|unless ALLOW_PRIVATE=1/.test(t))
    && (browser.match(/privateBlockedText\(/g) || []).length === 2 && (tools.match(/privateBlockedText\(/g) || []).length === 1 && (netguard.match(/privateBlockedText\(/g) || []).length === 3,
    JSON.stringify(refusals).slice(0, 400));

  // --- 2: the line beside a takeover card ------------------------------------------------------------------
  const at = cards.indexOf('function saidOnTakeoverCard');
  const ctx = {};
  vm.runInNewContext(`${cards.slice(at)}\nthis.f = saidOnTakeoverCard;`, ctx);
  const why = '在打开的甲站登录页扫码登录';
  const same = [
    `需要你接管一下屏幕：${why}\n\n点下面的「接管屏幕」，弄好后点「我弄好了，继续」。`,
    `等你接管屏幕：${why}`,
    `  等你接管屏幕：${why}  `,
  ];
  const more = [
    `等你接管屏幕：${why}。另外封面我已经换好了，在 交付/封面.png`,
    `需要你接管一下屏幕：在乙站后台输入验证码`,
    `我先把稿子写好了。等你接管屏幕：${why}`,
    '', why,
  ];
  check('CARD90-2 the takeover card says what to do, so the line next to it that only says the same again (the app\'s own 「需要你接管一下屏幕：… 点下面的…」 and 「等你接管屏幕：…」 with that card\'s reason) is not shown a second time; a line that says anything more, or is about another reason, stays - and nothing is taken out of the record (Feishu and the phone\'s notice, which have no card, still get the words)',
    at > 0 && same.every((t) => ctx.f(t, why) === true) && more.every((t) => ctx.f(t, why) === false) && ctx.f(same[1], '') === false
    && wiring.includes("if (saidOnTakeoverCard(near.querySelector('.bubble')?.textContent, reason)) near.classList.add('said-on-card');")
    && wiring.includes("if (near === row || near.classList.contains('user') || near.querySelector('.takeover-card')) continue;")
    && css.includes('.row.said-on-card { display: none; }')
    && agent.includes('summary = `等你接管屏幕：${what}`;'),
    JSON.stringify({ same: same.map((t) => ctx.f(t, why)), more: more.map((t) => ctx.f(t, why)) }));

  // --- 3: a member cut off from its machine ----------------------------------------------------------------
  const line = A.cutOffLine('发布', '书房电脑');
  check('CUT90-3 a member whose machine dropped while it worked: the group gets the fact under its name (「…做到一半时和「书房电脑」断开了，这一轮没做完」) and nothing to do - what that machine wrote into its own chat on waking (「…需要的话再跟我说一次」) stood right above the coordinator\'s 「要我让它重做吗？（回「重做」或「不用了」）」, two different things to do about one event; the coordinator\'s line is the one that asks',
    line === '（「发布」做到一半时和「书房电脑」断开了，这一轮没做完。）' && !/再跟我说|重做/.test(line) && /那台机器/.test(A.cutOffLine('发布', ''))
    && agent.includes('if (r.interrupted) summary = cutOffLine(member.name, member.remote.machine);')
    && agent.includes("text: r.interrupted ? summary : (r.reply || '（没有回答）') + fetchedNote(r.fetched, member.remote.machine), turnId: id });")
    && agent.includes('const ask = `「${who}」在做「${task.title}」的时候和「${machine}」断开了，要我让它重做吗？（回「重做」或「不用了」）`;'),
    line);

  // --- 4: a group's name in a narrow list ------------------------------------------------------------------
  check('NAME90-4 a group\'s name in a narrow list may take two lines like the line under it (beside a stack of faces it was cut to 「Lamplit 内容…」 while the line below had two), and the whole name shows on hover - on this machine\'s groups and on another machine\'s',
    css.includes('.group .bot-name-text { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }')
    && css.includes('.bot-name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }')
    && groups.includes("nameRow.appendChild(el('span', 'bot-name-text', group.name || '未命名群组')).title = group.name || '';")
    && groups.includes("nameRow.appendChild(el('span', 'bot-name-text', g.name || '未命名群组')).title = g.name || '';"), '');

  // --- 5: a machine that is back ---------------------------------------------------------------------------
  const t0 = 1_800_000_000_000;
  check('BACK90-5 「…又连上了」 is said for a machine that was really away, not for one that restarted to update: away for less than five minutes (a restart, a blip) is not a notice, five minutes or more is; a machine never seen away is not announced',
    S.BACK_NOTICE_AFTER_MS === 5 * 60 * 1000
    && S.backWorthSaying(t0, t0 + 90 * 1000) === false && S.backWorthSaying(t0, t0 + 4 * 60 * 1000 + 59000) === false
    && S.backWorthSaying(t0, t0 + 5 * 60 * 1000) === true && S.backWorthSaying(t0, t0 + 3 * 3600 * 1000) === true
    && S.backWorthSaying(undefined, t0) === false
    && server.includes('if (was === false && m.online && backWorthSaying(awaySince, now)) state.initiative.push({ kind: \'machine_back\', text: `「${m.machine}」又连上了`, key: `back:${m.machine}` });')
    && server.includes('if (!m.online && !machineAwaySince.has(m.machine) && was !== undefined) machineAwaySince.set(m.machine, now);')
    && server.includes('if (m.online) machineAwaySince.delete(m.machine);'), '');
}
