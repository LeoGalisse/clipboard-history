// Mime types password managers attach to mark concealed content.
const SECRET_MIMES = [
  'x-kde-passwordManagerHint',
  'application/x-secret',
  'text/x-moz-password',
];

export function isSecret(mimeTypes) {
  return mimeTypes.some(m => SECRET_MIMES.includes(m));
}

// Returns {action: 'image' | 'text' | 'skip', reason?: string}.
export function decideCapture(mimeTypes, {excludeSecrets = true} = {}) {
  if (excludeSecrets && isSecret(mimeTypes))
    return {action: 'skip', reason: 'secret'};
  if (mimeTypes.includes('image/png'))
    return {action: 'image'};
  if (mimeTypes.some(m => m.startsWith('text/')))
    return {action: 'text'};
  return {action: 'skip', reason: 'unsupported'};
}
