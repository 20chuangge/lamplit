// 1.5.109, two small things from the records of the evening of 12-04.
// A bot on a video page pressed a like that was already on: the press took it off, the count fell, it pressed once
// more. Nothing in the reading of the page had said that the button was on - the page itself did (aria-pressed).
// And a bot that marked the last step of its checklist and then closed the checklist was answered NO_TASK: the
// checklist had closed itself with that step - a failed step in the record of a turn that had gone well.
// Here a local page with on/off controls of every make is read and pressed with the bots' own browser tools, and a
// stand-in model works a checklist to its end.
// `--case browser` runs the real-browser part in a process of its own; `--lab` prints every cell.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);
const HEAD = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;font:15px sans-serif}div{margin:10px 0}button{padding:4px 10px}</style>';

const PAGES = {
  '/onoff': `${HEAD}<title>lab on off</title>
<h1>一条视频</h1>
<div><button id="like" aria-pressed="true" aria-label="赞"><span id="heart">♥</span> <span id="n">13</span></button>
<button id="fav" aria-pressed="false">收藏</button>
<button id="some" aria-pressed="mixed">全选</button>
<button id="plain">分享</button></div>
<div><div id="wrap" role="button" tabindex="0" style="display:inline-block;padding:8px;cursor:pointer"><button id="follow" aria-pressed="true" style="pointer-events:none">已关注</button></div>
<div id="bar" role="button" tabindex="0" style="display:inline-block;padding:8px;cursor:pointer"><button aria-pressed="true" style="pointer-events:none">粗体</button><button aria-pressed="false" style="pointer-events:none">斜体</button></div></div>
<div><div id="sw" role="switch" aria-checked="true" aria-label="接收通知" tabindex="0" style="display:inline-block;width:30px;height:16px;border:1px solid #333;cursor:pointer"></div>
<input type="checkbox" id="cb" checked aria-label="同步到主页">
<label id="lab" for="cb2">自动续订</label> <input type="checkbox" id="cb2"></div>
<div><span id="slot"><button id="re" aria-pressed="false">订阅</button></span>
<button id="stuck" aria-pressed="false">稍后再看</button>
<button id="eq" aria-pressed="true" data-pad="x">置顶</button></div>
<script>
window.S = { like: true, presses: 0, bar: 0 };
const $ = (id) => document.getElementById(id);
const flip = (b, attr) => { const on = b.getAttribute(attr) !== 'true'; b.setAttribute(attr, String(on)); return on; };
$('like').addEventListener('click', () => { const on = flip($('like'), 'aria-pressed'); $('n').textContent = String(on ? 13 : 12); S.like = on; S.presses += 1; });
$('fav').addEventListener('click', () => flip($('fav'), 'aria-pressed'));
$('wrap').addEventListener('click', () => flip($('follow'), 'aria-pressed'));
$('bar').addEventListener('click', () => { S.bar += 1; });
$('sw').addEventListener('click', () => flip($('sw'), 'aria-checked'));
// a page that draws the button anew with every press
$('slot').addEventListener('click', () => { const on = $('re').getAttribute('aria-pressed') !== 'true'; $('slot').innerHTML = '<button id="re" aria-pressed="' + on + '">' + (on ? '已订阅' : '订阅') + '</button>'; });
// goes over twice with a page that stays the same size to the character, then no more
let eq = 0;
$('eq').addEventListener('click', () => { eq += 1; if (eq > 2) return; const on = flip($('eq'), 'aria-pressed'); $('eq').setAttribute('data-pad', on ? 'x' : ''); });
</script>`,
};

