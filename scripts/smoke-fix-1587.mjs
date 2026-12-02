// 1.5.87: more of what going through the product as a person showed (12-01, rounds five to eight): a first
// start, the app's own notices on the real window, and a hub that goes away while a chat is open.
// Called from smoke.mjs as a stage.

export async function fix1587Checks({ check, readText }) {
  const SV = await import('../src/server.mjs');
  const model = await readText('../src/model.mjs');
  const server = await readText('../src/server.mjs');
  const live = await readText('../public/app/main/06-live.js');

  check('UX87-1 the demo a new user sees first speaks as the assistant and keeps the workshop out of it: no version number in what it says (「那就要先问你（1.5.67）」), 「我」 for itself and not 「它」, and it says plainly that the files are its own demo files and that your files are asked about first (1.5.95: it asks before moving them, with a real card)',
    !/先问你（\d+\.\d+\.\d+）/.test(model) && !model.includes('演示文件是它自己刚放的')
    && model.includes('你点了允许我才移的。真用的时候整理的是你自己的下载文件夹，动你的文件之前也会像刚才那样先问你。'), '');

  check('UX87-2 a notice about the machines (one is back, what waited for it has gone over) is written as the app\u2019s own notice, not as a line of the assistant: so it is drawn as one and has no 「朗读」 beside it (1.5.86 took 朗读 off such notices and this one was not marked - seen on the real window); a greeting or a reminder stays the assistant\u2019s',
    SV.APP_NOTICES.has('machine_back') && SV.APP_NOTICES.has('outbox_sent') && !SV.APP_NOTICES.has('daily') && !SV.APP_NOTICES.has('')
    && server.includes('const notice = APP_NOTICES.has(kind) ? { system: true } : {};')
    && server.includes("await state.runtime.record(bot.id, { kind: 'assistant', text, turnId, source: 'nudge', final: true, ...notice });"), '');

  const at = live.indexOf('if (err.status === 0) {');
  const block = at > 0 ? live.slice(at, at + 700) : '';
  check('UX87-3 a message that never reached Lamplit (the hub is off, the network gone) is not left looking sent: its bubble is taken away, the words and the files are put back in the box, it is said in words what happened and what to do, and the line above the chat that says the machine cannot be reached comes at once instead of after the next two checks (the bubble stayed, the box was empty, and only a toast that fades said otherwise)',
    block.includes('myRow.remove();') && block.includes('if (!input.value) { input.value = text; autoGrow(input); }')
    && block.includes('state.pendingFiles = files; renderAttachStrip();') && block.includes('没发出去：连不上 Lamplit。')
    && block.includes('state.conn.fails = Math.max(state.conn.fails, 1);') && block.includes('setConnected(false);') && block.includes('return;')
    && live.indexOf('if (err.status === 0) {') < live.indexOf("if (err.status !== 401) toast(err.status === 404"), block.slice(0, 200));
}
