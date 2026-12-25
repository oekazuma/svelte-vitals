---
'svelte-vitals': patch
---

The commands the `svelte-vitals` skill and the Cursor rules hand to an agent no longer name `.` as the path. An explicit path turns off app detection, so at the root of a repository whose SvelteKit app lives in a subfolder they exited `2` instead of finding it. To update an installed copy, run `npx skills add oekazuma/svelte-vitals` for the skill and `svelte-vitals install --refresh` for the Cursor rules.
