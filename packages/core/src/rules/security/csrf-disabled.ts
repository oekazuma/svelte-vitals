import type { Fix, Result } from '../../types.js';
import { docsUrlFor, type Rule, type RuleContext } from '../../rule.js';

const FIX: Fix = {
  description: 'Remove the override, and list each other origin that has to post forms to the app.',
  snippet:
    "export default {\n  kit: {\n    csrf: {\n      trustedOrigins: ['https://checkout.example.com']\n    }\n  }\n};",
  lang: 'js'
};

const RECOMMENDATION =
  "Remove the override and list the exact origins in csrf.trustedOrigins, or check the request's Origin in the handle hook of src/hooks.server.";

const CAUSE = {
  checkOrigin: 'csrf.checkOrigin: false',
  trustedOrigins: "'*' in csrf.trustedOrigins"
} as const;

/**
 * security/csrf-disabled — SvelteKit's cross-site form check is turned off in an app that takes form
 * submissions and has no check of its own in its server hooks. Emits a finding only then, no pass result.
 */
export const securityCsrfDisabled: Rule = {
  id: 'security/csrf-disabled',
  title: 'CSRF protection disabled',
  category: 'security',
  severity: 'warning',
  scope: 'project',
  rationale:
    "SvelteKit rejects a form submission that comes from another site, which is what keeps a page elsewhere from posting to your actions and endpoints with a visitor's cookies; turning the check off leaves only the cookies' SameSite attribute in the way.",
  fix: FIX,
  async check(ctx: RuleContext): Promise<Result[]> {
    const off = ctx.project.csrfDisabled;
    const kitModules = ctx.kitModules ?? [];
    if (!off || !kitModules.some((m) => m.acceptsForms)) return [];
    const hooks = kitModules.filter((m) => /^src\/hooks\.server\.(ts|js)$/.test(m.file));
    if (hooks.some((m) => m.checksRequestOrigin || m.parseFailed)) return [];
    const provenance =
      off.line === undefined
        ? ' The value was resolved from the actual build, not read from a literal in the config.'
        : '';
    return [
      {
        id: 'security/csrf-disabled',
        category: 'security',
        severity: 'warning',
        detection: { presence: 'none', value: 'absent' },
        ...(off.file !== undefined ? { location: off.file } : {}),
        ...(off.line !== undefined ? { line: off.line } : {}),
        message: `${CAUSE[off.option]} turns off SvelteKit's cross-site check, so a form on any other site can submit to this app's actions and endpoints.${provenance}`,
        recommendation: RECOMMENDATION,
        docsUrl: docsUrlFor('security/csrf-disabled'),
        fix: { ...FIX }
      }
    ];
  }
};
