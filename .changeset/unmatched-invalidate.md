---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/unmatched-invalidate` (warning): reports `invalidate('app:items')` when no `load` of the app calls `depends('app:items')`. SvelteKit then reruns nothing and reports nothing, so the page keeps showing the data from before the change. Only custom keys are judged, not paths or http URLs.
