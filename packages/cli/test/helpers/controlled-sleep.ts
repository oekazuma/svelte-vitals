/**
 * Stands in for `node:timers/promises` `setTimeout`: resolves at once until `controlled` is switched
 * on, then parks every sleep so a test can see its length and release it. Vitest fake timers do not
 * reach `node:timers/promises`, and the mock itself has to be declared per test file.
 */
export const sleeps = {
  controlled: false,
  pending: [] as Array<{ ms: number; resolve: () => void }>
};

export function controlledSleep(ms: number): Promise<void> {
  return sleeps.controlled ? new Promise((resolve) => sleeps.pending.push({ ms, resolve })) : Promise.resolve();
}

/** Lets every continuation that is ready run, then returns the sleeps still waiting. */
export async function settle(): Promise<number[]> {
  await new Promise((resolve) => setImmediate(resolve));
  return sleeps.pending.map((s) => s.ms);
}

/** Resolves the oldest waiting sleep and returns the ms of the next one still waiting. */
export async function release(): Promise<number[]> {
  sleeps.pending.shift()!.resolve();
  return settle();
}
