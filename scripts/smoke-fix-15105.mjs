// 1.5.105, from three machines' records of 12-04.
// A draft card waited an hour on one machine. Every machine read the others' waiting cards too, so each machine's main
// assistant said it: the same card, two or three lines in two or three chats. The human asked for one: the machine the
// card waits on says it, the others do not (they still show the card itself, and that machine as having something new).
// Called from smoke.mjs as a stage.

export async function fix15105Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1200);
  const S = await import('../src/server.mjs');
  const server = (await readText('../src/server.mjs')).replace(/\r\n/g, '\n');
  const now = Date.parse('2026-12-04T12:00:00Z');
  const ago = (min) => new Date(now - min * 60 * 1000).toISOString();

  /** A hub with its own waiting cards, and one other machine with cards of its own. */
  const hub = ({ here = [], there = [], settings = {} } = {}) => {
    const said = new Set();
    const pushed = [];
    const asked = [];
    const s = { events: { card_waiting: true, ...(settings.events || {}) }, cardWaitMinutes: settings.cardWaitMinutes || 60 };
    return {
      pushed,
      asked,
      state: {
        initiative: {
          settings: () => s,
          cardSaid: (id) => said.has(id),
          markCardSaid: async (id) => { said.add(id); },
          push: (item) => { if (pushed.some((p) => p.key === item.key)) return false; pushed.push(item); return true; },
        },
        approvals: { list: ({ status } = {}) => (status === 'pending' ? here : []) },
        peers: {
          list: () => [{ name: 'far-box' }],
          find: (name) => ({ name }),
          json: async (_peer, method, p) => { asked.push(`${method} ${p}`); return String(p).startsWith('/api/approvals') ? there : []; },
        },
      },
    };
  };
  const card = (id, min, extra = {}) => ({ id, botId: 'nobody-105', toolName: 'shell', args: '{}', status: 'pending', createdAt: ago(min), ...extra });

  // --- 1. this machine's own card ------------------------------------------------------------------------------
  {
    const h = hub({ here: [card('ap_old', 95), card('ap_new', 12)] });
    const first = await S.sayCardsWaitingLong(h.state, now);
    const again = await S.sayCardsWaitingLong(h.state, now + 6 * 60 * 1000);
    check('CARD105-1 a card that has waited longer than the human set, on this machine, is said once by this machine - who waits, how long, for what -, one that came up minutes ago is not, and the next look does not say it a second time',
      first === 1 && again === 0 && h.pushed.length === 1 && h.pushed[0].kind === 'card_waiting' && h.pushed[0].key === 'card:ap_old'
        && /^「助手」有一张卡等了1 个多小时：运行一条命令$/.test(h.pushed[0].text),
      J({ first, again, pushed: h.pushed }));
  }

  // --- 2. a card that waits on another machine -----------------------------------------------------------------
  {
    const h = hub({ here: [], there: [card('ap_far', 180, { botId: 'far-bot' })] });
    const n = await S.sayCardsWaitingLong(h.state, now);
    const both = hub({ here: [card('ap_mine', 70)], there: [card('ap_far', 180, { botId: 'far-bot' })] });
    const m = await S.sayCardsWaitingLong(both.state, now);
    check('CARD105-2 a card that waits on another machine is said by that machine, not by this one: three machines said the same card three times - here nothing is said of it and the other machine is not even asked, while this machine\'s own card beside it is said as before',
      n === 0 && h.pushed.length === 0 && h.asked.length === 0
        && m === 1 && both.pushed.length === 1 && both.pushed[0].key === 'card:ap_mine' && both.asked.length === 0 && !both.pushed.some((p) => /far-box/.test(p.text)),
      J({ n, pushed: h.pushed, asked: h.asked, m, both: both.pushed, bothAsked: both.asked }));
  }

  // --- 3. the human's settings, and what is as it was ----------------------------------------------------------
  {
    const off = hub({ here: [card('ap_old', 500)], settings: { events: { card_waiting: false } } });
    const none = await S.sayCardsWaitingLong(off.state, now);
    const short = hub({ here: [card('ap_ten', 12), card('ap_three', 3)], settings: { cardWaitMinutes: 10 } });
    const one = await S.sayCardsWaitingLong(short.state, now);
    const at = server.indexOf('async function initiativeEvents(state) {');
    const body = server.slice(at, server.indexOf('\n}\n', at));
    const waitAt = server.indexOf('async function collectWaiting(state) {');
    const waiting = server.slice(waitAt, server.indexOf('\n}\n', waitAt));
    check('CARD105-3 the human\'s own settings for it stand - switched off nothing is said, 「a long time」 is the minutes they set -, the once-a-minute look says only this machine\'s cards, and the daily note is as it was (it still counts what waits on every machine: not changed here)',
      none === 0 && off.pushed.length === 0
        && one === 1 && short.pushed.length === 1 && short.pushed[0].key === 'card:ap_ten' && /等了10 多分钟/.test(short.pushed[0].text)
        && body.includes('await sayCardsWaitingLong(state, now);') && !body.includes('collectInbox(')
        && waiting.includes('await collectInbox(state)') && waiting.includes('cards.push({ machine: c.machine,'),
      J({ none, one, short: short.pushed, eventsReadInbox: body.includes('collectInbox('), noteReadsInbox: waiting.includes('await collectInbox(state)') }));
  }
}
