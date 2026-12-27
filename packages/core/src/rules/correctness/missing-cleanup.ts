import type { ComponentFacts } from '../../component.js';
import type { RuleContext } from '../../rule.js';
import { resolveRepoLocalPath } from '../../kit-module-parse.js';
import { appSsrDisabled, routeNeverSsr } from '../../kit-module.js';
import { componentRule } from '../component-rule.js';

const FIX =
  'Keep what stops it and return that from onMount or $effect: clearInterval for a timer, removeEventListener with the same function for a listener. For window, document and body events, <svelte:window>, <svelte:document> and <svelte:body> remove the listener for you.';

const ROOT_LAYOUT = 'src/routes/+layout.svelte';

/**
 * Whether the component stays for as long as the page is open: the root layout, or used by nothing else.
 * Users are followed up to the root layout; one that nothing imports, or another route file, comes and goes.
 */
function outlivesNavigation(file: string, ctx: RuleContext): boolean {
  const above = new Set([file]);
  for (const component of above) {
    if (component === ROOT_LAYOUT) continue;
    const users = (ctx.components ?? []).filter((c) =>
      c.imports.some((source) => resolveRepoLocalPath(source, c.file, ctx.project.kitAliases) === component)
    );
    if (users.length === 0 || /\/\+[^/]*$/.test(component)) return false;
    for (const { file: user } of users) above.add(user);
  }
  return above.has(ROOT_LAYOUT);
}

type Start = NonNullable<ComponentFacts['unstoppedStarts']>[number];

function describe({ kind, event, where, server }: Start, ssr: boolean): string {
  if (server && ssr)
    return 'Nothing stops this timer, and it starts while the component initialises, so a server render leaves one running on the server too';
  const what = kind === 'timer' ? 'Nothing stops this timer' : `Nothing removes this "${event}" listener`;
  return `${what}: it stays after the component is gone, and every ${where === 'effect' ? 'run of the effect' : 'new mount'} adds another`;
}

export const correctnessMissingCleanup = componentRule({
  id: 'correctness/missing-cleanup',
  title: 'Timer or page-wide listener that nothing stops',
  category: 'correctness',
  severity: 'warning',
  label: 'Timer and listener cleanup',
  recommendation: FIX,
  rationale:
    'A timer or a listener on window or document does not end with the component. After a client-side navigation it keeps running against a component that is gone, and coming back adds one more, so the same work runs twice, then three times.',
  fix: {
    description: FIX,
    snippet: 'onMount(() => {\n  const id = setInterval(refresh, 5000);\n  return () => clearInterval(id);\n});',
    lang: 'js'
  },
  applies: (c, _o, ctx) => (c.unstoppedStarts ?? []).length > 0 && !outlivesNavigation(c.file, ctx),
  bad: (c, _o, ctx) => {
    const ssr = !appSsrDisabled(ctx) && !routeNeverSsr(c.file, ctx);
    return (c.unstoppedStarts ?? []).map((s) => ({ line: s.line, message: describe(s, ssr) }));
  }
});
