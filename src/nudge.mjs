// 「有什么在等你」 (1.5.45 第四步「替你想」): once a day the main assistant says,
// in a few lines, what is waiting for the human - cards to answer (on every
// machine), work done but not looked at, messages waiting for a machine that is
// off. Nothing waiting: nothing said. No model call: it is put together from
// what the hub already knows. On by default at 09:00 (the human's pick,
// 2026-11-20); Settings → 通用 turns it off or moves it.
//
//   buildNudge({cards, unread, failed, notices, queued}) -> text | ''
//   sortResults({own, bots, primary, roster}) -> {unread, failed}   (1.5.111)
//   moneyNotices(own, roster) -> [text]                             (1.5.111)
//   nudgeDue({now, settings, lastDay}) -> boolean
//   dayKey(ms) -> 'YYYY-MM-DD' (local time)

export const DEFAULT_NUDGE = { enabled: true, time: '09:00' };
const SHOW = 3; // items named per kind; the rest are counted

export const dayKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function validTime(t) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(t || ''));
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

/** It is past the time today and today's note has not been said (a computer that was off says it when back). */
export function nudgeDue({ now = Date.now(), settings = DEFAULT_NUDGE, lastDay = '' } = {}) {
  if (!settings?.enabled) return false;
  const time = validTime(settings.time) || DEFAULT_NUDGE.time;
  const [h, m] = time.split(':').map(Number);
  const d = new Date(now);
  if (d.getHours() * 60 + d.getMinutes() < h * 60 + m) return false;
  return lastDay !== dayKey(now);
}

/**
 * What a chat's mark means for the note (1.5.111): 'failed' - its last turn got stuck and nobody has looked at it -,
 * 'done', or '' (not for the note: at work, waiting for the human, already looked at, or only a new group's
 * round of introductions - 1.5.62).
 */
export function noteKind(item) {
  if (!item?.unread || item.working || item.needsYou || item.intro) return '';
  return item.failed ? 'failed' : 'done';
}

/**
 * The chats with a result nobody has looked at, in two heaps (1.5.111). On 12-05 an account ran dry at night; every
 * bot stopped on it, and the note of the morning called each of them 「做完了还没看」.
 * own: this machine's attention items; bots: its bots [{id, name}]; primary: its main bot (the note is said there);
 * roster: the other machines' rows [{machine, bots, attention}].
 */
export function sortResults({ own = {}, bots = [], primary = '', roster = [] } = {}) {
  const unread = [];
  const failed = [];
  const put = (item, row) => {
    const kind = noteKind(item);
    if (kind === 'failed') failed.push({ ...row, status: String(item.failed.status || 'failed'), ...(item.failed.code ? { code: String(item.failed.code) } : {}) });
    else if (kind === 'done') unread.push(row);
  };
  const byId = new Map(bots.map((b) => [b.id, b]));
  for (const [key, item] of Object.entries(own || {})) {
    const m = /^bot:(.+)$/.exec(key);
    if (m && m[1] !== primary && byId.has(m[1])) put(item, { name: byId.get(m[1]).name });
  }
  for (const r of roster || []) {
    for (const [key, item] of Object.entries(r.attention || {})) {
      const m = /^bot:(.+)@/.exec(key);
      const b = m && (r.bots || []).find((x) => x.id === m[1]);
      if (b && !b.primary) put(item, { machine: r.machine, name: b.name });
    }
  }
  return { unread, failed };
}

const MONEY = /余额|账户/;
/**
 * What the machines say about an account that is empty or nearly (1.5.111): this machine's own lines first, then the
 * other machines' (a full disk or low memory of theirs is not for this note). Every machine reads the same account
 * and says it in its own words, so one service is said once: lines that begin alike (8 characters) are one.
 */
export function moneyNotices(own = [], roster = []) {
  const out = [];
  const far = (roster || []).flatMap((r) => (r?.online === false ? [] : r?.notices || [])).filter((t) => MONEY.test(String(t)));
  for (const t of [...(own || []), ...far]) {
    const s = String(t || '').replace(/\s+/g, ' ').trim();
    if (s && !out.some((o) => o.slice(0, 8) === s.slice(0, 8))) out.push(s.slice(0, 300));
  }
  return out.slice(0, 3);
}

