// 1.5.96: a side service with no money left is told to the human, a picture that was not seen is not vouched for,
// and a result sent back is checked against the complaint before it is handed over again. From 12-02: the vision
// account ran dry at 22:23, eleven looks failed, and the bot still said 「已完成」 and 「三条新的都干净」.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const NO_MONEY = () => new Response(JSON.stringify({ message: 'Sorry, your account balance is insufficient' }), { status: 402 });
const SEEN = () => new Response(JSON.stringify({ model: 'v', choices: [{ message: { content: '一片雪原，没有人。' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });

export async function fix1596Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const S = await import('../src/server.mjs');
  const V = await import('../src/vision.mjs');
  const server = await readText('../src/server.mjs');
  const media = await readText('../src/media.mjs');
  const agent = await readText('../src/agent.mjs');

  // --- 1. "no money" is its own answer ---------------------------------------------------------------------
  check('SVC96-1 an empty account is told apart from other failures: HTTP 402, or the service\'s own words for it (insufficient balance, 余额不足, quota used up); a plain 500 or a bad key is not',
    V.outOfMoney(402, '') && V.outOfMoney(500, 'Insufficient account balance') && V.outOfMoney(400, '账户余额不足') && V.outOfMoney(429, 'You exceeded your current quota')
    && !V.outOfMoney(500, 'internal error') && !V.outOfMoney(401, 'invalid api key') && !V.outOfMoney(429, 'rate limit'));

  let code = '';
  let msg = '';
  try { await V.describeImage({ baseUrl: 'https://vision.example/v1', apiKey: 'k', model: 'm' }, PNG, 'image/png', '', { fetchImpl: async () => NO_MONEY() }); } catch (err) { code = err.code; msg = err.message; }
  check('SVC96-2 a look refused for money says so in plain words (VISION_NO_MONEY, 「账户余额不足，充值之前看不了图」), and the picture / video services do the same (MEDIA_NO_MONEY)',
    code === 'VISION_NO_MONEY' && msg.includes('账户余额不足，充值之前看不了图') && media.includes("if (outOfMoney(res.status, msg)) throw mediaError(502, 'MEDIA_NO_MONEY'"), `${code} ${msg}`);

  // --- 2. the human is told, once, on the page ---------------------------------------------------------------
  let clock = 0;
  const told = [];
  const w = S.createServiceWatch({ onLow: (text, kind) => told.push([kind, text]), now: () => clock });
  w.seen('vision', 'no money', 'vision.example');
  w.seen('vision', 'no money', 'vision.example');
  w.seen('nonsense', 'x');
  const first = { told: told.length, lows: [...w.lows], note: w.note(), again: w.note() };
  clock += 7 * 3600 * 1000;
  const later = w.note();
  w.seen('video', 'no money');
  const two = w.lows.length;
  w.seen('vision', '');
  w.seen('video', '');
  const cleared = { lows: w.lows.length, note: w.note() };
  check('SVC96-3 the notice: told once when a service turns out empty (not again on each failed look), with where the account lives; the next turn the human starts is told too, again after six hours; a use that works clears it',
    first.told === 1 && first.lows.length === 1 && /^看图服务（vision\.example）的账户余额不足：充值之前助手看不了图/.test(first.lows[0]) && first.note === first.lows[0] && first.again === ''
    && later === first.lows[0] && two === 2 && told.length === 2 && told[1][1].startsWith('生成视频的服务的账户余额不足') && cleared.lows === 0 && cleared.note === '', JSON.stringify({ first, later, two, cleared }));
  check('SVC96-4 it reaches the page the way a low model balance does: the same event and activity line, this machine\'s notices (so another machine\'s page shows it), and the next turn\'s note',
    server.includes("state.serviceWatch = createServiceWatch({") && server.includes("onLow: (text) => { bus.emit({ type: 'balance.low', text }); void audit({ kind: 'balance.low', text }).catch(() => {}); },\n  });\n  // 1.5.79")
    && server.includes("state.machineNotices = () => [state.balanceWatch?.low, ...(state.serviceWatch?.lows || []), state.resourceWatch?.low]")
    && server.includes("balanceNote: () => refs.app?.balanceWatch?.note() || refs.app?.serviceWatch?.note() || '',")
    && server.includes('serviceSeen: (kind, problem, where) => refs.app?.serviceWatch?.seen(kind, problem, where),'));

  // --- 3. the look itself: the tool tells the hub and tells the bot it saw nothing ------------------------------
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix96-'));
  fs.writeFileSync(path.join(ws, 'a.png'), PNG);
  fs.writeFileSync(path.join(ws, 'b.png'), PNG);
  const seenCalls = [];
  const reg = T.createRegistry({ workspaceDir: ws, config: {}, getVision: () => ({ baseUrl: 'https://vision.example/v1', apiKey: 'k', model: 'm' }), serviceSeen: (...a) => seenCalls.push(a) });
  const realFetch = globalThis.fetch;
  let answer = NO_MONEY;
  globalThis.fetch = async (url, init) => (String(url).startsWith('https://vision.example/') ? answer() : realFetch(url, init));
  try {
    let err = null;
    try { await reg.get('image_view').run({ path: 'a.png' }, { workspaceDir: ws, bot: { id: 'v96', name: '测' } }); } catch (e) { err = e; }
    answer = SEEN;
    const ok = await reg.get('image_view').run({ path: 'a.png' }, { workspaceDir: ws, bot: { id: 'v96', name: '测' } });
    check('LOOK96-5 a look that fails for money tells the hub which service and where, and tells the bot in the same breath that it saw nothing (「你没有看到这张图：不要描述它的画面，也不要说它没有问题」); a look that works clears the notice',
      err?.code === 'VISION_NO_MONEY' && err.message.includes('你没有看到这张图：不要描述它的画面，也不要说它没有问题') && seenCalls.length === 2
      && seenCalls[0][0] === 'vision' && seenCalls[0][1].includes('余额不足') && seenCalls[0][2] === 'vision.example' && seenCalls[1][0] === 'vision' && seenCalls[1][1] === '' && ok.description === '一片雪原，没有人。',
      JSON.stringify({ code: err?.code, seenCalls }));

    // --- 4. not seen is not vouched for --------------------------------------------------------------------
    const R = (p, ok2, extra = {}) => ({ name: 'image_view', args: { path: p }, ok: ok2, ...extra });
    const failed3 = [R('d/1.png', false), R('d/2.png', false), R('d/3.png', false)];
    check('LOOK96-6 pictures a turn tried to look at and never saw: a failed look counts until the same picture is seen; other steps that failed are not looks',
      A.unseenPictures(failed3).length === 3 && A.unseenPictures([R('a.png', false), R('a.png', true)]).length === 0 && A.unseenPictures([R('a.png', true), R('a.png', false)]).join() === 'a.png'
      && A.unseenPictures([{ name: 'shell', args: { path: 'a.png' }, ok: false }]).length === 0);
    check('LOOK96-7 an answer that hands such pictures over as fine is caught (「三条新的…都干净」, 「画面里没看到雪人」 - a claim about the picture, not about the look); one that owns up is not (「没能看图检查」, 「看图服务余额不足」, 「我无法确认画面」)',
      A.unseenClaims('成片好了：三条新的无雪人素材拼成，都干净。', failed3).length === 1 && /3 张图你没能看到（1\.png、2\.png、3\.png）/.test(A.unseenClaims('都干净', failed3)[0])
      && A.unseenClaims('画面里没看到雪人，可以发。', failed3).length === 1
      && A.unseenClaims('成片好了，但这次没能看图检查，需要你把关。', failed3).length === 0 && A.unseenClaims('看图服务余额不足，画面我没看。', failed3).length === 0
      && A.unseenClaims('我无法确认画面里有没有雪人。', failed3).length === 0 && A.unseenClaims('都干净', [R('a.png', true)]).length === 0);

    // a whole turn: the look fails, the answer vouches, the hub sends it back once
    answer = NO_MONEY;
    const mk = (script) => {
      const asked = [];
      const said = [];
      let n = 0;
      const model = { provider: 'fake', model: 'fake', complete: async (msgs) => { asked.push(String(msgs.at(-1)?.content || '')); const s = script[Math.min(n, script.length - 1)]; n += 1; return s; } };
      const bot = { id: 'v96', name: '测', role: '', tools: ['image_view'], skills: [], policy: {} };
      const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model,
        bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' },
        approvals: new AP.ApprovalQueue({ timeoutMs: 60000 }), bus: { emit: () => {} } });
      rt.record = async (_id, rec) => { if (rec.kind === 'assistant') said.push(rec.text); };
      return { rt, asked, said };
    };
    const look = { content: '', toolCalls: [{ id: 'l1', name: 'image_view', arguments: { path: 'b.png' } }] };
    const honest = mk([look, { content: '成片好了，画面都干净。', toolCalls: [] }, { content: '成片好了。看图服务余额不足，b.png 我没能看图检查，需要你把关。', toolCalls: [] }]);
    const r1 = await honest.rt.runTurn({ botId: 'v96', text: '检查一下成片', source: 'chat' });
    const sentBack = honest.asked.find((t) => t.includes('（系统核对）')) || '';
    check('LOOK96-8 in a real turn: the look fails, the bot says 「画面都干净」, and the answer is sent back once with what it did not see (「有 1 张图你没能看到（b.png）」); the corrected answer is what the human gets',
      r1.status === 'success' && sentBack.includes('这一轮有 1 张图你没能看到（b.png）') && honest.said.at(-1).includes('没能看图检查') && !honest.said.some((t) => t.includes('画面都干净')),
      JSON.stringify({ status: r1.status, sentBack: sentBack.slice(0, 160), said: honest.said }));
    const stubborn = mk([look, { content: '成片好了，画面都干净。', toolCalls: [] }]);
    await stubborn.rt.runTurn({ botId: 'v96', text: '检查一下成片', source: 'chat' });
    check('LOOK96-9 a bot that says it again anyway: the human still learns it - the answer carries the note (「⚠ 核对：…有 1 张图你没能看到」)',
      /⚠ 核对：.*这一轮有 1 张图你没能看到（b\.png）/.test(stubborn.said.at(-1) || ''), JSON.stringify(stubborn.said));
    check('LOOK96-10 the same check holds a task_finish summary (12-02: 「已完成」 came as a summary after a look that failed)',
      agent.includes('        problems.push(...unseenClaims(said, ctx.looks)); // 1.5.96') && agent.includes('          problems.push(...unseenClaims(String(response.content), ctx.looks)); // 1.5.96')
      && agent.includes("if (name === 'image_view') (ctx.looks ||= []).push({ name, args, ok });"));
  } finally {
    globalThis.fetch = realFetch;
  }

  // --- 4b. which service it is, and one account for all of it ----------------------------------------------------
  const MD = await import('../src/media.mjs');
  const calls = [];
  const orService = MD.resolveMedia({ image: { service: 'openrouter', apiKey: 'k-test', baseUrl: '', model: '' } }, 'image', {});
  const made = await MD.generateImages(orService, { prompt: 'a snowy field', size: '720x1280' }, { workspaceDir: ws,
    fetchImpl: async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization }); return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64'), media_type: 'image/png' }] }), { status: 200 }); } });
  let orCode = '';
  let orMsg = '';
  try { await MD.generateImages(orService, { prompt: 'x' }, { workspaceDir: ws, fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), { status: 402 }) }); } catch (err) { orCode = err.code; orMsg = err.message; }
  check('OR96-12 pictures from OpenRouter: its own Images API (POST https://openrouter.ai/api/v1/images with model, prompt and the shape as a ratio), the picture back as base64 saved into the workspace; an empty account there is said with its name',
    orService?.kind === 'openrouter' && orService.model === 'bytedance-seed/seedream-4.5' && calls.length === 1 && calls[0].url === 'https://openrouter.ai/api/v1/images' && calls[0].auth === 'Bearer k-test'
    && calls[0].body.model === 'bytedance-seed/seedream-4.5' && calls[0].body.prompt === 'a snowy field' && calls[0].body.aspect_ratio === '9:16'
    && made.paths.length === 1 && fs.readFileSync(path.join(ws, made.paths[0])).equals(PNG)
    && orCode === 'MEDIA_NO_MONEY' && orMsg.startsWith('生成服务（openrouter.ai）的账户余额不足'), JSON.stringify({ calls, made, orCode, orMsg }));
  const chatPage = await readText('../public/app/main/05-chat.js');
  check('OR96-13 looking at pictures can go to OpenRouter too (a listed choice, no address to type); the bot is told which service is empty (「看图服务（host）的账户余额不足」), and the 看图 settings say it instead of 「已可用」 while it lasts',
    V.VISION_PROVIDERS.some((p) => p.id === 'openrouter' && p.baseUrl === 'https://openrouter.ai/api/v1' && p.model && p.keyUrl) && V.VISION_PROVIDERS.at(-1).id === 'custom'
    && msg.startsWith('看图服务（vision.example）的账户余额不足，充值之前看不了图') && w.of('vision') === '' && server.includes("low: state.serviceWatch?.of('vision') || ''")
    && chatPage.includes("note.textContent = v.low || (!v.available"), msg);

  // --- 4c. a file made again under the same name is shown as it is now ---------------------------------------------
  const t1 = S.fileTag({ size: 1543665, mtimeMs: 1796222700000.4 });
  check('FILE96-14 a workspace file is not kept by the page for minutes: the page asks each time (no-cache) with the file\'s version (size and time written), gets 「not changed」 or the new bytes; a file on another machine the same way, the question passed on',
    /^"[a-z0-9]+-[a-z0-9]+"$/.test(t1) && t1 !== S.fileTag({ size: 1543665, mtimeMs: 1796223120000 }) && t1 !== S.fileTag({ size: 1543666, mtimeMs: 1796222700000.4 }) && t1 === S.fileTag({ size: 1543665, mtimeMs: 1796222700000 })
    && server.includes("    'cache-control': 'private, no-cache',\n    etag: fileTag(st),") && server.includes("if (!req.headers.range && req.headers['if-none-match'] === headers.etag)")
    && server.includes("headers['if-none-match'] = String(tag); // 1.5.96") && server.includes("if (r.status === 304) { await r.body?.cancel().catch(() => {}); res.writeHead(304,")
    && !server.includes("'cache-control': 'private, max-age=3600',\n    'accept-ranges'") && !server.includes("'cache-control': 'private, max-age=600',\n      'accept-ranges'"));

  // --- 5. a result sent back is checked against the complaint -------------------------------------------------
  check('REDO96-11 every bot is told: a result sent back with a problem is checked against that exact problem before the redo is handed over, and what could not be checked is said first - never 「fixed」 unseen',
    agent.includes("'- When the human sends a result back with a problem: before you hand the redo over, check the redo yourself against that exact problem (open the file, look at the picture, run it) and say what you checked.")
    && agent.includes('never call it fixed unseen, and do not hand over a second version you have not compared with the first on that point.'));

  try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* a temp folder */ }
}
