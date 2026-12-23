---
title: security/csrf-disabled · CSRF protection disabled
description: The SvelteKit config turns off the cross-site form check, so a form on any other site can submit to the app.
---

**Severity:** warning · **Category:** security

## What it checks

Flags a SvelteKit config that turns off the check on cross-site form submissions, in either form:

```js svelte.config.js
export default {
  kit: {
    csrf: {
      checkOrigin: false, // ❌ SvelteKit 2 (removed in SvelteKit 3)
      trustedOrigins: ['*'] // ❌ the same, in both
    }
  }
};
```

The config is read from the options passed to `sveltekit()` in `vite.config.*` when there are any, and from `svelte.config.*` otherwise, as SvelteKit 2 does. SvelteKit 3 reads only the former: there, `csrf` goes into `sveltekit({ … })`.

Not flagged:

- An app that takes no form submissions: no page with form `actions`, and no `+server` file with a `POST`, `PUT`, `PATCH`, `DELETE` or `fallback` export. Remote `form` functions are not counted.
- An app that checks requests itself: `src/hooks.server.*` reads the `Origin`, `Referer` or `Sec-Fetch-Site` header, or imports or names something after CSRF or the origin. The rule does not judge that check, so a hook that reads `Origin` only to set CORS headers silences it too.
- Where the config is read [from source](#mode-differences), a value that is not written as a literal, such as `checkOrigin: process.env.NODE_ENV === 'production'`.
- Where the config is read from source, a config that may end up different from what is written: an object changed after its declaration (`csrf.checkOrigin = true`), or one passed through a function other than Vite's `defineConfig`.
- An app that moves its routes or hooks with `kit.files`.

## Why it matters

A browser lets any page submit a form to any site, and may send the visitor's cookies along. SvelteKit answers such a submission with a 403 when its `Origin` is neither the app's own nor listed in `csrf.trustedOrigins`. Without that check, a page elsewhere can call your actions and endpoints from a visitor's browser.

What is left is the `SameSite` attribute of your cookies. SvelteKit's `cookies.set` uses `Lax`, which keeps a cookie out of most cross-site submissions. It does not protect a cookie set with `SameSite=None`, an action that needs no cookie (signing in, for example), or an app whose sibling subdomains are not all trusted, as those count as the same site.

## How to fix

Remove the override. If it was there because of a 403 ("Cross-site POST form submissions are forbidden"), fix the cause:

- **The app runs behind a proxy**, so it takes its own origin for another one. Tell it the public origin: the `ORIGIN` environment variable with `adapter-node`, or `paths.origin` in SvelteKit 3.
- **Another site posts forms to the app** (a payment page, a sign-in provider). List its origin:

```js svelte.config.js
export default {
  kit: {
    csrf: {
      trustedOrigins: ['https://checkout.example.com']
    }
  }
};
```

- **A server or a device posts forms to the app** (a webhook). It sends no `Origin`, so it cannot be listed. Have it send JSON if you can, which SvelteKit does not check. Otherwise turn the check off and make it yourself in `src/hooks.server`, leaving out that one path:

```ts src/hooks.server.ts
import { error, type Handle } from '@sveltejs/kit';

export const handle: Handle = async ({ event, resolve }) => {
  const { request, url } = event;
  const safe = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  if (!safe && url.pathname !== '/webhook' && request.headers.get('origin') !== url.origin) {
    error(403, 'Cross-site request');
  }
  return resolve(event);
};
```

In SvelteKit 3, import the `Handle` type from `@sveltejs/kit/hooks`.

This check is stricter than SvelteKit's: it covers every content type, so leave out the paths other servers call with JSON too. If you set `paths.origin`, compare with that origin instead of `url.origin`.

## Mode differences

The CLI and the live dashboard's static baseline read the config files from source, the first `vite.config.*` of the project included.

The Vite plugin's build pass judges the options SvelteKit runs the build with (SvelteKit 2.62+), so a value that is computed or passed through a function counts there as what it turned out to be, and a check that is off in the source but on in this build is not reported. The finding points at the line in the source when the option is a literal there. Otherwise it names the config file alone, or no file when two could hold the option. With an older SvelteKit, the build pass reads the source too, from the file given with `--config <file>` if there is one.

## Disabling

Put `// svelte-vitals-disable-next-line security/csrf-disabled` on the line above the option, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'security/csrf-disabled': 'off'
  }
};
```
