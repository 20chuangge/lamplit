// 1.5.85: what 12-01 showed about going on with something that had stopped.
//   - 19:15: 「继续」 carried on steps written at 16:00 (a migration by hand) after the same thing had been done
//     another way; the bot rebuilt what was already in place.
//   - 20:07: a routine stopped on a step that needed a yes with nobody there; the human's 「继续」 started the
//     whole check from the top - nothing told the new turn there had been one before.
//   - that step was typing an address into Chrome on the phone and pressing enter, asked about as a send.
// Called from smoke.mjs as a stage.

export async function fix1585Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const P = await import('../src/phone.mjs');
  const agent = await readText('../src/agent.mjs');
  const tools = await readText('../src/tools.mjs');
  const phone = await readText('../src/phone.mjs');

  const bar = { id: 'url_bar', editable: true, focused: true, text: '' };
  check('GOON85-1 a browser\'s address bar on the phone: enter there opens a page and sends nothing, so typing an address is an ordinary phone step, not 「可能付款、发送、发布或删除」 (12-01 20:07: a routine stopped on it with nobody there); only the bar itself, known by the id browsers give it, in an app that is a browser - a box inside a web page, the same id in another app, a box with no id are judged as before',
    P.isAddressBar(bar, 'com.android.chrome') && P.isAddressBar({ id: 'location_bar' }, 'com.heytap.browser') && P.isAddressBar({ id: 'mozac_browser_toolbar_edit_url_view' }, 'org.mozilla.firefox')
    && P.isAddressBar({ id: 'search_box_text' }, 'com.android.chrome')
    && !P.isAddressBar({ id: '' }, 'com.android.chrome') && !P.isAddressBar({ id: 'comment_input' }, 'com.android.chrome') && !P.isAddressBar({ id: 'my_url_bar_note' }, 'com.android.chrome')
    && !P.isAddressBar(bar, 'com.xingin.xhs') && !P.isAddressBar(bar, '') && !P.isAddressBar(null, 'com.android.chrome')
    && phone.includes('return { app: ui.app, box, search: isSearchBox(box, ui.nodes), address: isAddressBar(box, ui.app) };')
    && tools.includes('sends = !(box.search || box.address);'), '');

  const alone = A.resumeNote({ text: '20:05 例行：核对今天这篇是否已发', status: 'needs_approval', tool: '操作手机', actions: ['phone(open 小红书)', 'image_view(读数据页)'] });
  const stopped = A.resumeNote({ text: '把两个助手迁过去', status: 'cancelled', actions: [] });
  const takeover = A.resumeNote({ text: '发 D12', status: 'success', waitingFor: 'takeover', actions: ['browser_upload(path="a.png")'] });
  check('GOON85-2 「继续」 after a turn that stopped: it goes on from where it stopped and is told to look once at how things stand - where it stopped, and whether what the remaining steps would touch is still as it was, since it may have been done another way, changed or moved meanwhile; a step already done is skipped with a word, not done again; and still not from the top. A step that needed a yes with nobody there is named, and it still asks when it is done now',
    [alone, stopped, takeover].every((t) => /是不是还和停下时一样/.test(t) && /已经办完的步骤跳过并说一句，不要再做一遍/.test(t) && /不要从头/.test(t))
    && /停下了（「操作手机」要用户点头，当时没人在）/.test(alone) && /20:05 例行/.test(alone) && /phone\(open 小红书\)/.test(alone) && /它该先问的仍然会问/.test(alone)
    && /（被用户停下）/.test(stopped) && !/它该先问/.test(stopped) && /（等用户接管屏幕）/.test(takeover) && /browser_upload/.test(takeover)
    && /有一步要用户点头，当时没人在/.test(A.resumeNote({ text: 'x', status: 'needs_approval' })), JSON.stringify({ alone, stopped }));

  check('GOON85-3 a turn left alone on a step that needs a yes (a routine, nobody there) is kept as unfinished like one that was stopped or failed, with the step it was on - so the human\'s 「继续」 picks that work up instead of starting it again; a turn that waits for a yes with the human there is not (its card is answered where it is)',
    agent.includes("const leftAlone = status === 'needs_approval' && unattended;")
    && agent.includes("if (waitedFor === 'takeover' || waitedFor === 'login' || leftAlone || !['success', 'needs_approval'].includes(status)) {")
    && agent.includes("at: Date.now(), status, waitingFor: waitedFor, tool: pausedTool ? toolLabel(pausedTool) : '',")
    && agent.includes("actions: describeActions(kept.receipts), tool: kept.tool || '' })"), '');

  check('GOON85-4 a task that waited and is picked up again - on the human\'s answer, on 「继续」 after it stalled - is told to look once at how things stand before its next step: what the open steps would create, change or delete may already be done or gone; a step already done is marked done with a line saying so, one that no longer applies is skipped and said (12-01: steps written at 16:00 were carried on at 19:15 over work finished in between)',
    /already have been done another way/.test(A.TASK_STANDS_NOW) && /mark it done with one line saying so and do not do it again/.test(A.TASK_STANDS_NOW) && /no longer applies: say so and skip it/.test(A.TASK_STANDS_NOW)
    && (agent.match(/\$\{TASK_STANDS_NOW\}/g) || []).length === 2
    && agent.includes("answer what they asked. ${TASK_STANDS_NOW}`") && agent.includes("call task_end(done=false). ${TASK_STANDS_NOW}`"), A.TASK_STANDS_NOW);
}
