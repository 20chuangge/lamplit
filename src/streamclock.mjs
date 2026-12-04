/**
 * How long a streamed answer may take (1.5.108).
 *
 * The limit used to lie on the whole answer: 120 s from the request to its last byte. A thinking model that
 * writes for longer than that - a long thought, then a long file - was cut off while it was answering and
 * reported as a provider that cannot be reached. Now the limit lies on silence: `idleMs` with no piece of the
 * answer arriving ends the request (as before for a provider that never starts: its keep-alive lines are not
 * pieces of the answer), and `totalMs` is a far backstop. The caller's own signal (a cancelled turn) passes on.
 *
 * -> { signal, touch(), done() }: `touch` at every piece of the answer, `done` when the stream is over.
 */
export function streamClock(signal, { idleMs = 120000, totalMs = 900000 } = {}) {
  const ctl = new AbortController();
  const out = (why) => { if (!ctl.signal.aborted) ctl.abort(new DOMException(why, 'TimeoutError')); };
  const idleFor = Math.max(1, Number(idleMs) || 120000);
  let idle = null;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => out('The operation was aborted due to timeout (nothing arrived)'), idleFor);
  };
  const whole = setTimeout(() => out('The operation was aborted due to timeout (the answer took too long)'), Math.max(1, Number(totalMs) || 900000));
  const passOn = () => { if (!ctl.signal.aborted) ctl.abort(signal.reason); };
  if (signal?.aborted) passOn();
  else signal?.addEventListener?.('abort', passOn, { once: true });
  touch();
  return {
    signal: ctl.signal,
    touch,
    done() {
      clearTimeout(idle);
      clearTimeout(whole);
      signal?.removeEventListener?.('abort', passOn);
    },
  };
}
