'use strict';
// Lamplit page, part 4b: the sidebar of redesign step 4 (1.5.59) - 「N 件等你」 / 「N 个在做」 filters, the line of a bot whose card waits, each machine in a few words, and the header's count for the chat on screen. Parts share one scope and load in order (scripts/check-page-parts.mjs).

/* --- which rows wait, which work ------------------------------------------ */
/** The chat a sidebar row stands for, as attention keys it: bot:<id> or group:<id> (remote ids carry @machine). */
function rowKey(row) {
  if (row?.dataset?.bot) return `bot:${row.dataset.bot}`;
  if (row?.dataset?.group) return `group:${row.dataset.group}`;
  return '';
}

/** Waits on you: a card to answer, a question, a login, the screen to take over. */
function chatWaits(item) {
  return Boolean(item?.needsYou || item?.asking);
}

/** At work and not waiting on you. */
function chatWorks(item) {
  return Boolean(item?.working) && !chatWaits(item);
}

function rosterFilterMatch(key, filter) {
  const item = attentionItem(key);
  if (filter === 'needs') return chatWaits(item);
  if (filter === 'working') return chatWorks(item);
  return true;
}

/**
 * On top of the list: 「N 件等你」 and 「N 个在做」. A tap shows only those rows,
 * another tap shows all again (in place of 「最近」, which listed the same chats twice).
 */
function renderRosterFilters(list) {
  const rows = [...list.querySelectorAll('.bot, .group')];
  const keys = [...new Set(rows.map(rowKey).filter(Boolean))];
  if (keys.length < 2) { state.rosterFilter = ''; return; }
  const needs = keys.filter((k) => rosterFilterMatch(k, 'needs')).length;
  const working = keys.filter((k) => rosterFilterMatch(k, 'working')).length;
  // Nothing left of what it showed (answered, finished): the whole list again.
  if ((state.rosterFilter === 'needs' && !needs) || (state.rosterFilter === 'working' && !working)) state.rosterFilter = '';
  const bar = el('div', 'roster-filters');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '只看一部分');
  for (const [kind, n] of [['needs', needs], ['working', working]]) {
    const on = state.rosterFilter === kind;
    const b = el('button', `roster-filter ${kind}${on ? ' on' : ''}${n ? '' : ' none'}`, kind === 'needs' ? `${n} 件等你` : `${n} 个在做`);
    // On, it is filled and ends in ✕: pressed at a glance, and how to show all again without a hover (1.5.59 beginner test).
    if (on) b.appendChild(el('span', 'rf-clear', '✕'));
    b.type = 'button';
    b.disabled = !n;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? '再点一下：显示全部' : kind === 'needs' ? '只看等你点头、等你回复的' : '只看正在做事的';
    b.addEventListener('click', () => {
      state.rosterFilter = state.rosterFilter === kind ? '' : kind;
      renderBots();
    });
    bar.appendChild(b);
  }
  const after = list.querySelector('.inbox-row');
  list.insertBefore(bar, after ? after.nextSibling : list.firstChild);
}

/* --- the line of a bot whose card waits: what the card asks ---------------- */
/** The open card of a bot (this machine's or, by bot:<id>@<machine>, another's), as the card's own headline. */
function waitingCardTitle(key) {
  const m = /^bot:(.+)$/.exec(String(key || ''));
  if (!m) return '';
  const far = remoteOf(m[1]);
  const a = far
    ? (state.inbox?.items || []).find((i) => i.machine === far.machine && i.botId === far.botId && i.status !== 'awaiting_human')
    : (state.approvals || []).find((x) => x.botId === m[1] && x.status !== 'awaiting_human');
  if (!a) return '';
  const data = { tool: a.toolName, args: safeParse(a.args), risk: a.risk, ...cardExtras(a), ...(a.batch ? { batch: a.batch } : {}) };
  const many = Array.isArray(a.batch?.commands) && a.batch.commands.length > 1 ? a.batch.commands : null;
  try {
    return cardTitle(data, thinkCardInfo(data) || describeTool(data.tool, data.args), many);
  } catch {
    return '';
  }
}

