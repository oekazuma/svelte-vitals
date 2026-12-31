import type { Actions } from './$types';

// SvelteKit does not prerender a page that has actions.
export const prerender = false;

export const actions: Actions = {
  send: async ({ request }) => ({ sent: (await request.formData()).get('message') })
};
