export function entryLabel(entry) {
  return entry.type === 'text' ? (entry.text ?? '') : `image • ${entry.ts}`;
}

// The single source of truth for VISIBLE order: pinned entries first (preserving
// their relative order), then the unpinned recency timeline. Digit-select and
// keyboard nav both index into this flat array.
export function orderForView(entries) {
  const pinned = entries.filter(e => e.pinned);
  const rest = entries.filter(e => !e.pinned);
  return [...pinned, ...rest];
}

export function filterEntries(entries, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q)
    return entries;
  return entries.filter(e => entryLabel(e).toLowerCase().includes(q));
}