async function lab() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((q, r) => {
    const page = PAGES[new URL(q.url, 'http://x').pathname];
    r.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    r.end(page || 'not here');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const ws = process.env.ASSIST_DATA_DIR;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: ws, botId: 't109', bot: { id: 't109' } };
  const timed = (p, ms, what) => Promise.race([p, new Promise((res) => setTimeout(() => res({ ok: false, error: { code: 'LAB_TIMEOUT', message: `${what} did not answer in ${ms} ms` } }), ms))]);
  let dead = 0;
  const call = async (name, a = {}) => {
    if (dead >= 2 && name !== 'browser_close') return { ok: false, error: { code: 'LAB_DEAD', message: 'the browser stopped answering earlier in this run' } };
    let r;
    try { r = await timed(reg.get(name).run(a, ctx), 30000, name); } catch (err) { r = { ok: false, error: { code: err.code, message: err.message } }; }
    dead = /TIMEOUT/.test(String(r?.error?.code || '')) ? dead + 1 : 0;
    return r;
  };
  const S = async () => { const r = await call('browser_eval', { expression: 'JSON.stringify(window.S)' }); try { return JSON.parse(r.value); } catch { return { unreadable: r.error?.message || String(r.value) }; } };
  const el = (e) => (e ? { name: e.name, ...(e.pressed !== undefined ? { pressed: e.pressed } : {}), ...(e.checked !== undefined ? { checked: e.checked } : {}) } : null);
  // what a press answered, without the page
  const said = (r) => (r ? { ok: r.ok !== false && !r.error, ...(r.onOff ? { onOff: `${r.onOff.before}>${r.onOff.now}` } : {}), ...(r.turnedOff ? { turnedOff: r.turnedOff } : {}), ...(r.changed !== undefined ? { changed: r.changed } : {}), ...(r.sameTries ? { tries: r.sameTries } : {}), ...(r.hint ? { hint: String(r.hint).slice(0, 60) } : {}), ...(r.error ? { error: r.error.code } : {}) } : null);
  const named = (list, re) => (list || []).find((e) => re.test(e.name));
  const out = {};
  const cell = async (id, fn) => { const t = Date.now(); try { out[id] = { ...(await fn()), ms: Date.now() - t }; } catch (err) { out[id] = { threw: String(err?.message || err).slice(0, 300) }; } };
  try {
    await call('browser_open', { url: `${base}/onoff` });
    await cell('Q1', async () => {
      const s = await call('browser_snapshot');
      const els = s.elements || [];
      return { like: el(named(els, /^赞/)), fav: el(named(els, /^收藏$/)), some: el(named(els, /^全选$/)), plain: el(named(els, /^分享$/)), follow: el(els.find((e) => e.tag === 'button' && /已关注/.test(e.name))),
        sw: el(named(els, /^接收通知$/)), cb: el(named(els, /^同步到主页$/)), re: el(named(els, /^订阅$/)), count: els.length };
    });
    await cell('Q2', async () => {
      const s = await call('browser_snapshot');
      const like = named(s.elements, /^赞/);
      const r1 = await call('browser_click', { ref: like?.ref });
      const s1 = await S();
      const after1 = named(r1?.page?.elements, /^赞/);
      const r2 = await call('browser_click', { ref: after1?.ref });
      const s2 = await S();
      return { first: said(r1), state1: [s1.like, s1.presses], after1: el(after1), second: said(r2), state2: [s2.like, s2.presses], after2: el(named(r2?.page?.elements, /^赞/)) };
    });
    await cell('Q3', async () => {
      const fav = await call('browser_click', { selector: '#fav' });
      const plain = await call('browser_click', { selector: '#plain' });
      const some = await call('browser_click', { selector: '#some' });
      return { fav: said(fav), favAfter: el(named(fav?.page?.elements, /^收藏$/)), plain: said(plain), some: said(some) };
    });
    await cell('Q4', async () => {
      const heart = await call('browser_click', { selector: '#heart' });
      const like = (await S()).like;
      const wrap = await call('browser_click', { selector: '#wrap' });
      const bar = await call('browser_click', { selector: '#bar' });
      return { heart: said(heart), like, wrap: said(wrap), bar: said(bar), barPressed: (await S()).bar };
    });
    await cell('Q5', async () => {
      const sw = await call('browser_click', { selector: '#sw' });
      const cb = await call('browser_click', { selector: '#cb' });
      const lab = await call('browser_click', { selector: '#lab' });
      const ticks = await call('browser_eval', { expression: "JSON.stringify([document.getElementById('cb').checked, document.getElementById('cb2').checked])" });
      return { sw: said(sw), cb: said(cb), lab: said(lab), ticks: ticks.value };
    });
    await cell('Q6', async () => {
      const re = await call('browser_click', { selector: '#re' });
      return { re: said(re), after: el(named(re?.page?.elements, /订阅/)) };
    });
    await cell('Q7', async () => {
      const stuck = await call('browser_click', { selector: '#stuck' });
      const e1 = await call('browser_click', { selector: '#eq' });
      const e2 = await call('browser_click', { selector: '#eq' });
      const e3 = await call('browser_click', { selector: '#eq' });
      return { stuck: said(stuck), e1: said(e1), e2: said(e2), e3: said(e3) };
    });
    await cell('Q8', async () => {
      // the like stands off after Q4: on with the first press, off again with the second
      const r = await call('browser_steps', { steps: [{ do: 'click', selector: '#like' }, { do: 'click', selector: '#like' }, { do: 'click', selector: '#plain' }] });
      return { done: r?.done, steps: (r?.steps || []).map((s) => ({ ...(s.onOff ? { onOff: `${s.onOff.before}>${s.onOff.now}` } : {}), ...(s.turnedOff ? { turnedOff: true } : {}) })), like: (await S()).like };
    });
    out.words = { snapshot: reg.get('browser_snapshot').description, click: reg.get('browser_click').description };
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

/** The real-browser part, in a process and a home of its own, never shown on a screen. */
async function inBrowser() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lab109-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 240000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-2000) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  return b;
}

