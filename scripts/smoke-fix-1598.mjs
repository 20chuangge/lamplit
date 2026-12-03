// 1.5.98: the snapshot sees inside a component's own tree (an open shadow root), and the model names given for
// one service are the ones it serves. From 12-03: on a video site's studio the bot wrote a page script for every
// step, walking those trees by hand; and the look model named in 1.5.96 was no longer served, so every look
// through that service failed with 「模型名不对」.
// Called from smoke.mjs as a stage; `--case browser` runs the real-browser part in a process of its own.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);

const PAGE = `<!doctype html><title>t1598</title>
<p>Light text</p><x-panel></x-panel>
<script>
class XInner extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: 'open' });
  r.innerHTML = '<style>.row{cursor:pointer;padding:6px}</style><div class="row" id="row"><span>Visibility</span></div><p id="state">state-closed</p>';
  r.getElementById('row').addEventListener('click', () => { r.getElementById('state').textContent = 'state-open'; }); } }
class XPanel extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: 'open' });
  r.innerHTML = '<p>Deep text</p><button id="save">Save draft</button><button id="idle"><svg width="16" height="16"></svg></button><x-inner></x-inner>';
  r.getElementById('save').addEventListener('click', () => { const b = document.createElement('button'); b.textContent = 'Saved once'; r.appendChild(b); }); } }
customElements.define('x-inner', XInner); customElements.define('x-panel', XPanel);
</script>`;

async function browserCase() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: process.env.ASSIST_DATA_DIR, botId: 't98', bot: { id: 't98' } };
  const call = async (name, a = {}) => { try { return await reg.get(name).run(a, ctx); } catch (err) { return { ok: false, error: { code: err.code, message: err.message } }; } };
  const out = {};
  try {
    out.opened = (await call('browser_open', { url })).ok === true;
    const s0 = await call('browser_snapshot');
    out.names = (s0.elements || []).map((e) => `${e.tag}:${e.name}`);
    out.text = { light: /Light text/.test(s0.text || ''), deep: /Deep text/.test(s0.text || ''), deeper: /state-closed/.test(s0.text || '') };
    const save = (s0.elements || []).find((e) => e.name === 'Save draft');
    const c1 = save ? await call('browser_click', { ref: save.ref }) : {};
    out.save = { changed: c1.changed, fresh: (c1.page?.elements || []).filter((e) => e.new).map((e) => e.name) };
    const row = (s0.elements || []).find((e) => e.name === 'Visibility');
    const c2 = row ? await call('browser_click', { ref: row.ref }) : {};
    out.row = { changed: c2.changed, open: /state-open/.test(c2.page?.text || '') };
    const c3 = await call('browser_click', { selector: '#idle' });
    out.idle = { ok: c3.ok, changed: c3.changed, tag: c3.clicked?.tag };
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

export async function fix1598Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const V = await import('../src/vision.mjs');
  const MD = await import('../src/media.mjs');
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 900);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix98-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 300000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-800) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  if (b.skipped) skip('DEEP98-1..3 (browser)', b.skipped);
  else {
    check('DEEP98-1 what sits inside a component\'s own tree is offered with refs - a button one level in, a plain row with the pointer cursor two levels in - and its text is in the page text',
      b.opened && b.names?.includes('button:Save draft') && b.names.includes('div:Visibility') && b.text?.light && b.text.deep && b.text.deeper, J(b));
    check('DEEP98-2 pressing them by ref works, what the press added in there is marked new, and a change inside such a tree counts as a change (no false 「nothing changed」)',
      b.save?.changed === undefined && J(b.save.fresh) === J(['Saved once']) && b.row?.changed === undefined && b.row.open === true, J({ save: b.save, row: b.row }));
    check('DEEP98-3 a selector reaches in there too, and a press in there that changes nothing still says so',
      b.idle?.ok === true && b.idle.tag === 'button' && b.idle.changed === false, J(b.idle));
  }

  // --- the names a service serves -------------------------------------------------------------------------------
  const calls = [];
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const seen = async (url, init) => { calls.push({ url: String(url), model: JSON.parse(init.body).model }); return new Response(JSON.stringify({ model: 'v', choices: [{ message: { content: '一片雪原。' } }], usage: {} }), { status: 200 }); };
  await V.describeImage({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', model: 'gemini-2.5-flash' }, PNG, 'image/png', '', { fetchImpl: seen });
  await V.describeImage({ baseUrl: 'https://vision.example/v1', apiKey: 'k', model: 'gemini-2.5-flash' }, PNG, 'image/png', '', { fetchImpl: seen });
  const or = V.VISION_PROVIDERS.find((p) => p.id === 'openrouter');
  check('MODEL98-4 looking through OpenRouter: the listed choice names a model it serves, and a saved setting with the name it stopped serving (with or without the maker) is sent as the one that took its place; another service\'s setting is sent as typed',
    or?.model === 'qwen/qwen3.8-flash' && or.label === 'OpenRouter Qwen 3.8 Flash（需要海外网络）' /* 1.5.99: a maker that does not refuse by region */ && V.servedModel('https://openrouter.ai/api/v1', 'google/gemini-2.5-flash') === 'google/gemini-3.8-flash'
    && calls[0].model === 'google/gemini-3.8-flash' && calls[1].model === 'gemini-2.5-flash' && V.servedModel('https://openrouter.ai/api/v1', 'qwen/qwen3-vl') === 'qwen/qwen3-vl' && V.servedModel('', 'x') === 'x', J(calls));
  const img = MD.IMAGE_SERVICES.find((s) => s.id === 'openrouter');
  check('MODEL98-5 pictures through OpenRouter: the names offered are from its own list of picture models (three of the 1.5.96 ones were not on it)',
    img?.model === 'bytedance-seed/seedream-4.5' && J(img.models) === J(['bytedance-seed/seedream-4.5', 'google/gemini-3.1-flash-image', 'openai/gpt-image-2', 'black-forest-labs/flux.2-max']), J(img?.models));
  void readText;
}

if (process.argv[2] === '--case') {
  const out = await browserCase().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 800) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
