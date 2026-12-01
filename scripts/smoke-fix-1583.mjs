// 1.5.83: what the first real move of a bot (12-01) and two days of the closed public port left over.
//   - the desktop app went back to a server's plain http address for a moment when its relay door did not answer
//   - a moved bot lost its seat in a group; 「聊天记录 154 条」 for a history of 1 038 records read as most of it lost
//   - on a server's 机器 page the computer the page is open on said 离线; the server's own row showed a port that is shut
// Called from smoke.mjs as a stage.
import fsp from 'node:fs/promises';

export async function fix1583Checks({ check, readText }) {
  const G = await import('../desktop/guard.mjs');
  const M = await import('../src/botmove.mjs');
  const GR = await import('../src/groups.mjs');
  const B = await import('../src/bots.mjs');
  const shell = await readText('../desktop/main.mjs');
  const server = await readText('../src/server.mjs');
  const rows = await readText('../public/app/main/07-skills-routines.js');
  const machines = await readText('../public/app/main/11-machines.js');

  const fallbackAt = shell.indexOf("if (open && process.env.DESK_FORCE_TAILNET !== '1' && await probeHub(url)) {");
  const guardAt = shell.indexOf('if (open && !mayTalkInTheClear({ tailnetUrl: alt, door, everSealed: sealedWays().has(url) })) {');
  check('FIX83-1 the desktop app does not go back to a server\'s plain http address when an encrypted way exists but does not answer for a moment (11-30: a server restarting for an update, and the login for it went in the clear once): plain only for a machine with no Tailscale address, no relay door and never reached by either; what was reached is remembered across restarts and forgotten when the machine is taken out of the list',
    G.mayTalkInTheClear({}) === true && G.mayTalkInTheClear({ tailnetUrl: 'http://100.64.0.9:4390' }) === false
    && G.mayTalkInTheClear({ door: 'http://127.0.0.2:46058' }) === false && G.mayTalkInTheClear({ everSealed: true }) === false
    && guardAt > 0 && fallbackAt > guardAt && shell.slice(guardAt, fallbackAt).includes("return '';")
    && (shell.match(/noteSealedWay\(url\);/g) || []).length === 2
    && shell.includes("const kept = [...sealedWays()].filter((u) => list.some((m) => m && m.url === u));"), JSON.stringify({ guardAt, fallbackAt }));

  // --- a seat in a group follows the bot ---------------------------------------------------------------
  const ids = ['seat83-a', 'seat83-b', 'seat83-c'];
  for (const id of ids) await B.deleteBot(id).catch(() => {});
  for (const [i, id] of ids.entries()) await B.createBot({ id, name: `座位${'甲乙丙'[i]}` });
  const led = await GR.createGroup({ name: '座位群一', members: ids, coordinatorId: 'seat83-a' });
  const sat = await GR.createGroup({ name: '座位群二', members: ['seat83-a', 'seat83-b'], coordinatorId: 'seat83-b' });
  const other = await GR.createGroup({ name: '座位群三', members: ['seat83-b', 'seat83-c'], coordinatorId: 'seat83-b' });
  const moved = await GR.moveSeats('seat83-a', 'seat83-a@远处的服务器');
  const after = [await GR.getGroup(led.id), await GR.getGroup(sat.id), await GR.getGroup(other.id)];
  const repaired = await GR.repairGroupsAfterBotDelete('seat83-a');
  check('FIX83-2 a bot that moves keeps its seat: in each group it was in, its place is now the bot on the other machine (id@machine), the other members stay as they were, a group it led is led by the first member that is still on this machine, and a group it was not in is not touched; taking the bot out here afterwards finds no seat left to remove',
    moved.map((g) => `${g.name}:${g.coordinatorPromoted}`).sort().join() === '座位群一:true,座位群二:false'
    && after[0].members.join() === 'seat83-a@远处的服务器,seat83-b,seat83-c' && after[0].coordinatorId === 'seat83-b'
    && after[1].members.join() === 'seat83-a@远处的服务器,seat83-b' && after[1].coordinatorId === 'seat83-b'
    && after[2].members.join() === 'seat83-b,seat83-c' && repaired.length === 0,
    JSON.stringify({ moved, after: after.map((g) => [g.members, g.coordinatorId]), repaired }));
  for (const g of [led, sat, other]) await GR.deleteGroup(g.id).catch(() => {});

  // --- the move itself asks for the seats before it puts the bot away, and says what went --------------
  const order = [];
  const session = [{ kind: 'user', text: 'a' }, { kind: 'tool', name: 'fs_read' }, { kind: 'tool', name: 'fs_write' }, { kind: 'assistant', text: 'b' }].map((r) => JSON.stringify(r)).join('\n') + '\n';
  const { P } = await import('../src/store.mjs');
  const path = await import('node:path');
  await fsp.mkdir(P.sessionsDir, { recursive: true });
  await fsp.writeFile(path.join(P.sessionsDir, 'seat83-b.jsonl'), session);
  const out = await M.moveBot('seat83-b', { name: '远处的服务器' }, {
    getBot: B.getBot, primaryBotId: 'chief', activeTurns: () => [],
    routines: { list: () => [], update: async () => {}, remove: async () => {} },
    removeBot: async (id) => { order.push('away'); await B.deleteBot(id); },
    moveSeats: async (id, remote) => { order.push(`seats ${id} -> ${remote}`); return [{ id: 'g1', name: '内容组', coordinatorPromoted: false }]; },
    peers: { json: async () => ({}) }, workspaceDir: P.workspaceDir, ownPaths: async () => [], selfName: '这台电脑',
    call: async (method, p, opts = {}) => (p === '/api/health' ? { version: '9.9.9' } : opts.body?.check ? { ok: true } : { bot: { id: 'seat83-b' }, routines: 0, messages: 2 }),
  }).then((r) => r, (err) => ({ error: err.code }));
  const words = out.error ? '' : M.moveSummary(out);
  check('FIX83-3 the move takes the seats along before the bot is put away here, and its closing sentence says what really went: every record of the chat history with how many of them are the conversation (12-01: 「聊天记录 154 条」 of 1 038 read as most of it lost), and the groups it still sits in',
    order.join(' | ') === 'seats seat83-b -> seat83-b@远处的服务器 | away' && out.records === 4 && out.messages === 2 && out.groups?.join() === '内容组'
    && words.includes('聊天记录全部 4 条（其中对话 2 条，其余是操作记录）') && words.includes('它在群「内容组」里的位置还在')
    && M.recordsIn('') === 0 && /聊天记录 2 条/.test(M.moveSummary({ ...out, records: 2, groups: [] })) && !/群「/.test(M.moveSummary({ ...out, groups: [] }))
    && server.includes('      moveSeats,'), JSON.stringify({ order, out, words }));
  for (const id of ids) await B.deleteBot(id).catch(() => {});
  await fsp.rm(path.join(P.sessionsDir, 'seat83-b.jsonl'), { force: true }).catch(() => {});

  check('FIX83-4 设置 → 机器 on another machine\'s page: the row of the computer the page is open on says it is on and that it is the one in use, instead of that machine\'s view of it (a server cannot reach a computer at home, so it said 离线); and a machine whose public port has closed by itself no longer shows that address on its own row',
    machines.includes("front: !machineBridge.local, sub: '', current: machineBridge.local })];") && machines.includes("${m.front ? ' data-front=\"1\"' : ''}>")
    && rows.includes("if (row.dataset.front === '1' && sub) {") && rows.includes("' · 你正在用的这台电脑'")
    && rows.includes("if (m.self && m.doorShut) return '经中转（公网入口已自动关闭）';")
    && server.includes("...(state.relayLink?.shutsDoor?.() ? { doorShut: true } : {}), online: true, self: true };"), '');
}
