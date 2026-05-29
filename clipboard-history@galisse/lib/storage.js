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
  constructor({dir, maxEntries = 50, maxImageBytes = 10 * 1024 * 1024}) {
    this._dir = dir;
    this._maxEntries = maxEntries;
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

  addText(text, ts = null) {
    if (!text || !text.length)
      return null;
    const hash = sha256Str(text);
    if (this._entries[0]?.hash === hash)
      return null;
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
    if (this._entries[0]?.hash === hash)
      return null;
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

  _evict() {
    while (this._entries.length > this._maxEntries)
      this._removeImage(this._entries.pop());
  }

  _removeImage(entry) {
    if (entry?.type === 'image' && entry.imageFile) {
      try {
        Gio.File.new_for_path(this._path(entry.imageFile)).delete(null);
      } catch (_) {}
    }
  }
}
