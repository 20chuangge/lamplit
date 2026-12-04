// 1.5.106, from one machine's records of 12-04: a bot asked 「要不要我把它删掉？」, the human answered 「好」 - and
// three cards followed for that one draft. The yes had no 「删」 in it, so it granted nothing (「删吧」 and 「可以删」
// granted nothing either); the yes on a card stood for two minutes while the deletion took five; and a tick box
// whose label names the deletion asked once more. Here: a plain yes to a bot's own question that offers to delete
// is the order, at every way in the human's words have (the ways of smoke-door-15102.mjs); one yes on a card
// stands until that deletion is done; a card that was refused leaves nothing behind. And the menu of the 📎 keeps to
// its button when the window changes width.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export async function yes15106Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1200);
  const A = await import('../src/agent.mjs');
  const T = await import('../src/tools.mjs');
  const S = await import('../src/store.mjs');
  const G = await import('../src/groups.mjs');
  const { rig, WAYS } = await import('./smoke-door-15102.mjs');
  const agent = (await readText('../src/agent.mjs')).replace(/\r\n/g, '\n');
  const tools = (await readText('../src/tools.mjs')).replace(/\r\n/g, '\n');
  const folderJs = (await readText('../public/app/main/05b-folder.js')).replace(/\r\n/g, '\n');
  const wiring = (await readText('../public/app/main/12-wiring.js')).replace(/\r\n/g, '\n');
  const rand = () => Math.random().toString(36).slice(2, 8);

  // What the bot said last: something it noticed, and an offer to delete it.
  const Q = '两个平台都排好了。列表里还留着一个重复的草稿，和已经公开的那条是同一支，一直没删。要不要我把它删掉，避免以后混淆？';
  const says = (botId, text = Q, ts = new Date().toISOString()) => S.appendJsonl(S.sessionFile(botId), { ts, kind: 'assistant', text, final: true });

  // --- 1. the words ---------------------------------------------------------------------------------------------
  {
    const yes = ['好', '好的', '行', '可以', '嗯嗯', 'OK。', '好！', '没问题'].map((t) => A.YES_WORDS.test(t));
    const notYes = ['好的我看看再说', '好，发', '不好', '好吗', '可以先等等', ''].map((t) => A.YES_WORDS.test(t));
    const offers = [Q, '回收站里有 12 个旧文件。需要我清空回收站吗？', 'The old draft is still there. Should I delete it?'].map((t) => A.askedToDelete(t));
    const noOffer = [
      '那条已经删除了，你看可以吗？',
      '这条草稿是删掉，还是先留着？',
      '要不要我把它删掉？另外周报已经写好，放在 notes 里了。',
      '封面换好了，要不要我现在发布？',
      '要不要我付款后把旧订单删除？',
      '',
    ].map((t) => A.askedToDelete(t));
    const orders = ['删吧', '好，删吧', '可以删', '删它', '那条删吧'].map((t) => A.saidOrders(t).del);
    const noOrders = ['可以删吗', '不可以删', '别删吧', '先不删吧', '我看可以删', '能不能删'].map((t) => A.saidOrders(t).del);
    check('YES106-1 a plain yes is the whole message (「好」「行」「可以」「OK」, not 「好的我看看再说」 or 「好吗」), a bot\'s words offer to delete when they END on such a question (「要不要我把它删掉？」「需要我清空回收站吗？」 - not a question about what was done, not 「删掉还是留着？」, not one about publishing or paying, not one followed by other news), a yes alone grants nothing, and 「删吧」「可以删」「删它」 are orders like 「删掉」 while 「可以删吗」「不可以删」「别删吧」 are not',
      yes.every(Boolean) && notYes.every((v) => !v)
        && offers.every((q) => /删|清空|delete/i.test(q)) && offers[0] === '要不要我把它删掉，避免以后混淆？' && noOffer.every((q) => q === '')
        && orders.every(Boolean) && noOrders.every((v) => !v)
        && A.humanWords('好').del === false && A.humanWords('好').go === false && A.saidOrders('删掉重发').del === true,
      J({ yes, notYes, offers, noOffer, orders, noOrders }));
  }

  // --- 2. what the bot said last, read from where it was said; the door --------------------------------------
  {
    const r = await rig();
    try {
      const id = (n) => `y106${n}_${rand()}`;
      const door = async (botId, text = '好') => (await r.rt.humanSaid({ botId, text, cards: false })).words;
      const now = new Date().toISOString();
      const a = id('a'); await says(a); const plain = await door(a);
      // the message itself is already written down
      const b = id('b'); await says(b); await S.appendJsonl(S.sessionFile(b), { ts: now, kind: 'user', text: '好' }); const written = await door(b);
      // the human said something else in between
      const c = id('c'); await says(c); await S.appendJsonl(S.sessionFile(c), { ts: now, kind: 'user', text: '先看看今天的数据' }); const moved = await door(c);
      // half a day later
      const d = id('d'); await says(d, Q, new Date(Date.now() - 13 * 3600 * 1000).toISOString()); const old = await door(d);
      const e = id('e'); await says(e, '草稿已经整理好，放在 drafts 里了。'); const nothing = await door(e);
      // the lines a turn leaves after its answer (a step, the turn's end) do not hide it
      const f = id('f'); await says(f); await S.appendJsonl(S.sessionFile(f), { ts: now, kind: 'tool', name: 'task_finish', ok: true }); await S.appendJsonl(S.sessionFile(f), { ts: now, kind: 'turn', status: 'success' }); const behindSteps = await door(f);
      const g = id('g'); await says(g); const longer = await door(g, '好的我看看再说');
      const none = await door(id('h'));
      const stillThere = await r.rt.lastSaidToHuman({ botId: a, text: '好' });
      const tooLate = await r.rt.lastSaidToHuman({ botId: a, text: '好' }, Date.now() + 13 * 3600 * 1000);
      // a group, one member of it on another machine
      const group = { id: `y106g_${rand()}`, name: 'y106 组', coordinatorId: 'd2lead', members: [{ id: 'd2lead', name: '主理人' }, { id: 'd2pub', name: '发布' }, { id: 'far1', name: '远处的成员', remote: { machine: 'elsewhere', botId: 'x1' } }] };
      await G.appendGroupMessage(group.id, { kind: 'assistant', from: 'd2pub', text: Q });
      const inGroup = (await r.rt.humanSaid({ group, text: '好', cards: false })).words;
      const carried = r.rt.saidAfar?.get(`${group.id}:far1`)?.text;
      const stands = r.rt.humanOrderFor('d2pub');
      check('YES106-2 「好」 right after a bot\'s 「要不要我把它删掉？」 is read at the one door as the order to delete - the question is the last thing said in that bot\'s chat (also when the 「好」 itself is written down already, and behind the lines a turn leaves after its answer), or in the group; not when the human said something else in between, not half a day later, not after words that asked nothing, not for 「好的我看看再说」, not in an empty chat; in a group it stands for the members like 「删掉」 does, and to a member on another machine it travels as words its door reads',
        plain.del === true && plain.asked === '要不要我把它删掉，避免以后混淆？' && written.del === true && behindSteps.del === true
          && moved.del === false && old.del === false && nothing.del === false && longer.del === false && none.del === false
          && stillThere === Q && tooLate === ''
          && inGroup.del === true && carried === '好，删掉' && A.humanWords(carried).del === true && stands?.del === true && /删掉/.test(stands?.asked || '')
          && agent.includes('if (asked) Object.assign(w, { del: true, asked });'),
        J({ plain, written, behindSteps, moved, old, nothing, longer, none, tooLate, inGroup, carried, stands }));
    } finally { r.done(); }
  }

  // --- 3. the table: this rule at each way in ----------------------------------------------------------------
  for (const [name, way] of Object.entries(WAYS)) {
    if (name === 'group, member at work') continue;
    // said in a group on another machine: the hub there sends the words its door found (checked above)
    const afar = name === 'another machine, group there';
    const r = await rig();
    let res;
    try {
      await says('d2pub');
      await says('d2lead');
      await G.appendGroupMessage(r.group.id, { kind: 'assistant', from: 'd2pub', text: Q });
      r.plan.pub = ['删帖'];
      const running = way.busy ? await r.busyStart(() => r.rt.runTurn({ botId: 'd2pub', text: '把重复的那条处理一下', source: 'chat' })) : null;
      await way.say(r, afar ? '好，删掉' : '好');
      if (way.busy) { r.release(); await running.done; } else if (way.later) await r.work();
      const told = r.sawPub('这就是同意') && (afar || r.sawPub('回答的是刚才问他的', '要不要我把它删掉'));
      res = { ok: r.cards() === 0 && r.tapped.join('|') === '删帖' && told, got: { cards: r.cards(), tapped: r.tapped, told } };
    } catch (err) { res = { ok: false, got: { threw: String(err?.stack || err).slice(0, 500) } }; } finally { r.done(); }
    check(`YES106 [yes x ${name}] 「好」 after the bot's own 「要不要我把它删掉？」: the 「删帖」 on the page asks no card, and the bot is told what the yes answered`, res.ok === true, J(res.got));
  }

  // --- 4. beside the table: a yes to nothing ------------------------------------------------------------------
  {
    const r = await rig();
    try {
      await says('d2pub', '封面换好了，文案也改过了。');
      r.plan.pub = ['删帖'];
      await WAYS['own chat, free'].say(r, '好');
      const noQuestion = { cards: r.cards(), tapped: [...r.tapped] };
      check('YES106-4 「好」 when the bot had asked nothing about deleting grants nothing: the 「删帖」 on the page asks on a card as before, and unanswered it stays undone',
        noQuestion.cards === 1 && noQuestion.tapped.length === 0, J({ noQuestion }));
    } finally { r.done(); }
  }

  // --- 5. one yes on a card stands until that deletion is done; a refused card leaves nothing ------------------
  {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'yes106-'));
    try {
      const here = { currentUrl: async () => 'https://studio.example/videos?tab=drafts' };
      const elsewhere = { currentUrl: async () => 'https://shop.example/orders' };
      const unreadable = { currentUrl: async () => { throw new Error('no page'); } };
      const min = 60 * 1000;
      const ctx = { webHardAsked: 'delete' };
      await T.webHardYes(ctx, here);
      const kept = { ...ctx.webHardOk };
      const at = (ago, kind = 'delete', host = 'studio.example') => ({ webHardOk: { kind, at: Date.now() - ago, host } });
      const five = await T.webHardStands(at(5 * min), 'delete', here);
      const otherSite = await T.webHardStands(at(5 * min), 'delete', elsewhere);
      const eleven = await T.webHardStands(at(11 * min), 'delete', here);
      const noPage = await T.webHardStands(at(5 * min), 'delete', unreadable);
      const noHost = await T.webHardStands(at(5 * min, 'delete', ''), 'delete', here);
      const payFive = await T.webHardStands(at(5 * min, 'pay'), 'pay', here);
      const payOne = await T.webHardStands(at(1 * min, 'pay'), 'pay', here);
      const otherKind = await T.webHardStands(at(1 * min, 'delete'), 'pay', here);
      const oneMinuteAnywhere = await T.webHardStands(at(1 * min), 'delete', elsewhere);
      // a card that was refused: the step does not run, and the next harmless step must not take the yes for it
      const reg = T.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => null });
      const c2 = { workspaceDir: ws, botId: 'y106', bot: { id: 'y106' } };
      const asked = await reg.get('browser_eval').escalate({ expression: "document.querySelector('#rm').click() // 删除" }, c2);
      const flagged = c2.webHardAsked;
      const harmless = await reg.get('browser_eval').escalate({ expression: 'document.title' }, c2);
      await T.webHardYes(c2, here);
      const c3 = { workspaceDir: ws, botId: 'y106', bot: { id: 'y106' }, webHardAsked: 'delete' };
      const key = await reg.get('browser_press').escalate({ keys: 'Tab' }, c3);
      const count = (s) => tools.split(s).length - 1;
      check('YES106-5 the yes on a card is kept with the site it was given on and stands for that deletion ten minutes in this turn (12-04: five minutes on a tick box that would not tick, and the two minutes ran out twice) - not on another site, not when the page cannot be read, not after ten minutes, and never longer than two minutes for paying; a card that was refused leaves nothing behind (before: the next harmless step took it for the yes, and the deletion after it ran unasked)',
        kept.kind === 'delete' && kept.host === 'studio.example' && ctx.webHardAsked === undefined
          && five === true && otherSite === false && eleven === false && noPage === false && noHost === false
          && payFive === false && payOne === true && otherKind === false && oneMinuteAnywhere === true
          && asked?.webKind === 'delete' && flagged === 'delete' && harmless === null && c2.webHardAsked === undefined && c2.webHardOk === undefined
          && key === null && c3.webHardAsked === undefined
          && count('if (ctx) delete ctx.webHardAsked;') === 4 && count('await webHardStands(ctx, kind, browserManager(ctx))') === 4 && count('await webHardYes(ctx, browserManager(ctx));') === 4
          && tools.includes('const webHardCovered = (ctx, kind) => ctx?.webHardOk?.kind === kind && Date.now() - ctx.webHardOk.at < 120000;'),
        J({ kept, five, otherSite, eleven, noPage, noHost, payFive, payOne, otherKind, oneMinuteAnywhere, asked, flagged, harmless, left: c2.webHardOk || null, key }));
    } finally { fs.rmSync(ws, { recursive: true, force: true }); }
  }

  // --- 6. the menu of the 📎 keeps to its button ------------------------------------------------------------------
  {
    check('YES106-6 the open menu of the 📎 is put again when the window or the chat column changes width (12-04: opened in a narrow window, it stayed far left of the button once the window was wide)',
      folderJs.includes('function followAttachMenu() {\n  const menu = $(\'attach-menu\');\n  if (menu && !menu.hidden) placeAttachMenu(menu);\n}')
        && wiring.includes("window.addEventListener('resize', followAttachMenu);")
        && wiring.includes("new ResizeObserver(followAttachMenu).observe($('attach-btn').closest('.composer'));"),
      '');
  }
}
