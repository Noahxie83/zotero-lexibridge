/* SPDX-License-Identifier: GPL-3.0-or-later */
// Index parsing shares the reader's main thread. Long loops call tick() once
// per item and await the returned promise only when their time slice is used.
export const PARSE_BUDGET_MS = 8;

export const yieldToEventLoop = () => new Promise(resolve => setTimeout(resolve, 0));

export function cooperativeTicker({ guard, cancelled, signal, budgetMs = PARSE_BUDGET_MS, checkEvery = 64,
  now = Date.now, yieldControl = yieldToEventLoop } = {}) {
  const check = () => {
    guard?.();
    if (cancelled?.() || signal?.aborted) {
      throw Object.assign(new Error('词典读取已取消。'), { name: 'AbortError', code: 'CANCELLED' });
    }
  };
  let steps = 0, started = now();
  return () => {
    if (++steps % checkEvery || now() - started < budgetMs) return undefined;
    check();
    return Promise.resolve(yieldControl()).then(() => { check(); started = now(); });
  };
}
