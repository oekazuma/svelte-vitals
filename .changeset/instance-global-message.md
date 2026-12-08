---
'svelte-vitals': patch
---

`correctness/instance-browser-global`'s message calls only `window` and `document` undefined on the server. Every other global, such as `navigator`, `localStorage` and `history`, is said to be missing or to behave differently there, as `correctness/server-browser-global` already says, since a server runtime may define it. The rationale no longer says `localStorage` does not exist on the server. No finding or suppression key changes.
