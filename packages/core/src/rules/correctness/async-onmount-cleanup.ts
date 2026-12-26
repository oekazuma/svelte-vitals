import { componentRule } from '../component-rule.js';

const FIX = 'Make the onMount callback synchronous and start the async work inside it, or do the cleanup in onDestroy.';

export const correctnessAsyncOnmountCleanup = componentRule({
  id: 'correctness/async-onmount-cleanup',
  title: 'Cleanup returned from an async onMount',
  category: 'correctness',
  severity: 'warning',
  label: 'onMount cleanup',
  recommendation: FIX,
  rationale:
    'An async callback returns a promise, and Svelte calls only a function that onMount returns directly, so the cleanup never runs and its listeners, timers and charts stay behind after the component is gone.',
  fix: {
    description: FIX,
    snippet:
      "onMount(() => {\n  const chart = import('./chart').then((m) => m.draw(el));\n  return () => chart.then((c) => c.destroy());\n});",
    lang: 'js'
  },
  applies: (c) => (c.asyncMountCleanups ?? []).length > 0,
  bad: (c) =>
    (c.asyncMountCleanups ?? []).map((line) => ({
      line,
      message:
        'This cleanup never runs: an async onMount callback returns a promise, and Svelte does not call the function it resolves to'
    }))
});
