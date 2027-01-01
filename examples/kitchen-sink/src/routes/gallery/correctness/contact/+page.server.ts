import { fail } from '@sveltejs/kit';
import type { Actions } from './$types';

// SvelteKit does not prerender a page that has actions.
export const prerender = false;

export const actions: Actions = {
  send: async ({ request }) => {
    const message = (await request.formData()).get('message');
    // correctness/misused-fail: without return, an empty message is sent as well.
    if (!message) fail(400, { missing: true });
    return { sent: message };
  }
};