/* --- each machine in a few words (the machine menu) ------------------------- */
/** A machine's bots and what waits or works there, from the roster; null when it is not known. */
function machineTally(name) {
  const m = rosterChats().find((x) => x.machine === name);
  if (!m) return null;
  const items = [...m.groups, ...m.bots];
  return {
    online: m.online,
    // 1.5.107: a machine that is off has no number: what is remembered of it may be old, or nothing at all (「0 个助手」).
    bots: m.online ? m.bots.length : null,
    needs: m.online ? items.filter((i) => chatWaits(attentionItem(i.key))).length : 0,
    working: m.online ? items.filter((i) => chatWorks(attentionItem(i.key))).length : 0,
  };
}

/** 「家里一直开着的电脑…」 and 「13 个助手 · 2 件等你 · 1 个在做」 for one machine. */
function machineOverview(name) {
  const t = machineTally(name);
  const note = machineNotesUi?.notes?.[name]?.note || '';
  const counts = t ? [t.bots == null ? '' : `${t.bots} 个助手`, t.needs ? `${t.needs} 件等你` : '', t.working ? `${t.working} 个在做` : ''].filter(Boolean).join(' · ') : '';
  return { note: note ? shortNote(note, 26) : '', counts, online: t ? t.online : true };
}

/** The menu row's second line: what it is for, then its bots and what waits there. */
/** A machine in a few words: its note (not in the machine menu: 1.5.61, the user found it useless there) and its counts. */
function machineOverviewHtml(name, { note = true } = {}) {
  const o = machineOverview(name);
  const parts = [note ? o.note : '', o.counts].filter(Boolean);
  return parts.length ? `<small class="mm-meta">${escapeHtml(parts.join(' · '))}</small>` : '';
}

/**
 * 1.5.107: a row of the desktop app's machine menu - each machine's number comes from that machine itself.
 * The machine on screen counts from its own page. Any other is asked by this app directly (the desktop shell
 * reaches every machine: state.otherMachines), not read from what the machine on screen knows of it: seen from
 * a server, this computer had 0 bots on one page and an old number on another. A machine that did not answer
 * has no number.
 */
function machineMenuMeta(name, url, shown) {
  const seen = machineTally(shown ? rosterChats().find((x) => x.self)?.machine : name);
  const own = shown ? null : (state.otherMachines || []).find((x) => x.url === (url || 'local'));
  let bots = seen ? seen.bots : null;
  if (own) bots = own.reachable === false ? null : (Number.isFinite(own.bots) ? own.bots : bots);
  const words = [bots == null ? '' : `${bots} 个助手`, seen?.needs ? `${seen.needs} 件等你` : '', seen?.working ? `${seen.working} 个在做` : ''].filter(Boolean).join(' · ');
  return words ? `<small class="mm-meta">${escapeHtml(words)}</small>` : '';
}

/* --- the header's 「N 个操作等你确认」: the chat on screen only -------------- */
/** The open cards of the chat on screen: its bot's, or the group's members' (this machine's and, from the inbox, another's). */
function openChatApprovals() {
  // A routine's parked card counts too, as before: it waits for a 「现在跑一次」.
  const here = state.approvals || [];
  const away = state.inbox?.items || [];
  const idOf = (i) => `${i.botId}@${i.machine}`;
  if (isGroupMode()) {
    const group = groupById(state.groupId);
    const ids = new Set(groupMembers(group).map((b) => b.id));
    return { local: here.filter((a) => ids.has(a.botId)), remote: away.filter((i) => ids.has(idOf(i))) };
  }
  const id = state.botId || '';
  if (isRemoteId(id)) return { local: [], remote: away.filter((i) => idOf(i) === id) };
  return { local: here.filter((a) => a.botId === id), remote: [] };
}

/* ---------------------------------------------------------------------
   who is at work in the group on screen (1.5.69, one place for it since 1.5.70)
   A member does a hand-off in its own chat: the group showed nothing until the result came. A strip above
   the box names every member at work, with its avatar and the step it is on; a tap opens its chat.
   1.5.70 (11-25): it is the only place that says who works - the line 「正在转交给同事…」 under the messages
   said the same thing a second time, so in a group that line goes into the strip. It is drawn at once from
   what was known the last time the group was open (leaving and coming back showed nothing for seconds),
   asked every 3 s, and the members' cards that wait for the human are drawn in the group itself.
   --------------------------------------------------------------------- */
