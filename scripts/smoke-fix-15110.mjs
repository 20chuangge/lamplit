// 1.5.110: OpenAI's Responses interface.
// OpenAI's models after gpt-4o / gpt-4.1 take tool calls through POST /responses alone (its guides, read
// 2026-12-04), and the three older names are served until 2027-01-14. The app kept one shape for a conversation
// and one for an answer; src/responses.mjs turns them into the items and events of that interface and back, and
// model.mjs sends them there for OpenAI's own address - and for a model whose service says so.
// Checked here against a provider on this machine that speaks both interfaces over real HTTP (streams included),
// and with a bot's turn that calls a tool through it. Not tried with the real service.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';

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
      body.$url = req.url;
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
const refuse = (res, message, status = 400) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message, type: 'invalid_request_error' } })); };
const json = (res, obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
/** An event of a Responses stream, as the wire carries it. */
const ev = (res, obj) => { if (!res.destroyed) res.write(`event: ${obj.type}\ndata: ${JSON.stringify(obj)}\n\n`); };
/** A chat-completions answer, streamed or not. */
function chatSay(body, res, text) {
  if (!body.stream) return json(res, { choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } });
  sseHead(res);
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  return res.end();
}

// --- the pieces of a response ---
const msgItem = (text, n = 1) => ({ id: `msg_${n}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
const callItem = (name, args, n = 1) => ({ id: `fc_${n}`, type: 'function_call', status: 'completed', call_id: `call_${n}`, name, arguments: JSON.stringify(args) });
const thinkItem = (n = 1, sealed = true) => ({ id: `rs_${n}`, type: 'reasoning', summary: [], ...(sealed ? { encrypted_content: `sealed-${n}` } : {}) });
const USAGE = { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 3 } };
const resp = (output, extra = {}) => ({ id: 'resp_1', object: 'response', status: 'completed', model: 'm', output, usage: USAGE, ...extra });
/** A response as the wire gives it: at once, or as the run of events of a stream. `bare`: the last event carries no output. */
async function respond(body, res, response, { bare = false, hold = 0, pace = 0 } = {}) {
  if (!body.stream) return json(res, response);
  sseHead(res);
  ev(res, { type: 'response.created', response: { id: response.id, status: 'in_progress', output: [] } });
  ev(res, { type: 'response.in_progress', response: { id: response.id, status: 'in_progress', output: [] } });
  for (const [i, item] of response.output.entries()) {
    ev(res, { type: 'response.output_item.added', output_index: i, item: item.type === 'function_call' ? { ...item, arguments: '', status: 'in_progress' } : item.type === 'message' ? { ...item, content: [], status: 'in_progress' } : item });
    if (item.type === 'message') {
      const text = item.content.map((p) => p.text || '').join('');
      for (let at = 0; at < text.length; at += 3) { if (pace) await sleep(pace); ev(res, { type: 'response.output_text.delta', item_id: item.id, output_index: i, content_index: 0, delta: text.slice(at, at + 3) }); }
      ev(res, { type: 'response.output_text.done', item_id: item.id, output_index: i, content_index: 0, text });
    }
    if (item.type === 'function_call') {
      ev(res, { type: 'response.function_call_arguments.delta', item_id: item.id, output_index: i, delta: item.arguments });
      ev(res, { type: 'response.function_call_arguments.done', item_id: item.id, output_index: i, arguments: item.arguments });
    }
    ev(res, { type: 'response.output_item.done', output_index: i, item });
  }
  ev(res, { type: response.status === 'incomplete' ? 'response.incomplete' : 'response.completed', response: bare ? { ...response, output: [] } : response });
  if (hold) await sleep(hold);
  return res.end();
}

export async function fix15110Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1800);
  /** A check never throws the stage: what went wrong is its detail. */
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: String(err?.stack || err).slice(0, 600) }; } };
  const R = await import('../src/responses.mjs');
  const Mo = await import('../src/model.mjs');
  const PR = await import('../src/providers.mjs');
  const TOOLS = [{ type: 'function', function: { name: 'fs_list', description: 'List a folder.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
  const ask = [{ role: 'user', content: '你好' }];

  // --- 1. the words: a conversation as items -------------------------------------------------------------------
  const talk = [
    { role: 'system', content: '你是助手。' },
    { role: 'user', content: '看看这个文件夹' },
    { role: 'assistant', content: '我看一下。', tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'fs_list', arguments: '{"path":"."}' } }] },
    { role: 'tool', tool_call_id: 'call_a', content: 'a.txt\nb.txt' },
    { role: 'assistant', content: '' },
    { role: 'user', content: { note: 1 } },
    { role: 'assistant', content: '有两个文件。' },
  ];
  const plainIn = await tried(() => R.responsesInput(talk));
  const oddIn = await tried(() => R.responsesInput([{ role: 'assistant', content: '', tool_calls: [{ id: 'call_o', function: { name: 'fs_list', arguments: { path: '.' } } }] }]));
  check('RESP110-1 a conversation as the app keeps it becomes the items of a Responses request: standing instructions a developer message, what the human said a user message, an answer with a tool call a message and a function_call (call_id, name, arguments as text), a tool result a function_call_output with the same call_id; an empty answer is no item, and what is not text is written out - the arguments of a call too',
    J(plainIn.input) === J([
      { role: 'developer', content: '你是助手。' },
      { role: 'user', content: '看看这个文件夹' },
      { role: 'assistant', content: '我看一下。' },
      { type: 'function_call', call_id: 'call_a', name: 'fs_list', arguments: '{"path":"."}' },
      { type: 'function_call_output', call_id: 'call_a', output: 'a.txt\nb.txt' },
      { role: 'user', content: '{"note":1}' },
      { role: 'assistant', content: '有两个文件。' },
    ]) && plainIn.replayed === false
    && J(oddIn.input) === J([{ type: 'function_call', call_id: 'call_o', name: 'fs_list', arguments: '{"path":"."}' }]),
    J([plainIn, oddIn]));

  const kept = [thinkItem(1), msgItem('我看一下。'), callItem('fs_list', { path: '.' }, 1), callItem('fs_list', { path: 'x' }, 2)];
  const withItems = (items, calls = ['call_1']) => [
    { role: 'user', content: '看看' },
    { role: 'assistant', content: '我看一下。', response_items: items, tool_calls: calls.map((id) => ({ id, type: 'function', function: { name: 'fs_list', arguments: '{"path":"."}' } })) },
    ...calls.map((id) => ({ role: 'tool', tool_call_id: id, content: 'a.txt' })),
  ];
  const replay = await tried(() => ({
    asCame: R.responsesInput(withItems(kept)),
    added: R.responsesInput(withItems(kept, ['call_1', 'call_9'])),
    unsealed: R.responsesInput(withItems([thinkItem(1, false), callItem('fs_list', { path: '.' }, 1)])),
    odd: R.responsesInput(withItems([thinkItem(1), { type: 'web_search_call', id: 'ws_1' }, callItem('fs_list', { path: '.' }, 1)])),
    off: R.responsesInput(withItems(kept), { replay: false }),
  }));
  const shape = (r) => (r?.input || []).map((it) => (it.type ? `${it.type}${it.id ? `#${it.id}` : ''}${it.call_id ? `:${it.call_id}` : ''}` : it.role)).join(' ');
  check('RESP110-2 an answer that came through this interface goes back as it came - its sealed thinking first, its own ids kept, in its order - with the tool result after it; a call the turn did not keep is left out and one the items lack is added, so every call has its result and only those; thinking that is not sealed, or an item of a kind the app does not know, and the answer is written anew without them; and it can be switched off',
    shape(replay.asCame) === 'user reasoning#rs_1 message#msg_1 function_call#fc_1:call_1 function_call_output:call_1' && replay.asCame.replayed === true && replay.asCame.input[1].encrypted_content === 'sealed-1'
    && shape(replay.added) === 'user reasoning#rs_1 message#msg_1 function_call#fc_1:call_1 function_call:call_9 function_call_output:call_1 function_call_output:call_9'
    && shape(replay.unsealed) === 'user assistant function_call:call_1 function_call_output:call_1' && replay.unsealed.replayed === false
    && shape(replay.odd) === 'user assistant function_call:call_1 function_call_output:call_1'
    && shape(replay.off) === 'user assistant function_call:call_1 function_call_output:call_1' && replay.off.replayed === false,
    J({ asCame: shape(replay.asCame), added: shape(replay.added), unsealed: shape(replay.unsealed), odd: shape(replay.odd), off: shape(replay.off), threw: replay.threw }));

  const tools = await tried(() => R.responsesTools([...TOOLS, { type: 'function', function: { description: 'no name' } }, { type: 'function', function: { name: 'bare' } }]));
  check('RESP110-3 a tool is written flat (type, name, description, parameters - not inside "function") and never strict: the app\'s tools leave fields optional; one with no name is not sent, one with no parameters takes none',
    J(tools) === J([{ type: 'function', name: 'fs_list', description: 'List a folder.', parameters: { type: 'object', properties: { path: { type: 'string' } } }, strict: false },
      { type: 'function', name: 'bare', description: '', parameters: { type: 'object', properties: {} }, strict: false }]),
    J(tools));

  const read = await tried(() => ({
    said: R.readResponse(resp([thinkItem(1), msgItem('有两个'), msgItem('文件。', 2)])),
    called: R.readResponse(resp([{ ...thinkItem(1), summary: [{ type: 'summary_text', text: '先列出来' }] }, callItem('fs_list', { path: '.' }, 1), { type: 'web_search_call', id: 'ws_1' }])),
    cut: R.readResponse(resp([thinkItem(1)], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })),
    filtered: R.readResponse(resp([], { status: 'incomplete', incomplete_details: { reason: 'content_filter' } })),
    refused: R.readResponse(resp([{ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: '这个我不能做。' }] }])),
    none: R.readResponse({}),
    failed: [R.responseFailure(resp([], { status: 'failed', error: { code: 'server_error', message: 'The model broke.' } })), R.responseFailure(resp([msgItem('ok')]))],
  }));
  check('RESP110-4 a response is read into the answer the app takes: the text of its messages, its calls with the id the result must carry (call_id) and the arguments as they came, the summary of its thinking; how it ended - a tool call, the end, cut at the output limit (「length」, as chat completions says it), stopped by a filter; a refusal is the answer when there is no other text; what it counted, under the names the ledger reads (prompt, completion, cached, thinking); the items that go back next time, and not an item of another kind; a failed response says why',
    read.said?.content === '有两个文件。' && read.said.finishReason === 'stop' && read.said.calls.length === 0 && read.said.items.length === 3
    && J(read.said.usage) === J({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 3 } })
    && J(read.called.calls) === J([{ id: 'call_1', name: 'fs_list', arguments: '{"path":"."}' }]) && read.called.finishReason === 'tool_calls' && read.called.reasoning === '先列出来' && read.called.items.map((i) => i.type).join() === 'reasoning,function_call'
    && read.cut.finishReason === 'length' && read.cut.content === '' && read.filtered.finishReason === 'content_filter'
    && read.refused.content === '这个我不能做。' && read.none.content === '' && read.none.usage === null && read.none.finishReason === 'stop'
    && read.failed[0] === 'The model broke.' && read.failed[1] === '',
    J(read));

  const flow = await tried(() => {
    const whole = resp([thinkItem(1), msgItem('好的'), callItem('fs_list', { path: '.' }, 1)]);
    const run = (events) => { const s = R.responseStream(); const got = events.map((e) => s.event(e)); return { got: got.map((g) => `${g.work ? 'w' : '-'}${g.text}`).join(' '), out: s.result() }; };
    const events = (last) => [
      { type: 'response.created', response: { id: 'resp_1' } }, { type: 'response.in_progress', response: { id: 'resp_1' } },
      { type: 'response.output_item.added', output_index: 0, item: thinkItem(1) }, { type: 'response.reasoning_summary_text.delta', delta: 'hm' }, { type: 'response.output_item.done', output_index: 0, item: thinkItem(1) },
      { type: 'response.output_text.delta', output_index: 1, delta: '好' }, { type: 'response.output_text.delta', output_index: 1, delta: '的' }, { type: 'response.output_item.done', output_index: 1, item: msgItem('好的') },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"path"' }, { type: 'response.output_item.done', output_index: 2, item: callItem('fs_list', { path: '.' }, 1) },
      { type: 'response.some_new_event' }, last,
    ];
    const full = run(events({ type: 'response.completed', response: whole }));
    const bare = run(events({ type: 'response.completed', response: { ...whole, output: [] } }));
    const lost = run(events({ type: 'response.some_other_event' }));
    const textOnly = run([{ type: 'response.output_text.delta', delta: '只有' }, { type: 'response.output_text.delta', delta: '字' }]);
    const cut = run([{ type: 'response.output_item.done', output_index: 0, item: thinkItem(1) }, { type: 'response.incomplete', response: resp([thinkItem(1)], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }) }]);
    const throwsOn = (e) => { try { R.responseStream().event(e); return ''; } catch (err) { return err.message; } };
    const outOfOrder = run([{ type: 'response.output_item.done', output_index: 1, item: msgItem('后') }, { type: 'response.output_item.done', output_index: 0, item: thinkItem(1) }]);
    return { full, bare, lost, textOnly, cut, outOfOrder,
      failed: throwsOn({ type: 'response.failed', response: { status: 'failed', error: { message: 'The model broke.' } } }), error: throwsOn({ type: 'error', code: 'server_error', message: 'Too busy.' }), chatLike: throwsOn({ error: { message: 'Bad key.' } }) };
  });
  const sum = (o) => (o ? `${o.content}|${o.calls.map((c) => `${c.id}:${c.name}:${c.arguments}`).join()}|${o.finishReason}|${o.items.map((i) => i.type).join()}|${o.usage?.completion_tokens ?? '-'}` : '');
  check('RESP110-5 a stream of typed events is read one at a time: the text to show as it arrives; a piece of the answer - text, thinking, the arguments of a call, an item begun or finished - counts as work, the events that say a response was made or is under way do not, nor does one of a kind unknown here; the answer is the finished response when the last event carries it, and is put together from the finished items, in the order the response gives them and not the order they finished in, when it does not (or never came); a response cut at the limit reads 「length」; a stream that says it failed, or sends an error, throws with what it said',
    flow.full?.got === '- - w w w w好 w的 w w w - w' && sum(flow.full.out) === '好的|call_1:fs_list:{"path":"."}|tool_calls|reasoning,message,function_call|5'
    && sum(flow.bare.out) === '好的|call_1:fs_list:{"path":"."}|tool_calls|reasoning,message,function_call|5'
    && sum(flow.lost.out) === '好的|call_1:fs_list:{"path":"."}|tool_calls|reasoning,message,function_call|-'
    && sum(flow.textOnly.out) === '只有字||stop||-' && sum(flow.cut.out) === '||length|reasoning|5' && sum(flow.outOfOrder.out) === '后||stop|reasoning,message|-'
    && flow.failed === 'model stream error: The model broke.' && flow.error === 'model stream error: Too busy.' && flow.chatLike === 'model stream error: Bad key.',
    J({ full: [flow.full?.got, sum(flow.full?.out)], bare: sum(flow.bare?.out), lost: sum(flow.lost?.out), textOnly: sum(flow.textOnly?.out), cut: sum(flow.cut?.out), outOfOrder: sum(flow.outOfOrder?.out), failed: flow.failed, error: flow.error, chatLike: flow.chatLike, threw: flow.threw }));

  const where = await tried(() => ({
    official: [R.officialOpenAi('https://api.openai.com/v1'), R.officialOpenAi('https://API.OpenAI.com/v1/'), R.officialOpenAi('https://api.openai.com.example.net/v1'), R.officialOpenAi('https://gateway.example.net/openai/v1'), R.officialOpenAi(''), R.officialOpenAi('not an address')],
    wants: [R.wantsResponses(new Error('model HTTP 404: {"error":{"message":"This model is only supported in v1/responses and not in v1/chat/completions."}}')),
      R.wantsResponses(new Error('model HTTP 400: Function calling with this model needs the Responses API.')),
      R.wantsResponses(new Error('model HTTP 400: Unsupported parameter: temperature')), R.wantsResponses(new Error('model HTTP 500: responses are slow today')), R.wantsResponses(new Error('model request failed: responses')), R.wantsResponses(null)],
    plain: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'GPT-4.1-mini', 'gpt-3.5-turbo', 'chatgpt-4o-latest', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-5', 'o3', ''].map((m) => R.plainOpenAiModel(m)),
    wire: [Mo.createModel({ provider: 'openai', apiKey: 'x', model: 'm' }).wire, Mo.createModel({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'x', model: 'm' }).wire,
      Mo.createModel({ provider: 'openai', baseUrl: 'https://gateway.example.net/v1', apiKey: 'x', model: 'm' }).wire, Mo.createModel({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'x', model: 'm' }).wire,
      Mo.createModel({ provider: 'custom', baseUrl: 'https://api.openai.com/v1', apiKey: 'x', model: 'm' }).wire, Mo.createModel({ provider: 'custom', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'x', model: 'm', wire: 'responses' }).wire,
      Mo.createModel({ provider: 'openai', apiKey: 'x', model: 'm', wire: 'chat' }).wire, Mo.createModel({ provider: 'openai', apiKey: 'x', model: 'm', wire: 'something' }).wire],
  }));
  check('RESP110-6 which interface a conversation goes through: Responses at OpenAI\'s own address (whatever the service is called in the settings) and chat completions everywhere else - a gateway, another provider, an address that only looks like it; a refusal of chat completions (400 or 404) that names the other interface is told apart from every other refusal; the older names that do not think are known by their name',
    J(where.official) === '[true,true,false,false,false,false]' && J(where.wants) === '[true,true,false,false,false,false]'
    && J(where.plain) === '[true,true,true,true,true,true,false,false,false,false,false]' && J(where.wire) === '["responses","responses","chat","chat","responses","responses","chat","responses"]',
    J(where));

  const adapt = await tried(() => {
    const go = (body, said, state = {}, cfg = {}) => { const again = R.adaptResponses(cfg, body, said, state); return { again, keys: Object.keys(body).sort().join(), cfg: Object.keys(cfg).sort().join(), input: body.input, left: typeof state.plainInput }; };
    return {
      temp: go({ temperature: 0.2, input: 'a' }, "Unsupported parameter: 'temperature' is not supported with this model."),
      include: go({ include: ['reasoning.encrypted_content'], input: 'a' }, 'Encrypted content is not supported with this model.'),
      effort: go({ reasoning: { effort: 'low' }, input: 'a' }, "Unsupported value: 'low' is not supported for reasoning.effort"),
      items: go({ input: 'as it came' }, "Item 'rs_1' of type 'reasoning' was provided without its required following item.", { plainInput: () => 'written anew' }),
      other: go({ input: 'as it came', reasoning: { effort: 'low' } }, 'Something else is wrong.', { plainInput: () => 'written anew' }),
      effortLast: go({ input: 'a', reasoning: { effort: 'low' } }, 'Something else is wrong.'),
      room: go({ input: 'as it came', temperature: 0.2, max_output_tokens: 65536 }, 'max_output_tokens is too large: 65536. This model supports at most 32768.', { plainInput: () => 'written anew' }),
      nothing: go({ input: 'a' }, 'Something else is wrong.'),
    };
  });
  check('RESP110-7 a 400 from this interface changes the request to what the model takes, one thing at a time, and remembers what was named: a temperature, the sealed thinking asked for, the word for thinking less; the answers sent back as they came are written anew once - remembered only when the refusal is about them - before the word for thinking less is dropped in a refusal that names nothing; a refusal about the room for the answer is left to the one who asks again with less; with nothing left to change it is not sent again',
    adapt.temp?.again === true && adapt.temp.keys === 'input' && adapt.temp.cfg === 'noTemperature'
    && adapt.include.again === true && adapt.include.keys === 'input' && adapt.include.cfg === 'noInclude'
    && adapt.effort.again === true && adapt.effort.keys === 'input' && adapt.effort.cfg === 'noEffort'
    && adapt.items.again === true && adapt.items.input === 'written anew' && adapt.items.cfg === 'noReplay' && adapt.items.left === 'object'
    && adapt.other.again === true && adapt.other.input === 'written anew' && adapt.other.cfg === '' && adapt.other.keys === 'input,reasoning'
    && adapt.effortLast.again === true && adapt.effortLast.keys === 'input' && adapt.effortLast.cfg === ''
    && adapt.room.again === false && adapt.room.input === 'as it came' && adapt.room.keys === 'input,max_output_tokens,temperature'
    && adapt.nothing.again === false,
    J(adapt));

  // --- 2. on the wire: a provider on this machine that speaks both interfaces ------------------------------------
  {
    const state = { held: 0 };
    const p = await provider(async (body, res, url) => {
      const responses = /\/responses$/.test(url);
      const m = String(body.model || '');
      if (!responses) {
        // chat completions
        if (m === 'needs-responses' || m === 'no-such-route') return refuse(res, 'This model is only supported in v1/responses and not in v1/chat/completions.', 404);
        if (m === 'plain-400') return refuse(res, 'Something else is wrong with this request');
        return chatSay(body, res, `chat:${m}`);
      }
      if (m === 'no-such-route') return refuse(res, 'Invalid URL (POST /v1/responses)', 404);
      if (m === 'gpt-4o-fixed' && body.temperature !== undefined) return refuse(res, "Unsupported parameter: 'temperature' is not supported with this model.");
      if (m === 'no-seal' && body.include !== undefined) return refuse(res, 'Encrypted content is not supported with this model.');
      if (m === 'no-effort' && body.reasoning !== undefined) return refuse(res, "Unsupported parameter: 'reasoning.effort' is not supported with this model.");
      if (m === 'no-replay' && body.input.some((it) => it.type === 'reasoning')) return refuse(res, "Item 'rs_1' of type 'reasoning' was provided without its required following item.");
      if (m === 'small-room' && body.max_output_tokens > 4096) return refuse(res, `max_output_tokens is too large: ${body.max_output_tokens}. This model supports at most 4096.`);
      if (m === 'broken') return body.stream ? (sseHead(res), ev(res, { type: 'response.created', response: {} }), ev(res, { type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'The model broke.' } } }), res.end()) : json(res, resp([], { status: 'failed', error: { code: 'server_error', message: 'The model broke.' } }));
      if (m === 'calls') return respond(body, res, resp([thinkItem(1), callItem('fs_list', { path: '.' }, 1)]));
      if (m === 'bare-end') return respond(body, res, resp([thinkItem(1), msgItem('拼起来的'), callItem('fs_list', { path: 'x' }, 1)]), { bare: true });
      if (m === 'holds-open') { state.held += 1; return respond(body, res, resp([msgItem('说完了')]), { hold: 3000 }); }
      if (m === 'silent') { sseHead(res); for (let i = 0; i < 20 && !res.destroyed; i += 1) { ev(res, { type: 'response.in_progress', response: { id: 'resp_1' } }); await sleep(100); } return res.end(); }
      if (m === 'thinks-long') { sseHead(res); ev(res, { type: 'response.created', response: {} }); for (let i = 0; i < 12; i += 1) { await sleep(100); ev(res, { type: 'response.reasoning_summary_text.delta', delta: 'hm ' }); } ev(res, { type: 'response.output_item.done', output_index: 0, item: msgItem('想完了') }); ev(res, { type: 'response.completed', response: resp([msgItem('想完了')]) }); return res.end(); }
      return respond(body, res, resp([msgItem(`responses:${m}`)]));
    });
    try {
      const mk = (model, extra = {}) => Mo.createModel({ provider: 'custom', baseUrl: p.url, apiKey: 'x', model, timeoutMs: 8000, wire: 'responses', ...extra });
      const of = (model) => p.seen.filter((b) => b.model === model);
      const routes = (model) => of(model).map((b) => b.$url.replace(/^.*\//, '')).join(' ');
      const go = (client, messages = ask, opts = {}) => client.complete(messages, opts).catch((err) => ({ content: `threw: ${String(err.message).slice(0, 160)}` }));
      const streamed = async (client, messages = ask, opts = {}) => { const pieces = []; const t = Date.now(); const r = await go(client, messages, { onDelta: (d) => pieces.push(d.text), ...opts }); return { ...r, pieces, ms: Date.now() - t }; };

      const one = await tried(async () => {
        const a = await go(mk('gpt-6-luna'), [{ role: 'system', content: '你是助手。' }, ...ask], { tools: TOOLS, maxTokens: 32768 });
        const b = await go(mk('gpt-4o'), ask, { maxTokens: 8192, temperature: 0.4 });
        const c = await go(mk('calls'), ask, { tools: TOOLS, maxTokens: 32768 });
        return { a, sentA: of('gpt-6-luna')[0], b, sentB: of('gpt-4o')[0], c };
      });
      check('RESP110-8 a request goes to /responses with the conversation as items, nothing kept at the service (store: false), the room as max_output_tokens, the tools flat; a thinking model is asked for its thinking sealed and is sent no temperature, an older name takes the temperature and is asked for nothing of the kind; the answer comes back in the app\'s words - the text, a call with its arguments read, the counts under the ledger\'s names, the items to send back',
        one.a?.content === 'responses:gpt-6-luna' && one.sentA?.$url === '/responses' && one.sentA.store === false && one.sentA.max_output_tokens === 32768 && one.sentA.temperature === undefined && J(one.sentA.include) === '["reasoning.encrypted_content"]'
        && J(one.sentA.input) === J([{ role: 'developer', content: '你是助手。' }, { role: 'user', content: '你好' }]) && one.sentA.tools?.[0]?.name === 'fs_list' && one.sentA.tools[0].strict === false && one.sentA.tools[0].function === undefined && one.sentA.tool_choice === 'auto'
        && one.sentA.messages === undefined && one.sentA.max_tokens === undefined && one.sentA.stream === undefined && one.sentA.reasoning === undefined
        && one.b?.content === 'responses:gpt-4o' && one.sentB.temperature === 0.4 && one.sentB.include === undefined && one.sentB.max_output_tokens === 8192 && one.sentB.tools === undefined
        && J(one.c?.toolCalls) === J([{ id: 'call_1', name: 'fs_list', arguments: { path: '.' } }]) && one.c.finishReason === 'tool_calls' && one.c.usage?.prompt_tokens === 10 && one.c.usage.completion_tokens_details.reasoning_tokens === 3
        && one.c.responseItems?.map((i) => i.type).join() === 'reasoning,function_call' && one.a.responseItems?.length === 1,
        J(one));

      const two = await tried(async () => {
        const a = await streamed(mk('gpt-6-terra'));
        const b = await streamed(mk('bare-end'), ask, { tools: TOOLS });
        const c = await streamed(mk('holds-open'));
        return { a: [a.content, a.pieces.join('|'), a.finishReason, a.usage?.total_tokens], sentA: of('gpt-6-terra')[0]?.stream, b: [b.content, J(b.toolCalls), b.pieces.join(''), b.responseItems?.length], c: [c.content, c.ms < 2000, state.held] };
      });
      check('RESP110-9 asked for the answer as it is written, the same request goes with stream: true and the events are read as they arrive - the text piece by piece to the window, a call from its finished item - also when the last event carries no output; the stream is over with the event that carries the finished response: nothing waits for a [DONE] this interface does not send (a service that keeps the line open 3 s is not waited for)',
        J(two.a) === J(['responses:gpt-6-terra', 'res|pon|ses|:gp|t-6|-te|rra', 'stop', 15]) && two.sentA === true
        && J(two.b) === J(['拼起来的', '[{"id":"call_1","name":"fs_list","arguments":{"path":"x"}}]', '拼起来的', 3]) && two.c?.[0] === '说完了' && two.c[1] === true && two.c[2] === 1,
        J(two));

      const three = await tried(async () => {
        const quiet = await streamed(mk('silent', { timeoutMs: 500 }));
        const long = await streamed(mk('thinks-long', { timeoutMs: 500 }));
        return { quiet: [quiet.content, quiet.ms], long: [long.content, long.ms] };
      });
      check('RESP110-10 the time limit of a streamed answer lies on silence here too (1.5.108): a stream that only keeps saying a response is under way is given up after the limit (0.5 s here), one that thinks for 1.2 s in pieces 100 ms apart and then answers is waited for',
        /^threw: model stream failed: .*(timeout|aborted)/i.test(three.quiet?.[0] || '') && three.quiet[1] >= 450 && three.quiet[1] < 1700 && three.long?.[0] === '想完了' && three.long[1] >= 1100,
        J(three));

      const four = await tried(async () => {
        const temp = mk('gpt-4o-fixed'); const t1 = await go(temp); const t2 = await go(temp);
        const seal = mk('no-seal'); const s1 = await go(seal); const s2 = await go(seal);
        const eff = mk('no-effort'); const e1 = await go(eff, ask, { effort: 'low', maxTokens: 8192 }); const e2 = await go(eff, ask, { effort: 'low', maxTokens: 8192 });
        const rep = mk('no-replay'); const again = withItems([thinkItem(1), callItem('fs_list', { path: '.' }, 1)]);
        const r1 = await streamed(rep, again); const r2 = await go(rep, again);
        const ok = mk('gpt-6-sol'); const k1 = await go(ok, again);
        const small = mk('small-room'); const m1 = await go(small, ask, { maxTokens: 32768 }); const m2 = await go(small, withItems([thinkItem(1), callItem('fs_list', { path: '.' }, 1)]), { maxTokens: 32768 });
        const has = (model, f) => of(model).map(f).join(' ');
        return { temp: [t1.content, t2.content, has('gpt-4o-fixed', (b) => (b.temperature === undefined ? '-' : 't'))], seal: [s1.content, s2.content, has('no-seal', (b) => (b.include ? 'i' : '-'))],
          eff: [e1.content, e2.content, has('no-effort', (b) => (b.reasoning ? b.reasoning.effort : '-'))],
          rep: [r1.content, r2.content, has('no-replay', (b) => shape({ input: b.input }).replace(/ /g, '+'))], ok: [k1.content, shape({ input: of('gpt-6-sol')[0]?.input })],
          small: [m1.content, m2.content, has('small-room', (b) => `${b.max_output_tokens}${b.input.some((it) => it.type === 'reasoning') ? 'r' : ''}`)] };
      });
      check('RESP110-11 what a model refuses is changed and the request sent again, once per model and not once per request: a temperature, the sealed thinking, the word for thinking less; answers sent back as they came and refused are written anew - in a stream too - and from then on written that way from the start, while a model that takes them gets them, sealed thinking and ids and all; a refusal of the room for the answer is not mistaken for any of these: it is asked again with 4096, and the answers still go back as they came',
        J(four.temp) === J(['responses:gpt-4o-fixed', 'responses:gpt-4o-fixed', 't - -']) && J(four.seal) === J(['responses:no-seal', 'responses:no-seal', 'i - -'])
        && J(four.eff) === J(['responses:no-effort', 'responses:no-effort', 'low - -'])
        && four.rep?.[0] === 'responses:no-replay' && four.rep[1] === 'responses:no-replay'
        && four.rep[2] === 'user+reasoning#rs_1+function_call#fc_1:call_1+function_call_output:call_1 user+assistant+function_call:call_1+function_call_output:call_1 user+assistant+function_call:call_1+function_call_output:call_1'
        && four.ok?.[0] === 'responses:gpt-6-sol' && four.ok[1] === 'user reasoning#rs_1 function_call#fc_1:call_1 function_call_output:call_1'
        && J(four.small) === J(['responses:small-room', 'responses:small-room', '32768 4096 4096r']),
        J(four));

      const five = await tried(async () => {
        const tiny = await go(mk('gpt-6-astra'), ask, { maxTokens: 8, temperature: 0 });
        const tinyOld = await go(mk('gpt-4.1'), ask, { maxTokens: 8, temperature: 0 });
        const judge = await go(mk('gpt-6.1-terra'), ask, { maxTokens: 2000, effort: 'high' });
        const turn = await go(mk('gpt-6.2-sol'), ask, { maxTokens: 32768 });
        const less = await go(mk('gpt-6.2-astra'), ask, { maxTokens: 65536, effort: 'low' });
        const oldLess = await go(mk('gpt-4-turbo'), ask, { maxTokens: 5000, effort: 'low', temperature: 0 });
        const first = (model) => { const b = of(model)[0] || {}; return `${b.max_output_tokens}/${b.reasoning?.effort ?? '-'}/${b.temperature ?? '-'}`; };
        return { said: [tiny.content, tinyOld.content, judge.content, turn.content, less.content, oldLess.content].every((c) => /^responses:/.test(c || '')), sent: ['gpt-6-astra', 'gpt-4.1', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-4-turbo'].map(first) };
      });
      check('RESP110-12 a small allowance is meant for the answer one reads (the one word of a connection test, a yes or no), and here thinking is counted in it: a thinking model gets 4096 of room to think on top and is asked to think little - unless the caller said how much; an older name gets what was asked (16 at least, the least this interface takes) and is never told how much to think; a bot\'s turn goes with its own room and no word about thinking until it asks for less',
        five.said === true && J(five.sent) === J(['4104/low/-', '16/-/0', '6096/high/-', '32768/-/-', '65536/low/-', '5000/-/0']),
        J(five));

      const six = await tried(async () => {
        const sw = mk('needs-responses', { wire: undefined }); const a = await go(sw, ask, { tools: TOOLS }); const b = await streamed(sw);
        const sw2 = mk('needs-responses', { wire: undefined }); const c = await streamed(sw2);
        const none = mk('no-such-route', { wire: undefined }); const d = await go(none); const e = await go(none);
        const bad = mk('plain-400', { wire: undefined }); const f = await go(bad);
        const usual = mk('deepseek-like', { wire: undefined }); const g = await go(usual); const h = await streamed(usual);
        const dead = await go(mk('broken')); const deadStream = await streamed(mk('broken'));
        return { sw: [a.content, b.content, c.content, routes('needs-responses')], none: [d.content, e.content, routes('no-such-route')], bad: [f.content, routes('plain-400')], usual: [g.content, h.content, routes('deepseek-like'), sw.wire],
          sentChat: Object.keys(of('deepseek-like')[0] || {}).sort().join(), dead: [dead.content, deadStream.content] };
      });
      check('RESP110-13 everywhere else a conversation goes through chat completions as before, and not one request goes to the other interface; but a service that refuses a model there and names the other interface (「only supported in v1/responses」) is asked again there at once - a stream too, nothing of an answer had been read - and from then on first; a service that has no such interface leaves the first refusal as the answer, and is not asked there again by habit; any other refusal is as it was; a response that failed - at once, or in a stream - is an error that says why',
        J(six.sw) === J(['responses:needs-responses', 'responses:needs-responses', 'responses:needs-responses', 'completions responses responses completions responses'])
        && /^threw: model HTTP 404: .*only supported in v1\/responses/.test(six.none?.[0] || '') && /^threw: model HTTP 404: .*only supported in v1\/responses/.test(six.none[1] || '') && six.none[2] === 'completions responses completions responses'
        && /^threw: model HTTP 400: .*Something else/.test(six.bad?.[0] || '') && six.bad[1] === 'completions'
        && J(six.usual) === J(['chat:deepseek-like', 'chat:deepseek-like', 'completions completions', 'chat']) && six.sentChat === '$url,max_tokens,messages,model,temperature'
        && six.dead?.[0] === 'threw: model error: The model broke.' && six.dead[1] === 'threw: model stream error: The model broke.',
        J(six));
    } finally { await p.close(); }
  }

  // --- 3. a bot's turn through it ----------------------------------------------------------------------------------
  {
    const A = await import('../src/agent.mjs');
    const T = await import('../src/tools.mjs');
    const AP = await import('../src/approvals.mjs');
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fix110-'));
    fs.writeFileSync(path.join(ws, 'a.txt'), 'a');
    const p = await provider(async (body, res) => {
      const m = String(body.model || '');
      const n = p.seen.filter((b) => b.model === m).length;
      if (m === 'turn-model') return respond(body, res, n === 1 ? resp([thinkItem(1), callItem('fs_list', { path: '.' }, 1)]) : resp([thinkItem(2), msgItem('里面有 a.txt。', 2)]));
      if (m === 'thinks-it-all') return respond(body, res, n === 1 ? resp([thinkItem(1)], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 10, output_tokens: 32768, total_tokens: 32778, output_tokens_details: { reasoning_tokens: 32768 } } }) : resp([msgItem('排好了。')]));
      return respond(body, res, resp([msgItem('好的。')]));
    });
    try {
      const q = new AP.ApprovalQueue({ timeoutMs: 60000 });
      const mk = (id, modelName) => {
        const bot = { id, name: '测', role: '', tools: ['fs_list'], skills: [], policy: {} };
        const ev = [];
        let ref = null;
        const reg = T.createRegistry({ workspaceDir: ws, config: {}, getRuntime: () => ref });
        const model = Mo.createModel({ provider: 'openai', baseUrl: p.url, apiKey: 'x', model: modelName, timeoutMs: 8000, wire: 'responses' });
        const rt = new A.AgentRuntime({ config: { workspaceDir: ws, policy: {} }, registry: reg, model, getApp: () => ({ settings: {}, config: {}, routines: { list: () => [] } }),
          bots: { getBot: async () => bot, listBots: async () => [bot] }, memory: { renderMemoryDigest: async () => '' }, skills: { renderSkillsDigest: async () => '' }, approvals: q, bus: { emit: (e) => ev.push(e) } });
        ref = rt;
        rt.record = async () => {};
        return { rt, ev, model };
      };
      const sent = (m) => p.seen.filter((b) => b.model === m);
      const turn = await tried(async () => {
        const m = mk('e110a', 'turn-model');
        const run = await m.rt.runTurn({ botId: 'e110a', text: '看看这个文件夹里有什么', source: 'chat' });
        const [first, second] = sent('turn-model');
        const tail = (second?.input || []).slice(-3);
        const ran = m.ev.filter((e) => e.type === 'tool.result').map((e) => `${e.name}:${e.ok}`).join();
        return { run: [run.status, run.summary], asked: sent('turn-model').length, room: [first?.max_output_tokens, m.model.turnOutputTokens], tools: (first?.tools || []).some((t) => t.name === 'fs_list' && t.type === 'function' && !t.function),
          first: (first?.input || []).map((it) => it.type || it.role).join(' '), tail: tail.map((it) => `${it.type}${it.id ? `#${it.id}` : ''}${it.call_id ? `:${it.call_id}` : ''}${it.encrypted_content ? `=${it.encrypted_content}` : ''}`).join(' '),
          result: /a\.txt/.test(String(tail[2]?.output || '')), ran, shown: m.ev.filter((e) => e.type === 'delta' || e.type === 'message.delta' || e.type === 'assistant.delta').length > 0 };
      });
      check('RESP110-14 a bot\'s turn through this interface: the model asks for a tool, the tool runs, and the next request carries the answer as it came - its sealed thinking, the call with its own id - followed by the tool\'s result under the same call_id; the model answers and the turn ends with that; the room for an answer is the 32768 OpenAI\'s thinking models get',
        turn.run?.[0] === 'success' && turn.run[1] === '里面有 a.txt。' && turn.asked === 2 && J(turn.room) === '[32768,32768]' && turn.tools === true && /^developer/.test(turn.first || '') && / user$/.test(turn.first || '')
        && turn.tail === 'reasoning#rs_1=sealed-1 function_call#fc_1:call_1 function_call_output:call_1' && turn.result === true && turn.ran === 'fs_list:true',
        J(turn));

      const cut = await tried(async () => {
        const m = mk('e110b', 'thinks-it-all');
        const run = await m.rt.runTurn({ botId: 'e110b', text: '排一下版', source: 'chat' });
        return { run: [run.status, run.summary], asks: sent('thinks-it-all').map((b) => `${b.max_output_tokens}/${b.reasoning?.effort ?? '-'}`) };
      });
      check('RESP110-15 the rules of 1.5.108 reach it: an answer that was all thinking and cut at the output limit (status incomplete, max_output_tokens) is followed by a request with twice the room and the word to think less (reasoning.effort: low), and the answer that then comes ends the turn',
        cut.run?.[0] === 'success' && cut.run[1] === '排好了。' && J(cut.asks) === '["32768/-","65536/low"]',
        J(cut));
    } finally {
      await p.close();
      for (let i = 0; i < 10; i += 1) { try { fs.rmSync(ws, { recursive: true, force: true }); break; } catch { await sleep(300); } }
    }
  }

  // --- 4. the catalogue ------------------------------------------------------------------------------------------
  const model = (await readText('../src/model.mjs')).replace(/\r\n/g, '\n');
  check('RESP110-16 the catalogue offers OpenAI\'s four newer names after the three served until 2027-01-14 (the old ones stay first until a new one has been tried with a real key); one answer of an OpenAI model may write 32768 tokens, as DeepSeek\'s - both think first; the one place that sends to chat completions sends to either interface, with the same retries',
    J(PR.PROVIDER_PRESETS.openai.models) === J(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'])
    && Mo.turnOutputTokens('openai') === 32768 && Mo.turnOutputTokens('deepseek') === 32768 && Mo.turnOutputTokens('anthropic') === 16384
    && model.includes("async function postChat(cfg, body, composed, { stream, path: route = '/chat/completions', adapt = null }) {") && model.includes('res = await fetch(`${cfg.baseUrl}${route}`, {')
    && model.split("path: '/responses'").length - 1 === 2,
    '');
}
