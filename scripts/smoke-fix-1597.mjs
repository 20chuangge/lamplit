// 1.5.97: a menu drawn as plain rows can be pressed, a press that changes nothing says so and stops early,
// deleting or paying on a web page is asked first however it is pressed, a working bot told to do something
// says what it will do, and a long job with no checklist is asked to make one. From 12-02: a bot could publish
// a post and not delete it (the menu's rows had no ref), pressed one button for minutes until its turn ran out,
// pressed Delete from a page script with no card, and answered 「删掉重发」 with 「也收到了，和上一条一起看。」.
// Called from smoke.mjs as a stage; `--case browser` runs the real-browser part in a process of its own.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);

const PAGE = `<!doctype html><title>t1597</title><style>
.row{display:flex;gap:20px;padding:8px} .menu{position:fixed;background:#fff;border:1px solid #999;z-index:999}
.item{cursor:pointer;padding:6px 14px} .dlg{position:fixed;left:300px;top:200px;border:1px solid #333;padding:20px;background:#fff}
</style>
<div id="many"></div>
<div class="row" id="r1"><a href="#x">Post one</a><button id="more"><svg width="16" height="16"></svg></button></div>
<div class="row"><button id="hov"><svg width="16" height="16"></svg></button><button id="dead"><svg width="16" height="16"></svg></button><input id="box"></div>
<p id="out"></p>
<script>
const many = document.getElementById('many');
for (let i = 0; i < 230; i++) { const a = document.createElement('a'); a.href = '#l' + i; a.textContent = 'L' + i + ' '; many.appendChild(a); }
let menu = null;
const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
document.getElementById('more').addEventListener('click', (e) => {
  e.stopPropagation();
  if (menu) return closeMenu();
  menu = document.createElement('div'); menu.className = 'menu'; menu.style.left = '200px'; menu.style.top = '60px';
  for (const t of ['Pin to top', 'Download', 'Delete']) { const d = document.createElement('div'); d.className = 'item'; const s = document.createElement('span'); s.textContent = t; d.appendChild(s);
    d.addEventListener('click', () => { closeMenu(); if (t !== 'Delete') return;
      const g = document.createElement('div'); g.className = 'dlg'; g.innerHTML = '<p>Delete post?</p><button id="yes">Delete</button><button id="no">Cancel</button>'; document.body.appendChild(g);
      g.querySelector('#yes').onclick = () => { g.remove(); document.getElementById('r1').remove(); document.getElementById('out').textContent = 'deleted-ok'; };
    }); menu.appendChild(d); }
  document.body.appendChild(menu);
});
document.addEventListener('click', closeMenu);
let hm = null, timer = 0;
const hov = document.getElementById('hov');
hov.addEventListener('mouseenter', () => { timer = setTimeout(() => { if (hm) return; hm = document.createElement('div'); hm.className = 'menu'; hm.style.left = '40px'; hm.style.top = '120px'; hm.innerHTML = '<div class="item">Hover item</div>'; document.body.appendChild(hm); }, 150); });
hov.addEventListener('click', () => { clearTimeout(timer); if (hm) { hm.remove(); hm = null; } });
</script>`;