function drawGroupWorking() {
  const box = $('group-working');
  if (!box) return;
  const gid = state.groupId;
  if (!gid) { box.hidden = true; return; }
  const list = [...((state.groupWorkingSeen || {})[gid] || [])];
  // The turn this page follows (the group's own stream): known before the next ask.
  const live = state.groupLive?.gid === gid ? state.groupLive : null;
  if (live?.botId) {
    const row = list.find((w) => w.botId === live.botId || `${w.botId}`.split('@')[0] === `${live.botId}`.split('@')[0]);
    if (row) { if (!row.tool) row.label = live.label; } else list.push({ botId: live.botId, label: live.label });
  }
  box.hidden = !list.length;
  box.replaceChildren(...list.map((w) => {
    const member = groupFace(w.botId, w.name) || { id: w.botId, name: w.name };
    const chip = el('button', 'group-working-chip');
    chip.type = 'button';
    chip.title = '打开它的对话';
    // 1.5.86: a member whose machine went off was still 「正在想」 until the coordinator noticed.
    const doing = ownerMachineOff(w.botId) ? '它那台机器离线了，等它回来' : w.tool ? `正在${toolNameLabel(w.tool)}` : (w.label || '正在想');
    chip.append(avatarNode(member, 22), el('b', '', member.name || w.name || ''), el('span', '', w.steps ? `${doing} · 第 ${w.steps} 步` : doing));
    chip.addEventListener('click', () => openBotDm(member.id));
    return chip;
  }));
}

/** In a group the line 「正在…」 lives in the strip: who (the bot at work) and what. */
function groupTyping(botId, label) {
  state.groupLive = label ? { gid: state.groupId, botId, label: String(label).replace(/…$/, '') } : null;
  drawGroupWorking();
}

/** The cards of this group's members that wait for the human, in the group (not only in each member's own chat). */
async function drawGroupCards(gid) {
  const ids = new Set((groupById(gid)?.members || []).map((m) => String(m?.id || m).split('@')[0]));
  const far = remoteOf(gid);
  if (far) {
    for (const item of state.inbox?.items || []) {
      if (item.machine !== far.machine || !ids.has(item.botId) || !item.toolName) continue;
      if (messagesEl.querySelector(`[data-approval="${CSS.escape(item.id)}"]`)) continue;
      appendApprovalCard(inboxCardData(item), groupFace(item.botId, item.botName));
    }
    return;
  }
  let list;
  try { list = await api('/api/approvals?status=pending'); } catch { return; }
  if (state.groupId !== gid) return;
  state.approvals = list;
  for (const approval of list) {
    if (!ids.has(approval.botId) || messagesEl.querySelector(`[data-approval="${CSS.escape(approval.id)}"]`)) continue;
    appendApprovalCard(approvalCardData(approval), groupFace(approval.botId));
  }
}

function watchGroupWorking() {
  clearInterval(state.groupWorkingTimer);
  drawGroupWorking(); // what was known when this group was last open, until the answer comes
  const tick = async () => {
    const gid = state.groupId;
    if (!isGroupMode() || !gid) { clearInterval(state.groupWorkingTimer); state.groupLive = null; state.groupWorkingIds = ''; drawGroupWorking(); return; }
    if (document.visibilityState !== 'visible') return;
    let list = null;
    try { list = (await api(isRemoteId(gid) ? remoteGroupApi(gid, '/working') : `/api/groups/${encodeURIComponent(gid)}/working`)).working || []; } catch { /* keep what is shown */ }
    if (state.groupId !== gid) return;
    if (list) {
      const ids = list.map((w) => w.botId).sort().join();
      // Someone finished since the last look: what they said is in the group now.
      if (state.groupWorkingIds && state.groupWorkingIds !== ids && !state.liveTurn?.bubble) loadGroupMessages().catch?.(() => {});
      state.groupWorkingIds = ids;
      state.groupWorkingSeen = { ...(state.groupWorkingSeen || {}), [gid]: list };
      drawGroupWorking();
      drawBoardDoing(); // 1.5.95
      // While someone works, a card of theirs may be waiting on another machine: ask for it now, not at the next round.
      if (list.length && isRemoteId(gid)) await refreshInbox({ notify: false }).catch?.(() => {});
    }
    if (state.groupId === gid) drawGroupCards(gid).catch?.(() => {});
  };
  state.groupWorkingTimer = setInterval(tick, 3000);
  tick();
}

