import type { Result, Severity } from '../../types.js';
import { docsUrlFor, type Rule, type RuleContext } from '../../rule.js';
import type { SuppressionDirective } from '../../component.js';
import { isSuppressed } from '../component-rule.js';
import { PENALIZED, PASS } from '../detection.js';
import { universalNeverSsr, universalOffServer, type KitModuleFacts } from '../../kit-module.js';
import { DOM_ONLY_GLOBALS } from '../../module-ast.js';

const ID = 'correctness/server-browser-global';
const DOCS_URL = docsUrlFor(ID);
const LABEL = 'Server-safe module code';
const RECOMMENDATION =
  'Move browser-only code into onMount or $effect (they never run on the server), or guard it with browser from $app/environment ($app/env in SvelteKit 3). A typeof check also works, except on navigator or sessionStorage, which Node defines.';

const HOOKS_RE = /(^|\/)hooks\.server\.(ts|js)$/;

export const onServer = (name: string) =>
  DOM_ONLY_GLOBALS.has(name) ? `where ${name} is not defined` : `where ${name} is missing or behaves differently`;

type Ref = { name: string; definedMember?: string; absentMember?: string };
const member = (r: Ref) => r.definedMember ?? r.absentMember;
const subject = (r: Ref) => (member(r) ? `${r.name}.${member(r)}` : r.name);
const serverClause = (r: Ref) =>
  r.definedMember
    ? "where it reads the server's value, not the browser's"
    : r.absentMember
      ? `where ${subject(r)} is undefined`
      : onServer(r.name);
const severityOf = (r: Ref): Severity => (member(r) ? 'warning' : 'critical');

const moduleMessage = (r: Ref) =>
  `${subject(r)} is accessed at module scope — ${
    DOM_ONLY_GLOBALS.has(r.name)
      ? `it does not exist on the server, so importing this file crashes SSR with "${r.name} is not defined"`
      : `importing this file during SSR runs it on the server, ${serverClause(r)}`
  }`;

function kitMessage(m: KitModuleFacts, r: KitModuleFacts['browserGlobalRefs'][number]): string {
  const always = 'server files always run on the server';
  if (r.inHandler)
    return `${subject(r)} is accessed in a load/handler — ${m.kind === 'server' ? always : 'it runs on the server during SSR'}, ${serverClause(r)}`;
  if (r.inInit || HOOKS_RE.test(m.file))
    return `${subject(r)} is accessed ${r.inInit ? 'in the init hook' : 'at module scope'} — it runs on the server at startup, ${serverClause(r)}`;
  return m.kind === 'server'
    ? `${subject(r)} is accessed at module scope — ${always}, ${serverClause(r)}`
    : moduleMessage(r);
}

/** Emit one file's PASS/PENALIZED results — same shapes as componentRule/kitModuleRule. */
function emitFile(
  out: Result[],
  file: string,
  issues: { line: number; message: string; severity: Severity }[],
  suppressions: SuppressionDirective[] | undefined
): void {
  const bad = issues.filter((b) => !(b.line > 0 && isSuppressed(suppressions, ID, b.line)));
  if (bad.length === 0) {
    out.push({
      id: ID,
      category: 'correctness',
      severity: 'critical',
      detection: PASS,
      route: file,
      // Uniform PASS-result attribution (design 2026-08-08-pass-result-location-design.md):
      // same location a penalized result for this file would carry.
      location: file,
      message: LABEL,
      recommendation: RECOMMENDATION,
      docsUrl: DOCS_URL
    });
    return;
  }
  for (const b of bad) {
    out.push({
      id: ID,
      category: 'correctness',
      severity: b.severity,
      detection: PENALIZED,
      route: file,
      location: file,
      ...(b.line > 0 ? { line: b.line } : {}),
      message: b.message,
      recommendation: RECOMMENDATION,
      docsUrl: DOCS_URL
    });
  }
}

/**
 * correctness/server-browser-global — browser globals read in server-executed MODULE code: module scope of
 * runes modules / `<script module>`, and Kit route/hooks files (top level, handler
 * bodies, the `init` hook). All of it runs on the server, where window and document
 * do not exist and a runtime may define any of the others. Instance-script reads are
 * correctness/instance-browser-global's (warning) territory. A custom check because the facts live on both channels.
 */
export const correctnessServerBrowserGlobal: Rule = {
  id: ID,
  title: 'Browser global in server module code',
  category: 'correctness',
  severity: 'critical',
  scope: 'component',
  rationale:
    'window, document and most other browser globals do not exist on the server, and the few a server runtime defines, such as navigator, behave differently there; a read of a navigator member whose value is used up where it is read (compared, negated, tested, or, for a string member Node defines, turned into a boolean or number by a string method) leaves nothing that can throw, only a value read on the server, or undefined, steering a branch, so it is a warning. The compiler does not catch a read in code the server runs — module scope, a load, action or endpoint, or a hook. Left uncaught, a read that throws fails every request that runs it with a 500, one at module scope of a route file usually fails the build, and one at the top level of hooks.server.ts or in its init hook stops the server from starting.',
  async check(ctx: RuleContext): Promise<Result[]> {
    const out: Result[] = [];
    for (const c of ctx.components ?? []) {
      const refs = (c.browserGlobalRefs ?? []).filter((r) => r.context === 'module');
      if (refs.length === 0) continue;
      emitFile(
        out,
        c.file,
        refs.map((r) => ({ line: r.line, message: moduleMessage(r), severity: severityOf(r) })),
        c.suppressions
      );
    }
    for (const m of ctx.kitModules ?? []) {
      // SvelteKit imports a universal file whose page options it cannot read statically (`ssr = dev`)
      // on the server, so its module scope runs there even when its route never server-renders.
      // A server file is always imported there, and its load and actions always run there.
      const neverSsr = universalNeverSsr(m, ctx);
      const refs = universalOffServer(m, ctx)
        ? []
        : (m.browserGlobalRefs ?? []).filter((r) => !(neverSsr && r.inHandler));
      if (refs.length === 0) continue;
      emitFile(
        out,
        m.file,
        refs.map((r) => ({ line: r.line, message: kitMessage(m, r), severity: severityOf(r) })),
        m.suppressions
      );
    }
    return out;
  }
};
