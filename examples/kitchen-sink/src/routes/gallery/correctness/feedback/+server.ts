import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// correctness/swallowed-throw, both functions: the catch answers 500 in place of the 400 and of the redirect.
export const POST: RequestHandler = async ({ request }) => {
  try {
    const data = await request.formData();
    if (!data.get('message')) error(400, 'Write a message first.');
    redirect(303, '/gallery/correctness');
  } catch (err) {
    console.error(err);
    return new Response('Something went wrong', { status: 500 });
  }
};
