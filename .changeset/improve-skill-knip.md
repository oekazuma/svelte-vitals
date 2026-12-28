---
'svelte-vitals': minor
---

The `improve-svelte` skill now covers unused exports and dependencies, which svelte-vitals has no rule for. When the project has Knip installed, the skill runs that copy read-only, checks each entry against the code, and reports what remains as one low-priority finding. It never installs Knip. Without it, the skill asks before a one-off `npx knip` run.
