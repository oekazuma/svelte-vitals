import type { Config, Result } from '../types.js';
import { isPenalized } from '../rule.js';
import { effectiveSeverity } from '../summary.js';
import { messageText, ruleMetaById, severityToGithubLevel } from './shared.js';

/** Escape workflow-command message data (the text after `::`). */
function escapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Escape a workflow-command property value: message-data escapes plus `:` and `,`. */
function escapeProp(s: string): string {
  return escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

/** A workflow command that prints `message` as a run-level warning annotation. */
export function formatGithubWarning(message: string): string {
  return `::warning::${escapeData(message)}`;
}

/** The same as `formatGithubWarning`, as a notice: for a message that needs no action. */
export function formatGithubNotice(message: string): string {
  return `::notice::${escapeData(message)}`;
}

/**
 * Render penalized findings as GitHub Actions workflow commands (issue #18, design slice 5).
 * GitHub turns these into inline PR annotations and run-annotation entries. Returns '' when clean.
 * `mapLocation` rewrites `file=` only; annotations resolve paths against the repo root, which is
 * not the project root in a monorepo.
 */
export function formatGithubReport(
  results: Result[],
  config: Config,
  opts: { mapLocation?: (location: string) => string } = {}
): string {
  const penalized = results.filter((r) => isPenalized(r.detection, config.treatDynamicAs));
  const lines = penalized.map((r) => {
    const level = severityToGithubLevel(effectiveSeverity(r, config));
    const meta = ruleMetaById(r.id);
    const title = meta ? `${r.id}: ${meta.title}` : r.id;
    const props: string[] = [];
    if (r.location) {
      props.push(`file=${escapeProp(opts.mapLocation ? opts.mapLocation(r.location) : r.location)}`);
      if (r.line !== undefined) props.push(`line=${r.line}`);
    }
    props.push(`title=${escapeProp(title)}`);
    return `::${level} ${props.join(',')}::${escapeData(messageText(r))}`;
  });
  return lines.join('\n');
}
