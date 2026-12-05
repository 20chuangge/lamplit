// 1.5.112, from the records of 12-05.
// A bot had to set a time on a phone: a picker of three wheels. Everything on the wheels stood in the list a look
// gives - the bot asked the vision model six times what they showed instead, twice the model spent all its room on
// thinking and said nothing (also with the larger room of the second ask), four minutes went to waiting for the
// human's answer to a card, and the turn ran into its thirty minutes with the time not set.
// Here: a look names the wheels and the row each stands on, a swipe turns one by rows and counts how far it really
// went (a stand-in phone whose wheels coast and stop at their ends), a look cut before a word is asked again with
// far more room and told to answer straight, and the minutes a card waits are not the turn's.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const J = (v) => JSON.stringify(v);

export async function fix15112Checks({ check }) {
  const P = await import('../src/phone.mjs');
  const V = await import('../src/vision.mjs');
  const A = await import('../src/agent.mjs');
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: err?.code || String(err?.message || err).slice(0, 200) }; } };

  // --- a stand-in phone: a picker of three wheels, as an app draws one -------------------------------------------
  const STEP = 120;
  const MID = 1950;
  const WHEELS = [
    { id: 'wheel0', x: 212, items: ['12月5日 周六', '12月6日 周日', '12月7日 周一', '12月8日 周二'] },
    { id: 'wheel1', x: 540, items: Array.from({ length: 24 }, (_, k) => String(k).padStart(2, '0')) },
    { id: 'wheel2', x: 868, items: Array.from({ length: 60 }, (_, k) => String(k).padStart(2, '0')) },
  ];
  const makePhone = ({ coast = 0, picker = true, names = WHEELS.map((w) => w.id), frame = false, uneven = false } = {}) => {
    const pos = [0, 19, 40];
    const swipes = [];
    const tag = (a) => `<node index="0" text="${a.text || ''}" resource-id="${a.id ? `com.example.app:id/${a.id}` : ''}" class="${a.cls || 'android.view.View'}" package="com.example.app" content-desc="${a.desc || ''}" clickable="${a.click ? 'true' : 'false'}" enabled="true" focused="false" scrollable="${a.scroll ? 'true' : 'false'}" password="false" bounds="${a.bounds}" />`;
    const ui = () => {
      let xml = '<hierarchy>' + tag({ bounds: '[0,0][1080,2400]', click: true, id: 'mask' });
      xml += tag({ text: '选择发布时间', bounds: '[300,1500][780,1574]' });
      xml += tag({ text: '确定', id: 'close', bounds: '[900,1500][1074,1574]', click: true });
      // an everyday list of the page: rows at equal steps, but no wheel
      xml += tag({ id: 'feed', cls: 'androidx.recyclerview.widget.RecyclerView', scroll: true, bounds: '[0,200][1080,1400]' });
      for (let k = 0; k < 4; k += 1) xml += tag({ text: `笔记 ${k + 1}`, bounds: `[0,${300 + k * 200}][1080,${400 + k * 200}]` });
      // a list the app calls a picker whose rows are of every height: a chooser of places, not a wheel
      if (uneven) {
        xml += tag({ id: 'place_picker', scroll: true, bounds: '[0,1000][1080,1400]' });
        [1020, 1090, 1240].forEach((y, k) => { xml += tag({ text: `地点 ${k + 1}`, bounds: `[0,${y}][1080,${y + 40}]` }); });
      }
      if (picker) {
        if (frame) xml += tag({ id: 'time_picker', scroll: true, bounds: '[0,1590][1080,2310]' });
        WHEELS.forEach((w, n) => {
          xml += tag({ id: names[n], scroll: true, bounds: `[${w.x - 160},1590][${w.x + 160},2310]` });
          for (let k = Math.max(0, pos[n] - 3); k <= Math.min(w.items.length - 1, pos[n] + 2); k += 1) {
            const y = MID + (k - pos[n]) * STEP;
            xml += tag({ desc: w.items[k], click: true, bounds: `[${w.x - 160},${y - 60}][${w.x + 160},${y + 60}]` });
            xml += tag({ text: w.items[k], bounds: `[${w.x - 40},${y - 29}][${w.x + 40},${y + 31}]` });
          }
        });
      }
      return xml + '</hierarchy>';
    };
    const exec = async (_file, args) => {
      const cmd = args.join(' ');
      if (cmd === 'devices -l') return { stdout: 'List of devices attached\nTESTPHONE1   device product:x model:Test_1 device:y transport_id:1\n' };
      if (cmd.includes('dumpsys window')) return { stdout: '  mCurrentFocus=Window{1 u0 com.example.app/com.example.app.Main}\n isKeyguardShowing=false\n' };
      if (cmd.includes('wm size')) return { stdout: 'Physical size: 1080x2400\n' };
      if (cmd.includes('uiautomator dump')) return { stdout: ui() };
      if (cmd.includes('screencap')) return { stdout: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) };
      const m = / input swipe (-?\d+) (-?\d+) (-?\d+) (-?\d+) (\d+)/.exec(cmd);
      if (m) {
        const [x1, y1, , y2, ms] = m.slice(1).map(Number);
        swipes.push({ x: x1, rows: (y1 - y2) / STEP, ms });
        const n = WHEELS.findIndex((w) => Math.abs(w.x - x1) <= 160);
        if (n >= 0 && picker && y1 >= 1590 && y1 <= 2310 && y2 >= 1590 && y2 <= 2310) {
          const by = Math.round((y1 - y2) / STEP);
          // a wheel coasts when the finger was fast: under `coast` ms a row, it goes one row further
          const further = coast && by && ms / Math.abs(by) < coast ? Math.sign(by) : 0;
          pos[n] = Math.max(0, Math.min(WHEELS[n].items.length - 1, pos[n] + by + further));
        }
      }
      return { stdout: '' };
    };
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'lamplit-wheel-'));
    return { phone: P.createPhone({ adb: () => 'adb', exec, workspaceDir: ws, wheelSettleMs: 0 }), pos, swipes };
  };

  // --- 1. a look names the wheels --------------------------------------------------------------------------------
  {
    const { phone } = makePhone();
    const look = await tried(() => phone.look({}));
    const w = look.wheels || [];
    check('WHEEL112-1 a look says which lists are wheels of a picker, the row each stands on (the one at the middle of the list) and the rows in view - the list had them all along; an everyday list with rows at equal steps is no wheel, and the note says how a wheel is turned',
      w.length === 3 && w[0].chosen === '12月5日 周六' && w[1].chosen === '19' && w[2].chosen === '40'
        && J(w[1].rows) === '["16","17","18","19","20","21"]' && J(w[0].rows) === '["12月5日 周六","12月6日 周日","12月7日 周一"]'
        && look.elements?.[w[1].list]?.id === 'wheel1' && look.elements?.[w[1].list]?.kind === 'list'
        && !w.some((x) => look.elements?.[x.list]?.id === 'feed')
        && /swipe \{on: its list, rows: n\}/.test(look.note || '') && /no image_view for this/.test(look.note || ''),
      J({ w, note: look.note, threw: look.threw }));

    const plain = await tried(() => makePhone({ picker: false }).phone.look({}));
    check('WHEEL112-2 a screen with no wheel says nothing of wheels: no wheels in the answer, the note as it was',
      plain.wheels === undefined && plain.note === 'Tap with target (the words), index (i) or x/y (at). To see pictures or what the list misses, look at the screenshot with image_view.',
      J({ wheels: plain.wheels, note: plain.note, threw: plain.threw }));

    const unnamed = await tried(() => makePhone({ names: ['a', 'b', 'c'] }).phone.look({}));
    const framed = await tried(() => makePhone({ frame: true }).phone.look({}));
    const places = await tried(() => makePhone({ uneven: true }).phone.look({}));
    check('WHEEL112-3 a wheel is a list the app names one (wheel / picker): lists with other names are left alone, a frame named picker around three wheels is not a fourth wheel, nor is a list named picker whose rows stand at uneven steps',
      unnamed.wheels === undefined && framed.wheels?.length === 3 && framed.wheels.every((x) => /^wheel\d$/.test(framed.elements?.[x.list]?.id || ''))
        && places.wheels?.length === 3 && places.elements?.some((x) => x.id === 'place_picker') && !places.wheels.some((x) => places.elements[x.list]?.id === 'place_picker'),
      J({ unnamed: unnamed.wheels, framed: framed.wheels?.map((x) => framed.elements?.[x.list]?.id), places: places.wheels?.map((x) => places.elements?.[x.list]?.id), threw: unnamed.threw || framed.threw || places.threw }));
  }

  // --- 2. a swipe turns a wheel by rows and counts how far it went ------------------------------------------------
  {
    const a = makePhone();
    const look = await a.phone.look({});
    const hours = look.wheels[1].list;
    const on = await tried(() => a.phone.swipe({ on: hours, rows: 1 }));
    check('WHEEL112-4 swipe with on (the list of a wheel) and rows turns that wheel: one row on from 19 stands on 20, the answer names the row before and the row now, and the stroke stays inside the wheel and is slow',
      on.done === true && on.moved === 1 && on.asked === 1 && on.from === '19' && on.chosen === '20' && on.short === undefined && a.pos[1] === 20 && a.pos[0] === 0 && a.pos[2] === 40
        && a.swipes.length === 1 && a.swipes[0].x === 540 && a.swipes[0].rows === 1 && a.swipes[0].ms >= 600,
      J({ on, pos: a.pos, swipes: a.swipes }));

    const look2 = await a.phone.look({});
    const mins = look2.wheels[2].list;
    const back = await tried(() => a.phone.swipe({ on: mins, rows: -40 }));
    check('WHEEL112-5 many rows are done in short strokes, each read again: 40 rows back on the minutes stands on 00, no stroke longer than the rows in view can account for',
      back.done === true && back.moved === -40 && back.chosen === '00' && back.from === '40' && a.pos[2] === 0 && a.swipes.slice(1).every((s) => Math.abs(s.rows) <= 3) && a.swipes.length > 10,
      J({ back, pos: a.pos, strokes: a.swipes.length }));

    const c = makePhone({ coast: 500 });
    const l3 = await c.phone.look({});
    const coasted = await tried(() => c.phone.swipe({ on: l3.wheels[2].list, rows: 7 }));
    const perRow = c.swipes.map((s) => Math.round(s.ms / Math.abs(s.rows)));
    check('WHEEL112-6 a wheel that coasts a row further after a fast stroke still ends on the row asked for: how far it went is counted from the rows both readings show, a stroke too far is taken back, and after a stroke that coasted the next ones are slower',
      coasted.done === true && coasted.moved === 7 && coasted.chosen === '47' && c.pos[2] === 47 && coasted.short === undefined && c.swipes.some((s) => s.rows < 0)
        && perRow[1] > perRow[0] && perRow.at(-1) > perRow[0],
      J({ coasted, pos: c.pos, swipes: c.swipes.map((s) => [s.rows, s.ms]) }));

    const e = makePhone();
    const l4 = await e.phone.look({});
    const end = await tried(() => e.phone.swipe({ on: l4.wheels[0].list, rows: 9 }));
    check('WHEEL112-7 a wheel at its end says so: asked 9 rows on a wheel of four days it stops on the last, says how far it got, that it is not where it was asked, and why',
      end.done === true && end.asked === 9 && end.moved === 3 && end.chosen === '12月8日 周二' && /does not go further/.test(end.short || '') && /NOT where you asked/.test(end.note || '') && e.swipes.length <= 8,
      J({ end, strokes: e.swipes.length }));

    const f = makePhone();
    const l5 = await f.phone.look({});
    const feed = l5.elements.find((x) => x.id === 'feed').i;
    const notWheel = await tried(() => f.phone.swipe({ on: feed, rows: 2 }));
    const noRows = await tried(() => f.phone.swipe({ on: l5.wheels[1].list }));
    const tooMany = await tried(() => f.phone.swipe({ on: l5.wheels[1].list, rows: 500 }));
    const usual = await tried(() => f.phone.swipe({ direction: 'up' }));
    check('WHEEL112-8 rows on a list that is no wheel is refused by name and nothing is swiped; rows missing or beyond the limit is a bad call; a swipe by direction goes as it always did',
      notWheel.threw === 'PHONE_NOT_A_WHEEL' && noRows.threw === 'PHONE_BAD_ARGS' && tooMany.threw === 'PHONE_BAD_ARGS' && P.WHEEL_MAX_ROWS === 60
        && usual.done === true && f.swipes.length === 1 && f.swipes[0].x === 540 && f.swipes[0].ms === 350,
      J({ notWheel, noRows, tooMany, usual, swipes: f.swipes }));
  }

  // --- 3. the counting itself -------------------------------------------------------------------------------------
  {
    const w = (labels, at) => ({ at, rows: labels.map((label) => ({ label })) });
    const shifts = [
      P.wheelShift(w(['16', '17', '18', '19', '20', '21'], 3), w(['18', '19', '20', '21', '22', '23'], 3)),
      P.wheelShift(w(['40', '41', '42'], 0), w(['39', '40', '41'], 0)),
      P.wheelShift(w(['40', '41', '42'], 0), w(['40', '41', '42'], 0)),
      P.wheelShift(w(['40', '41', '42'], 0), w(['50', '51', '52'], 0)),
      P.wheelShift(w(['40', '41', '42'], -1), w(['40', '41', '42'], 0)),
      P.wheelShift(w(['00', '01', '02'], 0), w(['00', '01', '02', '03'], 1)),
    ];
    check('WHEEL112-9 how far a wheel went is read from the rows two readings share: two on, one back, none; no row in common or no chosen row cannot be told (null), never a guess',
      J(shifts) === '[2,-1,0,null,null,1]',
      J(shifts));
    const tools = read('../src/tools.mjs');
    check('WHEEL112-10 the phone tool says it of itself: swipe takes on and rows for a wheel of a date or time picker, and both stand in its arguments',
      tools.includes('on a wheel of a date or time picker: on = the list number of that wheel from wheels in the screen, rows = how many rows on, negative = back')
        && tools.includes("on: { type: 'integer', description: 'swipe on a wheel:") && tools.includes("rows: { type: 'integer', description: 'swipe on a wheel:"),
      '');
  }

  // --- 4. a look cut before a word ---------------------------------------------------------------------------------
  {
    const service = { baseUrl: 'https://vision.invalid/v1', apiKey: 'k', model: 'look-1' };
    const answer = (content, finish = 'stop') => ({ ok: true, status: 200, text: async () => J({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) });
    const ask = async (answers) => {
      const sent = [];
      const fetchImpl = async (_url, init) => { sent.push(JSON.parse(init.body)); const a = answers[sent.length - 1]; if (a === 'down') throw new Error('socket hang up'); return a; };
      try { return { sent, out: await V.describeImage(service, Buffer.from('img'), 'image/png', '滚轮上是几点？', { fetchImpl }) }; } catch (err) { return { sent, err }; }
    };
    const words = (s) => s?.messages?.[0]?.content?.find((c) => c.type === 'text')?.text;
    const cut = await ask([answer('', 'length'), answer('19 点 40 分')]);
    const blank = await ask([answer(''), answer('一个表格')]);
    check('LOOK112-1 a look whose answer was cut before a word (the room went to thinking) is asked again with far more room than an empty one gets, and with the words to answer straight; an answer that was only empty is asked as before, same words',
      cut.out?.text === '19 点 40 分' && cut.sent.length === 2 && cut.sent[1].max_tokens === V.VISION_MAX_TOKENS_CUT && V.VISION_MAX_TOKENS_CUT >= 3 * V.VISION_MAX_TOKENS_AGAIN
        && words(cut.sent[0]) === '滚轮上是几点？' && words(cut.sent[1]) === '滚轮上是几点？' + V.VISION_STRAIGHT && /直接回答/.test(V.VISION_STRAIGHT)
        && blank.out?.text === '一个表格' && blank.sent[1].max_tokens === V.VISION_MAX_TOKENS_AGAIN && words(blank.sent[1]) === '滚轮上是几点？',
      J({ cut: [cut.out?.text, cut.sent.map((s) => s.max_tokens), words(cut.sent[1])], blank: [blank.out?.text, blank.sent.map((s) => s.max_tokens)], err: cut.err?.message || blank.err?.message }));

    const lost = await ask([answer('', 'length'), 'down']);
    const never = await ask([answer('', 'length'), answer('', 'length')]);
    check('LOOK112-2 a second ask that does not get through leaves it at 「没有返回内容」 with the reason of the first - not 「连不上」 of a service that had just answered; cut twice is still said as cut',
      lost.err?.code === 'VISION_EMPTY' && lost.sent.length === 2 && /输出上限/.test(lost.err.message) && never.err?.code === 'VISION_EMPTY' && /输出上限/.test(never.err.message),
      J({ lost: [lost.err?.code, lost.err?.message], never: never.err?.message }));
  }

  // --- 5. the minutes a card waits are not the turn's --------------------------------------------------------------
  {
    const live = { heldMs: 0 };
    const deadline = 1_000_000;
    const before = A.turnTimeUp(deadline + 1, deadline, live);
    A.holdTurn(live, 4 * 60 * 1000);
    A.holdTurn(live, 30 * 1000);
    A.holdTurn(live, -5);
    A.holdTurn(null, 1000);
    check('WAIT112-1 what a turn waited for the human\'s answer to a card is kept on the running turn and added to its time: a turn past its limit by less than it waited goes on, past by more it stops; nothing waited is the old rule',
      before === true && live.heldMs === 270000 && A.turnTimeUp(deadline + 269999, deadline, live) === false && A.turnTimeUp(deadline + 270001, deadline, live) === true
        && A.turnTimeUp(deadline + 1, deadline, null) === true && A.turnTimeUp(deadline, deadline, {}) === false,
      J({ before, held: live.heldMs }));
    const agent = read('../src/agent.mjs');
    const waits = agent.split('const heldFrom = Date.now();').length - 1;
    const holds = agent.split('holdTurn(this.active.get(turnId), Date.now() - heldFrom);').length - 1;
    check('WAIT112-2 both places where a turn waits for a card (a step that asks, and the day\'s budget) keep the time they waited, and the turn\'s time check goes through the one rule',
      waits === 2 && holds === 2 && /const heldFrom = Date\.now\(\);\n\s+const resolution = await pending;/.test(agent)
        && agent.includes('if (turnTimeUp(Date.now(), deadline, live)) {') && !agent.includes('if (Date.now() > deadline) {'),
      J({ waits, holds }));
  }

  // --- 6. the note of the day goes by the human's clock ------------------------------------------------------------
  {
    const I = await import('../src/initiative.mjs');
    const N = await import('../src/nudge.mjs');
    // two zones no machine is in at once: 14 hours ahead of UTC and 11 behind
    const EAST = 'Pacific/Kiritimati';
    const WEST = 'Pacific/Pago_Pago';
    const at = Date.UTC(2026, 11, 5, 19, 30);
    const e = I.clockIn(at, EAST);
    const w = I.clockIn(at, WEST);
    const none = I.clockIn(at, '');
    const odd = await tried(() => I.clockIn(at, 'Not/A_Zone'));
    check('CLOCK112-1 one moment read on the clock of a time zone: the day, the hour and the minutes of the day there; no zone or one this machine does not know is this machine\'s own clock',
      J(e) === '{"day":"2026-12-06","hour":9,"minutes":570}' && J(w) === '{"day":"2026-12-05","hour":8,"minutes":510}'
        && none.day === N.dayKey(at) && none.hour === new Date(at).getHours() && J(odd) === J(none),
      J({ e, w, none, odd }));

    const noteAt = async (zone, t0) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamplit-clock-'));
      const said = [];
      let t = t0;
      const ini = I.createInitiative({ file: path.join(dir, 'i.json'), now: () => t, say: async (_botId, text) => { said.push(text); }, waiting: async () => ({ cards: [{ machine: '书房电脑', botName: '小笔', what: '运行一条命令' }], unread: [], queued: [] }), zone: () => zone });
      await ini.load();
      await ini.seenHere();
      t += 60 * 1000;
      await ini.tick();
      return said;
    };
    const east = await tried(() => noteAt(EAST, at));
    const west = await tried(() => noteAt(WEST, at));
    const later = await tried(() => noteAt(WEST, at + 3 * 3600 * 1000));
    check('CLOCK112-2 the note of the day is sent when it is nine on the human\'s clock, and greets by that clock: at one moment it goes out where it is half past nine (「早上好」) and not where it is half past eight; three hours on it goes out there too, as 「你好」',
      east.length === 1 && /^早上好，/.test(east[0]) && west.length === 0 && later.length === 1 && /^你好，/.test(later[0]),
      J({ east, west, later }));

    const quiet = { on: true, from: '22:00', to: '08:00' };
    const night = Date.UTC(2026, 11, 5, 8, 30);
    check('CLOCK112-3 the quiet hours are counted on the human\'s clock too: half past ten at night there is quiet, half past nine in the evening is not; the greeting takes the hour it is given and falls back to the machine\'s',
      I.inQuiet(quiet, night, EAST) === true && I.inQuiet(quiet, night, WEST) === false && I.inQuiet({ on: false }, night, EAST) === false
        && /^晚上好，/.test(N.buildNudge({ cards: [{ botName: '小笔', what: '一步' }], hour: 20 })) && /^早上好，/.test(N.buildNudge({ cards: [{ botName: '小笔', what: '一步' }], hour: 6 }))
        && N.buildNudge({ cards: [{ botName: '小笔', what: '一步' }], now: at }) === N.buildNudge({ cards: [{ botName: '小笔', what: '一步' }], now: at, hour: new Date(at).getHours() }),
      J({ east: I.inQuiet(quiet, night, EAST), west: I.inQuiet(quiet, night, WEST) }));
    const server = read('../src/server.mjs');
    check('CLOCK112-4 the hub hands the note its time zone: the one of the settings, else the one of the machine\'s configuration',
      server.includes("    zone: () => refs.state?.settings?.timezone || refs.state?.config?.timezone || '',\n"),
      '');
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let bad = 0;
  await fix15112Checks({ check: (name, ok, detail) => { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${String(detail).slice(0, 1500)}`}`); } });
  console.log(`DONE ${bad} failed`);
  process.exit(bad ? 1 : 0);
}