/* --- what waits, in the tab's title (1.5.94) -------------------------------- */
/** 「(2) Lamplit …」: how many chats wait on you, where a tab in the background shows it. */
function titleWithCount(title, n) {
  const base = String(title || '').replace(/^\(\d+\+?\) /, '');
  return n > 0 ? `(${n > 99 ? '99+' : n}) ${base}` : base;
}

function countWaiting(list) {
  const keys = [...new Set([...list.querySelectorAll('.bot, .group')].map(rowKey).filter(Boolean))];
  return keys.filter((k) => rosterFilterMatch(k, 'needs')).length;
}

/* --- a draft per chat (1.5.94) ---------------------------------------------- */
// What is being written stays with the chat it was written for: another chat has its own box, a reload keeps it,
// and sending clears it. (Before, the words followed the reader into whichever chat was opened next.)
const DRAFTS_KEY = 'lamplit.drafts';
const DRAFT_MAX = 4000;
const DRAFTS_KEEP = 40;
let draftChat = null;

function draftsRead() {
  try { const d = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}'); return d && typeof d === 'object' ? d : {}; } catch { return {}; }
}

/** The drafts after `text` is kept for `key`: empty drops it, the oldest go beyond DRAFTS_KEEP. */
function draftsWith(drafts, key, text, now) {
  const next = { ...drafts };
  if (!key) return next;
  const t = String(text || '').slice(0, DRAFT_MAX);
  if (t.trim()) next[key] = { text: t, at: now }; else delete next[key];
  const keys = Object.keys(next).sort((a, b) => (next[b].at || 0) - (next[a].at || 0));
  for (const k of keys.slice(DRAFTS_KEEP)) delete next[k];
  return next;
}

function draftKeep(key = currentChatKey(), text = $('composer')?.value) {
  if (!key) return;
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(draftsWith(draftsRead(), key, text, Date.now()))); } catch { /* no storage: the box still works */ }
}

function draftForget() { draftKeep(currentChatKey(), ''); }

/** Another chat came on screen: the box's words stay with the chat they were for, and this chat's own come back. */
function draftsSync() {
  const key = currentChatKey();
  const box = $('composer');
  if (!box || key === draftChat) return;
  const first = draftChat === null;
  if (draftChat) draftKeep(draftChat, box.value);
  draftChat = key;
  if (!key || (first && box.value)) return; // words already in the box when the page starts are left alone
  box.value = draftsRead()[key]?.text || '';
  if (typeof autoGrow === 'function') autoGrow(box);
}

/** The list was drawn: the title's count and the box follow it. */
function rosterDrawn(list) {
  document.title = titleWithCount(document.title, countWaiting(list));
  draftsSync();
}

document.addEventListener('input', (event) => { if (event.target?.id === 'composer') draftKeep(); });

/* --- how a hand-off stands (1.5.95) ------------------------------------------ */
// A hand-off's line always ends in a state: 在做 / 做完了 / 没做成 / 等你, and 已交接 when nothing more is known.
// (Before: only 在做 and 做完了, and nothing at all when it was neither - a failed one looked like one never begun.)
const HANDOFF_WORDS = { done: '做完了', doing: '在做', failed: '没做成', waiting: '等你', handed: '已交接' };
function handoffWord(s) {
  return HANDOFF_WORDS[s] || '';
}
const plainBotId = (id) => String(id || '').split('@')[0];