/** The real browser, headless, on a page of our own: what the bot is offered and what its presses do. */
async function browserCase() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: process.env.ASSIST_DATA_DIR, botId: 't97', bot: { id: 't97' } };
  const call = async (name, a = {}) => { try { return await reg.get(name).run(a, ctx); } catch (err) { return { ok: false, error: { code: err.code, message: err.message } }; } };
  const fresh = (r) => (r.page?.elements || []).filter((e) => e.new).map((e) => `${e.tag}:${e.name}`);
  const out = {};
  try {
    out.opened = (await call('browser_open', { url })).ok === true;
    const s0 = await call('browser_snapshot');
    out.first = { count: s0.elementCount, fresh: (s0.elements || []).filter((e) => e.new).length };
    const c1 = await call('browser_click', { selector: '#more' });
    out.menu = fresh(c1);
    const del = (c1.page?.elements || []).find((e) => e.new && e.name === 'Delete');
    if (del) {
      const ask = await reg.get('browser_click').escalate({ ref: del.ref }, ctx);
      out.ask = { alwaysAsk: ask?.alwaysAsk, kind: ask?.webKind, reason: ask?.reason };
      const c2 = await call('browser_click', { ref: del.ref });
      out.dialog = fresh(c2);
      const yes = (c2.page?.elements || []).find((e) => e.new && e.name === 'Delete');
      // the page's own 「Delete post?」 right after the yes is the same answer
      out.confirmAsk = yes ? await reg.get('browser_click').escalate({ ref: yes.ref }, ctx) : 'no confirm button';
      if (yes) out.deleted = /deleted-ok/.test((await call('browser_click', { ref: yes.ref })).page?.text || '');
    }
    const pin = await reg.get('browser_click').escalate({ selector: '#hov' }, { ...ctx });
    out.plainAsk = pin;
    const h1 = await call('browser_click', { selector: '#hov' });
    out.hovPress = { changed: h1.changed, hint: h1.hint, fresh: fresh(h1) };
    const h2 = await call('browser_click', { selector: '#hov', hover: true });
    out.hovRest = { hovered: Boolean(h2.hovered), changed: h2.changed, fresh: fresh(h2) };
    const d1 = await call('browser_click', { selector: '#dead' });
    const d2 = await call('browser_click', { selector: '#dead' });
    out.dead = [{ changed: d1.changed, tries: d1.sameTries, hint: d1.hint }, { changed: d2.changed, tries: d2.sameTries, hint: d2.hint }];
    const box = await call('browser_click', { selector: '#box' });
    out.box = { ok: box.ok, changed: box.changed };
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

export async function fix1597Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const agent = await readText('../src/agent.mjs');
  const tools = await readText('../src/tools.mjs');
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 900);

  // --- 1. the browser: rows without a mark, a press that does nothing ------------------------------------------
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix97-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 300000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-800) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  if (b.skipped) skip('MENU97-1..5 (browser)', b.skipped);
  else {
    check('MENU97-1 a menu drawn as plain rows (no button, no role - only the pointer cursor) is offered with refs, marked new, even on a page already over the element cap (12-02: 「Pin to top / Download / Delete」 were in the text and could not be clicked)',
      b.opened && b.first?.count === 200 && b.first?.fresh === 0 && J(b.menu) === J(['div:Pin to top', 'div:Download', 'div:Delete']), J(b));
    check('MENU97-2 the whole path by ref, no page script: the row, then the page\'s own confirm button (also marked new), and the post is gone',
      J(b.dialog) === J(['button:Delete', 'button:Cancel']) && b.deleted === true, J(b));
    check('MENU97-3 a press that changed nothing says so (changed: false) and what to try; the second time on the same control it says to stop and hand the screen over; a field that only took the cursor is not "nothing"',
      b.dead?.[0]?.changed === false && b.dead[0].tries === 1 && /hover: true/.test(b.dead[0].hint) && b.dead[1].tries === 2 && /request_takeover/.test(b.dead[1].hint)
      && b.box?.ok === true && b.box.changed === undefined, J(b.dead) + J(b.box));
    check('MENU97-4 a menu that opens when the mouse rests on it (and that a press closes again): hover: true opens it and its row is offered; the mouse comes from outside the control, as a hand does',
      b.hovPress?.changed === false && b.hovRest?.hovered === true && J(b.hovRest.fresh) === J(['div:Hover item']), J({ p: b.hovPress, r: b.hovRest }));
    check('ASK97-5 on the page, the Delete row is asked first (always, at any level) and the page\'s own 「Delete post?」 right after the yes is not asked again; a control that deletes nothing is not asked',
      b.ask?.alwaysAsk === true && b.ask.kind === 'delete' && b.ask.reason === '在网页上点「Delete」：删除每次都先问你' && b.plainAsk === null, J({ ask: b.ask, plain: b.plainAsk }));
  }

  // --- 2. delete / pay: what is asked ---------------------------------------------------------------------------
  check('ASK97-6 what counts: a button whose words delete or pay (删除, Delete, 清空, 付款, Buy now, Place order), not a long text that mentions it, not an ordinary button',
    T.webHardKind('Delete') === 'delete' && T.webHardKind('删除') === 'delete' && T.webHardKind('清空回收站') === 'delete' && T.webHardKind('立即付款') === 'pay' && T.webHardKind('Buy now') === 'pay'
    && T.webHardKind('Place order') === 'pay' && T.webHardKind('Post') === '' && T.webHardKind('发布') === '' && T.webHardKind('') === ''
    && T.webHardKind('You can restore your post within 30 days. After that it will be permanently deleted.') === '');
  check('ASK97-7 a page script that presses or sends something and names such a control is that press; a script that only reads is not',
    T.evalHardKind("[...document.querySelectorAll('div')].find(e => e.textContent.trim() === 'Delete').click()") === 'delete'
    && T.evalHardKind("fetch('/api/order/pay', { method: 'POST' })") === 'pay'
    && T.evalHardKind("document.body.innerText.includes('Delete')") === '' && T.evalHardKind("document.querySelector('#next').click()") === '');

  // a whole turn on a machine that runs freely: the script that presses Delete still stops on a card
  {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix97t-'));
    const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
    const cards = [];
    const ran = [];
    const reg = T.createRegistry({ workspaceDir: ws, config: {} });
    reg.get('browser_eval').run = async (a, ctx) => { if (ctx?.webHardAsked) { ctx.webHardOk = { kind: ctx.webHardAsked, at: Date.now() }; delete ctx.webHardAsked; } ran.push(a.expression); return { ok: true, value: 'done' }; };
    const ev = (id, expression) => ({ id, name: 'browser_eval', arguments: { expression } });
    const script = [
      { content: '', toolCalls: [ev('e1', "document.querySelectorAll('a').length")] },
      { content: '', toolCalls: [ev('e2', "[...document.querySelectorAll('div')].find(e => e.textContent === 'Delete').click()")] },
      { content: '', toolCalls: [ev('e3', "document.querySelector('.dlg button').click() /* confirm Delete */")] },
      { content: '删掉了。', toolCalls: [] },
    ];
    let n = 0;
    const model = { provider: 'fake', model: 'fake', complete: async () => { const s = script[Math.min(n, script.length - 1)]; n += 1; return s; } };
    const bot = { id: 'w97', name: '测', role: '', tools: ['browser_eval'], skills: [], policy: {} };
    const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { level: 'auto' } }, registry: reg, model,
      bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
      approvals: q, bus: { emit: (e) => { if (e.type === 'approval.request') { cards.push(e); setTimeout(() => q.decide(e.approvalId, 'approve'), 5); } } } });
    rt.record = async () => {};
    // (1.5.99: the human's own 「删掉」 is the yes, so this turn is one where they did not say it)
    const res = await rt.runTurn({ botId: 'w97', text: '把后台整理一下', source: 'chat' });
    check('ASK97-8 in a real turn at the level that asks nothing: the script that only reads runs unasked, the one that presses Delete stops on a card that says why (「在网页上用页面脚本点按钮或提交：删除每次都先问你」), and the confirm right after the yes is not a second card',
      res.status === 'success' && ran.length === 3 && cards.length === 1 && JSON.stringify(cards[0]).includes('在网页上用页面脚本点按钮或提交：删除每次都先问你'),
      J({ status: res.status, ran: ran.length, cards: cards.map((c) => c.reason || c.title) }));
    check('ASK97-9 the ways to press are all held: a click, a list of steps with a click in it, a page script - and (1.5.103) a key press that says yes to a box of the page',
      (tools.match(/return webHardAsk\(kind, /g) || []).length === 4 && tools.includes("return webHardAsk(kind, '用页面脚本点按钮或提交');")
      && tools.includes('return webHardAsk(kind, `答应网页的确认「${dialogWords(browserManager(ctx).lastDialog)}」`);')
      && tools.includes('const webHardCovered = (ctx, kind) => ctx?.webHardOk?.kind === kind && Date.now() - ctx.webHardOk.at < 120000;'));

    // --- 3. told to do something while it works ----------------------------------------------------------------
    check('SAY97-10 words that tell it to do something are told apart from a bare 好 / 谢谢 and from files alone',
      A.tellsToDo('删掉重发') && A.tellsToDo('封面换成 3 秒那一帧') && !A.tellsToDo('好的') && !A.tellsToDo('谢谢！') && !A.tellsToDo('OK') && !A.tellsToDo('嗯') && !A.tellsToDo('')
      && !A.tellsToDo('（见附件）\n\n[附件] 都在共享工作区里：\n- uploads/6.mp4'));
    const mk = (answers) => {
      let k = 0;
      const seen = [];
      const m = { provider: 'fake', model: 'fake', complete: async (msgs) => { seen.push(msgs.map((x) => String(x.content || '')).join('\n')); const s = answers[Math.min(k, answers.length - 1)]; k += 1; return { content: s, toolCalls: [] }; } };
      const b2 = { id: 's97', name: '测', role: '', tools: [], skills: [], policy: {} };
      const rt2 = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model: m,
        bots: { getBot: async () => b2, listBots: async () => [b2] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
        approvals: new AP.ApprovalQueue({ timeoutMs: 60000 }), bus: { emit: () => {} } });
      rt2.record = async () => {};
      rt2.active.set('turn_s97', { controller: new AbortController(), botId: 's97', task: '发视频', startedAt: Date.now(), steps: 3, step: null, last: '', inbox: [], depth: 0 });
      return { rt2, seen, calls: () => k };
    };
    const s = mk(['好，这一步结束就把那条删掉，换个封面重发。']);
    const a1 = await s.rt2.aside({ botId: 's97', text: '删掉重发', busy: s.rt2.busyTurn('s97') });
    const a2 = await s.rt2.aside({ botId: 's97', text: '好的', busy: s.rt2.busyTurn('s97') });
    const a3 = await s.rt2.aside({ botId: 's97', text: '上一步那个先别做，等我看完', busy: s.rt2.busyTurn('s97') });
    check('SAY97-11 a working bot told 「删掉重发」 answers with what it will do (its own sentence; it is told not to copy the words, not to say only 「收到」, not to say it is done) - not 「也收到了，和上一条一起看。」; a bare 「好的」 and words about stopping keep their short lines, with no model call; every message still reaches the running turn',
      a1.text === '好，这一步结束就把那条删掉，换个封面重发。' && s.seen[0].includes('这一条是他给的新要求或改了主意：用一句话说清你接下来会做什么') && a2.text === A.BUSY_ACK && a3.text === A.BUSY_ACK_STOP
      && s.calls() === 1 && s.rt2.active.get('turn_s97').inbox.length === 3, J({ a1: a1.text, a2: a2.text, a3: a3.text, calls: s.calls() }));
    const e = mk(['']);
    const a4 = await e.rt2.aside({ botId: 's97', text: '删掉重发', busy: e.rt2.busyTurn('s97') });
    check('SAY97-12 when the model gives nothing back the short line is said, as before', a4.text === A.BUSY_ACK, a4.text);

    // --- 4. a checklist for a long job ---------------------------------------------------------------------------
    const turn = async (stepsBeforeAnswer) => {
      const reg3 = T.createRegistry({ workspaceDir: ws, config: {} });
      reg3.get('fs_list').run = async () => ({ entries: [] });
      const asked = [];
      let i = 0;
      const m = { provider: 'fake', model: 'fake', complete: async (msgs) => { asked.push(String(msgs.at(-1)?.content || '')); i += 1;
        return i <= stepsBeforeAnswer ? { content: '', toolCalls: [{ id: `f${i}`, name: 'fs_list', arguments: { path: `d${i}` } }] } : { content: '做完了。', toolCalls: [] }; } };
      const b3 = { id: 'b97', name: '测', role: '', tools: ['fs_list'], skills: [], policy: {} };
      const rt3 = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { level: 'auto' } }, registry: reg3, model: m,
        bots: { getBot: async () => b3, listBots: async () => [b3] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
        approvals: new AP.ApprovalQueue({ timeoutMs: 60000 }), bus: { emit: () => {} } });
      rt3.record = async () => {};
      const out = await rt3.runTurn({ botId: 'b97', text: '整理一下这些目录', source: 'chat' });
      return { status: out.status, notes: asked.filter((t) => t.startsWith('（系统）这件事已经做了')) };
    };
    const long = await turn(8);
    const short = await turn(3);
    check('BOARD97-13 a job of its own that reaches 5 steps with no checklist is asked once to make one with task_plan (steps already done included, marked done); a short job is not asked',
      long.status === 'success' && long.notes.length === 1 && long.notes[0] === A.boardNote(5) && /task_plan/.test(long.notes[0]) && short.notes.length === 0 && A.BOARD_AT_STEP === 5, J({ long, short }));
    check('BOARD97-14 not in a group, not for a scheduled run or a job a colleague handed over, and not when this job already has or had its checklist',
      agent.includes('if (!boardNoted && steps === BOARD_AT_STEP && direct && !groupContext && !this.activeTask(bot.id)')
      && agent.includes('&& !receipts.some((r) => SOLO_TASK_TOOLS.includes(r?.name))) {'));
  }
}

if (process.argv[2] === '--case') {
  const out = await browserCase().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 800) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
