// 1.5.84: the search box also finds what was said.
// It found bots and groups by name, job and last message. A line from three weeks ago could only be found by
// scrolling up, chat by chat. Called from smoke.mjs as a stage.
import fsSync from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function fix1584Checks({ check, readText, base, keyDir }) {
  const S = await import('../src/chatsearch.mjs');
  const W = await import('../src/chatwindow.mjs');
  const B = await import('../src/bots.mjs');
  const { P } = await import('../src/store.mjs');
  const page = await readText('../public/app/main/02-avatars.js');
  const wiring = await readText('../public/app/main/12-wiring.js');
  const index = await readText('../public/index.html');
  const server = await readText('../src/server.mjs');

  check('SEARCH84-1 what is looked for: the words of a query, all of which must be in a line (in any case, in any order); one letter is too little to look for, two characters of Chinese are enough; a line is shown as it reads in the chat - one line around the first word found, cut with … on the side that goes on, without the marks of bold and code',
    S.termsOf('  基线  粉丝 ').join() === '基线,粉丝' && S.termsOf('Baseline X baseline').join() === 'baseline,x' && S.termsOf('a').length === 0 && S.termsOf('').length === 0 && S.termsOf('基线').length === 1
    && S.termsOf('a b c d e f g h').length === 6
    && S.snippetOf('记好了。基线粉丝 **1288**，关注 97，写在 `x/baseline.md`。', ['基线']) === '记好了。基线粉丝 1288，关注 97，写在 x/baseline.md。'
    && S.snippetOf(`${'前'.repeat(60)}基线${'后'.repeat(120)}`, ['基线']) === `…${'前'.repeat(24)}基线${'后'.repeat(70)}…`
    && S.snippetOf('a\n\n  b   c', ['zz']) === 'a b c', JSON.stringify([S.termsOf('  基线  粉丝 '), S.snippetOf(`${'前'.repeat(60)}基线${'后'.repeat(120)}`, ['基线']).length]));

  // --- one log ------------------------------------------------------------------------------------------
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'search84-'));
  const day = (i) => new Date(Date.UTC(2026, 10, 1, 8, 0, 0) + i * 3600e3).toISOString();
  const records = [
    { ts: day(0), kind: 'user', text: '记一下账号基线：粉丝 1288' },
    { ts: day(0), kind: 'tool', name: 'fs_write', args: { path: 'x/baseline.md', content: '基线 粉丝 1288' }, output: '基线 粉丝' },
    { ts: day(0), kind: 'assistant', text: '记好了，基线粉丝 1288。' },
    { ts: day(1), kind: 'assistant', text: '系统提示里的基线', system: true },
  ];
  for (let i = 2; i < 40; i += 1) { records.push({ ts: day(i), kind: 'user', text: `第 ${i} 天` }); records.push({ ts: day(i), kind: 'tool', name: 'fs_read', args: {} }); records.push({ ts: day(i), kind: 'status', status: 'done' }); }
  records.push({ ts: day(50), kind: 'user', text: '粉丝涨了，和基线比多了多少' });
  const file = path.join(dir, 'one.jsonl');
  await fsp.writeFile(file, `${records.map((r) => JSON.stringify(r)).join('\n')}\nnot json at all 基线 粉丝\n`);
  const hits = await S.searchLog(file, ['基线', '粉丝']);
  // Opening the chat `back` lines far shows the hit as its first line: the page asks for that many.
  const opens = hits.map((h) => W.chatWindow(records, h.back).find((r) => r.kind !== 'tool')?.text || '');
  const capped = await S.searchLog(file, ['第'], { perChat: 3 });
  check('SEARCH84-2 one chat: the lines the human and the bot said that hold every word, newest first; a step is not searched (its arguments and output hold file contents), nor a line the app put there itself, nor a broken line of the log; each hit says how many lines of the conversation it is from the end, counted the way the chat is cut, so opening that many lines begins with it; a chat gives at most a few hits and a log without the word is not gone through',
    hits.map((h) => h.snippet).join(' | ') === '粉丝涨了，和基线比多了多少 | 记好了，基线粉丝 1288。 | 记一下账号基线：粉丝 1288'
    && hits.map((h) => h.role).join() === 'user,assistant,user' && hits[0].back === 1
    && opens.join(' | ') === '粉丝涨了，和基线比多了多少 | 记好了，基线粉丝 1288。 | 记一下账号基线：粉丝 1288'
    && capped.length === 3 && capped[0].snippet === '第 39 天'
    && (await S.searchLog(file, ['没有这个词'])).length === 0 && (await S.searchLog(path.join(dir, 'none.jsonl'), ['基线'])).length === 0 && (await S.searchLog(file, [])).length === 0,
    JSON.stringify({ hits, opens, capped: capped.map((h) => h.snippet) }));

  // --- every chat of a machine --------------------------------------------------------------------------
  await fsp.writeFile(path.join(dir, 'g1.jsonl'), `${JSON.stringify({ id: 'm1', ts: day(60), kind: 'assistant', from: 'writer', text: '按基线之后涨粉丝最快的来排' })}\n`);
  await fsp.writeFile(path.join(dir, 'two.jsonl'), `${JSON.stringify({ ts: day(55), kind: 'user', text: '视频号的基线粉丝也记一下' })}\n`);
  const all = await S.searchChats({ q: '粉丝 基线', bots: [{ id: 'one', name: '账号管家' }, { id: 'two', name: '视频运营' }, { id: 'three', name: '没有记录的' }], groups: [{ id: 'g1', name: '内容组' }],
    sessionFile: (id) => path.join(dir, `${id}.jsonl`), groupFile: (id) => path.join(dir, `${id}.jsonl`) });
  const few = await S.searchChats({ q: '粉丝 基线', bots: [{ id: 'one', name: '账号管家' }, { id: 'two', name: '视频运营' }], sessionFile: (id) => path.join(dir, `${id}.jsonl`), groupFile: () => '', limit: 2 });
  const none = await S.searchChats({ q: 'x', bots: [{ id: 'one', name: 'a' }], sessionFile: (id) => path.join(dir, `${id}.jsonl`), groupFile: () => '' });
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  check('SEARCH84-3 a machine: every bot\'s chat and every group, the hits of all of them together with the newest on top, each with the chat it is in; past the limit the answer says there is more; too short a query finds nothing and reads no log',
    all.hits.map((h) => `${h.kind}:${h.name}`).join() === 'group:内容组,bot:视频运营,bot:账号管家,bot:账号管家,bot:账号管家' && all.more === false && all.hits[0].from === 'writer'
    && few.hits.length === 2 && few.more === true && none.hits.length === 0 && none.terms.length === 0,
    JSON.stringify({ all: all.hits.map((h) => [h.kind, h.name, h.ts]), few: few.hits.length, none }));

  // --- over the wire --------------------------------------------------------------------------------------
  const key = (() => { try { return fsSync.readFileSync(path.join(keyDir || process.env.ASSIST_DATA_DIR || '', 'local-key'), 'utf8').trim(); } catch { return ''; } })();
  const ask = async (p, headers = {}) => {
    const r = await fetch(base + p, { headers: { ...(key ? { 'x-lamplit-local': key } : {}), ...headers } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const id = 'search84-bot';
  await B.deleteBot(id).catch(() => {});
  await B.createBot({ id, name: '搜得到的助手' });
  await fsp.mkdir(P.sessionsDir, { recursive: true });
  await fsp.writeFile(path.join(P.sessionsDir, `${id}.jsonl`), `${JSON.stringify({ ts: day(3), kind: 'user', text: '暗号是 紫藤花开八四' })}\n`);
  const q = encodeURIComponent('紫藤花开八四');
  const here = await ask(`/api/search?q=${q}`);
  const everywhere = await ask(`/api/peers/search?q=${q}`);
  const short = await ask('/api/peers/search?q=a');
  await B.deleteBot(id).catch(() => {});
  await fsp.rm(path.join(P.sessionsDir, `${id}.jsonl`), { force: true }).catch(() => {});
  const gone = await ask(`/api/search?q=${q}`);
  check('SEARCH84-4 over the wire: a machine answers for its own chats, and asked for every machine it adds where each hit is (this one, or the other machine by name) and which machines could not be asked or cannot search yet (who may ask is the rule of every route: smoke-sec1553 asks each one without a key); a deleted bot\'s chat is not found any more',
    here.status === 200 && here.body.hits?.length === 1 && here.body.hits[0].id === id && here.body.hits[0].name === '搜得到的助手' && here.body.hits[0].back === 1
    && everywhere.status === 200 && everywhere.body.hits?.[0]?.machine === '' && Array.isArray(everywhere.body.missing) && Array.isArray(everywhere.body.old)
    && short.status === 200 && short.body.hits.length === 0 && gone.body.hits?.length === 0
    && server.includes("for (const h of asList(got, 'hits')) out.hits.push({ ...h, id: `${h.id}@${name}`, machine: name });")
    && server.includes('if (!termsOf(q).length || req.headers[VIA_HEADER]) return out;'),
    JSON.stringify({ here: [here.status, here.body.hits?.length], everywhere: [everywhere.status, everywhere.body.hits?.[0]?.machine], short: short.body.hits?.length, gone: gone.body.hits?.length }));

  check('SEARCH84-5 the page: the search box above the list is always there and says it also searches the chats (before: only from ten chats on, and not when one machine was shown); the words typed are looked for after a short pause and an answer to an older query is dropped; a click opens the chat far enough back for that line and brings it into view; a machine that is off or cannot search yet is named under the hits',
    index.includes('placeholder="找助手或群组，也搜聊天记录"') && index.includes('placeholder="搜助手、群组和聊天记录"')
    && wiring.includes("for (const id of ['home-search', 'roster-search']) $(id)?.addEventListener('input', searchSaid);")
    && page.includes('if (seq === saidSearch.seq) renderSaidHits(data || {});') && page.includes('}, 350);')
    && page.includes('chatLines.set(key, Math.min(CHAT_LINES_CAP, Math.max(chatLimit(key), h.back + 10)));')
    && page.includes("if (h.kind === 'group') await openGroup(h.id); else await selectBot(h.id);") && page.includes("row.scrollIntoView({ block: 'center' });")
    && page.includes('现在连不上，没有搜到它上面的。') && page.includes('的版本还不能搜聊天记录，更新后就可以。'), '');

  const cards = await readText('../public/app/main/07-skills-routines.js');
  check('SEARCH84-6 the card that shows what a bot on another machine answered draws its words as a chat does - code as code, a list as a list - the short form and the whole text behind 「看全文」 alike (12-01: the marks stood there as typed, next to bubbles where they are formatting)',
    cards.includes("const text = el('div', 'handoff-reply bubble md');") && cards.includes('text.innerHTML = mdToHtml(reply.length > 300 ? `${reply.slice(0, 300)}…` : reply);')
    && cards.includes("more.addEventListener('click', () => { text.innerHTML = mdToHtml(reply); more.remove(); });"), '');
}
