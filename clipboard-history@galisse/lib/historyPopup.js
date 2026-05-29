import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {filterEntries, entryLabel} from './filter.js';

const THUMB = 40;

export const HistoryPopup = GObject.registerClass(
class HistoryPopup extends St.BoxLayout {
  // storage: Storage instance. onPick: (entry) => void.
  _init(storage, onPick) {
    super._init({
      vertical: true,
      style_class: 'cliphist-popup',
      reactive: true,
      can_focus: true,
    });
    this._storage = storage;
    this._onPick = onPick;
    this._entries = [];
    this._filtered = [];
    this._rows = [];
    this._selected = 0;
    this._isOpen = false;
    this._grab = null;

    this._search = new St.Entry({
      style_class: 'cliphist-search',
      hint_text: 'Search clipboard…',
      can_focus: true,
      x_expand: true,
    });
    this._search.clutter_text.connect('text-changed', () => this._refilter());
    this._search.clutter_text.connect('key-press-event', (a, e) => this._onKey(e));
    this.add_child(this._search);

    this._scroll = new St.ScrollView({style_class: 'cliphist-scroll', y_expand: true});
    this._list = new St.BoxLayout({vertical: true, style_class: 'cliphist-list'});
    this._scroll.add_child(this._list);
    this.add_child(this._scroll);

    this._clearBtn = new St.Button({label: 'Clear all', style_class: 'cliphist-clear'});
    this._clearBtn.connect('clicked', () => {
      this._storage.clear();
      this._entries = this._storage.entries;
      this._refilter();
    });
    this.add_child(this._clearBtn);

    Main.layoutManager.addChrome(this);
    this.hide();
  }

  get isOpen() {
    return this._isOpen;
  }

  open() {
    if (this._isOpen)
      return;
    this._entries = this._storage.load();
    this._search.set_text('');
    this._selected = 0;
    this._position();
    this.show();
    this._grab = Main.pushModal(this, {actionMode: Shell.ActionMode.NORMAL});
    if (!this._grab) {
      this.hide();
      return;
    }
    this._isOpen = true;
    global.stage.set_key_focus(this._search.clutter_text);
    this._refilter();
  }

  close() {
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
    const w = Math.min(640, Math.floor(mon.width * 0.5));
    const h = Math.min(520, Math.floor(mon.height * 0.6));
    this.set_size(w, h);
    this.set_position(mon.x + Math.floor((mon.width - w) / 2),
                      mon.y + Math.floor((mon.height - h) / 2));
  }

  _refilter() {
    this._filtered = filterEntries(this._entries, this._search.get_text());
    if (this._selected >= this._filtered.length)
      this._selected = Math.max(0, this._filtered.length - 1);
    this._rebuild();
  }

  _rebuild() {
    this._list.destroy_all_children();
    this._rows = [];
    this._filtered.forEach((entry, i) => {
      const row = this._makeRow(entry, i);
      this._list.add_child(row);
      this._rows.push(row);
    });
    this._highlight();
  }

  _makeRow(entry, i) {
    const row = new St.BoxLayout({style_class: 'cliphist-row', reactive: true, x_expand: true});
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
    const del = new St.Button({label: '✕', style_class: 'cliphist-del'});
    del.connect('clicked', () => {
      this._storage.delete(entry.id);
      this._entries = this._storage.entries;
      this._refilter();
      return Clutter.EVENT_STOP;
    });
    row.add_child(del);
    row.connect('button-press-event', () => {
      this._pick(i);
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

  _onKey(event) {
    const sym = event.get_key_symbol();
    if (sym === Clutter.KEY_Escape) {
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
      this._pick(this._selected);
      return Clutter.EVENT_STOP;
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

  _pick(i) {
    const entry = this._filtered[i];
    if (!entry)
      return;
    this.close();
    this._onPick(entry);
  }
});
