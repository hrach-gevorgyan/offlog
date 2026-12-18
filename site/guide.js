// Guide search: hides how-tos that don't match every typed word, opens the
// ones that do, and hides topics left empty. Works without it: all visible.
const box = document.getElementById('find');
const items = [...document.querySelectorAll('.howtos details')];
const topics = [...document.querySelectorAll('.topic')];
const none = document.getElementById('none');
const count = document.getElementById('count');
const text = new Map(items.map(d => [d, d.textContent.toLowerCase()]));

function filter() {
  const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const d of items) {
    const hit = words.every(w => text.get(d).includes(w));
    d.hidden = !hit;
    if (hit) shown++;
    if (words.length) d.open = hit && shown <= 3;
  }
  for (const t of topics) t.hidden = !t.querySelector('details:not([hidden])');
  none.hidden = shown > 0;
  count.textContent = words.length ? `${shown} ${shown === 1 ? 'answer' : 'answers'}` : '';
}

if (box) {
  box.addEventListener('input', filter);
  const q = new URLSearchParams(location.search).get('q');
  if (q) { box.value = q; filter(); }
}

// A link to #some-howto opens that answer.
function openHash() {
  const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (el && el.tagName === 'DETAILS') el.open = true;
}
window.addEventListener('hashchange', openHash);
openHash();
