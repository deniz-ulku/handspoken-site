// Decides from 10-second windows whether this camera loses hands so often that the bad-camera setup is needed.
// Measured 2026-12-15 on the laptop (12 fps), hands found while an arm is raised: good camera .70-1.00 (38 windows),
// typical bad webcam .00-.19 (23 windows). One window has only ~40 frames, so a single .70 means nothing.
export const CAMWATCH = { minArm: 25, clear: 0.5, unsure: 0.75, windows: 3 };

/** history = [{ arm, hand }] newest last: frames with a raised arm, and how many of them had a hand. true = bad camera */
export function handsBad(history, o = CAMWATCH) {
  const w = history.filter(x => x.arm >= o.minArm), last = w.at(-1);
  if (!last || history.at(-1) !== last) return false;            // too little signing in the newest window: no decision
  if (last.hand / last.arm < o.clear) return true;               // clearly bad: switch at once
  const n = w.slice(-o.windows);
  if (n.length < o.windows) return false;                        // doubtful: only several windows together decide
  return n.reduce((s, x) => s + x.hand, 0) / n.reduce((s, x) => s + x.arm, 0) < o.unsure;
}
