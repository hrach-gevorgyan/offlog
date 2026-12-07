// Quick add's text cut at what was understood, for lighting those words up.
import type { ParsedSpan, ParsedSpanKind } from '../nlpParse';

export function toSegments(t: string, spans: ParsedSpan[]) {
  const out: { text: string; kind: ParsedSpanKind | null }[] = [];
  let i = 0;
  for (const s of spans) {
    if (s.start > i) out.push({ text: t.slice(i, s.start), kind: null });
    out.push({ text: t.slice(s.start, s.end), kind: s.kind });
    i = s.end;
  }
  // A trailing space keeps the mirror's scroll range at least the input's.
  out.push({ text: t.slice(i) + ' ', kind: null });
  return out;
}
