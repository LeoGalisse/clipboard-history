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
import {detectBackend, emitPaste} from './lib/paste.js';

export default class ClipboardHistoryExtension extends Extension {
  enable() {
    this._resumeTimeoutId = 0;
    this._pasteTimeoutId = 0;
    this._currentId = null;
    this._targetWindow = null;
    this._missingBackendNotified = false;
    this._paused = false;
    this._settings = this.getSettings();
    this._pasteBackend = detectBackend();

    const dir = GLib.build_filenamev([GLib.get_user_data_dir(), this.uuid]);
    this._storage = new Storage({
      dir,
      maxEntries: this._settings.get_int('max-entries'),
      maxPinned: this._settings.get_int('max-pinned'),
      maxImageBytes: this._settings.get_int('max-image-bytes'),
    });
    this._storage.load();

    this._maxEntriesId = this._settings.connect('changed::max-entries', () =>
      this._storage.setMaxEntries(this._settings.get_int('max-entries')));
    this._maxPinnedId = this._settings.connect('changed::max-pinned', () =>
      this._storage.setMaxPinned(this._settings.get_int('max-pinned')));

    this._monitor = new ClipboardMonitor(this._storage,
      () => ({
        excludeSecrets: this._settings.get_boolean('exclude-secrets'),
        paused: this._paused,
        excludeApps: this._settings.get_strv('exclude-apps'),
        excludePatterns: this._settings.get_strv('exclude-patterns'),
      }),
      id => { this._currentId = id; });
    this._monitor.enable();

    this._clipboard = St.Clipboard.get_default();
    this._popup = new HistoryPopup(this._storage, {
      onPick: (entry, opts) => this._applyEntry(entry, opts),
      getCurrentId: () => this._currentId,
      onBeforeOpen: () => { this._rememberFocus(); },
      onTogglePause: () => this.togglePause(),
      getPaused: () => this._paused,
      onOpenPrefs: () => this.openPrefs(),
      onToggleAutoPaste: () => this.toggleAutoPaste(),
      getAutoPaste: () => this._settings.get_boolean('auto-paste'),
    });

    Main.wm.addKeybinding(
      'toggle-history',
      this._settings,
      Meta.KeyBindingFlags.NONE,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      () => this._togglePopup());

    this._toggleHistoryId = this._settings.connect('changed::toggle-history', () => {
      Main.wm.removeKeybinding('toggle-history');
      Main.wm.addKeybinding(
        'toggle-history',
        this._settings,
        Meta.KeyBindingFlags.NONE,
        Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
        () => this._togglePopup());
    });
  }

  disable() {
    if (this._toggleHistoryId) {
      this._settings.disconnect(this._toggleHistoryId);
      this._toggleHistoryId = 0;
    }
    Main.wm.removeKeybinding('toggle-history');
    if (this._resumeTimeoutId) {
      GLib.Source.remove(this._resumeTimeoutId);
      this._resumeTimeoutId = 0;
    }
    if (this._pasteTimeoutId) {
      GLib.Source.remove(this._pasteTimeoutId);
      this._pasteTimeoutId = 0;
    }
    if (this._maxEntriesId) {
      this._settings.disconnect(this._maxEntriesId);
      this._maxEntriesId = 0;
    }
    if (this._maxPinnedId) {
      this._settings.disconnect(this._maxPinnedId);
      this._maxPinnedId = 0;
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
    this._targetWindow = null;
    this._pasteBackend = null;
    this._paused = false;   // session-scoped; reset for clarity
  }

  togglePause() {
    this._paused = !this._paused;
    this._popup?.updatePauseUI?.();
  }

  openPrefs() {
    // Extension base provides openPreferences() on Shell 45+; fall back to the CLI.
    if (typeof this.openPreferences === 'function') {
      this.openPreferences();
      return;
    }
    try {
      Gio.Subprocess.new(['gnome-extensions', 'prefs', this.uuid], Gio.SubprocessFlags.NONE);
    } catch (e) {
      logError(e, 'clipboard-history: open prefs');
    }
  }

  toggleAutoPaste() {
    this._settings.set_boolean('auto-paste', !this._settings.get_boolean('auto-paste'));
    this._popup?.updateAutoPasteUI?.();
  }

  _rememberFocus() {
    // The app window focused right before the popup grabbed the keyboard.
    this._targetWindow = global.display.get_focus_window();
  }

  _togglePopup() {
    if (this._popup.isOpen)
      this._popup.close();
    else
      this._popup.open();
  }

  _applyEntry(entry, opts = {}) {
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

    const autoPaste = this._settings.get_boolean('auto-paste');
    const copyOnly = opts.copyOnly || !autoPaste;

    // Restore focus to the original window regardless of paste (so manual Ctrl+V lands right too).
    const win = this._targetWindow;
    this._targetWindow = null;
    const isShell = !win || win.get_wm_class?.() === 'Gnome-shell';
    if (win && !isShell && typeof win.activate === 'function')
      win.activate(global.get_current_time());

    if (copyOnly) return;
    if (isShell) return;                     // never paste into the Shell itself
    if (!this._pasteBackend) {               // missing backend: surface ONCE
      if (!this._missingBackendNotified) {
        this._missingBackendNotified = true;
        Main.notify('Clipboard History',
          'Auto-paste needs ydotool or wtype. Falling back to copy-only.');
      }
      return;
    }
    // Image auto-paste is flaky; only emit for text. Image entries fall back to copy-only.
    if (entry.type !== 'text') return;
    // Small delay so the target window is focused before the synthetic Ctrl+V.
    this._pasteTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
      this._pasteTimeoutId = 0;
      if (!emitPaste(this._pasteBackend))
        logError(new Error('emitPaste failed'), 'clipboard-history: auto-paste');
      return GLib.SOURCE_REMOVE;
    });
  }
}
