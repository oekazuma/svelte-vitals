import { componentRule } from '../component-rule.js';

export const correctnessEffectBrowserGuard = componentRule({
  id: 'correctness/effect-browser-guard',
  title: 'Browser check inside $effect',
  category: 'correctness',
  severity: 'info',
  label: '$effect browser checks',
  recommendation:
    'Remove the browser check: an $effect never runs on the server. To give the server HTML a value, compute it outside the effect.',
  rationale:
    'Effects run only in the browser, so a browser check inside one has a single outcome: it adds a condition to read, and any code written for the server there never runs.',
  applies: (c) => c.effects.length > 0,
  bad: (c) =>
    c.effectBrowserGuards.map((g) => ({
      line: g.line,
      message: g.deadCode
        ? 'Browser check inside an $effect, which runs only in the browser, so its code for the server is dead — move that code out of the effect or delete it'
        : 'Browser check inside an $effect, which runs only in the browser — remove the check'
    }))
});
