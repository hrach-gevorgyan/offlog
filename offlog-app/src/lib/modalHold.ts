// modalOpen stays true while anything holds it. A count, not a saved "previous
// value": two holders that overlap and close out of order would restore true
// with nothing open.
import { modalOpen } from './store';

let holds = 0;
export function holdModal(): () => void {
  holds++;
  modalOpen.set(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--holds === 0) modalOpen.set(false);
  };
}
