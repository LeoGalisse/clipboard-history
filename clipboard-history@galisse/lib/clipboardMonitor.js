import Meta from 'gi://Meta';
import St from 'gi://St';

import {decideCapture} from './mime.js';

export class ClipboardMonitor {
  // storage: Storage instance.
  // getSettings: () => ({excludeSecrets: boolean}).
  constructor(storage, getSettings) {
    this._storage = storage;
    this._getSettings = getSettings;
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
    const {excludeSecrets} = this._getSettings();
    const decision = decideCapture(mimeTypes, {excludeSecrets});

    if (decision.action === 'image') {
      this._clipboard.get_content(St.ClipboardType.CLIPBOARD, 'image/png', (cb, bytes) => {
        const data = bytes?.get_data();
        if (data && data.length)
          this._storage?.addImage(data);
      });
    } else if (decision.action === 'text') {
      this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (cb, text) => {
        if (text)
          this._storage?.addText(text);
      });
    }
  }
}
