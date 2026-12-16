// The computer switched off, or Wi-Fi gone, while a sync request was on its way.
// PouchDB leaves some of those failures to no one, so they arrive as unhandled:
// being away is normal and the sync status already says it, so no error shows.
// Strict on purpose: any other TypeError is a bug that must be seen. The words
// are Chromium's, Node's, Safari's and Firefox's.
export function connectionLost(reason: unknown): boolean {
  return reason instanceof Error && reason.name === 'TypeError'
    && /^(Failed to fetch|fetch failed|network error|Load failed|NetworkError when attempting to fetch resource\.?)$/i.test(reason.message);
}
