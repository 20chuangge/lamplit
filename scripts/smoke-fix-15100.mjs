// 1.5.100: text typed into an editor that draws again after Enter arrives whole. From 12-03 on the live hub: a
// post's description of eleven lines came out one line short, a different line each try, and the file name the
// editor had put there stayed in front; the bot wrote the text with a page script, the page broke
// (「Something went wrong」), the browser hung and the video was uploaded a second time.
// Called from smoke.mjs as a stage; `--case browser` runs the real-browser part in a process of its own.
//
// Also 1.5.100: the model names offered for each service, read against that service's own public pages on
// 2026-12-03. Four of four Kimi names, every Ark picture and video name, OpenAI's gpt-image-1 family, all of
// Google's Imagen and more were no longer served; and the models that took their place refuse a parameter this
// app always sent (a fixed temperature), so a new name alone would have failed on the first message.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);

// An editor with its own model: text that arrives within 80 ms after Enter is thrown away (it is drawing), and a
// selection a script sets is collapsed to the end (it keeps its own).
const PAGE = `<!doctype html><title>t15100</title>
<div id="ed" contenteditable="true" style="min-height:120px;border:1px solid #999;white-space:pre-wrap">clip_15s</div>
<div id="plain" contenteditable="true" style="min-height:40px;border:1px solid #999"></div>
<div id="ed2" contenteditable="true" style="border:1px solid #999;white-space:pre-wrap;line-height:28px"></div>
<script>
// A second editor with its own idea of where the caret is: what it last saw at a mouse-up, a key-up or a
// selectionchange. Text goes in THERE, not where the page's selection is - and a caret a script has just set
// has not reached it when the text arrives (selectionchange comes later).
const ed2 = document.getElementById('ed2');
ed2.textContent = ['first line here', 'second line here', 'third line here', 'fourth line here'].join(String.fromCharCode(10));
let caret = null;
const see = () => { const s = getSelection(); if (s.rangeCount && ed2.contains(s.anchorNode)) caret = s.getRangeAt(0).cloneRange(); };
ed2.addEventListener('mouseup', see);
ed2.addEventListener('keyup', see);
document.addEventListener('selectionchange', () => { if (document.activeElement === ed2) see(); });
ed2.addEventListener('beforeinput', (e) => {
  if (e.inputType !== 'insertText' && e.inputType !== 'insertParagraph') return;
  e.preventDefault();
  if (!caret) return;
  const node = document.createTextNode(e.inputType === 'insertParagraph' ? String.fromCharCode(10) : (e.data || ''));
  caret.deleteContents();
  caret.insertNode(node);
  const r = document.createRange();
  r.setStartAfter(node);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
  caret = r.cloneRange();
});
const ed = document.getElementById('ed');
let busyUntil = 0, byKey = 0;
window.dropped = 0;
ed.addEventListener('keydown', (e) => { byKey = Date.now(); if (e.key === 'Enter') busyUntil = Date.now() + 80; });
ed.addEventListener('beforeinput', (e) => {
  if (e.inputType === 'insertText' && Date.now() < busyUntil) { e.preventDefault(); window.dropped += 1; }
});
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  if (document.activeElement !== ed || s.isCollapsed || Date.now() - byKey < 200) return;
  s.collapseToEnd();
});
</script>`;

const TEXT = ['冬の森、静かな朝。', '', '雪の木々｜Snow trees, a winter forest', '12月の朝｜A morning in December', '', '📍北の山あい', '白い木々が、静かに朝を迎える。', '', '次は湖。', '※テスト用の文です'].join('\n');

