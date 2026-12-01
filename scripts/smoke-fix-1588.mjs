// 1.5.88: a draft changed on its card and sent. In a group the answered card kept the words as first shown.
// Found 12-01 by changing a title on the card (phone width) and looking at the group afterwards: what went
// out was the new title, the group's history showed the old one under 「你允许了这一步」.
// Called from smoke.mjs as a stage.

export async function fix1588Checks({ check, readText }) {
  const G = await import('../src/groups.mjs');
  const agent = await readText('../src/agent.mjs');
  const cards = await readText('../public/app/main/07b-cards.js');
  const extras = await readText('../public/app/main/07-skills-routines.js');

  // --- the eval's mock sites: a caller that goes away mid-request does not take the run down -----------
  const { startMockSites } = await import('../eval/collab/mocksites.mjs');
  const net = await import('node:net');
  const mock = await startMockSites();
  const port = Number(new URL(mock.url).port);
  const rejected = [];
  const onRejection = (err) => rejected.push(String(err?.message || err));
  process.on('unhandledRejection', onRejection);
  await new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => {
      // A POST that promises 1000 bytes, sends a few and is cut off.
      s.write('POST /api/a/publish HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"title":"half');
      setTimeout(() => { s.destroy(); setTimeout(resolve, 300); }, 100);
    });
    s.on('error', () => resolve());
  });
  const after = await fetch(mock.url + '/__records').then((r) => r.status, () => 0);
  process.off('unhandledRejection', onRejection);
  await mock.close?.();
  check('UX88-2 the collaboration eval\u2019s mock sites drop a request whose caller goes away halfway (a hub switched off while a bot is posting) instead of throwing where nothing catches it - that took a whole smoke run down on 12-01 with 「Error: aborted」; the site goes on answering',
    rejected.length === 0 && after === 200, JSON.stringify({ rejected, after }));

  const gid = 'ux88-' + Date.now().toString(36);
  const changed = await G.appendGroupMessage(gid, { kind: 'approval', from: 'pub', name: 'post_draft', approvalId: 'ap_1', risk: 'HIGH', decision: 'approved', args: JSON.stringify({ channel: '甲站', title: '桂花拿铁｜三分钟版' }), edited: true });
  const asIs = await G.appendGroupMessage(gid, { kind: 'approval', from: 'pub', name: 'post_draft', approvalId: 'ap_2', risk: 'HIGH', decision: 'approved', args: JSON.stringify({ channel: '丙站', title: '秋天的第一杯桂花拿铁' }) });
  const back = (await G.readGroupMessages(gid)).map(G.publicGroupMessage);
  await (await import('node:fs/promises')).rm(G.groupMessagesFile(gid), { force: true }).catch(() => {});
  check('UX88-1 a draft the human changed on its card and sent stays in the group as it went out: the answered card holds the words they left in the boxes and is marked as changed by them (「已定稿（你改过）」), not the draft as it was first shown under 「你允许了这一步」; a draft sent as it was is not marked',
    Boolean(changed.edited) && /三分钟版/.test(back[0].args) && Boolean(back[0].edited) && asIs.edited === undefined && back[1].edited === undefined
    && agent.includes('args: truncateJson(edits ? args : askArgs, 1500),') && agent.includes('...(edits && ctx.humanEdited?.length ? { edited: true } : {}),')
    && extras.includes('...(src.edited ? { edited: true } : {}),') && cards.includes("const done = data.edited ? '已定稿（你改过）' : '已定稿';"), JSON.stringify(back));
}
