// Single capture-time gate. Composes (in order): secret/unsupported decision from
// mime.js, session pause, per-app exclusions, text-only regex exclusions.
// Returns {capture: boolean, reason?: string}. NEVER includes the matched content.
export function shouldCapture({decision, paused = false, sourceApp = null,
                               excludeApps = [], excludePatterns = [], text = null}) {
  if (decision.action === 'skip') return {capture: false, reason: decision.reason};
  if (paused) return {capture: false, reason: 'paused'};
  if (sourceApp && excludeApps.includes(sourceApp))
    return {capture: false, reason: 'excluded-app'};
  if (decision.action === 'text' && typeof text === 'string') {
    for (const p of excludePatterns) {
      let re;
      try { re = new RegExp(p); } catch (_) { continue; }   // invalid pattern: ignore
      if (re.test(text)) return {capture: false, reason: 'excluded-pattern'};
    }
  }
  return {capture: true};
}
