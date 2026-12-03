// 1.5.99: a look refused by a model's maker goes to the next model and says what it was, and a press named by
// its words finds the element. From 12-03 on the live hub: every look through the pass-on service answered
// 「prohibited due to a violation of provider Terms Of Service」 and was reported as a bad key; and with the menu's
// rows offered by ref, the bot still wrote button:has-text("Delete"), got BAD_SELECTOR and went back to a script.
// Called from smoke.mjs as a stage; `--case browser` runs the real-browser part in a process of its own.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ME = fileURLToPath(import.meta.url);

const PAGE = `<!doctype html><title>t1599</title><style>.item{cursor:pointer;padding:6px 14px}</style>
<button id="more"><svg width="16" height="16"></svg></button><p id="out"></p>
<script>
document.getElementById('more').addEventListener('click', () => {
  const menu = document.createElement('div');
  for (const t of ['Pin to top', 'Download', 'Delete']) { const d = document.createElement('div'); d.className = 'item'; d.textContent = t;
    d.addEventListener('click', () => { menu.remove(); document.getElementById('out').textContent = 'pressed-' + t; }); menu.appendChild(d); }
  document.body.appendChild(menu);
});
</script>`;

async function browserCase() {
  const B = await import('../src/browser.mjs');
  if (!B.detectBrowserExecutable().path) return { skipped: 'no Chromium-based browser here' };
  const T = await import('../src/tools.mjs');
  const server = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reg = T.createRegistry({});
  const ctx = { workspaceDir: process.env.ASSIST_DATA_DIR, botId: 't99', bot: { id: 't99' } };
  const call = async (name, a = {}) => { try { return await reg.get(name).run(a, ctx); } catch (err) { return { ok: false, error: { code: err.code, message: err.message } }; } };
  const out = {};
  try {
    out.opened = (await call('browser_open', { url })).ok === true;
    await call('browser_snapshot');
    await call('browser_click', { selector: '#more' });
    const ask = await reg.get('browser_click').escalate({ selector: 'button:has-text("Delete")' }, ctx);
    out.ask = ask?.webKind || null;
    const c = await call('browser_click', { selector: 'button:has-text("Delete")' });
    out.byWords = { ok: c.ok, name: c.clicked?.name, pressed: /pressed-Delete/.test(c.page?.text || '') };
    await call('browser_click', { selector: '#more' });
    const d = await call('browser_click', { selector: 'text=Download' });
    out.textEq = { ok: d.ok, pressed: /pressed-Download/.test(d.page?.text || '') };
    const none = await call('browser_click', { selector: 'div:has-text("Archive")' });
    out.none = none.error || none;
    const bad = await call('browser_click', { selector: 'div[[' });
    out.bad = bad.error || bad;
  } finally {
    await call('browser_close');
    server.close();
  }
  return out;
}

