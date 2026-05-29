export function entryLabel(entry) {
  return entry.type === 'text' ? (entry.text ?? '') : `image • ${entry.ts}`;
}

export function filterEntries(entries, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q)
    return entries;
  return entries.filter(e => entryLabel(e).toLowerCase().includes(q));
}
