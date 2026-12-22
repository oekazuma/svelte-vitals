import type { ComponentFacts } from '../../component.js';
import type { KitModuleFacts } from '../../kit-module.js';
import { fileRule } from '../component-rule.js';

const MESSAGE =
  'This await does not use the results of the awaits before it — the requests run sequentially for no reason. Start them together and await them with Promise.all.';

const linesOf = (f: KitModuleFacts | ComponentFacts): number[] =>
  ('kind' in f ? f.loadWaterfalls?.independentLines : f.sequentialAwaits) ?? [];

const FIX =
  'Start the independent requests together and await them with Promise.all. Keep the order when a later one relies on something an earlier one sets up, such as a session.';

/**
 * performance/sequential-awaits — independent sequential awaits in any load, or at the top level of a
 * component's script. Info severity: static data flow cannot see side-effect ordering (e.g. a setup
 * call an API relies on), so the parallelize suggestion stays advisory.
 */
export const performanceSequentialAwaits = fileRule<KitModuleFacts | ComponentFacts>({
  id: 'performance/sequential-awaits',
  title: 'Sequential independent awaits',
  category: 'performance',
  severity: 'info',
  label: 'No needlessly sequential awaits',
  recommendation: FIX,
  rationale:
    "Awaits that do not use each other's results still run one after another, adding their latencies; starting them together costs nothing and bounds the wait to the slowest request.",
  fix: {
    description: FIX,
    snippet: 'const [a, b] = await Promise.all([fetchA(), fetchB()]);',
    lang: 'ts'
  },
  facts: (ctx) => [...(ctx.kitModules ?? []), ...(ctx.components ?? [])],
  applies: (f) => linesOf(f).length > 0,
  bad: (f) => linesOf(f).map((line) => ({ line, message: MESSAGE }))
});
