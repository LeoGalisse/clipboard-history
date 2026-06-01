import Meta from 'gi://Meta';
import St from 'gi://St';

import {decideCapture} from './mime.js';
import {shouldCapture} from './captureGate.js';

export class ClipboardMonitor {
  // storage: Storage instance.
  // getSettings: () => ({excludeSecrets: boolean, paused: boolean,
  //   excludeApps: string[], excludePatterns: string[]}).
  // onCapture: (currentId: string|null) => void — id of the entry now on the
  //   clipboard (null when the clipboard holds content we didn't store).
  constructor(storage, getSettings, onCapture = null) {
    this._storage = storage;
    this._getSettings = getSettings;
    this._onCapture = onCapture;
    this._selection = global.display.get_selection();
    this._clipboard = St.Clipboard.get_default();
    this._ownerChangedId = 0;
    this._busy = false;
  }

  enable() {
    this._ownerChangedId = this._selection.connect('owner-changed', (sel, type) => {
      if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
        this._onClipboardChanged();
    });
  }

  disable() {
    if (this._ownerChangedId) {
      this._selection.disconnect(this._ownerChangedId);
      this._ownerChangedId = 0;
    }
  }

  // Suspend capture while we set the clipboard ourselves (avoids echo).
  suspend() {
    this._busy = true;
  }

  resume() {
    this._busy = false;
  }

  _onClipboardChanged() {
    if (this._busy)
      return;
    const mimeTypes = this._clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD);
    const {excludeSecrets, paused, excludeApps, excludePatterns} = this._getSettings();
    const decision = decideCapture(mimeTypes, {excludeSecrets});
    // Capture the source app synchronously: focus may change before the async read returns.
    const sourceApp = global.display.get_focus_window()?.get_wm_class?.() ?? null;

    if (decision.action === 'image') {
      if (!shouldCapture({decision, paused, sourceApp, excludeApps, excludePatterns}).capture) {
        this._onCapture?.(null);
        return;
      }
      this._clipboard.get_content(St.ClipboardType.CLIPBOARD, 'image/png', (cb, bytes) => {
        const data = bytes?.get_data();
        if (data && data.length) {
          this._storage?.addImage(data);
          this._onCapture?.(this._storage?.entries[0]?.id ?? null);
        }
      });
    } else if (decision.action === 'text') {
      this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (cb, text) => {
        if (!text)
          return;
        if (!shouldCapture({decision, paused, sourceApp, excludeApps, excludePatterns, text}).capture) {
          this._onCapture?.(null);
          return;
        }
        this._storage?.addText(text);
        this._onCapture?.(this._storage?.entries[0]?.id ?? null);
      });
    } else {
      // Clipboard now holds content we don't store (secret/unsupported); no
      // history entry matches it.
      this._onCapture?.(null);
    }
  }
}
