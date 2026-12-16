// Android's font size reaches the page as bigger text in boxes that stay the
// same size, and no media query tells. A probe does: its computed size is its
// own 100px times the zoom. From "Large" up, bigText.css lets things wrap; at
// the largest sizes it also puts what sat side by side underneath.
const BIG = 1.25, HUGE = 1.6;

export function watchTextSize(): () => void {
  const probe = document.createElement('span');
  probe.className = 'text-probe';
  probe.textContent = 'x';
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  const read = () => {
    const scale = parseFloat(getComputedStyle(probe).fontSize) / 100 || 1;
    document.body.classList.toggle('big-text', scale >= BIG);
    document.body.classList.toggle('huge-text', scale >= HUGE);
    // Undoes part of the zoom where a label has no room to grow (the tab bar).
    document.body.style.setProperty('--text-zoom', String(scale));
  };
  read();
  // The probe grows with the text, so this hears a change made while open.
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
  ro?.observe(probe);
  return () => { ro?.disconnect(); probe.remove(); document.body.classList.remove('big-text', 'huge-text'); };
}
