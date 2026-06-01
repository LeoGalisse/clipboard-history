import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const INDEX = 'history.json';

function sha256Str(s) {
  return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, s, -1);
}

function sha256Bytes(bytes) {
  return GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, new GLib.Bytes(bytes));
}

export class Storage {
  constructor({dir, maxEntries = 50, maxPinned = 50, maxImageBytes = 10 * 1024 * 1024}) {
    this._dir = dir;
    this._maxEntries = maxEntries;
    this._maxPinned = maxPinned;
    this._maxImageBytes = maxImageBytes;
    this._entries = [];
    GLib.mkdir_with_parents(dir, 0o700);
  }

  get entries() {
    return this._entries;
  }

  _path(name) {
    return GLib.build_filenamev([this._dir, name]);
  }

  imagePath(entry) {
    return this._path(entry.imageFile);
  }

  _indexFile() {
    return Gio.File.new_for_path(this._path(INDEX));
  }

  load() {
    const f = this._indexFile();
    if (!f.query_exists(null)) {
      this._entries = [];
      return this._entries;
    }
    let parsed;
    try {
      const [, contents] = f.load_contents(null);
      parsed = JSON.parse(new TextDecoder().decode(contents));
      if (!Array.isArray(parsed))
        throw new Error('index is not an array');
    } catch (e) {
      logError(e, 'clipboard-history: corrupt index');
      try {
        f.move(Gio.File.new_for_path(this._path(INDEX + '.bak')),
               Gio.FileCopyFlags.OVERWRITE, null, null);
      } catch (_) {}
      this._entries = [];
      this._save();
      return this._entries;
    }
    this._entries = parsed.filter(e => {
      if (e.type === 'image')
        return !!e.imageFile && Gio.File.new_for_path(this._path(e.imageFile)).query_exists(null);
      return e.type === 'text' && typeof e.text === 'string';
    });
    if (this._entries.length !== parsed.length)
      this._save();
    return this._entries;
  }

  _save() {
    try {
      const data = new TextEncoder().encode(JSON.stringify(this._entries));
      this._indexFile().replace_contents(
        data, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    } catch (e) {
      logError(e, 'clipboard-history: failed to save index');
    }
  }

  _newId() {
    return GLib.uuid_string_random();
  }

  _now() {
    return GLib.DateTime.new_now_local().to_unix();
  }

  // Dedupe by hash anywhere in the timeline. At head: no-op. Elsewhere:
  // refresh recency by moving the existing object to head (preserving its pin).
  _moveToHead(idx, ts) {
    if (idx === 0)
      return null;
    const [entry] = this._entries.splice(idx, 1);
    entry.ts = ts ?? this._now();
    this._entries.unshift(entry);
    this._save();
    return entry;
  }

  addText(text, ts = null) {
    if (!text || !text.length)
      return null;
    const hash = sha256Str(text);
    const idx = this._entries.findIndex(e => e.hash === hash);
    if (idx >= 0)
      return this._moveToHead(idx, ts);
    const entry = {id: this._newId(), type: 'text', text, hash, ts: ts ?? this._now()};
    this._entries.unshift(entry);
    this._evict();
    this._save();
    return entry;
  }

  addImage(bytes, ts = null) {
    if (!bytes || bytes.length === 0)
      return null;
    if (bytes.length > this._maxImageBytes)
      return null;
    const hash = sha256Bytes(bytes);
    const idx = this._entries.findIndex(e => e.hash === hash);
    if (idx >= 0)
      return this._moveToHead(idx, ts);   // blob already on disk; just move the entry
    const id = this._newId();
    const imageFile = `${id}.png`;
    try {
      Gio.File.new_for_path(this._path(imageFile)).replace_contents(
        bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    } catch (e) {
      logError(e, 'clipboard-history: failed to write image blob');
      return null;
    }
    const entry = {id, type: 'image', imageFile, hash, ts: ts ?? this._now()};
    this._entries.unshift(entry);
    this._evict();
    this._save();
    return entry;
  }

  setPinned(id, pinned) {
    const entry = this._entries.find(e => e.id === id);
    if (!entry)
      return false;
    entry.pinned = !!pinned;
    if (pinned)
      this._enforcePinnedCap();
    this._evict();
    this._save();
    return true;
  }

  // Un-pin the lowest-recency pinned entries beyond the cap (deepest in the
  // timeline = later array position, since newest is unshifted to the front).
  // Un-pinned entries fall back into the unpinned timeline subject to normal eviction.
  _enforcePinnedCap() {
    let pinned = this._entries.filter(e => e.pinned).length;
    for (let i = this._entries.length - 1; i >= 0 && pinned > this._maxPinned; i--) {
      if (this._entries[i].pinned) {
        this._entries[i].pinned = false;
        pinned--;
      }
    }
  }

  delete(id) {
    const idx = this._entries.findIndex(e => e.id === id);
    if (idx < 0)
      return false;
    const [removed] = this._entries.splice(idx, 1);
    this._removeImage(removed);
    this._save();
    return true;
  }

  clear() {
    const kept = [];
    for (const e of this._entries) {
      if (e.pinned) kept.push(e); else this._removeImage(e);
    }
    this._entries = kept;
    this._save();
  }

  clearAll() {
    for (const e of this._entries)
      this._removeImage(e);
    this._entries = [];
    this._save();
  }

  setMaxEntries(n) {
    this._maxEntries = n;
    this._evict();
    this._save();
  }

  setMaxPinned(n) {
    this._maxPinned = n;
    this._enforcePinnedCap();
    this._evict();
    this._save();
  }

  _evict() {
    let unpinned = this._entries.filter(e => !e.pinned).length;
    for (let i = this._entries.length - 1; i >= 0 && unpinned > this._maxEntries; i--) {
      if (!this._entries[i].pinned) {
        this._removeImage(this._entries[i]);
        this._entries.splice(i, 1);
        unpinned--;
      }
    }
  }

  _removeImage(entry) {
    if (entry?.type === 'image' && entry.imageFile) {
      try {
        Gio.File.new_for_path(this._path(entry.imageFile)).delete(null);
      } catch (_) {}
    }
  }
}
