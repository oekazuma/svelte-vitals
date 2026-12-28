import { join } from 'node:path';
import { pnpmWorkspaceGlobs } from '@svelte-vitals/core/internal';
import { discoverApps, isSvelteKitApp } from '../discover-apps.js';
import { RETIRED_ACTION } from '../github-actions.js';
import { detectPackageManager } from '../install/package-manager.js';
import { hasDep, parsePkg, type PkgJson } from '../pkg-json.js';
import { WORKFLOW_PATH } from './workflow.js';

/** The first release whose github reporter writes the job summary and repository-relative paths itself. */
export const WORKFLOW_MIN_CLI_VERSION = '0.57.0';

// The second spelling is how workflows referenced the action before it moved to its own repository.
const RETIRED_ACTION_REFS = [`${RETIRED_ACTION}@`, 'oekazuma/svelte-vitals/packages/action@'];

interface ReadIO {
  cwd: string;
  readFile(path: string): string | undefined;
}

type WorkspacePkg = (PkgJson & { workspaces?: unknown }) | undefined;

// pnpm also keeps plain settings in pnpm-workspace.yaml, so a single-package project can have one.
function isWorkspaceRoot(io: ReadIO, pkg: WorkspacePkg): boolean {
  return (
    pkg?.workspaces !== undefined ||
    pnpmWorkspaceGlobs(io.readFile(join(io.cwd, 'pnpm-workspace.yaml')) ?? '').length > 0
  );
}

// Compares the release triple only, so a prerelease or build of the minimum passes.
function isAtLeast(version: string, min: string): boolean {
  const parse = (v: string) => (v.split(/[-+]/)[0] ?? '').split('.').map(Number);
  const a = parse(version);
  const b = parse(min);
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/**
 * `existing` is the workflow file when it is left in place (no --force), undefined when it is
 * written. The other notes describe the generated run step, so they only apply to a written file.
 */
export function workflowNotes(io: ReadIO, existing: string | undefined, appPath?: string): string[] {
  if (existing !== undefined) {
    return RETIRED_ACTION_REFS.some((ref) => existing.includes(ref))
      ? [
          `! ${WORKFLOW_PATH} still calls ${RETIRED_ACTION}, which is retired. Re-run with --force to replace it with the CLI step.`
        ]
      : [];
  }
  const notes: string[] = [];
  const pkg = parsePkg(io.readFile(join(io.cwd, 'package.json'))) as WorkspacePkg;
  if (isWorkspaceRoot(io, pkg) && !hasDep(pkg, 'svelte-vitals')) {
    notes.push(
      appPath === undefined
        ? '! This is a workspace root. The svelte-vitals step runs the svelte-vitals installed here; if svelte-vitals is declared in an app instead, add working-directory: <app> to that step.'
        : `! This is a workspace root and its package.json does not declare svelte-vitals. The svelte-vitals step runs the svelte-vitals installed here; if svelte-vitals is installed only in ${appPath}, set working-directory: ${appPath} on that step and drop the path argument.`
    );
  } else if (pkg && !hasDep(pkg, 'svelte-vitals')) {
    // Without a package.json, `-D` would create one.
    const pm = detectPackageManager(io);
    notes.push(
      `! package.json does not declare svelte-vitals, and the svelte-vitals step runs the one installed in the project. Add it: ${pm} ${pm === 'npm' ? 'install' : 'add'} -D svelte-vitals`
    );
  }
  const installed = (
    parsePkg(io.readFile(join(io.cwd, 'node_modules/svelte-vitals/package.json'))) as { version?: unknown } | undefined
  )?.version;
  if (typeof installed === 'string' && !isAtLeast(installed, WORKFLOW_MIN_CLI_VERSION)) {
    notes.push(
      `! node_modules has svelte-vitals ${installed}. The workflow needs ${WORKFLOW_MIN_CLI_VERSION} or newer for the job summary and repository-relative annotations; update the devDependency.`
    );
  }
  return notes;
}

/** Without an app path the step resolves the app itself, and several apps make it exit 2. */
export async function appChoiceNote(
  io: ReadIO & { discoverApps?(cwd: string): Promise<string[]> },
  appPath: string | undefined
): Promise<string | undefined> {
  if (appPath !== undefined || isSvelteKitApp(io.readFile, io.cwd)) return undefined;
  const apps = await (io.discoverApps ?? discoverApps)(io.cwd).catch(() => []);
  if (apps.length < 2) return undefined;
  return `! Several SvelteKit apps were found (${apps.join(', ')}), and with no app path the svelte-vitals step exits 2. Add the app's path right after svelte-vitals in the step's command, or re-run svelte-vitals install --client ci-workflow --app <dir> --force.`;
}