const FAIL_WORDS = { NO_BALANCE: '模型账户余额不足', KEY_INVALID: '模型密钥无效', RATE_LIMIT: '被模型服务商限速', MODEL_NOT_FOUND: '服务商没有这个模型', TOO_LONG: '要发给模型的内容太长', PROVIDER_DOWN: '模型服务商出错', UNREACHABLE: '连不上模型服务商', MODEL_ERROR: '模型出错' };
const STATUS_WORDS = { timeout: '到了时间上限', budget: '到了当天的花费上限', stalled: '没有进展，停下了', max_steps: '到了步数上限' };
/** Why a turn got stuck, in a few words: what the model service said, else how the turn ended. */
export const failWords = (f) => FAIL_WORDS[f?.code] || STATUS_WORDS[f?.status] || '出错了';

const where = (i) => (i.machine ? `${i.machine} · ` : '');
const some = (list, fmt) => {
  const named = list.slice(0, SHOW).map(fmt).join('；');
  return list.length > SHOW ? `${named} 等 ${list.length} 个` : named;
};

/**
 * cards:   [{machine?, botName, what}]      approvals waiting (this machine's and the others')
 * unread:  [{machine?, name, what?}]        chats with a result not looked at yet
 * failed:  [{machine?, name, status, code?}] chats whose last turn got stuck, not looked at yet (1.5.111)
 * notices: [text]                           an account that is empty or nearly (1.5.111)
 * queued:  [{machine, count}]               messages waiting for a machine that is off
 */
export function buildNudge({ cards = [], unread = [], failed = [], notices = [], queued = [], now = Date.now(), hour = null } = {}) {
  const waitingMsgs = queued.reduce((n, q) => n + (Number(q.count) || 0), 0);
  const total = cards.length + unread.length + failed.length + waitingMsgs;
  if (!total && !notices.length) return '';
  // 1.5.112: the hour on the human's clock when the caller knows it (a server abroad said 「早上好」 at five in the afternoon)
  const h = Number.isInteger(hour) ? hour : new Date(now).getHours();
  const hello = h < 11 ? '早上好' : h < 18 ? '你好' : '晚上好';
  // The same words as the sidebar (1.5.59 beginner test): 「等你」 is a card to answer; finished work is said apart.
  const head = [cards.length ? `${cards.length} 件等你点头` : '', failed.length ? `${failed.length} 件没做成` : '', unread.length ? `${unread.length} 件做完了你还没看` : '', waitingMsgs ? `${waitingMsgs} 条消息在排队` : ''].filter(Boolean).join('，');
  const lines = [`${hello}，${head || '有件事要你知道'}：`];
  // 1.5.111: an empty account comes first - it is why the rest stands still.
  for (const n of notices) lines.push(`- ${n}`);
  // 1.5.86: each line names who, not the count again (「1 件做完了你还没看：」 stood twice, one under the other).
  if (cards.length) lines.push(`- 等你点头：${some(cards, (c) => `${where(c)}${c.botName || '助手'}：${String(c.what || '一个操作').slice(0, 30)}`)}`);
  // 1.5.111: what got stuck is said as that, with the reason (once when it is the same for all of them).
  if (failed.length) {
    const whys = [...new Set(failed.map(failWords))];
    const same = whys.length === 1;
    lines.push(`- 没做成：${some(failed, (f) => `${where(f)}${f.name}${same ? '' : `（${failWords(f)}）`}`)}${same ? `（${whys[0]}）` : ''}`);
    if (failed.some((f) => f.code === 'NO_BALANCE')) lines.push('  充值后，停在半路的事要在那个助手的对话里说一声「继续」才会接着做；错过的定时任务等下一次。');
  }
  if (unread.length) lines.push(`- 做完了还没看：${some(unread, (u) => `${where(u)}${u.name}${u.what ? `「${String(u.what).slice(0, 30)}」` : ''}`)}`);
  for (const q of queued.filter((x) => x.count > 0).slice(0, SHOW)) lines.push(`- 在排队：${q.count} 条，等「${q.machine}」开机`);
  lines.push(`${total ? '在左边点对应的助手就能看。' : ''}不想每天收到，可以在「设置 → 主动」里关掉或改时间。`);
  return lines.join('\n');
}
