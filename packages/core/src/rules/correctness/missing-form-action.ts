import type { RuleContext } from '../../rule.js';
import { componentRule } from '../component-rule.js';

const PAGE_RE = /^(.*\/)\+page(?:@[^/]*)?\.svelte$/;

/** Why submitting to `?/name` from `file` fails, or undefined when it works or the source cannot tell. */
function failure(name: string, file: string, ctx: RuleContext): string | undefined {
  if (name === 'default')
    return '"?/default" is refused: SvelteKit reserves that name, and a form without an action attribute posts to the default action';
  // A layout or a component posts to whichever page it is on.
  const dir = PAGE_RE.exec(file)?.[1];
  if (dir === undefined || !ctx.sourceFiles) return undefined;
  const servers = ctx.sourceFiles.filter((f) => f.startsWith(`${dir}+page.server.`));
  if (servers.length === 0)
    return `No action named "${name}": this page has no +page.server file, so submitting answers 405`;
  const module = ctx.kitModules?.find((m) => m.formActions && servers.includes(m.file));
  if (!module || module.formActions!.includes(name)) return undefined;
  const base = module.file.slice(dir.length);
  if (!module.acceptsForms) return `No action named "${name}": ${base} exports no actions, so submitting answers 405`;
  return module.formActions!.length === 0
    ? `No action named "${name}": the actions of ${base} are empty, so submitting answers 404`
    : `No action named "${name}" in ${base}, which has ${module.formActions!.join(', ')}: submitting answers 404`;
}

/**
 * correctness/missing-form-action — a form or a submit button that names an action (`?/create`) its page does not
 * export. Only a page is judged, and only against an `actions` object whose names are all in the source.
 */
export const correctnessMissingFormAction = componentRule({
  id: 'correctness/missing-form-action',
  title: 'Form posts to an action the page does not have',
  category: 'correctness',
  severity: 'warning',
  label: 'Form actions exist',
  rationale:
    'A form with action="?/create" posts to the action of that name in the +page.server file next to its page. When there is none, SvelteKit answers 404, or 405 when the page has no actions at all, and nothing the visitor entered is saved. Neither the compiler nor the type check compares the two names, so a renamed or forgotten action only shows when somebody submits the form.',
  recommendation: "Add the action to the page's actions, or correct the name in the form.",
  fix: {
    description: 'Give the action the name the form posts to.',
    snippet:
      '// src/routes/items/+page.server.ts, for <form method="POST" action="?/create">\nexport const actions = {\n  create: async ({ request }) => {\n    const data = await request.formData();\n    // …\n  }\n};',
    lang: 'ts'
  },
  applies: (c, _o, ctx) => (c.formActions ?? []).some((f) => failure(f.name, c.file, ctx) !== undefined),
  bad: (c, _o, ctx) =>
    c.formActions!.flatMap((f) => {
      const message = failure(f.name, c.file, ctx);
      return message === undefined ? [] : [{ line: f.line, message }];
    })
});
