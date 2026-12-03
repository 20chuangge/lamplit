// 1.5.103: the kinds of controls web pages are built from, on local pages, worked with the bots' own browser tools.
// Each release so far fixed the control one site had that day (an editor that lost lines, a list over a button, a
// time picker). Here every kind stands on a page of its own - file boxes, editors, layers, dates and times, choices,
// lists that scroll - and each is worked the way a bot would: from the page it is given, with the tools, never with
// a page script. What the page really received is read back from the page itself (window.S).
// `--case browser` runs the real-browser part in a process of its own; `--lab` prints every cell.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);
const HEAD = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;font:16px sans-serif}.row{margin:14px 0}button,.btn{padding:8px 14px;border:1px solid #888;border-radius:6px;background:#f4f4f4;display:inline-block}</style>';

const PAGES = {
  // --- file boxes ---------------------------------------------------------------------------------------------------
  '/upload': `${HEAD}<title>lab upload</title>
<div class="row"><label class="btn">选择图片<input id="u1" type="file" accept="image/*" style="display:none"></label></div>
<div class="row"><button id="pick">上传视频</button></div>
<div class="row"><div id="drop" style="width:420px;height:120px;border:2px dashed #888;display:flex;align-items:center;justify-content:center">把文件拖到这里</div></div>
<div class="row" id="prog"></div>
<script>
window.S = { u1: [], u2: [], u3: [], ready: false };
document.getElementById('u1').addEventListener('change', (e) => { S.u1 = [...e.target.files].map((f) => f.name); });
// the file box is made when the button is pressed and never put on the page
document.getElementById('pick').addEventListener('click', () => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'video/*';
  i.addEventListener('change', () => {
    S.u2 = [...i.files].map((f) => f.name + ':' + f.size);
    const p = document.getElementById('prog'); p.textContent = '上传中 0%';
    let n = 0; const t = setInterval(() => { n += 25; p.textContent = n >= 100 ? '上传完成，可以发布' : '上传中 ' + n + '%'; if (n >= 100) { clearInterval(t); S.ready = true; } }, 500);
  });
  i.click();
});
const drop = document.getElementById('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); });
drop.addEventListener('drop', (e) => { e.preventDefault(); S.u3 = [...e.dataTransfer.files].map((f) => f.name + ':' + f.size); drop.textContent = '收到 ' + S.u3.length + ' 个文件'; });
</script>`,

  // --- editors ------------------------------------------------------------------------------------------------------
  '/editor': `${HEAD}<title>lab editor</title>
<div class="row"><div id="ed" contenteditable="true" style="min-height:90px;border:1px solid #888;padding:8px" aria-label="正文"></div>
<ul id="sug" role="listbox" style="display:none;border:1px solid #333;margin:0;padding:4px;list-style:none;width:240px"><li role="option">#读书 1.2万篇</li><li role="option">#读书笔记 8千篇</li></ul></div>
<div class="row"><iframe id="fr" title="富文本" style="width:460px;height:110px;border:1px solid #888" srcdoc="<body contenteditable='true' style='font:16px sans-serif' aria-label='frame body'></body>"></iframe></div>
<div class="row"><div id="keys" tabindex="0" aria-label="快捷输入" style="border:1px solid #888;padding:8px;min-height:24px;width:300px"></div></div>
<p id="plain">这一行只是说明文字</p>
<script>
window.S = { ed: '', chips: 0, keys: '' };
const ed = document.getElementById('ed'); const sug = document.getElementById('sug');
const sync = () => { S.ed = ed.innerText.replace(/\\u00a0/g, ' '); S.chips = ed.querySelectorAll('.topic').length; };
ed.addEventListener('input', () => { sync(); sug.style.display = /#[^\\s#]+$/.test(ed.innerText) ? 'block' : 'none'; });
ed.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || sug.style.display === 'none') return;
  e.preventDefault();
  const last = ed.lastChild; const t = last && last.nodeType === 3 ? last.nodeValue : '';
  const m = /#[^\\s#]+$/.exec(t); if (!m) return;
  last.nodeValue = t.slice(0, m.index);
  const chip = document.createElement('span'); chip.className = 'topic'; chip.contentEditable = 'false'; chip.textContent = '#读书'; chip.style.color = '#06c';
  ed.appendChild(chip); ed.appendChild(document.createTextNode('\\u00a0'));
  const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  sug.style.display = 'none'; sync();
});
// takes keys only: what is typed must arrive as key presses
const keys = document.getElementById('keys');
keys.addEventListener('keydown', (e) => { if (e.key.length === 1) { S.keys += e.key; keys.textContent = S.keys; e.preventDefault(); } });
window.frameText = () => document.getElementById('fr').contentDocument.body.innerText.trim();
</script>`,

  // --- layers -------------------------------------------------------------------------------------------------------
  '/overlay': `${HEAD}<title>lab overlay</title>
<div class="row"><button id="rm">移出列表</button> <span id="rmout"></span></div>
<div class="row"><a id="nt" href="/newtab" target="_blank">打开详情</a></div>
<div class="row"><div id="hm" style="display:inline-block;position:relative"><span class="btn" id="hmb">更多操作</span>
<div id="hmenu" style="display:none;position:absolute;left:0;top:38px;border:1px solid #333;background:#fff;width:160px"><div class="mi" style="padding:8px;cursor:pointer">导出数据</div><div class="mi" style="padding:8px;cursor:pointer">复制链接</div></div></div></div>
<div class="row"><button id="ask">填写备注</button> <span id="askout"></span></div>
<div class="row"><button id="tidy">整理草稿</button> <span id="tidyout"></span></div>
<div class="row"><button id="hello">查看提示</button> <span id="helloout"></span></div>
<script>
window.S = { removed: null, exported: 0, note: null, tidied: null, hello: 0 };
document.getElementById('tidy').addEventListener('click', () => { S.tidied = confirm('确定删除这 3 条草稿？删除后无法恢复'); document.getElementById('tidyout').textContent = S.tidied ? '草稿已清理' : '草稿还在'; });
document.getElementById('hello').addEventListener('click', () => { alert('今天还可以发 2 条'); S.hello += 1; document.getElementById('helloout').textContent = '提示看过了'; });
document.getElementById('rm').addEventListener('click', () => { S.removed = confirm('确定把它移出列表？'); document.getElementById('rmout').textContent = S.removed ? '已移出' : '没有移出'; });
document.getElementById('ask').addEventListener('click', () => { S.note = prompt('备注写什么？', ''); document.getElementById('askout').textContent = '备注：' + S.note; });
const hm = document.getElementById('hm'); const menu = document.getElementById('hmenu');
hm.addEventListener('mouseenter', () => { menu.style.display = 'block'; });
hm.addEventListener('mouseleave', () => { menu.style.display = 'none'; });
menu.firstElementChild.addEventListener('click', () => { S.exported += 1; });
</script>`,
  // a page that asks before it is left, once something was written on it
  '/leave': `${HEAD}<title>lab draft</title>
<div class="row"><textarea id="draft" aria-label="草稿" style="width:420px;height:80px"></textarea></div>
<script>
window.S = { dirty: false };
document.getElementById('draft').addEventListener('input', () => { S.dirty = true; });
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
</script>`,
  // fields whose content is nobody's to read back
  '/secret': `${HEAD}<title>lab login</title>
<div class="row"><label>昵称 <input id="nick" value="小灯"></label></div>
<div class="row"><label>密码 <input id="pw" type="password" value="hunter2-lab"></label></div>
<div class="row"><label>验证码 <input id="code" name="otp" value="482913"></label></div>
<div class="row"><label>接口 <input id="tok" aria-label="接口"></label></div>
<script>window.S = { tok: '' }; document.getElementById('tok').addEventListener('input', (e) => { S.tok = e.target.value; });</script>`,
  '/newtab': `${HEAD}<title>lab detail</title><h1>详情页</h1><button id="like">收藏</button><script>window.S = { liked: 0 }; document.getElementById('like').addEventListener('click', () => { S.liked += 1; });</script>`,

  // --- dates and times ----------------------------------------------------------------------------------------------
  '/date': `${HEAD}<title>lab date</title>
<div class="row"><label>发布日期 <input id="d" type="date"></label></div>
<div class="row"><label>发布时间 <input id="t" type="time"></label></div>
<div class="row"><label>定时 <input id="dt" type="datetime-local"></label></div>
<div class="row">小时 <div id="wheel" style="display:inline-block;vertical-align:middle;height:120px;width:70px;overflow-y:auto;scroll-snap-type:y mandatory;border:1px solid #888"></div> <span id="wout"></span></div>
<script>
window.S = { d: '', t: '', dt: '', hour: '00' };
for (const id of ['d', 't', 'dt']) { const el = document.getElementById(id); const set = () => { S[id] = el.value; }; el.addEventListener('input', set); el.addEventListener('change', set); }
// a wheel: the value is whatever stands in the middle; its rows are plain text, nothing marks them as pressable
const wheel = document.getElementById('wheel');
wheel.innerHTML = '<div style="height:40px"></div>' + Array.from({ length: 24 }, (_, i) => '<div class="h" style="height:40px;line-height:40px;text-align:center;scroll-snap-align:center">' + String(i).padStart(2, '0') + '点</div>').join('') + '<div style="height:40px"></div>';
wheel.addEventListener('scroll', () => { S.hour = String(Math.round(wheel.scrollTop / 40)).padStart(2, '0'); document.getElementById('wout').textContent = '选中 ' + S.hour + ' 点'; });
</script>`,

  // --- choices ------------------------------------------------------------------------------------------------------
  '/select': `${HEAD}<title>lab select</title>
<div class="row"><label>类型 <select id="kind"><option value="note">图文</option><option value="video">视频</option><option value="live">直播</option></select></label></div>
<div class="row"><label><input id="sync" type="checkbox" checked> 同步到主页</label></div>
<div class="row"><label><input id="pub" type="radio" name="vis" value="public" checked> 公开</label> <label><input id="pri" type="radio" name="vis" value="private"> 仅自己可见</label></div>
<div class="row"><label>音量 <input id="vol" type="range" min="0" max="100" value="30"></label></div>
<script>
window.S = { kind: 'note', sync: true, vis: 'public', vol: '30' };
document.getElementById('kind').addEventListener('change', (e) => { S.kind = e.target.value; });
document.getElementById('sync').addEventListener('change', (e) => { S.sync = e.target.checked; });
for (const id of ['pub', 'pri']) document.getElementById(id).addEventListener('change', (e) => { S.vis = e.target.value; });
const vol = document.getElementById('vol'); vol.addEventListener('input', () => { S.vol = vol.value; });
</script>`,

  // --- a list that grows as it is scrolled ------------------------------------------------------------------------
  '/scroll': `${HEAD}<title>lab scroll</title>
<div class="row"><div id="feed" style="height:300px;width:420px;overflow-y:auto;border:1px solid #888"></div></div>
<script>
window.S = { loaded: 0, opened: '' };
const feed = document.getElementById('feed');
const more = () => { for (let i = 0; i < 20 && S.loaded < 100; i += 1) { S.loaded += 1; const d = document.createElement('div'); d.textContent = '第 ' + S.loaded + ' 条草稿'; d.style.cssText = 'height:44px;line-height:44px;padding:0 10px;border-bottom:1px solid #ddd;cursor:pointer'; d.addEventListener('click', () => { S.opened = d.textContent; }); feed.appendChild(d); } };
more();
feed.addEventListener('scroll', () => { if (feed.scrollTop + feed.clientHeight > feed.scrollHeight - 60) more(); });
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
  fs.writeFileSync(path.join(ws, 'pic.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(path.join(ws, 'clip.mp4'), Buffer.alloc(2048, 7));
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: ws, botId: 't103', bot: { id: 't103' } };
  const timed = (p, ms, what) => Promise.race([p, new Promise((res) => setTimeout(() => res({ ok: false, error: { code: 'LAB_TIMEOUT', message: `${what} did not answer in ${ms} ms` } }), ms))]);
  // A browser that stopped answering (a box of the page that nothing closed) is not asked forty more times.
  let dead = 0;
  const call = async (name, a = {}) => {
    if (dead >= 2 && name !== 'browser_close') return { ok: false, error: { code: 'LAB_DEAD', message: 'the browser stopped answering earlier in this run' } };
    let r;
    try { r = await timed(reg.get(name).run(a, ctx), 30000, name); } catch (err) { r = { ok: false, error: { code: err.code, message: err.message } }; }
    dead = /TIMEOUT/.test(String(r?.error?.code || '')) ? dead + 1 : 0;
    return r;
  };
  const S = async () => { const r = await call('browser_eval', { expression: 'JSON.stringify(window.S)' }); try { return JSON.parse(r.value); } catch { return { unreadable: r.error?.message || String(r.value) }; } };
  const brief = (r) => (r?.ok === false || r?.error ? { ok: false, code: r.error?.code || '', message: String(r.error?.message || '').slice(0, 260) } : { ok: true, ...(r?.value !== undefined ? { value: r.value } : {}), ...(r?.changed === false ? { changed: false } : {}), ...(r?.hint ? { hint: String(r.hint).slice(0, 400) } : {}) });
  const named = (r, re) => (r?.page?.elements || r?.elements || []).find((e) => re.test(e.name));
  const out = {};
  const cell = async (id, fn) => { const t = Date.now(); try { out[id] = { ...(await fn()), ms: Date.now() - t }; } catch (err) { out[id] = { threw: String(err?.message || err).slice(0, 300) }; } };
  try {
    // file boxes
    await call('browser_open', { url: `${base}/upload` });
    await cell('U1 a hidden file box behind a drawn button', async () => { const r = await call('browser_upload', { paths: ['pic.png'] }); return { r: brief(r), got: (await S()).u1 }; });
    await cell('U2 the file box is made when the button is pressed', async () => {
      const snap = await call('browser_snapshot');
      const btn = named(snap, /^上传视频$/);
      const r = await call('browser_upload', { paths: ['clip.mp4'], ...(btn ? { ref: btn.ref } : { selector: '#pick' }) });
      const s1 = await S();
      return { offered: Boolean(btn), r: brief(r), through: r?.through || null, got: s1.u2 };
    });
    await cell('U2w waiting for the words that say it is done', async () => {
      const early = /上传完成/.test((await call('browser_snapshot')).text || '');
      const r = await call('browser_snapshot', { wait_for: '上传完成', seconds: 10 });
      const no = await call('browser_snapshot', { wait_for: '审核通过', seconds: 2 });
      return { early, waited: r?.waited || null, there: /上传完成，可以发布/.test(r?.text || ''), ready: (await S()).ready, notThere: no?.waited || null, hint: String(no?.hint || '').slice(0, 80) };
    });
    await cell('U3 a place to drop files, no file box at all', async () => { const r = await call('browser_upload', { paths: ['pic.png'], selector: '#drop' }); return { r: brief(r), through: r?.through || null, got: (await S()).u3 }; });
    await cell('U4 a button that takes no file', async () => { const r = await call('browser_upload', { paths: ['pic.png'], selector: '#prog' }); return { r: brief(r) }; });

    // editors
    await call('browser_open', { url: `${base}/editor` });
    await cell('E3 a topic picked from the list while typing', async () => {
      const a = await call('browser_type', { selector: '#ed', text: '周末读书笔记' });
      const b = await call('browser_type', { selector: '#ed', text: ' #读书', append: true });
      const c = await call('browser_press', { keys: 'Enter' });
      const d = await call('browser_type', { selector: '#ed', text: '第二段', append: true });
      const s = await S();
      return { r: [brief(a), brief(b), brief(c), brief(d)].map((x) => x.ok), got: { ed: s.ed, chips: s.chips } };
    });
    await cell('E6 an editor inside a frame of the same site', async () => {
      const snap = await call('browser_snapshot');
      const inFrame = (snap.elements || []).filter((e) => /frame body/.test(e.name));
      const r = inFrame[0] ? await call('browser_type', { ref: inFrame[0].ref, text: '框里的正文' }) : await call('browser_type', { selector: '#fr', text: '框里的正文' });
      const got = await call('browser_eval', { expression: 'window.frameText()' });
      return { offered: inFrame.length, r: brief(r), got: got.value };
    });
    await cell('K1 a control that takes key presses only', async () => {
      const r = await call('browser_type', { selector: '#keys', text: 'abc123' });
      const plain = await call('browser_type', { selector: '#plain', text: '写不进去' });
      return { r: brief(r), got: (await S()).keys, plain: brief(plain) };
    });

    // layers
    await call('browser_open', { url: `${base}/overlay` });
    await cell('O6a a yes sent along before the question was shown', async () => {
      const r = await call('browser_click', { selector: '#rm', dialog: 'accept' });
      return { dialog: r?.dialog || null, hint: String(r?.hint || '').slice(0, 400), got: (await S()).removed };
    });
    await cell('O6 the page asks with its own confirm box', async () => {
      const r = await call('browser_click', { selector: '#rm' });
      const s = await S();
      const yes = await call('browser_click', { selector: '#rm', dialog: 'accept' });
      return { r: brief(r), dialog: r?.dialog || null, got: s.removed, text: /已移出|没有移出/.exec(r?.page?.text || '')?.[0] || '', yes: yes?.dialog || null, gotYes: (await S()).removed, textYes: /已移出|没有移出/.exec(yes?.page?.text || '')?.[0] || '' };
    });
    await cell('O6b the page asks for a line of text (prompt)', async () => {
      const r = await call('browser_click', { selector: '#ask' });
      const s = await S();
      const yes = await call('browser_click', { selector: '#ask', dialog: 'accept', dialog_text: '周五前发' });
      return { r: brief(r), dialog: r?.dialog || null, got: s.note, yes: yes?.dialog || null, gotYes: (await S()).note };
    });
    await cell('O6c a message box with only OK', async () => {
      const r = await call('browser_click', { selector: '#hello' });
      return { r: brief(r), dialog: r?.dialog || null, got: (await S()).hello };
    });
    await cell('O6d saying yes to a box that asks about deleting is asked of the human', async () => {
      const click = reg.get('browser_click');
      const before = await click.escalate({ selector: '#tidy' }, ctx);
      const r = await call('browser_click', { selector: '#tidy' });
      const plain = await click.escalate({ selector: '#tidy' }, ctx);
      const yes = await click.escalate({ selector: '#tidy', dialog: 'accept' }, ctx);
      const told = await click.escalate({ selector: '#tidy', dialog: 'accept' }, { ...ctx, webHardOk: { kind: 'delete', at: Date.now() } });
      const keys = await reg.get('browser_press').escalate({ keys: 'Enter', dialog: 'accept' }, ctx);
      const keysPlain = await reg.get('browser_press').escalate({ keys: 'Enter' }, ctx);
      const steps = await reg.get('browser_steps').escalate({ steps: [{ do: 'click', selector: '#tidy', dialog: 'accept' }] }, ctx);
      const done = await call('browser_click', { selector: '#tidy', dialog: 'accept' });
      // asked afresh (nothing the human said covers it): the box was agreed to, there is no question left to say yes to
      const after = await click.escalate({ selector: '#tidy', dialog: 'accept' }, { workspaceDir: ws, botId: 't103', bot: { id: 't103' } });
      return { before, dialog: r?.dialog || null, plain, yes, told, keys, keysPlain, steps, done: done?.dialog || null, got: (await S()).tidied, after };
    });
    await cell('O6e steps stop where the page asked', async () => {
      const r = await call('browser_steps', { steps: [{ do: 'click', selector: '#rm' }, { do: 'click', selector: '#hello' }] });
      return { done: r?.done, of: r?.of, stoppedAt: r?.stoppedAt || null, hello: (await S()).hello };
    });
    await cell('O4 a menu that opens while the mouse rests on it', async () => {
      const h = await call('browser_click', { selector: '#hmb', hover: true });
      const row = named(h, /^导出数据$/);
      const c = row ? await call('browser_click', { ref: row.ref }) : { ok: false, error: { code: 'NO_ROW', message: 'the row was not offered' } };
      return { hover: brief(h), offered: Boolean(row), isNew: Boolean(row?.new), r: brief(c), got: (await S()).exported };
    });
    await cell('O4b the row went away before the press', async () => {
      const h = await call('browser_click', { selector: '#hmb', hover: true });
      const row = named(h, /^导出数据$/);
      // as if the hover were long ago: the mouse comes from outside again, and the menu closes on its way
      B.getBrowserManager('t103').hoverRest = Date.now() - 10 * 60 * 1000;
      const was = await S();
      const r = row ? await call('browser_click', { ref: row.ref }) : { ok: false, error: { code: 'NO_ROW' } };
      const s = await S();
      return { r: brief(r), dialog: r?.dialog || null, exported: [was.exported, s.exported], note: [was.note, s.note] };
    });
    await cell('O7 a link that opens in a new tab', async () => {
      const r = await call('browser_click', { selector: '#nt' });
      const snap = await call('browser_snapshot');
      const like = named(snap, /^收藏$/);
      const c = like ? await call('browser_click', { ref: like.ref }) : null;
      return { r: brief(r), openedTab: r?.openedTab ? String(r.openedTab.url || '').replace(base, '') : null, hint: String(r?.hint || '').slice(0, 400), title: snap.title, url: String(snap.url || '').replace(base, ''), like: Boolean(like), got: c ? (await S()).liked : null };
    });

    // a page that asks before it is left
    await call('browser_open', { url: `${base}/leave` });
    await cell('O8 leaving a page that holds something unsaved', async () => {
      await call('browser_type', { selector: '#draft', text: '写了一半的草稿' });
      const r = await call('browser_open', { url: `${base}/newtab` });
      const still = await call('browser_snapshot');
      const go = await call('browser_open', { url: `${base}/newtab`, leave: true });
      return { r: brief(r), dialog: r?.dialog || null, still: still.title, kept: /写了一半的草稿/.test(JSON.stringify(still.elements || [])), go: brief(go), now: go?.title || (await call('browser_snapshot')).title };
    });

    // what is nobody's to read back
    await call('browser_open', { url: `${base}/secret` });
    await cell('P1 what a field holds, and what is never read back', async () => {
      const mgr = B.getBrowserManager('t103');
      const typed = await mgr.type({ selector: '#tok', text: 'sk-lab-0000', secret: true });
      const snap = await call('browser_snapshot');
      const v = Object.fromEntries((snap.elements || []).map((e) => [e.name || e.type, e.value === undefined ? null : e.value]));
      return { typedValue: typed?.value ?? null, went: (await S()).tok, values: v, leaked: /hunter2|482913|sk-lab/.test(JSON.stringify(snap)) };
    });

    // dates and times
    await call('browser_open', { url: `${base}/date` });
    await cell('D1 a date field', async () => { const r = await call('browser_type', { selector: '#d', text: '2026-12-05' }); return { r: brief(r), value: r.value, got: (await S()).d }; });
    await cell('D1b a date field, the date written the way people write it', async () => { const r = await call('browser_type', { selector: '#d', text: '2026年12月6日' }); return { r: brief(r), value: r.value, got: (await S()).d }; });
    await cell('D2 a time field', async () => { const r = await call('browser_type', { selector: '#t', text: '20:00' }); return { r: brief(r), value: r.value, got: (await S()).t }; });
    await cell('D3 a date-and-time field', async () => { const r = await call('browser_type', { selector: '#dt', text: '2026-12-05 20:00' }); return { r: brief(r), value: r.value, got: (await S()).dt }; });
    await cell('D6 a wheel of hours whose rows are plain text', async () => {
      const snap = await call('browser_snapshot');
      const row = named(snap, /^20点$/);
      const r = row ? await call('browser_click', { ref: row.ref }) : await call('browser_click', { selector: 'text=20点' });
      return { offered: Boolean(row), r: brief(r), got: (await S()).hour };
    });

    // choices
    await call('browser_open', { url: `${base}/select` });
    await cell('S0 what the page says about its controls', async () => {
      const snap = await call('browser_snapshot');
      return { elements: (snap.elements || []).map((e) => ({ name: e.name, role: e.role, type: e.type, value: e.value, checked: e.checked, options: e.options })) };
    });
    await cell('S1 a drop-down list of the browser itself', async () => { const r = await call('browser_type', { selector: '#kind', text: '视频' }); return { r: brief(r), value: r.value, got: (await S()).kind }; });
    await cell('S1b the same, opened with a click and picked with the keys', async () => {
      const a = await call('browser_click', { selector: '#kind' });
      const b = await call('browser_press', { keys: 'ArrowDown Enter' });
      return { r: [brief(a), brief(b)], got: (await S()).kind };
    });
    await cell('S5 a slider', async () => { const r = await call('browser_type', { selector: '#vol', text: '70' }); return { r: brief(r), value: r.value, got: (await S()).vol }; });
    await cell('S6 what cannot go in is said, and nothing is changed', async () => {
      const was = await S();
      const far = await call('browser_type', { selector: '#vol', text: '250' });
      const none = await call('browser_type', { selector: '#kind', text: '短剧' });
      const box = await call('browser_type', { selector: '#sync', text: '是' });
      const s = await S();
      await call('browser_open', { url: `${base}/date` });
      const bad = await call('browser_type', { selector: '#d', text: '下周五' });
      const d = (await S()).d;
      await call('browser_open', { url: `${base}/select` });
      return { far: brief(far), none: brief(none), box: brief(box), was: { vol: was.vol, kind: was.kind, sync: was.sync }, kept: { vol: s.vol, kind: s.kind, sync: s.sync }, bad: brief(bad), d };
    });
    await cell('S7 a tick box pressed, and the page says how it stands', async () => {
      const snap = await call('browser_snapshot');
      const box = named(snap, /同步到主页/);
      const r = await call('browser_click', { ref: box?.ref });
      const now = named(r, /同步到主页/);
      return { before: box?.checked, after: now?.checked, got: (await S()).sync };
    });

    // a list that grows
    await call('browser_open', { url: `${base}/scroll` });
    await cell('L1 a list inside the page that loads more as it is scrolled', async () => {
      const a = await call('browser_press', { keys: 'End' });
      const s1 = await S();
      const one = await call('browser_scroll', { selector: '#feed', to: 'down' });
      const s2 = await S();
      const scroll = await call('browser_scroll', { selector: '#feed', to: 'bottom' });
      const last = named(scroll, /^第 100 条草稿$/) || null;
      const open = await call('browser_click', { selector: 'text=第 100 条草稿' });
      const up = await call('browser_scroll', { selector: '#feed', to: 'top' });
      const page = await call('browser_scroll', { to: 'down' });
      return { afterEnd: s1.loaded, r: brief(a), one: one?.scrolled || brief(one), afterOne: s2.loaded, scroll: scroll?.scrolled || brief(scroll), atEnd: scroll?.atEnd, got: (await S()).loaded, lastOffered: Boolean(last), open: brief(open), opened: (await S()).opened, up: up?.scrolled || brief(up), page: page?.scrolled || brief(page), pageHint: String(page?.hint || '').slice(0, 120) };
    });
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

/** The real-browser part, in a process and a home of its own, never shown on a screen. */
async function inBrowser() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lab103-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 420000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-2000) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  return b;
}

export async function widgets15103Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1400);
  const B = await import('../src/browser.mjs');
  const T = await import('../src/tools.mjs');

  // --- 1. what people write, as the field wants it ---------------------------------------------------------------
  const F = B.fieldValueFor;
  const wrote = [
    ['date', '2026-12-05', '2026-12-05'], ['date', '2026/12/5', '2026-12-05'], ['date', '2026年12月6日', '2026-12-06'], ['date', '12月6日', null], ['date', '下周五', null], ['date', '2026-02-30', null],
    ['time', '20:00', '20:00'], ['time', '8:30 pm', '20:30'], ['time', '晚上8点半', '20:30'], ['time', '20点', '20:00'], ['time', '25:00', null],
    ['datetime-local', '2026-12-05 20:00', '2026-12-05T20:00'], ['datetime-local', '2026年12月5日 晚上8点', '2026-12-05T20:00'], ['datetime-local', '2026-12-05', null],
    ['month', '2026年12月', '2026-12'], ['range', '70', '70'], ['range', '七十', null],
  ].map(([kind, text, want]) => ({ kind, text, want, got: F(kind, text) }));
  check('WID103-1 a date, a time, a date-and-time written the way people write them become what the field takes - and what is not one (a day with no year, a 25th hour, the 30th of February, 下周五) becomes nothing, never a guess',
    wrote.every((w) => w.got === w.want), J(wrote.filter((w) => w.got !== w.want)));

  // --- 2. the tools, as a bot is offered them --------------------------------------------------------------------
  const reg = T.createRegistry({});
  const props = (n) => Object.keys(reg.get(n)?.parameters?.properties || {});
  const tools = await readText('../src/tools.mjs');
  check('WID103-2 the tools carry the new abilities: browser_scroll (a low-risk step, part of the browser a bot was given - no new grant), dialog / dialog_text on a click, a press and a step, leave on browser_open, ref on browser_upload, wait_for / wait_gone / seconds on browser_snapshot',
    reg.get('browser_scroll')?.risk === reg.get('browser_snapshot')?.risk && props('browser_scroll').join() === 'ref,selector,to,times'
    && ['dialog', 'dialog_text'].every((p) => props('browser_click').includes(p)) && props('browser_press').includes('dialog')
    && Object.keys(reg.get('browser_steps').parameters.properties.steps.items.properties).includes('dialog')
    && props('browser_open').includes('leave') && props('browser_upload').includes('ref') && props('browser_snapshot').join() === 'wait_for,wait_gone,seconds'
    && tools.includes("if (name.startsWith('browser_') && grants.has('browser_open')) return true;"),
    J({ scroll: props('browser_scroll'), click: props('browser_click'), open: props('browser_open'), upload: props('browser_upload'), snapshot: props('browser_snapshot') }));
  const ask = (message, answered = 'dismissed', ago = 0) => T.dialogHardKind({ type: 'confirm', message, answered, at: Date.now() - ago });
  check('WID103-3 a box of the page that asks about deleting or paying is that kind of step when it is answered yes - one that was shown and answered No, lately; not one already agreed to, not an old one, not a box about anything else',
    ask('确定删除这 3 条草稿？删除后无法恢复') === 'delete' && ask('Delete this post? This cannot be undone.') === 'delete' && ask('确认支付 ¥99.00？') === 'pay'
    && ask('确定把它移出列表？') === '' && ask('确定删除这 3 条草稿？', 'accepted') === '' && ask('确定删除这 3 条草稿？', 'dismissed', 11 * 60 * 1000) === '' && T.dialogHardKind(null) === '');

  // --- 2b. around the tools: what a turn keeps, what the next round is told, what the chat calls the new tool -----
  const agent = await readText('../src/agent.mjs');
  const C = await import('../src/carryover.mjs');
  const pressed = C.stepWords({ name: 'browser_click', args: { ref: '@e3' }, result: { ok: true, clicked: { name: '发布' }, url: 'https://example.com/post' }, page: 'https://example.com/post' });
  const asked = C.stepWords({ name: 'browser_click', args: { ref: '@e3' }, result: { ok: true, clicked: { name: '发布' }, dialog: { type: 'confirm', message: '确定发布？', answered: 'dismissed' }, url: 'https://example.com/post' }, page: 'https://example.com/post' });
  const agreed = C.stepWords({ name: 'browser_click', args: { ref: '@e3', dialog: 'accept' }, result: { ok: true, clicked: { name: '发布' }, dialog: { type: 'confirm', message: '确定发布？', answered: 'accepted' }, url: 'https://example.com/post' }, page: 'https://example.com/post' });
  check('WID103-26 what the next round is told: a press the page answered with a question that was told No did nothing - it is not counted as sent out; the same press agreed to is',
    pressed.out === true && asked.out === false && asked.did.includes('确定发布？') && asked.did.includes('没有做成') && agreed.out === true && !agreed.did.includes('没有做成'), J({ pressed, asked, agreed }));
  const chat = await readText('../public/app/main/05-chat.js');
  const en = await readText('../public/i18n-en.js');
  check('WID103-27 the new tool is one of the page reads a long turn keeps only the latest of, the chat has a name for it (and its English), and the bots are told once which tool is for which control',
    agent.includes("'browser_upload', 'browser_steps', 'browser_scroll']);") && (agent.match(/'browser_steps', 'browser_scroll'\]\);/g) || []).length === 2
    && agent.includes('- Controls on a page (1.5.103), each with the tool made for it') && agent.includes('repeat the call with dialog: "accept".')
    && chat.includes("browser_scroll: { label: '滚动网页',") && chat.includes("case 'browser_scroll':") && en.includes('"滚动网页": "Scroll a web page",'));

  // --- 3. every kind of control, on a page of its own, in a real browser -----------------------------------------
  const b = await inBrowser();
  if (b.skipped) { skip('WID103-4..24 (browser)', b.skipped); return; }
  const c = (id) => b[Object.keys(b).find((k) => k === id || k.startsWith(`${id} `))] || {};
  check('WID103-4 the lab ran: every page was worked to the end and the browser answered every time', !b.failedToRun && Object.keys(b).length >= 30 && !/LAB_|TIMEOUT|threw/.test(JSON.stringify(b)), J(b.failedToRun || Object.entries(b).filter(([, v]) => /LAB_|TIMEOUT|threw/.test(JSON.stringify(v))).map(([k]) => k)));

  // files
  check('WID103-5 a file box hidden behind a drawn button is set as ever; an upload button that makes its file box only when pressed (and never puts it on the page) is pressed with the file window caught and the file handed over - the page has it, name and size',
    c('U1').got?.join() === 'pic.png' && c('U2').offered === true && c('U2').r?.ok === true && c('U2').got?.join() === 'clip.mp4:2048' && /file window/.test(c('U2').through?.how || ''), J({ U1: c('U1'), U2: c('U2') }));
  check('WID103-6 an area that only takes files dropped on it gets them dropped; something that takes no files says so (NOT_TAKEN) instead of "uploaded"',
    c('U3').r?.ok === true && c('U3').got?.join() === 'pic.png:8' && /dropped/.test(c('U3').through?.how || '') && c('U4').r?.code === 'NOT_TAKEN', J({ U3: c('U3'), U4: c('U4') }));
  check('WID103-7 waiting is one step: browser_snapshot with wait_for comes back when the words are there (the upload was not done before, is done after), and when they never come it says so after the time given, with the page as it is',
    c('U2w').early === false && c('U2w').waited?.done === true && c('U2w').there === true && c('U2w').ready === true && c('U2w').notThere?.done === false && c('U2w').notThere.seconds >= 2 && /does not show "审核通过"/.test(c('U2w').hint || ''), J(c('U2w')));

  // editors
  check('WID103-8 an editor inside a frame of the same site is in the page a bot is given and takes the words once (they went in twice, and the answer said the field was empty); a topic picked from the list while typing still works',
    c('E6').offered === 1 && c('E6').r?.value === '框里的正文' && c('E6').got === '框里的正文' && c('E3').got?.ed === '周末读书笔记 #读书 第二段' && c('E3').got.chips === 1, J({ E6: c('E6'), E3: c('E3') }));
  check('WID103-9 a control that only hears key presses gets them, one by one, and the answer does not claim to have read a value back; words typed at a plain piece of the page are an error (it said ok, and nothing had been typed)',
    c('K1').got === 'abc123' && c('K1').r?.ok === true && c('K1').r.value === null && c('K1').plain?.code === 'NOT_A_TEXT_FIELD', J(c('K1')));

  // the page's own boxes
  check('WID103-10 a page that asks in a box of its own (确定吗？ OK / Cancel) no longer holds the browser: the click comes back at once, the box was answered Cancel, the answer says what it asked and how to say yes - and the same click with dialog: "accept" is that yes',
    c('O6').ms < 6000 && c('O6').dialog?.type === 'confirm' && c('O6').dialog.answered === 'dismissed' && c('O6').dialog.message === '确定把它移出列表？' && c('O6').got === false && c('O6').text === '没有移出'
    && /dialog: "accept"/.test(c('O6').r?.hint || '') && c('O6').yes?.answered === 'accepted' && c('O6').gotYes === true && c('O6').textYes === '已移出', J(c('O6')));
  check('WID103-11 yes is the answer to a question that was shown: sent along before the page has asked, it is not given - the box is answered Cancel and shown',
    c('O6a').dialog?.answered === 'dismissed' && c('O6a').dialog.unseen === true && c('O6a').got === false && /shown to you now for the first time/.test(c('O6a').hint || ''), J(c('O6a')));
  check('WID103-12 a box that asks for a line of text is answered Cancel and shown, then answered with the words given; a message box with only OK is closed and its words are in the answer',
    c('O6b').dialog?.type === 'prompt' && c('O6b').dialog.answered === 'dismissed' && c('O6b').got === null && c('O6b').yes?.answered === 'accepted' && c('O6b').gotYes === '周五前发'
    && c('O6c').dialog?.type === 'alert' && c('O6c').dialog.message === '今天还可以发 2 条' && c('O6c').got === 1, J({ O6b: c('O6b'), O6c: c('O6c') }));
  const d = c('O6d');
  check('WID103-13 saying yes to the page\'s 「确定删除…？」 is a deletion, whatever the button was called: the human is asked first - by a click, by a key press, by a step among steps -, with the box\'s own words on the card; not for the first click, which only raises the box; not when the human\'s 「删掉」 already covers it; and once agreed to, the box is not asked about again',
    d.before === null && d.plain === null && d.dialog?.answered === 'dismissed' && d.yes?.webKind === 'delete' && d.yes.alwaysAsk === true && d.yes.reason.includes('确定删除这 3 条草稿') && d.told === null
    && d.keys?.webKind === 'delete' && d.keysPlain === null && d.steps?.webKind === 'delete' && d.done?.answered === 'accepted' && d.got === true && d.after === null, J(d));
  check('WID103-14 several steps in one call stop where the page asked: what was planned after it assumed a yes that was not given',
    c('O6e').stoppedAt?.step === 1 && c('O6e').stoppedAt.error?.code === 'PAGE_ASKED' && c('O6e').of === 2 && c('O6e').hello === 1, J(c('O6e')));
  check('WID103-15 a row of a menu that is open only while the mouse rests on it is pressed: the mouse goes from the hover straight to the row (on its way "from outside" the menu closed, and the press went to the button underneath)',
    c('O4').offered === true && c('O4').isNew === true && c('O4').r?.ok === true && c('O4').got === 1, J(c('O4')));
  const gone = c('O4b');
  check('WID103-25 and whatever the mouse did on its way, a press is not made where something was: the row went away before the press, the answer says so (WENT_AWAY) - and the button that lay underneath is not pressed',
    gone.r?.code === 'WENT_AWAY' && /hover: true/.test(gone.r.message) && gone.dialog === null && gone.exported?.[0] === gone.exported?.[1] && JSON.stringify(gone.note?.[0]) === JSON.stringify(gone.note?.[1]), J(gone));
  check('WID103-16 a press that opens a new tab says so and gives its address (it looked like nothing had happened); the browser stays on its one tab',
    c('O7').openedTab === '/newtab' && /browser_open that address/.test(c('O7').hint || '') && c('O7').url === '/overlay' && c('O7').r?.changed === undefined, J(c('O7')));
  check('WID103-17 leaving a page that says it holds something unsaved: browser_open does not leave - it answers LEAVE_ASKED and the draft is still there -, and leaves with leave: true',
    c('O8').r?.code === 'LEAVE_ASKED' && c('O8').dialog?.type === 'beforeunload' && c('O8').still === 'lab draft' && c('O8').kept === true && c('O8').go?.ok === true && c('O8').now === 'lab detail', J(c('O8')));

  // what a control holds
  const els = c('S0').elements || [];
  const el = (re) => els.find((e) => re.test(e.name)) || {};
  check('WID103-18 the page a bot is given says how each control stands: the chosen words of a drop-down list and all its choices, a tick box and radio buttons checked or not, what a slider holds',
    el(/^类型/).value === '图文' && el(/^类型/).options?.join() === '图文,视频,直播' && el(/同步到主页/).checked === true && el(/^公开/).checked === true && el(/仅自己可见/).checked === false && el(/音量/).value === '30', J(els));
  check('WID103-19 and never what is nobody\'s to read back: a password, a field named for a one-time code, a field the vault filled in (which got its value) - an ordinary field is shown',
    c('P1').values?.['昵称'] === '小灯' && c('P1').values['密码'] === null && c('P1').values['验证码'] === null && c('P1').values['接口'] === null && c('P1').went === 'sk-lab-0000' && c('P1').typedValue === '' && c('P1').leaked === false
    && tools.includes('const result = await mgr.type({ ref: args.ref, selector: args.selector, text: secret.value, submit: Boolean(args.submit), secret: true });'), J(c('P1')));
  check('WID103-20 a date, a time, a date-and-time field take their value through browser_type and the page hears it (nothing went in, and the answer said ok)',
    c('D1').got === '2026-12-05' && c('D1b').got === '2026-12-06' && c('D2').got === '20:00' && c('D3').got === '2026-12-05T20:00' && c('D3').r?.ok === true, J({ D1: c('D1'), D1b: c('D1b'), D2: c('D2'), D3: c('D3') }));
  check('WID103-21 a drop-down list of the browser itself is chosen from by the words of the choice; clicking it is refused with its choices named (its window cannot be read or pressed); a slider takes its number',
    c('S1').got === 'video' && c('S1').value === '视频' && c('S1b').r?.[0]?.code === 'NATIVE_LIST' && /「图文」、「视频」、「直播」|browser_type/.test(c('S1b').r[0].message) && c('S5').got === '70', J({ S1: c('S1'), S1b: c('S1b'), S5: c('S5') }));
  const s6 = c('S6');
  check('WID103-22 what cannot go in is said and changes nothing: a number past the slider\'s end, a choice the list does not have, words typed at a tick box, a date nobody can place',
    s6.far?.code === 'BAD_VALUE' && /allows 0 to 100/.test(s6.far.message) && s6.none?.code === 'NO_SUCH_CHOICE' && s6.box?.code === 'NOT_A_TEXT_FIELD' && s6.bad?.code === 'BAD_VALUE' && s6.d === ''
    && JSON.stringify(s6.kept) === JSON.stringify(s6.was), J(s6));
  check('WID103-23 a tick box is pressed and the page that comes back says it is now off', c('S7').before === true && c('S7').after === false && c('S7').got === false, J(c('S7')));

  // lists and wheels
  const l = c('L1');
  check('WID103-24 a list inside the page that loads more as it moves: the End key does not move it, browser_scroll does - one screen down, then to the bottom following the list as it grows (20 rows became 100), the last row is offered and pressed, back to the top; and a row of a wheel of hours, plain words with no ref, is pressed by its words',
    l.afterEnd === 20 && l.one?.moved > 100 && l.one.what === 'a list inside the page' && l.scroll?.grew === true && l.atEnd === true && l.got === 100 && l.lastOffered === true && l.opened === '第 100 条草稿' && l.up?.top === 0
    && c('D6').got === '20' && c('D6').r?.ok === true, J({ L1: l, D6: c('D6') }));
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
