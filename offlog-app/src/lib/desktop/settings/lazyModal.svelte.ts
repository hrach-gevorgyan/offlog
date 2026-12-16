import { get } from 'svelte/store';
import { showError } from '../../store';
import { openLayers } from '../../modalStack';
import { panelOpened } from '../openPanels';

// A manager opened from Settings (Spaces, Tags, Fields, Archived projects).
// Each needs the same two things: an error-handled, reentrancy-guarded lazy
// import (an unguarded import that rejects leaves it stuck shut with no
// feedback), and `session` folded into its {#key} in the template — every
// manager calls closeOnBack(), so a fast reopen would otherwise revive an
// instance whose requestClose is already spent and can never close again.
export class LazyModal<C> {
  comp = $state.raw<C | null>(null);
  show = $state(false);
  /** From open() until the manager says it closed; it takes Escape meanwhile. */
  active = false;
  session = $state(0);
  // Layers open underneath; back down to it, this one is on its way out.
  private base = 0;
  private again = false;
  private release: (() => void) | null = null;
  private load: () => Promise<C>;
  private failMessage: string;

  constructor(load: () => Promise<C>, failMessage: string) {
    this.load = load;
    this.failMessage = failMessage;
  }

  /** Open and staying: another open() would do nothing. */
  get staying() { return this.active && !(this.show && get(openLayers) <= this.base); }

  open = async () => {
    // Asked for while its exit still plays: opened again once it is gone.
    if (this.active) { this.again = !this.staying; return; }
    this.active = true;
    try {
      if (!this.comp) this.comp = await this.load();
      this.session++;
      this.base = get(openLayers);
      this.release = panelOpened();
      this.show = true;
    } catch {
      this.active = false;
      showError(this.failMessage);
    }
  };

  closed = () => {
    this.show = false; this.active = false;
    this.release?.(); this.release = null;
    if (this.again) { this.again = false; this.open(); }
  };
}
