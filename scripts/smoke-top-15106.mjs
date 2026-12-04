// 1.5.106, from one machine's records of 12-04: a confirm box opened over a list page 17,000 characters long. The
// reading of a page takes its words in the order they stand in the page, 8,000 of them (4,000 after a click); the
// box is drawn at the end of the page, so not one word of it was read. Its buttons were offered - at the end of 193
// elements - and its tick box had no name. The bot read that nothing had opened and worked on with page scripts,
// whose presses that tick box does not take. The same had cost twenty minutes earlier that day, on a dialog reopened
// from the same list. Here a local page of that shape - a long list, more than 200 things to press, a box in a
// component's own tree at the end of the page - is read and worked with the bots' own browser tools.
// `--case browser` runs the real-browser part in a process of its own; `--lab` prints every cell.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);
const HEAD = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;font:15px sans-serif}td{padding:6px;vertical-align:top;border-bottom:1px solid #ddd}button{padding:4px 10px}</style>';

const PAGES = {
  '/long': `${HEAD}<title>lab long list</title>
<nav role="menu" id="nav"><a role="menuitem" href="#a">信息中心</a> <a role="menuitem" href="#b">内容</a></nav>
<div role="dialog" style="display:none">隐藏的旧弹窗：添加到播放列表</div>
<div role="dialog" style="visibility:hidden;position:fixed;left:10px;top:10px;width:200px;height:40px">看不见的弹窗</div>
<div role="dialog" aria-hidden="true" style="position:fixed;right:10px;bottom:10px;width:200px;height:40px;opacity:.01">收起的面板</div>
<div role="dialog" style="position:fixed;left:-9999px;top:0;width:300px;height:80px">屏幕外的弹窗</div>
<p><input type="checkbox" id="sync"> 同步到主页</p>
<table id="list"></table>
<script>
window.S = { ticked: false, deleted: '', menu: '' };
const list = document.getElementById('list');
for (let i = 1; i <= 60; i += 1) {
  const tr = document.createElement('tr');
  tr.innerHTML = '<td><input type="checkbox"></td><td><a href="#v' + i + '">第 ' + i + ' 条视频</a><p>' + ('这是第 ' + i + ' 条视频的简介，写得很长。').repeat(14) + '</p></td><td><a href="#e' + i + '">编辑</a> <a href="#s' + i + '">数据</a> <button class="del" data-i="' + i + '">移除草稿 ' + i + '</button> <button class="more" data-i="' + i + '">更多操作 ' + i + '</button></td>';
  list.appendChild(tr);
}
list.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const i = b.dataset.i;
  if (b.className === 'del') {
    // the box lives in a component's own tree, put at the end of the page
    const host = document.createElement('div'); host.id = 'dlg-host';
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = '<div role="dialog" style="position:fixed;left:30%;top:20%;width:420px;padding:16px;background:#fff;border:1px solid #333"><h3>要永久移除这条草稿吗？</h3><p>第 ' + i + ' 条视频 · 0 次观看</p><div><div id="cb" role="checkbox" aria-checked="false" tabindex="0" style="display:inline-block;width:18px;height:18px;border:1px solid #333;cursor:pointer"></div> <span>我了解，移除后无法恢复。</span></div><p><button id="no">取消</button> <button id="yes" disabled>移除这条草稿</button></p></div>';
    const cb = sh.getElementById('cb'); const yes = sh.getElementById('yes');
    // as on the real page: a press made by a page script does not tick it
    cb.addEventListener('click', (ev) => { if (!ev.isTrusted) return; const on = cb.getAttribute('aria-checked') !== 'true'; cb.setAttribute('aria-checked', String(on)); S.ticked = on; yes.disabled = !on; });
    yes.addEventListener('click', () => { S.deleted = i; host.remove(); });
    sh.getElementById('no').addEventListener('click', () => host.remove());
    document.body.appendChild(host);
  } else {
    const m = document.createElement('div'); m.id = 'row-menu'; m.setAttribute('role', 'menu');
    m.style.cssText = 'position:fixed;right:40px;top:120px;background:#fff;border:1px solid #333;padding:6px';
    m.innerHTML = '<div role="menuitem" tabindex="0" style="padding:6px;cursor:pointer">下载视频</div><div role="menuitem" tabindex="0" style="padding:6px;cursor:pointer">获取分享链接</div>';
    m.addEventListener('click', (ev) => { S.menu = ev.target.textContent; m.remove(); });
    document.body.appendChild(m);
  }
});
</script>`,
  // a short page: all of it fits in a reading, so what lies on top must not be read a second time under it
  '/short': `${HEAD}<title>lab short</title>
<h1>页面正文开头</h1>
<p id="lbl">接收通知</p>
<section><p>这里是别的说明文字。</p><div id="sw" role="switch" aria-checked="false" aria-labelledby="lbl" tabindex="0" style="width:30px;height:16px;border:1px solid #333;cursor:pointer"></div></section>
<p><button id="open">打开设置</button></p>
<dialog id="d"><h3>发布设置</h3><p>选择谁可以看到。</p><p><label><input type="checkbox" id="kids"> 面向儿童</label></p><button id="ok">保存</button></dialog>
<script>document.getElementById('open').addEventListener('click', () => document.getElementById('d').showModal());</script>`,
  // a box with more words than a reading holds
  '/big': `${HEAD}<title>lab big</title>
<h1>页面正文开头</h1><p>正文第二段。</p>
<div role="dialog" style="position:fixed;left:10%;top:10%;width:60%;height:60%;overflow:auto;background:#fff;border:1px solid #333"><h3>服务条款</h3><p id="terms"></p><button>同意并继续</button></div>
<script>document.getElementById('terms').textContent = '本条款写得很长。'.repeat(1200);</script>`,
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
  const ctx = { workspaceDir: ws, botId: 't106', bot: { id: 't106' } };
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
  const el = (e) => (e ? { role: e.role, name: e.name, ...(e.top ? { top: true } : {}), ...(e.disabled ? { disabled: true } : {}), ...(e.checked !== undefined ? { checked: e.checked } : {}) } : null);
  const out = {};
  const cell = async (id, fn) => { const t = Date.now(); try { out[id] = { ...(await fn()), ms: Date.now() - t }; } catch (err) { out[id] = { threw: String(err?.message || err).slice(0, 300) }; } };
  const BOX = '要永久移除这条草稿吗';
  try {
    await call('browser_open', { url: `${base}/long` });
    await cell('P1', async () => {
      const s = await call('browser_snapshot');
      const els = s.elements || [];
      return { len: s.textLength, shown: String(s.text || '').length, cut: s.textTruncated, cutSaid: s.cut || '', onTop: s.onTop ?? null, top: s.top ?? null, starts: String(s.text || '').slice(0, 12), count: els.length, anyTop: els.some((e) => e.top),
        sync: el(els.find((e) => /同步到主页/.test(e.name))), rowBox: el(els.filter((e) => e.role === 'checkbox')[1]) };
    });
    await cell('P2', async () => {
      const r = await call('browser_click', { selector: '.del[data-i="7"]' });
      const t = String(r?.page?.text || ''); const els = r?.page?.elements || [];
      return { ok: r?.ok !== false && !r?.error, shown: t.length, starts: t.slice(0, 20), words: t.split(BOX).length - 1, wordsAt: t.indexOf(BOX), which: /第 7 条视频 · 0 次观看/.test(t), under: t.indexOf('[THE PAGE UNDER IT]'), pageAfter: t.indexOf('第 1 条视频') > t.indexOf('[THE PAGE UNDER IT]'),
        first: els.slice(0, 3).map(el), fourth: el(els[3]), tops: els.filter((e) => e.top).length, count: els.length };
    });
    await cell('P3', async () => {
      const s = await call('browser_snapshot');
      const t = String(s.text || '');
      return { onTop: s.onTop ?? null, top: String(s.top || '').slice(0, 60), cut: s.cut || '', shown: t.length, len: s.textLength, starts: t.slice(0, 20), words: t.split(BOX).length - 1 };
    });
    await cell('P4', async () => {
      const s = await call('browser_snapshot');
      const box = (s.elements || []).find((e) => e.top && e.role === 'checkbox');
      await call('browser_eval', { expression: "document.getElementById('dlg-host').shadowRoot.getElementById('cb').click(); 1" });
      const byScript = (await S()).ticked;
      const r1 = box ? await call('browser_click', { ref: box.ref }) : null;
      const ticked = (await S()).ticked;
      const yes = (r1?.page?.elements || []).find((e) => /^移除这条草稿$/.test(e.name));
      const boxAfter = (r1?.page?.elements || []).find((e) => e.top && e.role === 'checkbox');
      const r2 = yes ? await call('browser_click', { ref: yes.ref }) : null;
      const t = String(r2?.page?.text || '');
      return { box: el(box), byScript, ticked, boxAfter: el(boxAfter), yes: el(yes), deleted: (await S()).deleted, afterStarts: t.slice(0, 12), afterTop: (r2?.page?.elements || []).some((e) => e.top), afterWords: t.includes(BOX) };
    });
    await cell('P5', async () => {
      const r = await call('browser_click', { selector: '.more[data-i="50"]' });
      const t = String(r?.page?.text || ''); const els = r?.page?.elements || [];
      const items = els.filter((e) => e.top);
      const pick = items.find((e) => /获取分享链接/.test(e.name));
      const r2 = pick ? await call('browser_click', { ref: pick.ref }) : null;
      return { starts: t.slice(0, 20), wordsAt: t.indexOf('获取分享链接'), items: items.map((e) => e.name), first: el(els[0]), navTop: els.some((e) => e.top && /信息中心|内容/.test(e.name)), picked: (await S()).menu, afterTop: (r2?.page?.elements || []).some((e) => e.top) };
    });
    await call('browser_open', { url: `${base}/short` });
    await cell('P6', async () => {
      const before = await call('browser_snapshot');
      const r = await call('browser_click', { selector: '#open' });
      const t = String(r?.page?.text || ''); const els = r?.page?.elements || [];
      const s = await call('browser_snapshot');
      const st = String(s.text || '');
      return { sw: el((before.elements || []).find((e) => e.role === 'switch')), beforeTop: before.onTop ?? null, beforeCut: before.cut ?? null,
        starts: t.slice(0, 20), words: t.split('发布设置').length - 1, under: t.indexOf('[THE PAGE UNDER IT]'), pageAt: t.indexOf('页面正文开头'), cutFlag: r?.page?.textTruncated ?? null,
        first: els.slice(0, 2).map(el), tops: els.filter((e) => e.top).length, snapWords: st.split('发布设置').length - 1, snapOnTop: s.onTop ?? null, snapCut: s.cut ?? null, whole: st.length === s.textLength };
    });
    await call('browser_open', { url: `${base}/big` });
    await cell('P7', async () => {
      const s = await call('browser_snapshot');
      const t = String(s.text || '');
      return { onTop: s.onTop ?? null, starts: t.slice(0, 20), shown: t.length, len: s.textLength, more: (t.match(/\[what lies on top goes on: (\d+) more characters\]/) || [])[1] || null, under: t.indexOf('[THE PAGE UNDER IT]'), pageAt: t.indexOf('页面正文开头'), button: el((s.elements || [])[0]) };
    });
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

/** The real-browser part, in a process and a home of its own, never shown on a screen. */
async function inBrowser() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lab106-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 240000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-2000) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  return b;
}

export async function top15106Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1600);
  const browser = (await readText('../src/browser.mjs')).replace(/\r\n/g, '\n');
  const b = await inBrowser();
  if (b?.skipped) { skip('TOP106 what lies on top of a page is read first, in a real browser', b.skipped); return; }
  if (!b || b.failedToRun) { check('TOP106 the real-browser part ran', false, J(b)); return; }
  const c = (id) => b[id] || {};
  const MARK = '[ON TOP OF THE PAGE';

  const p1 = c('P1');
  check('TOP106-1 a long list page with nothing on top of it reads as before - the first 8,000 of its 17,000 characters, 200 of its elements, no mark of anything on top (a menu that is part of the page, a dialog that is hidden, one off the screen are not on top) - and it is now said outright how much of the text was cut; a tick box with no name of its own is called by the words beside it (not 「on」), while one in a long row keeps to itself',
    p1.len > 15000 && p1.shown === 8000 && p1.cut === true && /shows the first 8000 of \d+ characters/.test(p1.cutSaid) && p1.onTop === null && p1.top === null && !String(p1.starts).startsWith('[') && p1.count === 200 && p1.anyTop === false
      && p1.sync?.name === '同步到主页' && p1.sync?.checked === false && p1.rowBox?.name === 'on',
    J(p1));

  const p2 = c('P2');
  check('TOP106-2 a confirm box that opens at the end of that page is read FIRST, also in the page a click hands back (4,000 characters): its words stand at the start under a mark, once, the page under it follows under a second mark, and its controls lead the elements, marked top - the tick box by its words (「我了解，移除后无法恢复。」, not ticked), 取消, and the button that is still off',
    p2.ok === true && String(p2.starts).startsWith(MARK) && p2.words === 1 && p2.wordsAt > 0 && p2.wordsAt < 200 && p2.which === true && p2.under > p2.wordsAt && p2.pageAfter === true && p2.shown === 4000
      && p2.tops === 3 && p2.count === 200 && p2.first?.length === 3 && p2.first.every((e) => e?.top === true)
      && p2.first[0].role === 'checkbox' && p2.first[0].name === '我了解，移除后无法恢复。' && p2.first[0].checked === false
      && p2.first[1].name === '取消' && p2.first[2].name === '移除这条草稿' && p2.first[2].disabled === true && !p2.fourth?.top,
    J(p2));

  const p3 = c('P3');
  check('TOP106-3 the page reading says so outright - that something lies on top, and to work in it first - and still shows 8,000 characters, the box among them once',
    p3.onTop === 1 && /lies on top of the page/.test(p3.top) && p3.shown === 8000 && p3.len > 15000 && String(p3.starts).startsWith(MARK) && p3.words === 1 && /first 8000 of/.test(p3.cut),
    J(p3));

  const p4 = c('P4');
  check('TOP106-4 the box is worked with what the reading offers, no page script: the tick box by its ref (a press made by a page script does not tick it, as on the real page), the button - on after the tick - by its ref; the box is gone, and the next reading carries no mark of anything on top',
    p4.box?.name === '我了解，移除后无法恢复。' && p4.byScript === false && p4.ticked === true && p4.boxAfter?.checked === true && p4.yes?.name === '移除这条草稿' && !p4.yes?.disabled && p4.deleted === '7'
      && !String(p4.afterStarts).startsWith('[') && p4.afterTop === false && p4.afterWords === false,
    J(p4));

  const p5 = c('P5');
  check('TOP106-5 a menu the last press opened - drawn at the end of the page, for a row far down the list - is read first the same way, its rows leading the elements; the menu that is part of the page is not on top; a row is pressed by its ref',
    String(p5.starts).startsWith(MARK) && p5.wordsAt > 0 && p5.wordsAt < 200 && p5.items?.join('|') === '下载视频|获取分享链接' && p5.first?.top === true && p5.navTop === false && p5.picked === '获取分享链接' && p5.afterTop === false,
    J(p5));

  const p6 = c('P6');
  check('TOP106-6 on a short page, all of which fits in a reading, the browser\'s own dialog is read first and NOT a second time under it; the page under it follows whole, nothing is said to be cut; a switch named by another element (aria-labelledby) is called by that, not by the words that happen to stand beside it; a tick box with a label keeps the label',
    p6.sw?.name === '接收通知' && p6.beforeTop === null && p6.beforeCut === null
      && String(p6.starts).startsWith(MARK) && p6.words === 1 && p6.under > 0 && p6.pageAt > p6.under && p6.cutFlag === null
      && p6.tops === 2 && p6.first?.[0]?.top === true && p6.first[0].role === 'checkbox' && p6.first[0].name === '面向儿童' && p6.first[1]?.name === '保存' && p6.first[1]?.top === true
      && p6.snapWords === 1 && p6.snapOnTop === 1 && p6.snapCut === null && p6.whole === true,
    J(p6));

  const p7 = c('P7');
  check('TOP106-7 a box with more words than a reading holds does not push the page out: 6,000 characters of it, a line saying how many more there are, then the page under it',
    p7.onTop === 1 && String(p7.starts).startsWith(MARK) && Number(p7.more) > 3000 && p7.under > 5900 && p7.under < 6400 && p7.pageAt > p7.under && p7.shown === p7.len && p7.shown < 8000 && p7.button?.top === true && p7.button?.name === '同意并继续',
    J(p7));

  check('TOP106-8 the reading is built that way in one place: what lies on top is found among the open dialogs and the menus the last action opened, its words are walked before the page and left out of it, its elements come first before the cap, and the cut is bounded so the page under it still gets its share',
    browser.includes("const DIALOGS = 'dialog[open],[role=\"dialog\"],[role=\"alertdialog\"],[aria-modal=\"true\"]';")
      && browser.includes('if (!box.matches(DIALOGS) && !freshEls.some((el) => within(el, box))) continue;')
      && browser.includes('if (topSet.has(child)) continue;')
      && browser.includes('all.sort((a, b) => (b.top ? 1 : 0) - (a.top ? 1 : 0));')
      && browser.includes('const TOP_TEXT = 6000;') && browser.includes("if (said.length > TOP_TEXT) { chunks.length = 0; chunks.push(said.slice(0, TOP_TEXT) + NL + '[what lies on top goes on: ' + (said.length - TOP_TEXT) + ' more characters]' + NL); }"),
    '');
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
