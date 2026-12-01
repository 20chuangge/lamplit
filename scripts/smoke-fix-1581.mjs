// 1.5.81: on 12-01 the desktop app's server went down five times in three minutes, and a task that was moving
// two bots to a far server was cut off each time. One line: the handler for a broken direct channel wrote a
// code onto the error it was handed, that error's code was read-only, the handler threw and nothing caught it.
// Called from smoke.mjs as a stage.
import { Duplex } from 'node:stream';

class ReadOnlyCode extends Error {
  get code() { return 21; }
}

export async function fix1581Checks({ check, readText }) {
  const L = await import('../src/relaylink.mjs');
  const SV = await import('../src/server.mjs');
  const link = await readText('../src/relaylink.mjs');
  const server = await readText('../src/server.mjs');

  const handed = new ReadOnlyCode('the channel went away');
  const plain = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  const unreadable = new Proxy({}, { get() { throw new Error('no'); } });
  const made = [L.directFailure(handed), L.directFailure(plain), L.directFailure(undefined), L.directFailure(unreadable)];
  check('CRASH81-1 a broken direct channel is reported with a new error and the one it was handed is not written on: an error whose code is read-only (what took the server down on 12-01), one with an ordinary code, none at all and one that cannot be read each come out with a message and a code in words',
    made.map((e) => e.code).join() === 'DIRECT_FAILED,ECONNRESET,DIRECT_FAILED,DIRECT_FAILED'
    && made[0].message === 'the channel went away' && made[0].cause === handed && handed.code === 21
    && made[2].message === 'direct: the channel broke' && made.every((e) => e instanceof Error)
    && !/Object\.assign\(err\b/.test(link), JSON.stringify(made.map((e) => [e.code, e.message])));

  // The real path: the direct stream breaks with such an error in the middle of the handshake.
  const uncaught = [];
  const onUncaught = (err) => uncaught.push(String(err?.message || err));
  process.on('uncaughtException', onUncaught);
  const dropped = [];
  const stream = new Duplex({ read() {}, write(_chunk, _enc, cb) { cb(); setImmediate(() => this.destroy(new ReadOnlyCode('the channel went away'))); } });
  stream.on('error', () => {});
  const desc = { host: '127.0.0.1', port: 1, id: 'a'.repeat(32), fp: 'b'.repeat(64) };
  const outcome = await L.connectViaRelay(desc, { timeoutMs: 3000, direct: { stream: () => stream, drop: (id, why) => dropped.push(why) } })
    .then(() => 'connected', (err) => 'refused:' + (err?.code || ''));
  await new Promise((r) => setTimeout(r, 50));
  process.off('uncaughtException', onUncaught);
  check('CRASH81-2 the direct stream breaking mid-handshake with a read-only-code error throws nothing uncaught: the channel is marked stalled and the connection goes on to the relay (here a port nobody listens on, so it is refused in the ordinary way)',
    uncaught.length === 0 && dropped.join() === 'stalled' && outcome.startsWith('refused:') && outcome !== 'refused:', JSON.stringify({ uncaught, dropped, outcome }));

  let t = 1_000_000;
  const guard = SV.crashGuard({ limit: 3, windowMs: 1000, now: () => t });
  const first = [guard(), guard(), guard()];
  const fourth = guard();
  t += 2000;
  const later = guard();
  check('CRASH81-3 a mistake in one handler no longer ends every task: the server process writes an uncaught exception down and stays; more than the limit within the window is not one connection any more and it leaves to be started afresh; old ones stop counting',
    first.join() === 'stay,stay,stay' && fourth === 'leave' && later === 'stay'
    && /process\.on\('uncaughtException'/.test(server) && /guard\(\) === 'leave'/.test(server), JSON.stringify({ first, fourth, later }));
}
