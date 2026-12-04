// 1.5.108, from one bot's record of 12-04 and one press of a button the same evening.
// A bot read a brief and its files for nineteen steps, then the model spent the whole allowance of one answer
// thinking, three times in a row, and the turn ended with 「再问也是空的」: the allowance was this app's own 8192 for
// a provider whose models think before every answer and whose documentation gives 64K by itself. More room would
// have run into the next wall: a streamed answer had 120 s from the request to its last byte, however steadily it
// arrived. And 「同步到所有机器」, pressed once, changed nothing on two machines - and nothing anywhere had kept what
// either of them answered.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

/** The source of a top-level function of the page, by name. */
function fnSource(text, name) {
  const at = text.indexOf(`\nfunction ${name}(`);
  if (at < 0) return '';
  const open = text.indexOf(') {', at) + 2;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') { depth -= 1; if (depth === 0) return text.slice(at + 1, i + 1); }
  }
  return '';
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A provider on this machine: `answer(body, res, url)` writes what it likes. -> { url, seen, close } */
async function provider(answer) {
  const seen = [];
  const open = new Set();
  const server = http.createServer((req, res) => {
    let raw = '';
    open.add(res);
    res.on('close', () => open.delete(res));
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw); } catch { /* not json */ }
      seen.push(body);
      Promise.resolve(answer(body, res, req.url)).catch(() => { try { res.end(); } catch { /* gone */ } });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    close: () => new Promise((resolve) => { for (const r of open) { try { r.destroy(); } catch { /* gone */ } } server.close(() => resolve()); server.closeAllConnections?.(); }),
  };
}
const sseHead = (res) => res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
const frame = (res, obj) => { if (!res.destroyed) res.write(`data: ${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n\n`); };
const delta = (d, finish) => ({ choices: [{ index: 0, delta: d, ...(finish ? { finish_reason: finish } : {}) }] });
/** An answer in the OpenAI shape, at once. */
function say(res, text, finish = 'stop') {
  sseHead(res);
  frame(res, delta({ content: text }));
  frame(res, delta({}, finish));
  frame(res, '[DONE]');
  res.end();
}
const refuse = (res, message) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message } })); };

