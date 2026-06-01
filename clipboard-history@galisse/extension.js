import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Storage} from './lib/storage.js';
import {ClipboardMonitor} from './lib/clipboardMonitor.js';
import {HistoryPopup} from './lib/historyPopup.js';

export default class ClipboardHistoryExtension extends Extension {
  enable() {
    this._resumeTimeoutId = 0;
    this._currentId = null;
    this._settings = this.getSettings();

    const dir = GLib.build_filenamev([GLib.get_user_data_dir(), this.uuid]);
    this._storage = new Storage({
      dir,
      maxEntries: this._settings.get_int('max-entries'),
      maxImageBytes: this._settings.get_int('max-image-bytes'),
    });
    this._storage.load();

    this._maxEntriesId = this._settings.connect('changed::max-entries', () =>
      this._storage.setMaxEntries(this._settings.get_int('max-entries')));

    this._monitor = new ClipboardMonitor(this._storage,
      () => ({excludeSecrets: this._settings.get_boolean('exclude-secrets')}),
      id => { this._currentId = id; });
    this._monitor.enable();

    this._clipboard = St.Clipboard.get_default();
    this._popup = new HistoryPopup(this._storage, entry => this._applyEntry(entry),
      () => this._currentId);

    Main.wm.addKeybinding(
      'toggle-history',
      this._settings,
      Meta.KeyBindingFlags.NONE,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      () => this._togglePopup());
  }

  disable() {
    Main.wm.removeKeybinding('toggle-history');
    if (this._resumeTimeoutId) {
      GLib.Source.remove(this._resumeTimeoutId);
      this._resumeTimeoutId = 0;
    }
    if (this._maxEntriesId) {
      this._settings.disconnect(this._maxEntriesId);
      this._maxEntriesId = 0;
    }
    this._monitor?.disable();
    this._monitor = null;
    this._popup?.close();
    this._popup?.destroy();
    this._popup = null;
    this._clipboard = null;
    this._storage = null;
    this._settings = null;
    this._currentId = null;
  }

  _togglePopup() {
    if (this._popup.isOpen)
      this._popup.close();
    else
      this._popup.open();
  }

  _applyEntry(entry) {
    if (this._resumeTimeoutId) {
      GLib.Source.remove(this._resumeTimeoutId);
      this._resumeTimeoutId = 0;
    }
    this._monitor.suspend();
    this._currentId = entry.id;
    if (entry.type === 'image') {
      const path = this._storage.imagePath(entry);
      const [ok, bytes] = GLib.file_get_contents(path);
      if (ok)
        this._clipboard.set_content(St.ClipboardType.CLIPBOARD, 'image/png', new GLib.Bytes(bytes));
      else
        logError(new Error(`cannot read image: ${path}`), 'clipboard-history: apply image');
    } else {
      this._clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
    }
    this._resumeTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
      this._resumeTimeoutId = 0;
      this._monitor?.resume();
      return GLib.SOURCE_REMOVE;
    });
  }
}
