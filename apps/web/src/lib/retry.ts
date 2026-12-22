import { setTimeout as sleep } from "node:timers/promises";

// The API runs on Lambda, and a new AWS account may run only 10 functions at
// once. Past that API Gateway answers 503 (429 for its own rate limit) at
// once, without running anything. Pages built in parallel reach that easily,
// so reads wait a moment and try again.
const BUSY = new Set([429, 503]);
const TRIES = 7;

/** Runs a read again while the API is busy: up to about 10 seconds in all, with random gaps so callers spread out. */
export async function whileBusy(read: () => Promise<Response>, wait: (ms: number) => Promise<unknown> = sleep): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await read();
    if (!BUSY.has(res.status) || attempt === TRIES) return res;
    await res.body?.cancel();
    await wait(Math.min(200 * 2 ** (attempt - 1), 4000) * (0.5 + Math.random() / 2));
  }
}
