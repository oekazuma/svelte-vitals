import type { PageLoad } from './$types';

export const load: PageLoad = ({ depends }) => {
  depends('app:clock');
  return { checkedAt: new Date().toISOString() };
};
