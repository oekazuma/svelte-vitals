---
'svelte-vitals': minor
---

New rule `security/csrf-disabled` (warning): reports a SvelteKit config that turns off the cross-site form check, with `csrf.checkOrigin: false` or `'*'` in `csrf.trustedOrigins`. It is silent for an app that takes no form submissions, and for one whose `src/hooks.server` checks the request's origin itself.
