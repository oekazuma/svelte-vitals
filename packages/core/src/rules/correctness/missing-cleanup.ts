import type { ComponentFacts } from '../../component.js';
import type { RuleContext } from '../../rule.js';
import { resolveRepoLocalPath } from '../../kit-module-parse.js';
import { appSsrDisabled, routeNeverSsr } from '../../kit-module.js';
import { componentRule } from '../component-rule.js';

const FIX =
  'Keep what stops it and return that from onMount or $effect: clearInterval for a timer, removeEventListener with the same function for a listener, what subscribe returns for a store. Or let Svelte do it: <svelte:window>, <svelte:document> and <svelte:body> remove their listeners, and reading a store as $store unsubscribes by itself.';

const ROOT_LAYOUT = 'src/routes/+layout.svelte';
const ROUTE_FILE = /\/\+[^/]*$/;

/**
 * Where following the users of a component ends: the route files it is part of, and components that nothing
 * imports. Only imports of `.svelte` files are followed, and only those that can take the component: not a type
 * import, nor one of names that `<script module>` exports.
 */
function topUsers(file: string, ctx: RuleContext): string[] {
  const above = new Set([file]);
  const top: string[] = [];
  for (const component of above) {
    const users = ROUTE_FILE.test(component)
      ? []
      : (ctx.components ?? []).filter((c) =>
          c.importSpans.some(
            ({ source, type, named }) =>
              !type && !named && resolveRepoLocalPath(source, c.file, ctx.project.kitAliases) === component
          )
        );
    if (users.length === 0) top.push(component);
    for (const { file: user } of users) above.add(user);
  }
  return top;
}

type Start = NonNullable<ComponentFacts['unstoppedStarts']>[number];

function describe({ kind, event, store, where, server }: Start, ssr: boolean): string {
  const onServer = server && ssr;
  if (onServer && kind === 'timer')
    return 'Nothing stops this timer, and it starts while the component initialises, so a server render leaves one running on the server too';
  const what = {
    timer: 'Nothing stops this timer',
    listener: `Nothing removes this "${event}" listener`,
    subscription: `Nothing ends this subscription to \`${store}\``
  }[kind];
  const each = where === 'effect' ? 'run of the effect' : onServer ? 'new mount or server render of it' : 'new mount';
  return `${what}: it stays after the component is gone, and every ${each} adds another`;
}

export const correctnessMissingCleanup = componentRule({
  id: 'correctness/missing-cleanup',
  title: 'Timer, page-wide listener or store subscription that nothing stops',
  category: 'correctness',
  severity: 'warning',
  label: 'Timer, listener and subscription cleanup',
  recommendation: FIX,
  rationale:
    'A timer, a listener on window or document and a store subscription do not end with the component. After a client-side navigation they keep running against a component that is gone, and coming back adds one more, so the same work runs twice, then three times.',
  fix: {
    description: FIX,
    snippet: 'onMount(() => {\n  const id = setInterval(refresh, 5000);\n  return () => clearInterval(id);\n});',
    lang: 'js'
  },
  // Used by the root layout alone, a component stays for as long as the page is open.
  applies: (c, _o, ctx) => {
    if (!c.unstoppedStarts?.length) return false;
    const top = topUsers(c.file, ctx);
    return top.length === 0 || top.some((file) => file !== ROOT_LAYOUT);
  },
  bad: (c, _o, ctx) => {
    const ssr =
      !appSsrDisabled(ctx) && topUsers(c.file, ctx).some((file) => ROUTE_FILE.test(file) && !routeNeverSsr(file, ctx));
    return (c.unstoppedStarts ?? []).map((s) => ({ line: s.line, message: describe(s, ssr) }));
  }
});
