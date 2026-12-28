---
'svelte-vitals': patch
---

`ci install` no longer takes a single-package project for a workspace root because it has a `pnpm-workspace.yaml` with settings such as `catalog` and no `packages`. When `package.json` does not declare `svelte-vitals`, such a project now gets the note that says how to add it.
