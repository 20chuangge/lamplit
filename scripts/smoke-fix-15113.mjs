// 1.5.113, from the records of 12-05.
// A bot had to tick nine pictures in a phone app's album, in order. Its one call of nine taps was written by the
// numbers of the screen it saw: after the first tap the list of the screen was another one, the second number meant
// the picture (a preview opened) and the third was no longer there. The second try went by places; a button of
// another app floated over the third tick, the tap landed on that, the call said 「done 8 of 8」 and the pictures
// after it were numbered wrong. Twelve minutes of asking the vision model followed.
// Here a stand-in phone with such an album: numbers are tied to their places before the first tap, a tap that
// changes nothing after one that did stops the call, and an app whose ticks do not show in the list is not stopped.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const J = (v) => JSON.stringify(v);

export async function fix15113Checks({ check }) {
  const P = await import('../src/phone.mjs');
  const T = await import('../src/tools.mjs');
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: err?.code || String(err?.message || err).slice(0, 200) }; } };

  // --- a stand-in phone: an album of nine pictures, three to a row ------------------------------------------------
  // cover: a button of another app floats over the tick of the third picture; quiet: the app's ticks do not show in
  // the list of the screen; dumpFails: reading the screen fails after the n-th tap
  const makePhone = ({ cover = false, quiet = false, dumpFailsAfter = 0 } = {}) => {
    const picked = []; // cell numbers in the order they were ticked
    const taps = [];
    let preview = 0;
    let dumps = 0;
    const cell = (n) => ({ px: 180 + ((n - 1) % 3) * 360, py: 600 + Math.floor((n - 1) / 3) * 360 });
    const tag = (a) => `<node index="0" text="${a.text || ''}" resource-id="${a.id ? `com.example.app:id/${a.id}` : ''}" class="android.view.View" package="com.example.app" content-desc="${a.desc || ''}" clickable="${a.click ? 'true' : 'false'}" checked="${a.checked ? 'true' : 'false'}" selected="${a.selected ? 'true' : 'false'}" enabled="true" focused="false" scrollable="false" password="false" bounds="${a.bounds}" />`;
    const ui = () => {
      let xml = '<hierarchy>';
      if (preview) {
        xml += tag({ desc: '返回', click: true, bounds: '[0,100][120,220]' }) + tag({ text: `预览 ${preview} / 9`, bounds: '[300,100][780,220]' });
        return xml + '</hierarchy>';
      }
      xml += tag({ text: '全部', click: true, selected: true, bounds: '[0,100][200,220]' });
      for (let n = 1; n <= 9; n += 1) {
        const { px, py } = cell(n);
        xml += tag({ id: 'pic', desc: `图片 ${n}`, click: true, bounds: `[${px - 170},${py - 170}][${px + 170},${py + 170}]` });
        const at = picked.indexOf(n);
        // a ticked picture gets one thing more in the list - its number - so every number after it moves on by one
        if (at >= 0 && !quiet) xml += tag({ text: String(at + 1), bounds: `[${px + 100},${py - 160}][${px + 160},${py - 100}]` });
        xml += tag({ id: 'tick', click: true, checked: at >= 0 && !quiet, bounds: `[${px + 90},${py - 170}][${px + 170},${py - 90}]` });
      }
      xml += tag({ text: quiet ? '下一步' : `下一步(${picked.length})`, click: true, bounds: '[700,2200][1060,2320]' });
      return xml + '</hierarchy>';
    };
    const exec = async (_file, args) => {
      const cmd = args.join(' ');
      if (cmd === 'devices -l') return { stdout: 'List of devices attached\nTESTPHONE1   device product:x model:Test_1 device:y transport_id:1\n' };
      if (cmd.includes('dumpsys window')) return { stdout: '  mCurrentFocus=Window{1 u0 com.example.app/com.example.app.Main}\n isKeyguardShowing=false\n' };
      if (cmd.includes('wm size')) return { stdout: 'Physical size: 1080x2400\n' };
      if (cmd.includes('uiautomator dump')) {
        dumps += 1;
        if (dumpFailsAfter && taps.length >= dumpFailsAfter && taps.length < dumpFailsAfter + 2) throw new Error('could not get idle state');
        return { stdout: ui() };
      }
      if (cmd.includes('screencap')) return { stdout: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) };
      const m = / input tap (-?\d+) (-?\d+)/.exec(cmd);
      if (m) {
        const [x, y] = m.slice(1).map(Number);
        taps.push([x, y]);
        if (preview) { if (x <= 120 && y >= 100 && y <= 220) preview = 0; return { stdout: '' }; }
        // the button of the other app: over the tick of the third picture, and nothing of this app under it is reached
        if (cover && x >= 960 && x <= 1080 && y >= 400 && y <= 520) return { stdout: '' };
        for (let n = 1; n <= 9; n += 1) {
          const { px, py } = cell(n);
          if (x >= px + 90 && x <= px + 170 && y >= py - 170 && y <= py - 90) { const at = picked.indexOf(n); if (at >= 0) picked.splice(at, 1); else picked.push(n); return { stdout: '' }; }
          if (x >= px - 170 && x <= px + 170 && y >= py - 170 && y <= py + 170) { preview = n; return { stdout: '' }; }
        }
      }
      return { stdout: '' };
    };
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'lamplit-album-'));
    const phone = P.createPhone({ adb: () => 'adb', exec, workspaceDir: ws, watchSettleMs: 0 });
    const reg = T.createRegistry({ workspaceDir: ws, config: {}, getPhone: () => phone, phoneSettleMs: 0, phoneStepGapMs: 0 });
    return { phone, tool: reg.get('phone'), ctx: { workspaceDir: ws, bot: { id: 'b' } }, picked, taps, state: () => ({ preview, dumps }) };
  };
  const ticksOf = (look) => look.elements.filter((e) => e.id === 'tick').map((e) => e.i);

  // --- 1. nine taps by the numbers of one screen -------------------------------------------------------------------
  {
    const a = makePhone();
    const look = await a.tool.run({ action: 'look' }, a.ctx);
    const ticks = ticksOf(look);
    const nine = await tried(() => a.tool.run({ action: 'steps', steps: ticks.map((index, k) => ({ action: 'tap', index, what: `第${k + 1}张勾选圈` })) }, a.ctx));
    check('TAP113-1 nine taps written by the numbers of the screen that was seen tick the nine pictures in their order: the numbers are tied to their places before the first tap (after it the list has one thing more and every number behind has moved), no preview is opened by a number that now means the picture',
      ticks.length === 9 && nine.done === 9 && nine.of === 9 && nine.stoppedAt === undefined && J(a.picked) === '[1,2,3,4,5,6,7,8,9]' && a.state().preview === 0
        && nine.screen?.elements?.some((e) => e.text === '下一步(9)') && nine.same === undefined,
      J({ nine: { done: nine.done, stoppedAt: nine.stoppedAt, same: nine.same, threw: nine.threw }, picked: a.picked, preview: a.state().preview }));

    const b = makePhone();
    await b.tool.run({ action: 'look' }, b.ctx);
    const pinned = await tried(() => b.phone.pinSteps([{ action: 'tap', index: ticks[1] }, { action: 'tap', x: 5, y: 6, what: '别处' }, { action: 'type', index: 2, text: '字' }, { action: 'tap', index: 999 }, { action: 'tap', index: ticks[0], what: '我的话' }]));
    await b.phone.tap({ x: 5, y: 6 }); // after a tap the screen that was read no longer counts
    const before = b.state().dumps;
    const none = await tried(() => b.phone.pinSteps([{ action: 'tap', x: 5, y: 6 }, { action: 'key', key: 'back' }]));
    check('TAP113-2 tying to places is for taps by number only: such a step gets the place of that thing on the screen seen and keeps its number (was) and its words, or takes the words of the thing; a tap by place, a step that types, and a number that is not on the screen are left as they are; steps with no number read no screen',
      J(pinned?.[0]) === '{"action":"tap","x":670,"y":470,"what":"tick","was":' + ticks[1] + '}' && J(pinned?.[1]) === '{"action":"tap","x":5,"y":6,"what":"别处"}'
        && J(pinned?.[2]) === '{"action":"type","index":2,"text":"字"}' && J(pinned?.[3]) === '{"action":"tap","index":999}' && pinned?.[4]?.what === '我的话' && pinned?.[4]?.x === 310
        && J(none) === '[{"action":"tap","x":5,"y":6},{"action":"key","key":"back"}]' && b.state().dumps === before,
      J({ pinned, none, dumps: [before, b.state().dumps] }));
  }

  // --- 2. a tap that lands on something lying over the place ------------------------------------------------------
  {
    const c = makePhone({ cover: true });
    const look = await c.tool.run({ action: 'look' }, c.ctx);
    const ticks = ticksOf(look);
    const stopped = await tried(() => c.tool.run({ action: 'steps', steps: ticks.map((index) => ({ action: 'tap', index })) }, c.ctx));
    check('TAP113-3 a tap after which the list of the screen is the same, when an earlier tap of the call changed it, stops the call: the third tick lies under a button of another app - two pictures are ticked, the third tap is said to have changed nothing and why that may be, the six after it are not done, and the screen comes back',
      stopped.done === 3 && stopped.of === 9 && stopped.stoppedAt?.step === 3 && /the list of the screen is the same after it as before/.test(stopped.stoppedAt?.error || '') && /floating button of another app/.test(stopped.stoppedAt?.error || '')
        && /NOT done/.test(stopped.stoppedAt?.error || '') && stopped.steps?.[2]?.changed === false && stopped.steps?.[0]?.changed === undefined
        && J(c.picked) === '[1,2]' && c.taps.length === 3 && stopped.screen?.elements?.some((e) => e.text === '下一步(2)'),
      J({ stopped: { done: stopped.done, stoppedAt: stopped.stoppedAt, steps: stopped.steps, threw: stopped.threw }, picked: c.picked, taps: c.taps.length }));

    const d = makePhone({ cover: true });
    const l2 = await d.tool.run({ action: 'look' }, d.ctx);
    const t2 = ticksOf(l2);
    const first = await tried(() => d.tool.run({ action: 'steps', steps: [t2[2], t2[3], t2[4]].map((index) => ({ action: 'tap', index })) }, d.ctx));
    check('TAP113-4 a first tap that changes nothing does not stop the call (nothing yet says this app shows its ticks in the list): it is named in same with the words to check before tapping again, and the taps after it are done',
      first.done === 3 && first.stoppedAt === undefined && J(first.same) === '[1]' && /a second tap may undo the first/.test(first.sameNote || '') && J(d.picked) === '[4,5]',
      J({ first: { done: first.done, stoppedAt: first.stoppedAt, same: first.same, note: first.sameNote, threw: first.threw }, picked: d.picked }));
  }

  // --- 3. an app whose ticks do not show in the list ---------------------------------------------------------------
  {
    const q = makePhone({ quiet: true });
    const look = await q.tool.run({ action: 'look' }, q.ctx);
    const all = await tried(() => q.tool.run({ action: 'steps', steps: ticksOf(look).map((index) => ({ action: 'tap', index })) }, q.ctx));
    check('TAP113-5 an app whose ticks show only in the picture is not stopped: all nine taps are done, and the answer names every one of them as a tap after which the list stayed the same, with the words to check before tapping again',
      all.done === 9 && all.stoppedAt === undefined && J(q.picked) === '[1,2,3,4,5,6,7,8,9]' && J(all.same) === '[1,2,3,4,5,6,7,8,9]' && /shows only in the picture/.test(all.sameNote || ''),
      J({ all: { done: all.done, stoppedAt: all.stoppedAt, same: all.same, threw: all.threw }, picked: q.picked }));
  }

  // --- 4. what stays as it was --------------------------------------------------------------------------------------
  {
    const e = makePhone();
    const look = await e.tool.run({ action: 'look' }, e.ctx);
    const d0 = e.state().dumps;
    const one = await tried(() => e.tool.run({ action: 'tap', index: ticksOf(look)[0] }, e.ctx));
    const d1 = e.state().dumps;
    check('TAP113-6 a single tap is as it was: no word about changed, and the screen is read once after it, not twice',
      one.done === true && one.changed === undefined && J(e.picked) === '[1]' && d1 - d0 === 1 && one.screen?.elements?.some((x) => x.text === '下一步(1)'),
      J({ one: { done: one.done, changed: one.changed, threw: one.threw }, dumps: d1 - d0, picked: e.picked }));

    const f = makePhone({ dumpFailsAfter: 2 });
    const l3 = await f.tool.run({ action: 'look' }, f.ctx);
    const rough = await tried(() => f.tool.run({ action: 'steps', steps: ticksOf(l3).slice(0, 5).map((index) => ({ action: 'tap', index })) }, f.ctx));
    check('TAP113-7 a screen that cannot be read after a tap (the app is still moving) is not a tap that changed nothing: no stop on it, the taps go on',
      rough.done === 5 && rough.stoppedAt === undefined && J(f.picked) === '[1,2,3,4,5]' && rough.same === undefined,
      J({ rough: { done: rough.done, stoppedAt: rough.stoppedAt, same: rough.same, threw: rough.threw }, picked: f.picked }));
  }

  // --- 5. the list says what is ticked ------------------------------------------------------------------------------
  {
    const g = makePhone();
    const l0 = await g.tool.run({ action: 'look' }, g.ctx);
    const after = await g.tool.run({ action: 'tap', index: ticksOf(l0)[4] }, g.ctx);
    const tick5 = after.screen.elements.filter((x) => x.id === 'tick')[4];
    const node = (o = {}) => ({ text: '甲', desc: '', id: 'a', bounds: [0, 0, 10, 10], checked: false, selected: false, focused: false, ...o });
    const base = P.screenMark([node(), node({ text: '乙' })]);
    check('TAP113-8 the list of a look says what is ticked and what is chosen (checked, selected) and leaves both out where they are not; two readings are the same line when nothing changed, and another line when a word, a place, a tick or a choice did',
      tick5?.checked === true && after.screen.elements.filter((x) => x.id === 'tick' && x.checked).length === 1 && l0.elements.find((x) => x.text === '全部')?.selected === true
        && !('checked' in l0.elements.find((x) => x.text === '全部')) && !l0.elements.some((x) => x.id === 'tick' && 'checked' in x)
        && base === P.screenMark([node(), node({ text: '乙' })]) && base !== P.screenMark([node({ checked: true }), node({ text: '乙' })]) && base !== P.screenMark([node({ selected: true }), node({ text: '乙' })])
        && base !== P.screenMark([node(), node({ text: '丙' })]) && base !== P.screenMark([node({ bounds: [0, 0, 10, 11] }), node({ text: '乙' })]) && base !== P.screenMark([node()]) && P.screenMark([]) === '' && (() => { try { return P.screenMark(null); } catch { return 'threw'; } })() === '',
      J({ tick5, chosen: l0.elements.find((x) => x.text === '全部') }));

    const tools = read('../src/tools.mjs');
    check('TAP113-9 the phone tool says it of its steps: numbers are those of the screen last seen and are tied to their places before the first tap, and a tap that changes nothing after one that did stops the call',
      tools.includes('Numbers (index) are those of the screen you last saw, for every step: they are tied to their places before the first tap. A tap after which the list of the screen is the same, when an earlier tap of the call changed it, stops the call'),
      '');
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let bad = 0;
  await fix15113Checks({ check: (name, ok, detail) => { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${String(detail).slice(0, 1500)}`}`); } });
  console.log(`DONE ${bad} failed`);
  process.exit(bad ? 1 : 0);
}
