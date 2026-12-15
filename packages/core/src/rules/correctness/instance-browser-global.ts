import { componentRule } from '../component-rule.js';
import { appSsrDisabled, routeNeverSsr } from '../../kit-module.js';
import { onServer } from './server-browser-global.js';

export const correctnessInstanceBrowserGlobal = componentRule({
  id: 'correctness/instance-browser-global',
  title: 'Browser global during component initialisation',
  category: 'correctness',
  label: 'Server-safe component init',
  recommendation:
    'Move browser-only code into onMount or $effect (they never run on the server), or guard it with browser from $app/environment ($app/env in SvelteKit 3). A typeof check also works, except on navigator or sessionStorage, which Node defines.',
  rationale:
    'A component instance script runs on the server on every SSR render, where window and document do not exist and other browser globals are missing or behave differently. Warning, not critical: a component rendered only behind a parent {#if browser} (or a client-only dynamic import) is a legitimate pattern that static analysis cannot prove cross-file.',
  applies: (c, _o, ctx) =>
    (c.browserGlobalRefs ?? []).some((r) => r.context === 'instance') &&
    !appSsrDisabled(ctx) &&
    !routeNeverSsr(c.file, ctx),
  bad: (c) =>
    (c.browserGlobalRefs ?? [])
      .filter((r) => r.context === 'instance')
      .map((r) => ({
        line: r.line,
        message: `${r.name} is accessed during component initialisation — during SSR this runs on the server, ${onServer(r.name)}`
      }))
});
