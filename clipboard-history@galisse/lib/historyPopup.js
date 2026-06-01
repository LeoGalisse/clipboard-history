import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {filterEntries, entryLabel, orderForView} from './filter.js';

const THUMB = 40;

export const HistoryPopup = GObject.registerClass(
class HistoryPopup extends St.Widget {
  // storage: Storage instance. callbacks: an object with these keys:
  //   onPick: (entry, {copyOnly}) => void.
  //   getCurrentId: () => string|null — id of the entry currently on the clipboard.
  //   onBeforeOpen: () => void — called just before pushModal; snapshot focus here.
  //   onTogglePause: () => void — flip the session capture-pause flag.
  //   getPaused: () => boolean — current session capture-pause state.
  //   onOpenPrefs: () => void — open the extension preferences window.
  //   onToggleAutoPaste: () => void — flip the auto-paste setting.
  //   getAutoPaste: () => boolean — current auto-paste setting value.
  _init(storage, callbacks = {}) {
    // The popup is a full-monitor, transparent, reactive backdrop; the actual
    // content lives in a centered child box. Grabbing the backdrop (not the
    // box) means clicks anywhere on the monitor land on an actor we own, so a
    // click outside the box can dismiss the popup.
    super._init({
      style_class: 'cliphist-backdrop',
      reactive: true,
      can_focus: true,
      layout_manager: new Clutter.BinLayout(),
    });
    this._storage = storage;
    const {onPick, getCurrentId, onBeforeOpen, onTogglePause, getPaused,
           onOpenPrefs, onToggleAutoPaste, getAutoPaste} = callbacks;
    this._onPick = onPick;
    this._getCurrentId = getCurrentId;
    this._onBeforeOpen = onBeforeOpen;
    this._onTogglePause = onTogglePause;
    this._getPaused = getPaused;
    this._onOpenPrefs = onOpenPrefs;
    this._onToggleAutoPaste = onToggleAutoPaste;
    this._getAutoPaste = getAutoPaste;
    this._currentId = null;
    this._entries = [];
    this._filtered = [];
    this._rows = [];
    this._selected = 0;
    this._isOpen = false;
    this._grab = null;
    this._flashId = 0;
    this._confirmBar = null;

    this._box = new St.BoxLayout({
      vertical: true,
      style_class: 'cliphist-popup',
      reactive: true,
      can_focus: true,
      x_align: Clutter.ActorAlign.CENTER,
      y_align: Clutter.ActorAlign.CENTER,
    });
    this.add_child(this._box);

    // Control row (pause / auto-paste / gear). x_expand:false keeps it sized to
    // its content (St.BoxLayout otherwise inherits expand from its children and
    // stretches full-width, defeating the centring); x_align:CENTER then lets
    // the BinLayout wrapper below centre it — the same mechanism `this` uses to
    // centre `_box` on screen.
    this._header = new St.BoxLayout({
      style_class: 'cliphist-header',
      x_expand: false,
      x_align: Clutter.ActorAlign.CENTER,
      y_align: Clutter.ActorAlign.CENTER,
    });
    this._pauseBtn = new St.Button({style_class: 'cliphist-pause-btn'});
    this._pauseBtn.connect('clicked', () => {
      this._onTogglePause?.();
      return Clutter.EVENT_STOP;
    });
    this._header.add_child(this._pauseBtn);

    this._autoPasteBtn = new St.Button({style_class: 'cliphist-autopaste-btn'});
    this._autoPasteBtn.connect('clicked', () => {
      this._onToggleAutoPaste?.();
      return Clutter.EVENT_STOP;
    });
    this._header.add_child(this._autoPasteBtn);

    this._gearBtn = new St.Button({style_class: 'cliphist-gear',
      child: new St.Icon({icon_name: 'emblem-system-symbolic', icon_size: 16})});
    this._gearBtn.connect('clicked', () => {
      this.close();
      this._onOpenPrefs?.();
      return Clutter.EVENT_STOP;
    });
    this._header.add_child(this._gearBtn);

    // Full-width wrapper whose BinLayout centres the content-sized control row.
    this._headerWrap = new St.Widget({
      x_expand: true,
      layout_manager: new Clutter.BinLayout(),
    });
    this._headerWrap.add_child(this._header);

    // Initialise the pause button label now so it reads correctly even before
    // the popup is first opened. _getPaused is already stored above; updatePauseUI
    // uses optional-chaining (?.) so this is safe if getPaused was not supplied.
    this.updatePauseUI();
    this.updateAutoPasteUI();

    this._search = new St.Entry({
      style_class: 'cliphist-search',
      hint_text: 'Search clipboard…',
      can_focus: true,
      x_expand: true,
    });
    this._search.clutter_text.connect('text-changed', () => this._refilter());
    this._search.clutter_text.connect('key-press-event', (a, e) => this._onKey(e));
    this._box.add_child(this._search);

    this._scroll = new St.ScrollView({style_class: 'cliphist-scroll', y_expand: true});
    this._list = new St.BoxLayout({vertical: true, style_class: 'cliphist-list'});
    this._scroll.add_child(this._list);
    this._box.add_child(this._scroll);

    this._clearBtn = new St.Button({label: 'Clear all', style_class: 'cliphist-clear'});
    this._clearBtn.connect('clicked', () => {
      this._confirmClear();
      return Clutter.EVENT_STOP;
    });
    this._box.add_child(this._clearBtn);

    // Control row (pause / auto-paste / gear) sits beneath "Clear all".
    this._box.add_child(this._headerWrap);

    // A press outside the content box (i.e. on the surrounding backdrop) is a
    // click outside the popup — dismiss. Coordinate test rather than event
    // source, so it works regardless of which descendant reports as source.
    this.connect('button-press-event', (actor, event) => {
      const [ex, ey] = event.get_coords();
      const [bx, by] = this._box.get_transformed_position();
      const bw = this._box.get_width();
      const bh = this._box.get_height();
      const inside = ex >= bx && ex <= bx + bw && ey >= by && ey <= by + bh;
      if (!inside) {
        this.close();
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    });

    Main.layoutManager.addChrome(this);
    this.hide();
  }

  get isOpen() {
    return this._isOpen;
  }

  updatePauseUI() {
    const paused = this._getPaused?.() ?? false;
    this._pauseBtn.set_label(paused ? 'Capture: off' : 'Capture: on');
  }

  updateAutoPasteUI() {
    const on = this._getAutoPaste?.() ?? false;
    this._autoPasteBtn.set_label(on ? 'Auto-paste: on' : 'Auto-paste: off');
  }

  open() {
    if (this._isOpen)
      return;
    if (this._confirmBar)
      this._dismissConfirm();
    this._entries = this._storage.load();
    this._search.set_text('');
    this._selected = 0;
    this._position();
    this.show();
    this._onBeforeOpen?.();
    this._grab = Main.pushModal(this, {actionMode: Shell.ActionMode.NORMAL});
    if (!this._grab) {
      this.hide();
      return;
    }
    this._isOpen = true;
    global.stage.set_key_focus(this._search.clutter_text);
    // Start with the entry that's currently on the clipboard selected, so it
    // wears the selected-row background. Falls back to the newest (index 0).
    this._currentId = this._getCurrentId ? this._getCurrentId() : null;
    this._selected = 0;
    this._refilter();
    const sel = this._filtered.findIndex(e => e.id === this._currentId);
    this._selected = sel >= 0 ? sel : 0;
    this._highlight();
    this.updatePauseUI();
    this.updateAutoPasteUI();
  }

  close() {
    if (this._flashId) {
      GLib.Source.remove(this._flashId);
      this._flashId = 0;
    }
    if (this._confirmBar)
      this._dismissConfirm();
    if (!this._isOpen)
      return;
    this._isOpen = false;
    if (this._grab) {
      Main.popModal(this._grab);
      this._grab = null;
    }
    this.hide();
  }

  vfunc_destroy() {
    this.close();
    Main.layoutManager.removeChrome(this);
    super.vfunc_destroy();
  }

  _position() {
    const mon = Main.layoutManager.primaryMonitor;
    this.set_position(mon.x, mon.y);
    this.set_size(mon.width, mon.height);
    const w = Math.min(640, Math.floor(mon.width * 0.5));
    const h = Math.min(520, Math.floor(mon.height * 0.6));
    this._box.set_size(w, h);
  }

  _refilter() {
    this._filtered = orderForView(filterEntries(this._entries, this._search.get_text()));
    if (this._selected >= this._filtered.length)
      this._selected = Math.max(0, this._filtered.length - 1);
    this._rebuild();
  }

  _rebuild() {
    this._list.destroy_all_children();
    this._rows = [];
    if (!this._filtered.length) {
      const msg = this._search.get_text().trim()
        ? 'No matches'
        : "Nothing copied yet — copy something and it'll show up here";
      this._list.add_child(new St.Label({
        text: msg, style_class: 'cliphist-empty',
        x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
      }));
      this._highlight();   // safe no-op with zero rows
      return;
    }
    const hasPinned = this._filtered.some(e => e.pinned);
    let pinnedHeaderDone = false, recentHeaderDone = false;
    this._filtered.forEach((entry, i) => {
      if (hasPinned && entry.pinned && !pinnedHeaderDone) {
        this._list.add_child(this._sectionHeader('Pinned')); pinnedHeaderDone = true;
      }
      if (hasPinned && !entry.pinned && !recentHeaderDone) {
        this._list.add_child(this._sectionHeader('Recent')); recentHeaderDone = true;
      }
      const row = this._makeRow(entry, i);
      this._list.add_child(row);
      this._rows.push(row);
    });
    this._highlight();
  }

  _sectionHeader(text) {
    return new St.Label({text, style_class: 'cliphist-section-header', reactive: false});
  }

  _makeRow(entry, i) {
    // track_hover drives the St `:hover` pseudo-class (accounting for child
    // actors), giving a hover highlight separate from keyboard selection.
    const row = new St.BoxLayout({style_class: 'cliphist-row', reactive: true,
                                  track_hover: true, x_expand: true});
    if (i < 9) {
      row.add_child(new St.Label({text: String(i + 1), style_class: 'cliphist-index',
                                  y_align: Clutter.ActorAlign.CENTER}));
    }
    if (entry.type === 'image') {
      const thumb = this._thumbnail(entry);
      if (thumb)
        row.add_child(thumb);
      row.add_child(new St.Label({text: entryLabel(entry), x_expand: true,
                                  y_align: Clutter.ActorAlign.CENTER}));
    } else {
      const preview = entry.text.replace(/\s+/g, ' ').slice(0, 120);
      row.add_child(new St.Label({text: preview, x_expand: true,
                                  y_align: Clutter.ActorAlign.CENTER}));
    }
    const pin = new St.Button({label: entry.pinned ? '📌' : '📍', style_class: 'cliphist-pin'});
    pin.connect('clicked', () => {
      this._storage.setPinned(entry.id, !entry.pinned);
      this._entries = this._storage.entries;
      this._refilter();
      return Clutter.EVENT_STOP;
    });
    row.add_child(pin);
    const del = new St.Button({label: '✕', style_class: 'cliphist-del'});
    del.connect('clicked', () => {
      this._storage.delete(entry.id);
      this._entries = this._storage.entries;
      this._refilter();
      return Clutter.EVENT_STOP;
    });
    row.add_child(del);
    row.connect('button-press-event', (actor, event) => {
      const copyOnly = !!(event.get_state() & Clutter.ModifierType.CONTROL_MASK);
      this._pick(i, copyOnly);
      return Clutter.EVENT_STOP;
    });
    return row;
  }

  _thumbnail(entry) {
    try {
      const gicon = Gio.icon_new_for_string(this._storage.imagePath(entry));
      return new St.Icon({gicon, icon_size: THUMB, style_class: 'cliphist-thumb'});
    } catch (e) {
      logError(e, 'clipboard-history: thumbnail');
      return null;
    }
  }

  _confirmClear() {
    if (this._confirmBar) return;
    const unpinned = this._entries.filter(e => !e.pinned).length;
    const pinned = this._entries.length - unpinned;

    if (this._entries.length === 0) return;

    const bar = new St.BoxLayout({style_class: 'cliphist-confirm', vertical: false,
                                  x_expand: true});

    let msgText;
    if (unpinned > 0 && pinned > 0)
      msgText = `Clear ${unpinned} entries? ${pinned} pinned will stay.`;
    else if (unpinned > 0)
      msgText = `Clear ${unpinned} entries?`;
    else
      msgText = `Clear all ${pinned} pinned entries?`;

    bar.add_child(new St.Label({text: msgText, x_expand: true,
                                y_align: Clutter.ActorAlign.CENTER}));

    if (unpinned > 0) {
      const clearBtn = new St.Button({label: `Clear ${unpinned}`, style_class: 'cliphist-clear'});
      clearBtn.connect('clicked', () => {
        this._storage.clear();
        this._entries = this._storage.entries;
        this._dismissConfirm();
        this._refilter();
        return Clutter.EVENT_STOP;
      });
      bar.add_child(clearBtn);
    }

    if (pinned > 0) {
      const dangerBtn = new St.Button({label: 'Clear everything',
                                       style_class: 'cliphist-clear cliphist-confirm-danger'});
      dangerBtn.connect('clicked', () => {
        this._storage.clearAll();
        this._entries = this._storage.entries;
        this._dismissConfirm();
        this._refilter();
        return Clutter.EVENT_STOP;
      });
      bar.add_child(dangerBtn);
    }

    const cancelBtn = new St.Button({label: 'Cancel', style_class: 'cliphist-clear'});
    cancelBtn.connect('clicked', () => {
      this._dismissConfirm();
      return Clutter.EVENT_STOP;
    });
    bar.add_child(cancelBtn);

    this._confirmBar = bar;
    // Insert just before the scroll view, robust to header/banner above.
    // Guard against indexOf returning -1 (shouldn't happen, but be defensive).
    const children = this._box.get_children();
    const idx = children.indexOf(this._scroll);
    this._box.insert_child_at_index(bar, idx >= 0 ? idx : children.length);
  }

  _dismissConfirm() {
    if (!this._confirmBar) return;
    this._box.remove_child(this._confirmBar);
    this._confirmBar.destroy();
    this._confirmBar = null;
  }

  _onKey(event) {
    const sym = event.get_key_symbol();
    if (sym === Clutter.KEY_Escape) {
      if (this._confirmBar) { this._dismissConfirm(); return Clutter.EVENT_STOP; }
      this.close();
      return Clutter.EVENT_STOP;
    }
    if (sym === Clutter.KEY_Up) {
      this._move(-1);
      return Clutter.EVENT_STOP;
    }
    if (sym === Clutter.KEY_Down) {
      this._move(1);
      return Clutter.EVENT_STOP;
    }
    if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
      const copyOnly = !!(event.get_state() & Clutter.ModifierType.CONTROL_MASK);
      this._pick(this._selected, copyOnly);
      return Clutter.EVENT_STOP;
    }
    if (sym >= Clutter.KEY_1 && sym <= Clutter.KEY_9) {
      const state = event.get_state();
      const alt = !!(state & Clutter.ModifierType.MOD1_MASK);
      const superKey = !!(state & Clutter.ModifierType.SUPER_MASK);
      if (!alt && !superKey) {
        const idx = sym - Clutter.KEY_1;          // '1' -> 0
        if (idx < this._filtered.length) {
          const copyOnly = !!(state & Clutter.ModifierType.CONTROL_MASK);
          this._pick(idx, copyOnly);
          return Clutter.EVENT_STOP;
        }
      }
    }
    if (sym === Clutter.KEY_p && !this._search.get_text().length) {
      const state = event.get_state();
      const bare = !(state & (Clutter.ModifierType.CONTROL_MASK |
                              Clutter.ModifierType.MOD1_MASK |
                              Clutter.ModifierType.SUPER_MASK));
      if (bare) {
        const sel = this._filtered[this._selected];
        if (sel) {
          this._storage.setPinned(sel.id, !sel.pinned);
          this._entries = this._storage.entries;
          this._refilter();
        }
        return Clutter.EVENT_STOP;
      }
    }
    return Clutter.EVENT_PROPAGATE;
  }

  _move(delta) {
    if (!this._filtered.length)
      return;
    this._selected = (this._selected + delta + this._filtered.length) % this._filtered.length;
    this._highlight();
  }

  _highlight() {
    this._rows.forEach((row, i) => {
      if (i === this._selected)
        row.add_style_class_name('cliphist-row-selected');
      else
        row.remove_style_class_name('cliphist-row-selected');
    });
  }

  _pick(i, copyOnly = false) {
    if (this._flashId) return;   // already committed; ignore further input during the flash
    const entry = this._filtered[i];
    if (!entry)
      return;
    const row = this._rows[i];
    if (row) {
      row.remove_style_class_name('cliphist-row-selected');
      row.add_style_class_name('cliphist-row-copied');
    }
    // Defer close so the cue is visible, then hand off.
    this._flashId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
      this._flashId = 0;
      this.close();
      this._onPick(entry, {copyOnly});
      return GLib.SOURCE_REMOVE;
    });
  }
});