export async function fix1599Checks({ check, skip = (n, why) => console.log(`SKIP  ${n} (${why})`) }) {
  const V = await import('../src/vision.mjs');
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 900);

  // --- 1. a look refused by the maker ---------------------------------------------------------------------------
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const TOS = () => new Response(JSON.stringify({ error: { message: 'The request is prohibited due to a violation of provider Terms Of Service.' } }), { status: 403 });
  const OK = () => new Response(JSON.stringify({ model: 'v', choices: [{ message: { content: '一片雪原。' } }], usage: {} }), { status: 200 });
  const asked = [];
  const picky = async (_url, init) => { const m = JSON.parse(init.body).model; asked.push(m); return m.startsWith('google/') ? TOS() : OK(); };
  const svc = { baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', model: 'gemini-2.5-flash' };
  const first = await V.describeImage(svc, PNG, 'image/png', '', { fetchImpl: picky });
  const second = await V.describeImage(svc, PNG, 'image/png', '', { fetchImpl: picky });
  check('LOOK99-1 a look the model\'s maker refuses (403, 「violation of provider Terms Of Service」) is asked of the next model of that service and answered; the refused one is not asked again while the hub runs; the answer names the model that looked',
    first.text === '一片雪原。' && first.model === 'qwen/qwen3.8-flash' && J(asked) === J(['google/gemini-3.8-flash', 'qwen/qwen3.8-flash', 'qwen/qwen3.8-flash']) && second.model === 'qwen/qwen3.8-flash', J({ asked, first: first.model }));

  let msgAll = '';
  try { await V.describeImage({ baseUrl: 'https://openrouter.ai/api/v1/b', apiKey: 'k', model: 'google/gemini-3.8-flash' }, PNG, 'image/png', '', { fetchImpl: async () => TOS() }); } catch (err) { msgAll = err.message; }
  let msgOther = '';
  const otherAsked = [];
  try { await V.describeImage({ baseUrl: 'https://vision.example/v1', apiKey: 'k', model: 'm1' }, PNG, 'image/png', '', { fetchImpl: async (_u, init) => { otherAsked.push(JSON.parse(init.body).model); return TOS(); } }); } catch (err) { msgOther = err.message; }
  let msgKey = '';
  try { await V.describeImage({ baseUrl: 'https://openrouter.ai/api/v1/c', apiKey: 'k', model: 'qwen/qwen3.8-flash' }, PNG, 'image/png', '', { fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'No auth credentials found' } }), { status: 401 }) }); } catch (err) { msgKey = err.message; }
  check('LOOK99-2 when every model is refused the human is told what it is (「模型 … 的提供方不对这个账户或所在地区开放，在「设置 → 模型 → 看图」换一个模型」) - not 「密钥无效」; a service with one model is asked once; a bad key is still said as a bad key',
    /^看图失败（模型 x-ai\/grok-4\.3 的提供方不对这个账户或所在地区开放，在「设置 → 模型 → 看图」换一个模型）/.test(msgAll) && !msgAll.includes('密钥无效')
    && otherAsked.length === 1 && msgOther.includes('模型 m1 的提供方不对这个账户或所在地区开放') && msgKey.startsWith('看图失败（密钥无效或没有权限）'), J({ msgAll, msgOther, msgKey }));
  const or = V.VISION_PROVIDERS.find((p) => p.id === 'openrouter');
  check('LOOK99-3 the listed choice for that service is a model whose maker does not refuse by region; what tells a refusal apart: 403 with those words, not a plain 403',
    or?.model === 'qwen/qwen3.8-flash' && J(V.modelsToTry('https://openrouter.ai/api/v1', 'qwen/qwen3.8-flash')) === J(['qwen/qwen3.8-flash', 'x-ai/grok-4.3'])
    && J(V.modelsToTry('https://vision.example/v1', 'm')) === J(['m']) && V.makerRefuses(403, 'violation of provider Terms Of Service') && !V.makerRefuses(403, 'forbidden') && !V.makerRefuses(401, 'Terms Of Service'));

  // --- 3. said once ---------------------------------------------------------------------------------------------
  {
    const A = await import('../src/agent.mjs');
    const T = await import('../src/tools.mjs');
    const AP = await import('../src/approvals.mjs');
    const o = (s) => { const r = A.saidOrders(s); return `${r.del ? 'd' : '-'}${r.repost ? 'r' : '-'}`; };
    check('ONCE99-6 what the human\'s own message orders: 「删掉重发」 is a deletion and a re-post, 「把那条删了」 a deletion, 「重新发一下」 a re-post; a question, a 别删, 「我已经删了」, 「等一下」 or a long pasted text is no order',
      o('删掉重发') === 'dr' && o('把那条删了') === 'd-' && o('重新发一下') === '-r' && o('delete it and post again') === 'd-' && o('要不要删掉？') === '--' && o('先别删') === '--'
      && o('我已经删了') === '--' && o('等一下，先不删除') === '--' && o('为什么删不了') === '--' && o('看一下数据') === '--' && o(`${'这是一段贴过来的长文。'.repeat(9)}删除`) === '--', J(['删掉重发', '把那条删了', '我已经删了'].map(o)));

    const turn = async (text, expressions) => {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix99t-'));
      const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
      const cards = [];
      const ran = [];
      const seen = [];
      const reg = T.createRegistry({ workspaceDir: ws, config: {} });
      reg.get('browser_eval').run = async (a, ctx) => { if (ctx?.webHardAsked) { ctx.webHardOk = { kind: ctx.webHardAsked, at: Date.now() }; delete ctx.webHardAsked; } ran.push(a.expression); return { ok: true, value: 'done' }; };
      const script = [...expressions.map((e, i) => ({ content: '', toolCalls: [{ id: `e${i}`, name: 'browser_eval', arguments: { expression: e } }] })), { content: '做完了。', toolCalls: [] }];
      let n = 0;
      const bot = { id: 'w99', name: '测', role: '', tools: ['browser_eval'], skills: [], policy: {} };
      let rt = null;
      const model = { provider: 'fake', model: 'fake', complete: async (messages) => { seen.push(JSON.stringify(messages)); const s = script[Math.min(n, script.length - 1)]; n += 1; return s; } };
      rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: { level: 'auto' } }, registry: reg, model,
        bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
        approvals: q, bus: { emit: (e) => { if (e.type === 'approval.request') { cards.push(e); setTimeout(() => q.decide(e.approvalId, 'approve'), 5); } } } });
      rt.record = async () => {};
      const res = await rt.runTurn({ botId: 'w99', text, source: 'chat' });
      for (let i = 0; i < 10; i += 1) { try { fs.rmSync(ws, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
      return { status: res.status, ran: ran.length, cards: cards.map((c) => String(c.reason || '')), seen };
    };
    const DEL = "[...document.querySelectorAll('div')].find(e => e.textContent === 'Delete').click()";
    const PAY = "[...document.querySelectorAll('button')].find(e => e.textContent === 'Pay now').click()";
    const said = await turn('删掉重发', [DEL]);
    check('ONCE99-7 the human said 「删掉重发」: the page\'s Delete is pressed with no card on top - the words were the yes - and the bot is told to carry it through to 「发布」 without asking again',
      said.status === 'success' && said.ran === 1 && said.cards.length === 0 && said.seen[0].includes('他这句话已经说了删、重发：这就是同意') && said.seen[0].includes('点「发布」都直接做完'), J({ status: said.status, ran: said.ran, cards: said.cards }));
    const notSaid = await turn('看看那条视频的数据', [DEL]);
    const pay = await turn('删掉重发', [PAY]);
    const both = await turn('删掉重发', [`${DEL}; ${PAY}`]);
    check('ONCE99-8 not said: the deletion is asked as before. Said 「删」: paying still asks every time - also a script that both deletes and pays',
      notSaid.cards.length === 1 && notSaid.cards[0].includes('删除每次都先问你') && !notSaid.seen[0].includes('这就是同意')
      && pay.cards.length === 1 && pay.cards[0].includes('付款每次都先问你') && both.cards.length === 1 && both.cards[0].includes('付款每次都先问你'), J({ notSaid: notSaid.cards, pay: pay.cards, both: both.cards }));
    check('ONCE99-9 a batch of steps that presses both a deleting and a paying button is a paying step',
      T.webHardKind('Delete and pay') === 'pay' && T.evalHardKind(`${DEL}; ${PAY}`) === 'pay' && T.evalHardKind(DEL) === 'delete'
      && /const kind = hit\.pay \? 'pay' : hit\.delete \? 'delete' : '';/.test(fs.readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8')));
  }

  // --- 2. a press named by its words ----------------------------------------------------------------------------
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix99-'));
  const env = { ...process.env, ASSIST_HOME: home, ASSIST_DATA_DIR: path.join(home, 'data'), BROWSER_HEADLESS: '1', ALLOW_PRIVATE: '1' };
  if (/no-such-browser/.test(env.CHROME_PATH || '')) delete env.CHROME_PATH;
  fs.mkdirSync(env.ASSIST_DATA_DIR, { recursive: true });
  const r = spawnSync(process.execPath, [ME, '--case', 'browser'], { env, encoding: 'utf8', timeout: 300000 });
  let b = null;
  try { b = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch { b = { failedToRun: `${r.stdout}${r.stderr}`.slice(-800) }; }
  for (let i = 0; i < 10; i += 1) { try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { await new Promise((res) => setTimeout(res, 500)); } }
  if (b.skipped) skip('WORDS99-4..5 (browser)', b.skipped);
  else {
    check('WORDS99-4 button:has-text("Delete") and text=Download press the offered element of that name - a plain row counts, whatever tag the selector guessed - and a press that deletes is still asked first',
      b.opened && b.ask === 'delete' && b.byWords?.ok === true && b.byWords.name === 'Delete' && b.byWords.pressed && b.textEq?.ok === true && b.textEq.pressed, J(b));
    check('WORDS99-5 words nothing on the page has, or a selector that is not CSS: the answer says to use the element\'s ref from the page elements',
      b.none?.code === 'ELEMENT_NOT_FOUND' && /use its ref from the page elements/.test(b.none.message) && b.bad?.code === 'BAD_SELECTOR' && /use its ref from the page elements/.test(b.bad.message), J({ none: b.none, bad: b.bad }));
  }
}

if (process.argv[2] === '--case') {
  const out = await browserCase().catch((err) => ({ failedToRun: String(err?.stack || err).slice(0, 800) }));
  console.log(JSON.stringify(out));
  process.exit(0);
}