export async function fix15109Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1800);
  /** A check never throws the stage: what went wrong is its detail. */
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: String(err?.stack || err).slice(0, 600) }; } };

  // --- 1. the checklist: closing one that has just closed itself ---------------------------------------------------
  const A = await import('../src/agent.mjs');
  const T = await import('../src/tools.mjs');
  const AP = await import('../src/approvals.mjs');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix109-'));
  try {
    const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
    const mk = (id, complete) => {
      const bot = { id, name: '测', role: '', tools: ['fs_list'], skills: [], policy: {} };
      const ev = [];
      const recs = [];
      const seen = { tools: null };
      let n = 0;
      let ref = null;
      const reg = T.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => ref });
      const model = { provider: 'fake', model: 'fake', complete: async (m, o) => { n += 1; if (o?.tools) seen.tools = o.tools; return complete(n); } };
      const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model, getApp: () => ({ settings: {}, config: {}, routines: { list: () => [] } }),
        bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit: (e) => ev.push(e) } });
      ref = rt;
      rt.record = async (botId, r) => { recs.push(r); };
      // what each task tool was answered, in order
      const tools = () => recs.filter((r) => r.kind === 'tool' && /^task_/.test(r.name)).map((r) => ({ name: r.name, ok: r.ok, ...(r.output?.error ? { error: r.output.error.code } : {}), ...(r.output?.already ? { already: r.output.already } : {}), ...(r.output?.next ? { next: r.output.next } : {}) }));
      return { rt, ev, recs, seen, tools, plan: () => rt.tasks?.get(id) };
    };
    const t = (id, name, args) => ({ content: '', toolCalls: [{ id, name, arguments: args }] });
    const say = (text) => ({ content: text, toolCalls: [] });
    const PLAN = { goal: '整理这个文件夹', steps: ['列出里面的文件', '写一份总结'] };
    const shape = (list) => list.map((x) => `${x.name}:${x.ok ? 'ok' : x.error}${x.already ? `(${x.already})` : ''}`).join(' ');

    const well = await tried(async () => {
      const m = mk('e109a', (n) => (n === 1 ? t('a1', 'task_plan', PLAN) : n === 2 ? t('a2', 'task_step', { step: 1, status: 'done', note: '3 个文件' }) : n === 3 ? t('a3', 'task_step', { step: 2, status: 'done', note: '总结.md' })
        : n === 4 ? t('a4', 'task_end', { done: true, note: '两步都做完了' }) : say('整理好了。')));
      const run = await m.rt.runTurn({ botId: 'e109a', text: '整理一下这个文件夹', source: 'chat' });
      const tools = m.tools();
      const offered = (m.seen.tools || []).map((x) => x.function || x).find((x) => x.name === 'task_end');
      const lastPlan = [...m.ev].reverse().find((e) => e.type === 'bot.plan');
      return { run: [run.status, run.summary], shape: shape(tools), stepNext: tools[2]?.next, endNext: tools[3]?.next, plan: [m.plan()?.status, m.plan()?.endNote], failed: m.ev.filter((e) => e.type === 'tool.result' && e.ok === false).length,
        told: [lastPlan?.plan?.status, lastPlan?.plan?.endNote], tellings: m.ev.filter((e) => e.type === 'bot.plan').length, offered: offered?.description || '' };
    });
    check('LIST109-1 a bot marks the last step of its checklist, then closes the checklist in the same turn: that is answered ok - it had closed itself, nothing was left to close - and not NO_TASK; no failed step in the record, the checklist stays done and keeps the closing note, the window is told (a fourth time: made, two steps, the note)',
      well.run?.[0] === 'success' && well.run[1] === '整理好了。' && well.shape === 'task_plan:ok task_step:ok task_step:ok task_end:ok(closed)' && /had closed itself/.test(well.endNext || '') && well.failed === 0
      && well.plan?.[0] === 'done' && well.plan[1] === '两步都做完了' && well.told?.[0] === 'done' && well.told[1] === '两步都做完了' && well.tellings === 4,
      J(well));
    check('LIST109-2 and it is told so before it tries: the answer to the last step says the checklist has closed itself and no task_end is needed, and so does what the tool says of itself',
      /closed itself \(no task_end needed\)/.test(well.stepNext || '') && /Not needed after the last step is marked: the checklist closes itself then\./.test(well.offered || ''),
      J({ stepNext: well.stepNext, offered: well.offered }));

    const badly = await tried(async () => {
      const m = mk('e109b', (n) => (n === 1 ? t('b1', 'task_plan', PLAN) : n === 2 ? t('b2', 'task_step', { step: 1, status: 'done', note: '3 个文件' }) : n === 3 ? t('b3', 'task_step', { step: 2, status: 'failed', note: '写不了：磁盘满了' })
        : n === 4 ? t('b4', 'task_end', { done: false, note: '第二步没做成' }) : n === 5 ? t('b5', 'task_step', { step: 1, status: 'done' }) : say('第二步没做成：磁盘满了。')));
      const run = await m.rt.runTurn({ botId: 'e109b', text: '整理一下这个文件夹', source: 'chat' });
      // a checklist that closed itself, and then a step is marked once more - no closing in between
      const again = mk('e109f', (n) => (n === 1 ? t('f1', 'task_plan', PLAN) : n === 2 ? t('f2', 'task_step', { step: 1, status: 'done' }) : n === 3 ? t('f3', 'task_step', { step: 2, status: 'done' })
        : n === 4 ? t('f4', 'task_step', { step: 2, status: 'done', note: '再标一次' }) : say('整理好了。')));
      const againRun = await again.rt.runTurn({ botId: 'e109f', text: '整理一下这个文件夹', source: 'chat' });
      return { run: [run.status, run.summary], shape: shape(m.tools()), plan: [m.plan()?.status, m.plan()?.endNote], again: [againRun.status, shape(again.tools()), again.plan()?.status] };
    });
    check('LIST109-3 its word on how it ended is kept: after a last step that failed it closes with done=false - answered ok, and the checklist reads stopped with its note, not done; only the closing is taken that way - a step marked after the checklist closed, with or without a closing in between, is still told there is no open task',
      badly.run?.[0] === 'success' && badly.shape === 'task_plan:ok task_step:ok task_step:ok task_end:ok(closed) task_step:NO_TASK' && badly.plan?.[0] === 'stopped' && badly.plan[1] === '第二步没做成'
      && badly.again?.[1] === 'task_plan:ok task_step:ok task_step:ok task_step:NO_TASK' && badly.again[2] === 'done',
      J(badly));

    const none = await tried(async () => {
      const m = mk('e109c', (n) => (n === 1 ? t('c1', 'task_end', { done: true }) : say('好的。')));
      const run = await m.rt.runTurn({ botId: 'e109c', text: '收个尾', source: 'chat' });
      const later = mk('e109d', (n) => (n === 1 ? t('d1', 'task_plan', PLAN) : n === 2 ? t('d2', 'task_step', { step: 1, status: 'done' }) : n === 3 ? t('d3', 'task_step', { step: 2, status: 'done' }) : n === 4 ? say('整理好了。')
        : n === 5 ? t('d5', 'task_end', { done: false, note: '不要了' }) : say('好的。')));
      const first = await later.rt.runTurn({ botId: 'e109d', text: '整理一下这个文件夹', source: 'chat' });
      const second = await later.rt.runTurn({ botId: 'e109d', text: '谢谢', source: 'chat' });
      const open = mk('e109e', (n) => (n === 1 ? t('e1', 'task_plan', PLAN) : n === 2 ? t('e2', 'task_step', { step: 1, status: 'done' }) : n === 3 ? t('e3', 'task_end', { done: true, note: '提前收了' }) : say('先到这里。')));
      const openRun = await open.rt.runTurn({ botId: 'e109e', text: '整理一下这个文件夹', source: 'chat' });
      return { none: [run.status, shape(m.tools())], later: [first.status, second.status, shape(later.tools()), later.plan()?.status, later.plan()?.endNote ?? null], open: [openRun.status, shape(open.tools()), open.plan()?.status, open.plan()?.endNote] };
    });
    check('LIST109-4 the rest is as it was: closing with no checklist at all is told NO_TASK; so is closing in a LATER turn a checklist that finished in an earlier one (it stays done, untouched); and a checklist still open is closed the plain way',
      none.none?.[1] === 'task_end:NO_TASK' && none.later?.[0] === 'success' && none.later[2] === 'task_plan:ok task_step:ok task_step:ok task_end:NO_TASK' && none.later[3] === 'done' && none.later[4] === null
      && none.open?.[1] === 'task_plan:ok task_step:ok task_end:ok' && none.open[2] === 'done' && none.open[3] === '提前收了',
      J(none));
  } finally {
    for (let i = 0; i < 10; i += 1) { try { fs.rmSync(ws, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 300)); } }
  }

  // --- 2. the page: an on/off button says whether it is on, a press says how it stood and stands ------------------
  const b = await inBrowser();
  if (b?.skipped) { skip('PRESS109 an on/off button is read and pressed in a real browser', b.skipped); return; }
  if (!b || b.failedToRun) { check('PRESS109 the real-browser part ran', false, J(b)); return; }
  const c = (id) => b[id] || {};
  const OFF = /^This press turned it OFF: it was already on before you pressed\./;

  const q1 = c('Q1');
  check('PRESS109-1 the reading of a page says whether an on/off button is on: a like that is already on reads pressed: true, one that is off pressed: false, one in between "mixed"; a plain button says nothing of the kind; a switch and a tick box keep saying checked',
    q1.like?.pressed === true && q1.fav?.pressed === false && q1.some?.pressed === 'mixed' && q1.plain && q1.plain.pressed === undefined && q1.follow?.pressed === true && q1.re?.pressed === false
    && q1.sw?.checked === true && q1.sw.pressed === undefined && q1.cb?.checked === true && q1.cb.pressed === undefined,
    J(q1));

  const q2 = c('Q2');
  check('PRESS109-2 a press on a like that was already on says so in its answer - it stood on, stands off, and in words: this press turned it OFF, press once more if on was meant - and the page handed back reads pressed: false; the press that puts it back says off to on and no such words',
    q2.first?.ok === true && q2.first.onOff === 'on>off' && OFF.test(q2.first.turnedOff || '') && /press it once more/.test(q2.first.turnedOff) && q2.state1?.[0] === false && q2.after1?.pressed === false
    && q2.second?.ok === true && q2.second.onOff === 'off>on' && q2.second.turnedOff === undefined && q2.state2?.[0] === true && q2.state2[1] === 2 && q2.after2?.pressed === true,
    J(q2));

  const q3 = c('Q3');
  check('PRESS109-3 a press that turns a button on says off to on and nothing more; a press on a plain button says nothing about on and off; one that stays in between says so',
    q3.fav?.onOff === 'off>on' && q3.fav.turnedOff === undefined && q3.favAfter?.pressed === true && q3.plain?.ok === true && q3.plain.onOff === undefined && q3.plain.turnedOff === undefined && q3.some?.onOff === 'mixed>mixed',
    J(q3));

  const q4 = c('Q4');
  check('PRESS109-4 the control is found where the page keeps its state: pressed by the picture inside the button, by a clickable box around the one button that carries it - both said as on to off; a box around two of them says nothing (which one would it be?)',
    q4.heart?.onOff === 'on>off' && OFF.test(q4.heart.turnedOff || '') && q4.like === false && q4.wrap?.onOff === 'on>off' && OFF.test(q4.wrap.turnedOff || '') && q4.bar?.ok === true && q4.bar.onOff === undefined && q4.barPressed === 1,
    J(q4));

  const q5 = c('Q5');
  check('PRESS109-5 the same for a switch, a tick box, and a tick box pressed by its label: a press that takes one off says so, one that ticks it says off to on',
    q5.sw?.onOff === 'on>off' && OFF.test(q5.sw.turnedOff || '') && q5.cb?.onOff === 'on>off' && OFF.test(q5.cb.turnedOff || '') && q5.lab?.onOff === 'off>on' && q5.lab.turnedOff === undefined && q5.ticks === '[false,true]',
    J(q5));

  const q6 = c('Q6');
  check('PRESS109-6 a page that draws the button anew with every press: what stands at that place afterwards is read',
    q6.re?.ok === true && q6.re.onOff === 'off>on' && q6.after?.pressed === true && q6.after.name === '已订阅',
    J(q6));

  const q7 = c('Q7');
  check('PRESS109-7 a control that went over is not "nothing changed", even on a page that kept its size to the character, and it is not counted as a dead press - when it then stops answering, that is the FIRST press with no effect (off stays off: said, with the hint of a first time)',
    q7.stuck?.onOff === 'off>off' && q7.stuck.changed === false && q7.stuck.tries === 1
    && q7.e1?.onOff === 'on>off' && q7.e1.changed === undefined && q7.e1.hint === undefined && OFF.test(q7.e1.turnedOff || '') && q7.e2?.onOff === 'off>on' && q7.e2.changed === undefined
    && q7.e3?.onOff === 'on>on' && q7.e3.changed === false && q7.e3.tries === 1 && /^Nothing on the page changed after this click\./.test(q7.e3.hint || ''),
    J(q7));

  const q8 = c('Q8');
  check('PRESS109-8 several actions in one call say the same for each press: off to on, then on to off with the mark that it was turned off, and nothing for a plain button',
    q8.done === 3 && J(q8.steps) === '[{"onOff":"off>on"},{"onOff":"on>off","turnedOff":true},{}]' && q8.like === false,
    J(q8));

  const words = c('words');
  check('PRESS109-9 the tools say it of themselves: the reading names pressed and that true means ALREADY on; the click names onOff and turnedOff',
    /pressed \(an on\/off button - a like, a follow, a favourite: true means it is ALREADY on, and pressing it again turns it off\)/.test(words.snapshot || '')
    && /onOff: \{before, now\}; turnedOff means it was already on and your press took it off\./.test(words.click || ''),
    J(words));
}

if (process.argv[2] === '--lab') {
  const b = await inBrowser();
  for (const [k, v] of Object.entries(b)) console.log(`${k}\n   ${JSON.stringify(v)}`);
  process.exit(0);
}
if (process.argv[2] === '--case') {
  const out = await lab().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 1500) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