export async function fix15108Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1400);
  const Mo = await import('../src/model.mjs');
  const SC = await import('../src/streamclock.mjs');
  const ME = await import('../src/modelerrors.mjs');
  const A = await import('../src/agent.mjs');
  const AP = await import('../src/approvals.mjs');
  const T = await import('../src/tools.mjs');
  const U = await import('../src/usage.mjs');
  const G = await import('../desktop/guard.mjs');
  const lf = async (rel) => (await readText(rel)).replace(/\r\n/g, '\n');
  const ask = [{ role: 'user', content: 'hi' }];

  // --- 1. the room for one answer -------------------------------------------------------------------------------
  {
    const rooms = [32768, 65536, 8192, 0, 4096, 100000, undefined].map((n) => Mo.moreOutputRoom(n));
    check('ROOM108-1 one answer of a DeepSeek model may be 32768 tokens long (its models think first, and the thinking counts: 8192 was used up by that alone); the others as before; after an answer cut at the limit the room doubles, up to 65536, and never shrinks',
      Mo.turnOutputTokens('deepseek') === 32768 && Mo.createModel({ provider: 'deepseek', apiKey: 'x', model: 'm' }).turnOutputTokens === 32768
      && Mo.turnOutputTokens('qwen') === 8192 && Mo.turnOutputTokens('openai') === 32768 && Mo.turnOutputTokens('anthropic') === 16384 && Mo.turnOutputTokens('ollama') === 4096
      && J(rooms) === '[65536,65536,16384,8192,8192,100000,8192]', J(rooms));

    const seen = [];
    const client = {};
    const call = async (o) => { seen.push(o.maxTokens); if (o.maxTokens > 8192) throw new Error('model HTTP 400: {"error":{"message":"Invalid max_tokens value, the valid range of max_tokens is [1, 8192]"}}'); return { content: 'ok' }; };
    await Mo.withOutputFallback(client, { maxTokens: 8192 }, call);
    const more = await Mo.withOutputFallback(client, { maxTokens: 16384 }, call);
    await Mo.withOutputFallback(client, { maxTokens: 16384 }, call);
    await Mo.withOutputFallback(client, { maxTokens: 8192 }, call);
    const fresh = {};
    const seenFresh = [];
    await Mo.withOutputFallback(fresh, { maxTokens: 16384 }, async (o) => { seenFresh.push(o.maxTokens); if (o.maxTokens > 4096) throw new Error('model HTTP 400: max_tokens too large'); return { content: 'ok' }; });
    check('ROOM108-2 more room that a provider refuses falls back to the most it has taken - not to 4096 for every answer that follows -, asked once and remembered; a provider that has taken nothing yet goes to 4096 as before',
      more.content === 'ok' && J(seen) === '[8192,16384,8192,8192,8192]' && client.outputCap === 8192 && J(seenFresh) === '[16384,4096]' && fresh.outputCap === 4096,
      J({ seen, cap: client.outputCap, seenFresh, freshCap: fresh.outputCap }));
  }

  // --- 2. 「think less」 on the wire -----------------------------------------------------------------------------
  {
    const p = await provider((body, res) => {
      if (body.model === 'names-it' && body.reasoning_effort !== undefined) return refuse(res, "Unrecognized request argument supplied: reasoning_effort");
      if (body.model === 'other-words' && body.reasoning_effort !== undefined) return refuse(res, 'Invalid request');
      if (body.model === 'always-400') return refuse(res, 'Something else is wrong with this request');
      return say(res, 'ok');
    });
    try {
      const mk = (model) => Mo.createModel({ provider: 'deepseek', baseUrl: p.url, apiKey: 'x', model, timeoutMs: 8000 });
      const of = (model) => p.seen.filter((b) => b.model === model).map((b) => (b.reasoning_effort === undefined ? '-' : b.reasoning_effort));
      // an answer, or what stood in its way (a check that fails says more than a stage that throws)
      const tried = (client, opts) => client.complete(ask, { onDelta() {}, ...opts }).catch((err) => ({ content: `threw: ${String(err.message).slice(0, 80)}` }));
      const plain = mk('plain');
      const a1 = await tried(plain, { effort: 'low', maxTokens: 8192 });
      const a2 = await tried(plain, { maxTokens: 8192 });
      const names = mk('names-it');
      const b1 = await tried(names, { effort: 'low' });
      const b2 = await tried(names, { effort: 'low' });
      const other = mk('other-words');
      const c1 = await tried(other, { effort: 'low' });
      const c2 = await tried(other, { effort: 'low' });
      let bad = '';
      try { await mk('always-400').complete(ask, { onDelta() {}, effort: 'low' }); } catch (err) { bad = err.message; }
      check('WIRE108-1 asked to think less, the request says so (reasoning_effort) and only then; a model that refuses the word is asked again without it and not sent it again; a 400 in other words to a request that carried it is asked again without it too, once - and a refusal that stays is the error that is reported',
        a1.content === 'ok' && a2.content === 'ok' && J(of('plain')) === '["low","-"]'
        && b1.content === 'ok' && b2.content === 'ok' && J(of('names-it')) === '["low","-","-"]'
        && c1.content === 'ok' && c2.content === 'ok' && J(of('other-words')) === '["low","-","low","-"]'
        && /HTTP 400/.test(bad) && /Something else/.test(bad) && J(of('always-400')) === '["low","-"]',
        J({ plain: of('plain'), names: of('names-it'), other: of('other-words'), bad: bad.slice(0, 120), always: of('always-400') }));
    } finally { await p.close(); }
  }

  // --- 3. how long a streamed answer may take --------------------------------------------------------------------
  {
    const p = await provider(async (body, res, url) => {
      const claude = /\/messages$/.test(url);
      const ev = (name, obj) => { if (!res.destroyed) res.write(`event: ${name}\ndata: ${JSON.stringify(obj)}\n\n`); };
      sseHead(res);
      if (body.model === 'long') {
        // 1.4 s of thinking in pieces 100 ms apart, then the answer
        if (claude) {
          ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 1 } } });
          ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
          for (let i = 0; i < 14; i += 1) { await sleep(100); ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } }); }
          ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 14 } });
          ev('message_stop', { type: 'message_stop' });
          return res.end();
        }
        for (let i = 0; i < 14; i += 1) { await sleep(100); frame(res, delta({ reasoning_content: 'hm ' })); }
        frame(res, delta({ content: 'done' }));
        frame(res, delta({}, 'stop'));
        frame(res, '[DONE]');
        return res.end();
      }
      // 'silent': the connection is kept alive and no piece of an answer ever comes
      for (let i = 0; i < 100 && !res.destroyed; i += 1) {
        await sleep(100);
        if (res.destroyed) break;
        if (claude) ev('ping', { type: 'ping' }); else res.write(': keep-alive\n\n');
      }
      return res.end();
    });
    const keptEnv = process.env.ASSIST_MODEL_STREAM_MS;
    try {
      process.env.ASSIST_MODEL_STREAM_MS = '6000';
      const mk = (prov, model) => Mo.createModel({ provider: prov, baseUrl: p.url, apiKey: 'x', model, timeoutMs: 800 });
      const timed = async (run) => { const at = Date.now(); try { const r = await run(); return { ok: true, r, ms: Date.now() - at }; } catch (err) { return { ok: false, err, ms: Date.now() - at }; } };
      const long = await timed(() => mk('deepseek', 'long').complete(ask, { onDelta() {} }));
      const longClaude = await timed(() => mk('anthropic', 'long').complete(ask, { onDelta() {} }));
      check('CLOCK108-1 a streamed answer that takes longer than the time limit but keeps arriving comes whole - the limit lies on silence, not on the answer (it was cut off as 「连不上服务商」 while the model was writing); thinking counts as arriving; Claude\'s too, and its "max_tokens" stop reads 「length」 like everybody else\'s',
        long.ok && long.r.content === 'done' && long.r.reasoningContent.length === 42 && long.ms >= 1300
        && longClaude.ok && longClaude.r.content === 'aaaaaaaaaaaaaa' && longClaude.r.finishReason === 'length' && longClaude.ms >= 1300,
        J({ long: [long.ok, long.r?.content, long.ms, long.err?.message], claude: [longClaude.ok, longClaude.r?.content, longClaude.r?.finishReason, longClaude.ms, longClaude.err?.message] }));

      const silent = await timed(() => mk('deepseek', 'silent').complete(ask, { onDelta() {} }));
      const silentClaude = await timed(() => mk('anthropic', 'silent').complete(ask, { onDelta() {} }));
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 250);
      const stopped = await timed(() => mk('deepseek', 'long').complete(ask, { onDelta() {}, signal: stop.signal }));
      check('CLOCK108-2 a provider that keeps the connection open and sends no piece of an answer (keep-alive lines, pings) is given up after the same time as before and reported as before; a turn that is cancelled ends its request at once',
        !silent.ok && /nothing arrived/.test(silent.err.message) && silent.ms >= 700 && silent.ms < 4000 && ME.explainModelError(silent.err).code === 'UNREACHABLE'
        && !silentClaude.ok && /nothing arrived/.test(silentClaude.err.message) && silentClaude.ms < 4000
        && !stopped.ok && stop.signal.aborted && stopped.ms < 1200,
        J({ silent: [silent.ok, silent.err?.message, silent.ms], claude: [silentClaude.ok, silentClaude.err?.message, silentClaude.ms], stopped: [stopped.ok, stopped.ms] }));
    } finally {
      if (keptEnv === undefined) delete process.env.ASSIST_MODEL_STREAM_MS; else process.env.ASSIST_MODEL_STREAM_MS = keptEnv;
      await p.close();
    }

    // the clock itself: the far backstop, and nothing left running when the stream is over
    const far = SC.streamClock(null, { idleMs: 10000, totalMs: 250 });
    const beat = setInterval(() => far.touch(), 40);
    await sleep(500);
    clearInterval(beat);
    far.done();
    const over = SC.streamClock(null, { idleMs: 80, totalMs: 120 });
    over.done();
    const outer = new AbortController();
    const passed = SC.streamClock(outer.signal, { idleMs: 10000, totalMs: 10000 });
    outer.abort();
    await sleep(250);
    passed.done();
    check('CLOCK108-3 an answer that never ends is ended by a far limit however steadily it arrives; a stream that is over leaves no clock running; the caller\'s own stop passes through',
      far.signal.aborted && far.signal.reason?.name === 'TimeoutError' && /took too long/.test(far.signal.reason?.message || '')
      && !over.signal.aborted && passed.signal.aborted,
      J({ far: [far.signal.aborted, far.signal.reason?.message], over: over.signal.aborted, passed: passed.signal.aborted }));
  }

  // --- 4. the turn: more room after a cut answer, less thinking after an empty one, and the reason in the line ------
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix108-'));
  try {
    const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
    const bot = { id: 'e108', name: '测', role: '', tools: ['fs_list'], skills: [], policy: {} };
    const mk = (complete, room = 8192) => {
      const ev = [];
      const asks = [];
      let ref = null;
      const reg = T.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => ref });
      const model = { provider: 'fake', model: 'fake', ...(room ? { turnOutputTokens: room } : {}), complete: async (m, o) => { asks.push(`${o.maxTokens ?? '-'}/${o.effort ?? '-'}`); return complete(asks.length, m, o); } };
      const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model, getApp: () => ({ settings: {}, config: {}, routines: { list: () => [] } }),
        bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit: (e) => ev.push(e) } });
      ref = rt;
      rt.record = async () => {};
      return { rt, ev, asks };
    };
    const list = (id, extra = {}) => ({ content: '', toolCalls: [{ id, name: 'fs_list', arguments: { path: '.' } }], ...extra });
    const thoughtOut = { content: '', toolCalls: [], finishReason: 'length', reasoningContent: 'let me think about this...', usage: { prompt_tokens: 10, completion_tokens: 8192, total_tokens: 8202, completion_tokens_details: { reasoning_tokens: 8192 } } };
    const ranOut = { content: '', toolCalls: [], finishReason: 'length' };
    const empty = { content: '', toolCalls: [] };

    const back = mk((n) => (n === 1 ? list('a1') : n === 2 ? thoughtOut : n === 3 ? list('a2') : { content: '排好了。', toolCalls: [] }));
    const backRun = await back.rt.runTurn({ botId: 'e108', text: '排一下版', source: 'chat' });
    const nudged = back.rt && back.asks.length;
    check('TURN108-1 an answer that was all thinking and cut at the output limit: the next one is asked with twice the room and told to think less, in words and in the request; once an answer comes the thinking is as usual again and the room stays for the rest of the turn',
      backRun.status === 'success' && backRun.summary === '排好了。' && J(back.asks) === '["8192/-","8192/-","16384/low","16384/-"]',
      J({ run: [backRun.status, backRun.summary], asks: back.asks, nudged }));

    const never = mk((n) => (n === 1 ? list('b1') : thoughtOut));
    const neverRun = await never.rt.runTurn({ botId: 'e108', text: '排一下版', source: 'routine', unattended: true, routineId: 'r108' });
    const kept = never.rt.unfinished?.get('e108');
    const plainOut = mk((n) => (n === 1 ? list('c1') : ranOut));
    const plainRun = await plainOut.rt.runTurn({ botId: 'e108', text: '排一下版', source: 'chat' });
    check('TURN108-2 three such answers in a row: the turn fails and says what happened - after how many steps, that the model used up the room of one answer thinking, three times - and how to go on; each was asked with more room than the last; without any thinking in them it says the room was used up',
      neverRun.status === 'failed' && neverRun.summary.startsWith('模型出错了：做了 1 步之后，模型连着 3 次把单次输出的额度全用在了思考上，没有交回结果') && neverRun.summary.includes('回一句「继续」')
      && J(never.asks) === '["8192/-","8192/-","16384/low","32768/low"]' && never.ev.some((e) => e.type === 'error' && e.message === neverRun.summary) && kept?.status === 'failed'
      && plainRun.status === 'failed' && plainRun.summary.startsWith('模型出错了：做了 1 步之后，模型连着 3 次把单次输出的额度用完了，没有交回结果') && !plainRun.summary.includes('思考'),
      J({ never: [neverRun.status, neverRun.summary], asks: never.asks, kept: kept?.status, plain: [plainRun.status, plainRun.summary] }));

    const first = mk(() => thoughtOut);
    const firstRun = await first.rt.runTurn({ botId: 'e108', text: '你好', source: 'chat' });
    const mixed = mk((n) => (n === 1 ? list('d1') : n === 2 ? thoughtOut : empty));
    const mixedRun = await mixed.rt.runTurn({ botId: 'e108', text: '排一下版', source: 'chat' });
    const idle = mk(() => empty);
    const idleRun = await idle.rt.runTurn({ botId: 'e108', text: '你好', source: 'chat' });
    check('TURN108-3 the same before any step was done: said as a failure with what to try, not kept as 「(no answer)」; answers that were empty for another reason keep the line they had, and a turn with no step and no cut answer stays as it was',
      firstRun.status === 'failed' && firstRun.summary.startsWith('模型出错了：模型连着 3 次把单次输出的额度全用在了思考上，没有交回结果，这一轮什么都没做成。') && !firstRun.summary.includes('有没有做完')
      && mixedRun.status === 'failed' && mixedRun.summary.startsWith('模型出错了：做了 1 步之后没有交回结果，再问也是空的') && J(mixed.asks) === '["8192/-","8192/-","16384/low","16384/-"]'
      && idleRun.status === 'success' && idleRun.summary === '(no answer)' && J(idle.asks) === '["8192/-","8192/-","8192/-"]',
      J({ first: [firstRun.status, firstRun.summary], mixed: [mixedRun.status, mixedRun.summary, mixed.asks], idle: [idleRun.status, idleRun.summary, idle.asks] }));

    const cutCall = mk((n) => (n === 1 ? list('e1', { finishReason: 'length' }) : n === 2 ? list('e2') : { content: '好了。', toolCalls: [] }));
    const cutRun = await cutCall.rt.runTurn({ botId: 'e108', text: '排一下版', source: 'chat' });
    const noRoom = mk((n) => (n === 1 ? thoughtOut : { content: '好了。', toolCalls: [] }), 0);
    const noRoomRun = await noRoom.rt.runTurn({ botId: 'e108', text: '你好', source: 'chat' });
    check('TURN108-4 an answer that was cut with something in it also gets the next ones more room, with nothing said about thinking; a model with no room of its own set starts from 4096',
      cutRun.status === 'success' && J(cutCall.asks) === '["8192/-","16384/-","16384/-"]' && noRoomRun.status === 'success' && J(noRoom.asks) === '["-/-","8192/low"]',
      J({ cut: [cutRun.status, cutCall.asks], noRoom: [noRoomRun.status, noRoom.asks] }));

    // the ledger keeps that an answer was cut (12-04: nothing kept said why the answers were empty)
    let cuts = [];
    for (let i = 0; i < 40; i += 1) {
      cuts = (await U.readUsageRecords()).filter((r) => r.botId === 'e108');
      if (cuts.filter((r) => r.cut === true).length >= 13) break;
      await sleep(50);
    }
    const line = A.noAnswerLine(19, [], { empty: 3, cut: 3, thinking: 3 });
    check('TURN108-5 every answer that was cut at the output limit is marked in the usage record, and only those; the line as the human of 12-04 would have read it',
      cuts.filter((r) => r.cut === true).length === 13 && cuts.filter((r) => r.cut === true).every((r) => r.model === 'fake') && cuts.some((r) => r.cut === undefined) && cuts.every((r) => r.cut === undefined || r.cut === true)
      && line === '模型出错了：做了 19 步之后，模型连着 3 次把单次输出的额度全用在了思考上，没有交回结果，这一轮停在了这里，有没有做完我说不准。回一句「继续」，我先看现在的情况再接着做。'
      && A.noAnswerLine(12, []) === '模型出错了：做了 12 步之后没有交回结果，再问也是空的，这一轮停在了这里，有没有做完我说不准。回一句「继续」，我先看现在的情况再接着做。',
      J({ cut: cuts.filter((r) => r.cut === true).length, all: cuts.length, line }));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }

  // --- 5. 「同步到所有机器」 leaves a record -------------------------------------------------------------------------
  {
    const main = await lf('../desktop/main.mjs');
    const server = await lf('../src/server.mjs');
    const ok = { ok: true, error: '' };
    const lineOf = (r, list) => { try { return G.syncLogLine('http://far.example:14390', r, list); } catch (err) { return `threw: ${err.message}`; } };
    const lines = [
      lineOf(ok, { ok: true, error: '', said: { models: [], removed: ['ollama-a', 'ollama-b'], kept: ['ollama-c'], skipped: [] } }),
      lineOf(ok, { ok: true, error: '', said: { models: [] } }),
      lineOf(ok, { ok: false, error: 'HTTP 404' }),
      lineOf({ ok: false, error: '其他模型：HTTP 500' }, { ok: false, error: 'HTTP 500' }),
      lineOf({ ok: false, error: '连不上' }, null),
    ];
    check('LOG108-1 one line says what a machine did with a sync: how it went as a whole, and for the list of models whether it was taken - with what was removed, kept for a bot and not taken, when the machine says -, refused by an older version, failed, or never sent',
      lines[0] === 'sync models -> http://far.example:14390: ok; model list taken (removed: ollama-a, ollama-b; kept for a bot: ollama-c; not taken: none)'
      && lines[1] === 'sync models -> http://far.example:14390: ok; model list taken'
      && lines[2] === 'sync models -> http://far.example:14390: ok; model list not taken - HTTP 404, an older version there'
      && lines[3] === 'sync models -> http://far.example:14390: failed - 其他模型：HTTP 500; model list failed - HTTP 500'
      && lines[4] === 'sync models -> http://far.example:14390: failed - 连不上; model list not sent', J(lines));

    const at = main.indexOf("handle('desk:sync-model', async () => {");
    const src = at >= 0 ? main.slice(at, main.indexOf('\n});\n', at) + 5) : '';
    const run = async (put) => {
      const calls = [];
      const log = [];
      let fn = null;
      const files = { 'settings.json': JSON.stringify({ provider: 'deepseek', baseUrl: 'https://api.deepseek.example/v1', model: 'main' }), 'models.json': JSON.stringify([{ id: 'deepseek-fast', label: '快', provider: 'deepseek', baseUrl: 'https://api.deepseek.example/v1', model: 'fast' }]), 'audit.jsonl': `${JSON.stringify({ kind: 'model.deleted', id: 'ollama-a' })}\n` };
      const secrets = { 'secrets.json': { apiKey: 'DEFAULT-KEY' }, 'model-keys.json': { 'deepseek-fast': 'K1' } };
      const fsx = { readFileSync: (file) => { const text = files[path.basename(file)]; if (text === undefined) throw Object.assign(new Error('no such file'), { code: 'ENOENT' }); return text; } };
      new Function('handle', 'fs', 'path', 'HOME', 'readSecretJson', 'masterKey', 'L', 'readMachines', 'putToMachine', 'localMachineName', 'modelSyncPlan', 'localOnlyModel', 'ownAddress', 'bootLog', 'syncLogLine', src)(
        (_name, f) => { fn = f; }, fsx, path, '/home', (file) => secrets[path.basename(file)] || null, () => 'mk', (zh) => zh,
        () => [{ name: '云上的机器', url: 'http://far.example:14390' }, { name: '旧机器', url: 'http://old.example:14390' }],
        async (url, apiPath, body, method = 'PUT', answer = false) => { calls.push({ url, apiPath, method, answer }); return put(url, apiPath); },
        async () => '书房电脑', G.modelSyncPlan, G.localOnlyModel, G.ownAddress, (line) => log.push(line), G.syncLogLine);
      return { result: await fn(), calls, log };
    };
    const usual = src ? await run((url, apiPath) => {
      if (apiPath !== '/api/models/sync') return { ok: true, error: '' };
      return /old\./.test(url) ? { ok: false, error: 'HTTP 404' } : { ok: true, error: '', said: { models: [], removed: ['ollama-a'], kept: [], skipped: [] } };
    }) : null;
    const down = src ? await run(() => ({ ok: false, error: '连不上' })) : null;
    const leaked = usual ? usual.log.join('\n') + down.log.join('\n') : 'DEFAULT-KEY';
    check('LOG108-2 a press of 「同步到所有机器」 is written to the desktop log: what was sent, then for each machine what it answered - so a press that changed nothing can be read afterwards -, with no key in it; the list\'s request asks the machine what it did with it',
      usual && usual.log.length === 3 && usual.log[0] === 'sync models: 1 in the list, sent as the whole list; 1 named as gone; 0 stay here'
      && usual.log[1] === 'sync models -> http://far.example:14390: ok; model list taken (removed: ollama-a; kept for a bot: none; not taken: none)'
      && usual.log[2] === 'sync models -> http://old.example:14390: ok; model list not taken - HTTP 404, an older version there'
      && down.log.length === 3 && down.log[1] === 'sync models -> http://far.example:14390: failed - 连不上; model list not sent'
      && !/DEFAULT-KEY|K1/.test(leaked)
      && usual.calls.filter((c) => c.apiPath === '/api/models/sync').every((c) => c.answer === true && c.method === 'POST') && usual.calls.filter((c) => c.apiPath !== '/api/models/sync').every((c) => c.answer === false),
      J({ usual: usual?.log, down: down?.log }));
    check('LOG108-3 a machine on an older version that took the settings and not the list of models is marked so in what the page gets (it read as synced, with nothing said); the others are not',
      usual && usual.result.results.length === 2 && usual.result.results[0].ok && usual.result.results[0].oldList === undefined && usual.result.results[1].ok && usual.result.results[1].oldList === true
      && down.result.results.every((r) => !r.ok && r.oldList === undefined) && usual.result.results.every((r) => r.said === undefined),
      J({ usual: usual?.result?.results, down: down?.result?.results }));

    // the request itself: the machine's answer comes back when asked for, and only then
    const pat = main.indexOf('async function putToMachine(');
    const psrc = pat >= 0 ? main.slice(pat, main.indexOf('\n}\n', pat) + 3) : '';
    const answers = { '/api/models/sync': { status: 200, body: '{"models":[],"removed":["x"],"kept":[],"skipped":[]}' }, '/api/settings': { status: 200, body: '{"provider":"deepseek"}' }, '/api/broken': { status: 200, body: 'not json' }, '/api/gone': { status: 404, body: '{"error":"nope"}' } };
    const net = { fetch: async (url) => { const a = answers[new URL(url).pathname]; return { ok: a.status < 400, status: a.status, json: async () => JSON.parse(a.body) }; } };
    const put = psrc ? new Function('reachMachine', 'openInternetAddress', 'openSaid', 'net', 'L', `${psrc}; return putToMachine;`)(async (u) => u, () => false, new Set(), net, (zh) => zh) : null;
    const got = put ? [
      await put('http://far.example:14390', '/api/models/sync', {}, 'POST', true),
      await put('http://far.example:14390', '/api/models/sync', {}, 'POST'),
      await put('http://far.example:14390', '/api/settings', {}),
      await put('http://far.example:14390', '/api/broken', {}, 'POST', true),
      await put('http://far.example:14390', '/api/gone', {}, 'POST', true),
    ] : [];
    check('LOG108-4 the request to a machine hands back what the machine said when it is asked to, and only then (a settings request never carries its answer on); an answer that cannot be read or a refusal is the plain result as before; the machine\'s sync route says what it removed, kept and did not take',
      got.length === 5 && J(got[0].said?.removed) === '["x"]' && got[0].ok && got[1].said === undefined && got[1].ok && got[2].said === undefined
      && got[3].ok && got[3].said === undefined && !got[4].ok && got[4].error === 'HTTP 404' && got[4].said === undefined
      && server.includes('  return { models, removed: synced.removed, kept: synced.kept, skipped: synced.skipped };'),
      J(got));

    const settingsHome = await lf('../public/app/main/08b-settings-home.js');
    const en = await lf('../public/i18n-en.js');
    const noteSrc = fnSource(settingsHome, 'syncNoteWords');
    const words = noteSrc ? new Function(`${noteSrc}; return syncNoteWords;`)() : () => '';
    const withOld = words({ model: 'deepseek · main', results: [{ name: '云', ok: true }, { name: '旧机器', ok: true, oldList: true }] }, ['云', '旧机器'], []);
    const without = words({ model: 'deepseek · main', voice: true, results: [{ name: '云', ok: true }] }, ['云'], []);
    const bare = words({ model: 'deepseek · main' }, ['云'], ['书房（连不上）']);
    check('PAGE108-5 the line under 「同步到所有机器」 names a machine that did not take the list of models because its version is older; with none it reads as before',
      withOld === '已同步 deepseek · main 到：云、旧机器；版本较旧、没有收下模型清单的机器：旧机器'
      && without === '已同步 deepseek · main 和语音密钥到：云' && bare === '已同步 deepseek · main 到：云；没同步上：书房（连不上）'
      && en.includes('"版本较旧、没有收下模型清单的机器：{0}": "On an older version, did not take the list of models: {0}",'),
      J({ withOld, without, bare }));
  }
}