/**
 * base: what the messages after it say ('done' | 'doing' | ''). The board's row of the one who took it is the real
 * result when there is one; the newest hand-off also takes what the chat itself waits on or failed at.
 */
function handoffStanding(base, { last = false, task = null, att = null } = {}) {
  const row = { failed: 'failed', waiting_human: 'waiting', doing: 'doing', done: 'done' }[task?.status];
  if (row) return row;
  if (last && !att?.working) {
    if (att?.failed) return 'failed';
    if (att?.needsYou || att?.asking) return 'waiting';
  }
  return base || 'handed';
}

/** The board's row for the n-th hand-off to `owner` since that board was put up. */
function boardTaskFor(plan, owner, nth) {
  const mine = (plan?.tasks || []).filter((t) => plainBotId(t.owner) === plainBotId(owner));
  return mine.length === 1 ? mine[0] : mine[nth] || null;
}

const handoffAsked = new Set(); // boards not read yet when the chips were drawn: drawn once more when they are
function groupHandoffStandings(items) {
  const att = state.attention?.items?.[`group:${state.groupId}`] || null;
  const real = items.filter((m) => m.kind === 'handoff' && m.handoffState !== undefined);
  let plan = null;
  let nth = new Map();
  for (const item of items) {
    if (item.kind === 'plan' && item.planId) {
      plan = state.plans.get(item.planId) || null;
      nth = new Map();
      if (!plan && !handoffAsked.has(item.planId)) {
        handoffAsked.add(item.planId);
        const gid = state.groupId;
        setTimeout(() => { if (state.groupId === gid && isGroupMode() && state.plans.get(item.planId) && !state.liveTurn?.bubble) renderGroupMessages(); }, 2000);
      }
      continue;
    }
    if (item.kind !== 'handoff' || item.handoffState === undefined) continue;
    const n = nth.get(plainBotId(item.to)) || 0;
    nth.set(plainBotId(item.to), n + 1);
    item.handoffState = handoffStanding(item.handoffState, { last: item === real[real.length - 1], task: boardTaskFor(plan, item.to, n), att });
  }
}

function chatHandoffStandings(items) {
  const att = state.attention?.items?.[currentChatKey()] || null;
  const real = items.filter((m) => m.role === 'user' && m.fromBot);
  for (const item of real) item.handoffState = handoffStanding(item.handoffState, { last: item === real[real.length - 1], att });
}

/* --- a board row at work: what it is at and for how long (1.5.95) ------------- */
const STEP_LATE_S = 600; // one step for ten minutes: said on the row, in amber
/** 「正在运行命令 · 第 12 步 · 已 4 分钟」; a step that has taken ten minutes says so instead of the total. */
function boardDoingWords(w) {
  if (!w) return { text: '', late: false };
  const doing = w.tool ? `正在${toolNameLabel(w.tool)}` : '正在想';
  const mins = (s) => Math.floor((Number(s) || 0) / 60);
  const late = (Number(w.stepSince) || 0) >= STEP_LATE_S;
  const parts = [doing];
  if (w.steps) parts.push(`第 ${w.steps} 步`);
  if (late) parts.push(`这一步已经 ${mins(w.stepSince)} 分钟了，可能卡住了`);
  else if (mins(w.since) >= 1) parts.push(`已 ${mins(w.since)} 分钟`);
  return { text: parts.join(' · '), late };
}

function boardDoing(row) {
  const list = (state.groupWorkingSeen || {})[state.groupId] || [];
  const w = list.find((x) => plainBotId(x.botId) === plainBotId(row.dataset.owner));
  const said = boardDoingWords(w);
  let line = row.querySelector('.plan-doing');
  if (!said.text) { line?.remove(); return; }
  if (!line) { line = el('small', 'plan-doing'); row.querySelector('.plan-task-text')?.appendChild(line); }
  line.textContent = said.text;
  line.classList.toggle('late', said.late);
  line.title = said.late ? '可以点开它的对话看看，或者在群里说「上一步停」' : '';
}

function drawBoardDoing() {
  for (const row of document.querySelectorAll('.plan-card .plan-task[data-owner]')) boardDoing(row);
}
