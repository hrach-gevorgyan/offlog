// A phone held sideways: the same test as the landscape rules in the styles.
import { readable } from 'svelte/store';

const QUERY = '(orientation: landscape) and (max-height: 500px)';
export const sideways = readable(false, set => {
  const mq = typeof window !== 'undefined' ? window.matchMedia?.(QUERY) : undefined;
  if (!mq) return;
  const on = () => set(mq.matches);
  on();
  mq.addEventListener('change', on);
  return () => mq.removeEventListener('change', on);
});
