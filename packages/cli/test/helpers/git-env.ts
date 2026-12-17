import { beforeEach } from 'vitest';

// Exported by the caller (a git hook does), any of these overrides `cwd`: fixture git calls and
// the source under test would read and write the caller's repository instead of the temp one.
// The list is `git rev-parse --local-env-vars` plus the discovery variables it leaves out.
const REPO_LOCATION_VARS = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM'
];

function stripRepoLocationVars(): void {
  for (const name of REPO_LOCATION_VARS) delete process.env[name];
}

stripRepoLocationVars();
beforeEach(stripRepoLocationVars);
