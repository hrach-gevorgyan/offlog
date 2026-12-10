import { showError } from '../../store';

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
  private load: () => Promise<C>;
  private failMessage: string;

  constructor(load: () => Promise<C>, failMessage: string) {
    this.load = load;
    this.failMessage = failMessage;
  }

  open = async () => {
    if (this.active) return;
    this.active = true;
    try {
      if (!this.comp) this.comp = await this.load();
      this.session++;
      this.show = true;
    } catch {
      this.active = false;
      showError(this.failMessage);
    }
  };

  closed = () => { this.show = false; this.active = false; };
}
