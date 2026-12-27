---
'svelte-vitals': minor
---

New rule `correctness/missing-cleanup` (warning): reports a `setInterval` whose id is thrown away, and a listener on `window`, `document` or another page-wide object that nothing in the component can remove or does remove. Both stay after the component is gone, and each new mount adds another. The root layout and components only it uses are left out.