async function browserCase() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: process.env.ASSIST_DATA_DIR, botId: 't100', bot: { id: 't100' } };
  const call = async (name, a = {}) => { try { return await reg.get(name).run(a, ctx); } catch (err) { return { ok: false, error: { code: err.code, message: err.message } }; } };
  const out = {};
  try {
    out.opened = (await call('browser_open', { url })).ok === true;
    const t = await call('browser_type', { selector: '#ed', text: TEXT });
    const dropped = await call('browser_eval', { expression: 'window.dropped' });
    out.typed = { ok: t.ok, matched: t.matched, value: t.value, hint: t.hint || '', missing: t.missing || null, dropped: dropped.value };
    const more = await call('browser_type', { selector: '#ed', text: '雪景色\n樹氷', append: true });
    out.append = { matched: more.matched, value: more.value };
    const p = await call('browser_type', { selector: '#plain', text: 'one\ntwo\nthree' });
    out.plain = { matched: p.matched, value: p.value };
    const tags = await call('browser_type', { selector: '#ed2', text: '\n#snow #winter', append: true });
    out.tags = { matched: tags.matched, value: tags.value };
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

export async function fix15100Checks({ check, readText, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 900);
  const flat = (v) => String(v ?? '').replace(/\s+/g, '');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix100-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 300000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-800) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  if (b.skipped) skip('TYPE100-1..2 (browser)', b.skipped);
  else {
    check('TYPE100-1 ten lines typed into an editor that throws away what arrives while it draws after Enter, and that drops a selection a script set: every line is there, in order, and what the editor had put in the field before is gone',
      b.opened && b.typed?.ok === true && b.typed.matched === true && flat(b.typed.value) === flat(TEXT) && b.typed.dropped > 0 && !b.typed.hint, J(b.typed));
    check('TYPE100-2 more lines at the end (append) arrive whole too, and an editor without such habits is typed into as before',
      b.append?.matched === true && flat(b.append.value) === flat(`${TEXT}雪景色樹氷`) && b.plain?.matched === true && flat(b.plain.value) === 'onetwothree', J({ append: b.append, plain: b.plain }));
  }
  if (!b.skipped) {
    check('TYPE100-9 text added at the end of an editor that keeps its own caret (the click that gives it the keys puts the caret in the middle, and a caret a script sets does not reach it in time) lands at the end - not in the middle of what was there',
      b.tags?.matched === true && flat(b.tags.value) === flat('first line here second line here third line here fourth line here #snow #winter'), J(b.tags));
  }
  const src = await readText('../src/browser.mjs');
  check('TYPE100-3 when the field still does not hold the text, the answer names the lines that are missing and says to type only those - not to write the text with a page script',
    src.includes('const missing = matched ? [] : text.split(') && src.includes('the lines in "missing" are not there') && src.includes('do not write the text with a page script'));

  // --- model names ---
  const PR = await import('../src/providers.mjs');
  const MD = await import('../src/media.mjs');
  const GONE = ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k', 'kimi-k2-0905-preview', 'o4-mini', 'doubao-seed-1-6-251015', 'MiniMax-M1', 'abab6.5s-chat', 'hunyuan-large',
    'google/gemini-2.5-pro', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'meta-llama/Llama-3.3-70B-Instruct-Turbo', 'grok-4', 'grok-3', 'grok-3-mini', 'gemini-2.5-pro', 'gemini-2.5-flash',
    'claude-sonnet-4-5', 'claude-opus-4-1', 'gpt-image-1', 'gpt-image-1-mini', 'dall-e-3', 'imagen-4.0-generate-001', 'imagen-4.0-fast-generate-001', 'imagen-4.0-ultra-generate-001',
    'doubao-seedream-4-0-250828', 'doubao-seedream-4-5-251128', 'doubao-seedream-3-0-t2i-250415', 'doubao-seedance-1-5-pro-251215', 'doubao-seedance-1-0-pro-250528',
    'doubao-seedance-1-0-pro-fast-251015', 'doubao-seedance-1-0-lite-t2v-250428', 'doubao-seedance-1-0-lite-i2v-250428', 'I2V-01'];
  const listed = [...Object.values(PR.PROVIDER_PRESETS).flatMap((p) => p.models || []), ...[...MD.IMAGE_SERVICES, ...MD.VIDEO_SERVICES].flatMap((s) => [s.model, s.imageModel, ...(s.models || [])])].filter(Boolean);
  const first = (id) => PR.PROVIDER_PRESETS[id].models[0];
  const svc = (list, id) => list.find((s) => s.id === id);
  check('MODEL100-4 no name a service has shut down or no longer lists is offered for it, and the first name offered for each is one its own page lists today',
    GONE.every((id) => !listed.includes(id)) && first('moonshot') === 'kimi-k3.1-pro' && first('zhipu') === 'glm-5.4' && first('doubao') === 'doubao-seed-2-0-lite-260428' && first('minimax') === 'MiniMax-M3.1-Flash'
    && first('openrouter') === 'anthropic/claude-sonnet-5.5' && first('groq') === 'openai/gpt-oss-120b' && first('together') === 'deepseek-ai/DeepSeek-V4.1-Flash' && first('xai') === 'grok-4.7'
    && first('gemini') === 'gemini-4-hydrogen' && first('anthropic') === 'claude-sonnet-5-5' && J(PR.PROVIDER_PRESETS.openai.models.slice(0, 3)) === J(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'])
    && svc(MD.IMAGE_SERVICES, 'ark').model === 'doubao-seedream-4-0-260415' && svc(MD.VIDEO_SERVICES, 'ark').model === 'doubao-seedance-2-0-mini-260615'
    && svc(MD.IMAGE_SERVICES, 'openai').model === 'gpt-image-2.6-flare' && svc(MD.IMAGE_SERVICES, 'google').model === 'gemini-nano-banana-2.1'
    && svc(MD.IMAGE_SERVICES, 'openai').label === 'OpenAI（GPT Image）' && svc(MD.IMAGE_SERVICES, 'google').label === 'Google Gemini 生图（Gemini API）'
    && (await readText('../src/anthropic.mjs')).includes("env('ASSIST_MODEL', 'claude-sonnet-5-5')"), J(GONE.filter((id) => listed.includes(id))));
  const own = (kind, service, model, baseUrl = '') => MD.resolveMedia({ [kind]: { service, apiKey: 'k-test', baseUrl, model } }, kind, {});
  check('MODEL100-5 a saved setting that names a model its service has shut down (the settings page saves the name it shows) asks for the one that service names in its place, and the page is told that name; a name still served is kept, and so is any name on an address set by hand',
    own('image', 'ark', 'doubao-seedream-4-0-250828').model === 'doubao-seedream-4-0-260415' && own('image', 'ark', 'doubao-seedream-4-5-251128').model === 'doubao-seedream-5-0-pro-260628'
    && own('video', 'ark', 'doubao-seedance-1-0-pro-250528').model === 'doubao-seedance-2-0-mini-260615' && own('video', 'ark', 'doubao-seedance-1-0-lite-i2v-250428').model === 'doubao-seedance-2-0-fast-260128'
    && own('image', 'openai', 'gpt-image-1').model === 'gpt-image-2.6-flare' && own('image', 'google', 'imagen-4.0-generate-001').model === 'gemini-nano-banana-2.1' && own('image', 'google', '').model === 'gemini-nano-banana-2.1'
    && own('image', 'openai', 'gpt-image-1', 'https://gateway.example/v1').model === 'gpt-image-1' && own('image', 'ark', 'doubao-seedream-5-5-261028').model === 'doubao-seedream-5-5-261028'
    && own('video', 'dashscope', 'wan2.2-t2v-plus').model === 'wan2.2-t2v-plus'
    && MD.publicMedia({ image: { service: 'ark', apiKey: 'k-test', baseUrl: '', model: 'doubao-seedream-4-0-250828' } }, {}).image.model === 'doubao-seedream-4-0-260415',
    J([own('image', 'ark', 'doubao-seedream-4-0-250828')?.model, own('image', 'openai', 'gpt-image-1', 'https://gateway.example/v1')?.model]));
  check('MODEL100-6 sizes for the names now offered: the GPT Image ones get a size they take; every Seedream is scaled up to the least it takes (1280x720 worth; 4.5 as before), same shape, and a size that is enough is left alone',
    MD.openAiSize('gpt-image-2.6-flare', '1280x720') === '1536x1024' && MD.openAiSize('doubao-seedream-5-0-pro-260628', '1024x576') === '1280x720' && MD.openAiSize('doubao-seedream-4-0-260415', '512x512') === '960x960'
    && MD.openAiSize('doubao-seedream-4-0-260415', '1280x720') === '1280x720' && MD.openAiSize('doubao-seedream-5-5-261028', '1024x1024') === '1024x1024' && MD.openAiSize('doubao-seedream-4-5-251128', '1280x720') === '2560x1440',
    J([MD.openAiSize('doubao-seedream-5-0-pro-260628', '1024x576'), MD.openAiSize('doubao-seedream-4-0-260415', '512x512')]));

  // --- a model that refuses a parameter this app sends ---
  const Mo = await import('../src/model.mjs');
  const AN = await import('../src/anthropic.mjs');
  const bodies = [];
  const srv = http.createServer((q, r) => {
    let raw = '';
    q.on('data', (c) => { raw += c; });
    q.on('end', () => {
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch { /* not ours */ }
      bodies.push({ path: q.url, model: b.model, temperature: b.temperature, max_tokens: b.max_tokens, max_completion_tokens: b.max_completion_tokens });
      const say = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (q.url.endsWith('/messages')) {
        if (b.temperature !== undefined) return say(400, { type: 'error', error: { type: 'invalid_request_error', message: '`temperature` is not supported on this model.' } });
        if (b.model === 'refuses') return say(400, { type: 'error', error: { type: 'invalid_request_error', message: 'messages: text content blocks must be non-empty' } });
        return say(200, { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
      }
      if (b.model === 'fixed' && b.temperature !== undefined) return say(400, { error: { message: 'invalid temperature: only 1 is allowed for this model' } });
      if (b.model === 'fixed' && b.max_tokens !== undefined) return say(400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } });
      if (b.model === 'other') return say(400, { error: { message: 'messages must not be empty' } });
      return say(200, { choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: {} });
    });
  });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${srv.address().port}/v1`;
  const hi = [{ role: 'user', content: 'hi' }];
  try {
    const fixed = Mo.createModel({ provider: 'openai', baseUrl: base, apiKey: 'k-test', model: 'fixed' });
    const a1 = await fixed.complete(hi, { maxTokens: 64 });
    const a2 = await fixed.complete(hi, { maxTokens: 64, temperature: 0 });
    await Mo.createModel({ provider: 'openai', baseUrl: base, apiKey: 'k-test', model: 'plain' }).complete(hi, { maxTokens: 64 });
    let other = '';
    try { await Mo.createModel({ provider: 'openai', baseUrl: base, apiKey: 'k-test', model: 'other' }).complete(hi, { maxTokens: 64 }); } catch (err) { other = err.message; }
    const o = bodies.slice();
    check('MODEL100-7 a model that answers 400 naming a parameter (a fixed temperature; the answer counted as max_completion_tokens) is asked again without it and answers; the next message to it does not send it at all; a model with no such habit gets what it always got; any other 400 is the error it was, asked once',
      a1.content === 'ok' && a2.content === 'ok' && o.length === 6 && o[0].temperature === 0.2 && o[0].max_tokens === 64 && o[1].temperature === undefined && o[1].max_tokens === 64
      && o[2].temperature === undefined && o[2].max_tokens === undefined && o[2].max_completion_tokens === 64 && o[3].temperature === undefined && o[3].max_completion_tokens === 64 && o[3].max_tokens === undefined
      && o[4].model === 'plain' && o[4].temperature === 0.2 && o[4].max_tokens === 64 && o[5].model === 'other' && /model HTTP 400/.test(other) && /must not be empty/.test(other), J({ o, other }));
    bodies.length = 0;
    const claude = AN.createAnthropicClient({ baseUrl: base, apiKey: 'k-test', model: 'claude-sonnet-5-5' });
    const c1 = await claude.complete(hi, { maxTokens: 8, temperature: 0 });
    const c2 = await claude.complete(hi, { maxTokens: 8, temperature: 0 });
    let refused = '';
    try { await AN.createAnthropicClient({ baseUrl: base, apiKey: 'k-test', model: 'refuses' }).complete(hi, { maxTokens: 8 }); } catch (err) { refused = err.message; }
    check('MODEL100-8 the same for Claude: the connection test sends a temperature, the current models refuse it - it is asked again without it and answers, and is not sent it again; any other 400 is the error it was',
      c1.content === 'ok' && c2.content === 'ok' && bodies.length === 4 && bodies[0].temperature === 0 && bodies[1].temperature === undefined && bodies[2].temperature === undefined
      && bodies[3].model === 'refuses' && /anthropic HTTP 400/.test(refused) && /non-empty/.test(refused), J({ bodies, refused, c1 }));
  } finally {
    srv.closeAllConnections?.();
    srv.close();
  }
}

if (process.argv[2] === '--case') {
  const out = await browserCase().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 800) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
