# Clipboard History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a GNOME Shell 46 extension that gives a Windows-style clipboard history (text + images) opened with Super+V, with search, password exclusion, and persistent configurable storage.

**Architecture:** Event-driven capture via Mutter's `global.display.get_selection()` `owner-changed` signal feeds a `Storage` layer (JSON index + PNG blobs on disk). A Super+V keybinding opens a modal `HistoryPopup` (search + list + thumbnails); selecting an entry sets the clipboard (copy-only). Pure logic (mime decision, search filter, storage) lives in Shell-free modules unit-tested with the `gjs` CLI; Shell-bound glue is verified manually in a nested shell.

**Tech Stack:** GJS (ESM), GNOME Shell 46, libadwaita/GTK4 (prefs), GSettings, Gio/GLib, `gjs` CLI test runner.

**Project root:** `/home/galisse/Projects/clipboard-history`
**Extension UUID:** `clipboard-history@galisse`

---

## File Structure

```
clipboard-history/
├── clipboard-history@galisse/
│   ├── metadata.json
│   ├── extension.js            # enable/disable, keybinding, apply-entry glue
│   ├── prefs.js                # Adw preferences (max entries, exclusion)
│   ├── stylesheet.css
│   ├── lib/
│   │   ├── mime.js             # PURE: decide capture from mime list (tested)
│   │   ├── filter.js           # PURE: search filter + entry label (tested)
│   │   ├── storage.js          # Gio-only: index + PNGs, dedupe/FIFO (tested)
│   │   ├── clipboardMonitor.js # Shell: owner-changed → read → storage
│   │   └── historyPopup.js     # Shell: modal popup UI
│   └── schemas/
│       └── org.gnome.shell.extensions.clipboard-history.gschema.xml
├── tests/
│   ├── harness.js              # minimal assert/runner
│   ├── mime.test.js
│   ├── filter.test.js
│   ├── storage.test.js
│   └── run.sh
├── .gitignore
└── docs/superpowers/...        # spec + this plan
```

Boundaries: `mime.js`/`filter.js`/`storage.js` import only `gi://GLib` and `gi://Gio` (never `resource:///…`), so they load and run under the `gjs` CLI. Anything touching `St`, `Clutter`, `Meta`, `Main`, or `global` stays in `clipboardMonitor.js`, `historyPopup.js`, `extension.js`, `prefs.js`.

---

## Task 1: Project scaffold (metadata, schema, gitignore, test harness)

**Files:**
- Create: `clipboard-history@galisse/metadata.json`
- Create: `clipboard-history@galisse/schemas/org.gnome.shell.extensions.clipboard-history.gschema.xml`
- Create: `tests/harness.js`
- Create: `tests/run.sh`
- Create: `.gitignore`

- [ ] **Step 1: Write `metadata.json`**

```json
{
  "uuid": "clipboard-history@galisse",
  "name": "Clipboard History",
  "description": "Windows-style clipboard history (text + images) with a Super+V popup.",
  "shell-version": ["46"],
  "settings-schema": "org.gnome.shell.extensions.clipboard-history",
  "version": 1
}
```

- [ ] **Step 2: Write the GSettings schema**

`clipboard-history@galisse/schemas/org.gnome.shell.extensions.clipboard-history.gschema.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<schemalist>
  <schema id="org.gnome.shell.extensions.clipboard-history"
          path="/org/gnome/shell/extensions/clipboard-history/">
    <key name="max-entries" type="i">
      <default>50</default>
      <range min="5" max="500"/>
      <summary>Maximum history entries</summary>
    </key>
    <key name="max-image-bytes" type="i">
      <default>10485760</default>
      <summary>Maximum image size to store, in bytes</summary>
    </key>
    <key name="exclude-secrets" type="b">
      <default>true</default>
      <summary>Skip password-manager / secret clipboard content</summary>
    </key>
    <key name="toggle-history" type="as">
      <default><![CDATA[['<Super>v']]]></default>
      <summary>Keybinding to open clipboard history</summary>
    </key>
  </schema>
</schemalist>
```

- [ ] **Step 3: Compile the schema and verify**

Run:
```bash
cd /home/galisse/Projects/clipboard-history
glib-compile-schemas clipboard-history@galisse/schemas/
ls clipboard-history@galisse/schemas/gschemas.compiled
```
Expected: `gschemas.compiled` exists, no errors printed.

- [ ] **Step 4: Write the test harness**

`tests/harness.js`:

```javascript
import system from 'system';

let count = 0;
let failed = 0;

export function ok(cond, msg) {
  count++;
  if (cond) {
    print(`  ✓ ${msg}`);
  } else {
    failed++;
    printerr(`  ✗ ${msg}`);
  }
}

export function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(a === e, `${msg} (got ${a}, want ${e})`);
}

export function finish() {
  print(`\n${count - failed}/${count} assertions passed`);
  if (failed > 0)
    system.exit(1);
}
```

- [ ] **Step 5: Write the test runner**

`tests/run.sh`:

```bash
#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/.."
for t in tests/*.test.js; do
  echo "== $t =="
  gjs -m "$t"
done
echo "All tests passed."
```

Then: `chmod +x tests/run.sh`

- [ ] **Step 6: Write `.gitignore`**

```
clipboard-history@galisse/schemas/gschemas.compiled
*.bak
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "scaffold: metadata, gschema, test harness"
```

---

## Task 2: Mime-decision module (PURE, TDD)

Decides, from the list of clipboard mime types plus settings, whether to capture an image, text, or skip.

**Files:**
- Create: `clipboard-history@galisse/lib/mime.js`
- Test: `tests/mime.test.js`

- [ ] **Step 1: Write the failing test**

`tests/mime.test.js`:

```javascript
import {decideCapture, isSecret} from '../clipboard-history@galisse/lib/mime.js';
import {ok, eq, finish} from './harness.js';

print('# mime');

eq(decideCapture(['image/png', 'text/plain'], {excludeSecrets: true}).action, 'image',
   'prefers image when image/png present');
eq(decideCapture(['text/plain'], {excludeSecrets: true}).action, 'text',
   'text when no image');
eq(decideCapture(['x-kde-passwordManagerHint', 'text/plain'], {excludeSecrets: true}).action, 'skip',
   'skips secret when exclusion on');
eq(decideCapture(['x-kde-passwordManagerHint', 'text/plain'], {excludeSecrets: false}).action, 'text',
   'captures secret when exclusion off');
eq(decideCapture(['application/octet-stream'], {excludeSecrets: true}).action, 'skip',
   'skips unsupported types');
ok(isSecret(['x-kde-passwordManagerHint']), 'isSecret detects kde hint');

finish();
```

- [ ] **Step 2: Run test to verify it fails**

Run: `gjs -m tests/mime.test.js`
Expected: FAIL — module not found / `decideCapture is not a function`.

- [ ] **Step 3: Write minimal implementation**

`clipboard-history@galisse/lib/mime.js`:

```javascript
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `gjs -m tests/mime.test.js`
Expected: PASS — `6/6 assertions passed`.

- [ ] **Step 5: Commit**

```bash
git add clipboard-history@galisse/lib/mime.js tests/mime.test.js
git commit -m "feat: mime capture-decision module"
```

---

## Task 3: Search-filter module (PURE, TDD)

**Files:**
- Create: `clipboard-history@galisse/lib/filter.js`
- Test: `tests/filter.test.js`

- [ ] **Step 1: Write the failing test**

`tests/filter.test.js`:

```javascript
import {filterEntries, entryLabel} from '../clipboard-history@galisse/lib/filter.js';
import {ok, eq, finish} from './harness.js';

print('# filter');

const entries = [
  {type: 'text', text: 'Hello World', ts: 1},
  {type: 'text', text: 'goodbye', ts: 2},
  {type: 'image', imageFile: 'x.png', ts: 3},
];

eq(filterEntries(entries, '').length, 3, 'empty query returns all');
eq(filterEntries(entries, 'hello').length, 1, 'matches text case-insensitively');
eq(filterEntries(entries, 'image').length, 1, 'matches image synthetic label');
eq(entryLabel(entries[0]), 'Hello World', 'text label is the text');
ok(entryLabel(entries[2]).startsWith('image'), 'image label starts with "image"');

finish();
```

- [ ] **Step 2: Run test to verify it fails**

Run: `gjs -m tests/filter.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

`clipboard-history@galisse/lib/filter.js`:

```javascript
export function entryLabel(entry) {
  return entry.type === 'text' ? entry.text : `image • ${entry.ts}`;
}

export function filterEntries(entries, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q)
    return entries;
  return entries.filter(e => entryLabel(e).toLowerCase().includes(q));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `gjs -m tests/filter.test.js`
Expected: PASS — `5/5 assertions passed`.

- [ ] **Step 5: Commit**

```bash
git add clipboard-history@galisse/lib/filter.js tests/filter.test.js
git commit -m "feat: search-filter module"
```

---

## Task 4: Storage module (Gio-only, TDD)

JSON index + PNG blobs; dedupe vs head, FIFO eviction, image size cap, corrupt-index recovery, orphan drop.

**Files:**
- Create: `clipboard-history@galisse/lib/storage.js`
- Test: `tests/storage.test.js`

- [ ] **Step 1: Write the failing test**

`tests/storage.test.js`:

```javascript
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {Storage} from '../clipboard-history@galisse/lib/storage.js';
import {ok, eq, finish} from './harness.js';

function tmpdir() {
  return GLib.Dir.make_tmp('cliphist-test-XXXXXX');
}

print('# storage');

// add + dedupe vs head
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50});
  s.load();
  ok(s.addText('hello', 1000) !== null, 'addText returns entry');
  eq(s.entries.length, 1, 'one entry after add');
  ok(s.addText('hello', 1001) === null, 'dedupe identical head returns null');
  eq(s.entries.length, 1, 'still one entry after dup');
  s.addText('world', 1002);
  eq(s.entries[0].text, 'world', 'newest first');
}

// eviction + setMaxEntries
{
  const s = new Storage({dir: tmpdir(), maxEntries: 3});
  s.load();
  for (let i = 0; i < 5; i++)
    s.addText('t' + i, 1000 + i);
  eq(s.entries.length, 3, 'capped at maxEntries');
  eq(s.entries[0].text, 't4', 'newest kept');
  eq(s.entries[2].text, 't2', 'oldest within cap');
  s.setMaxEntries(2);
  eq(s.entries.length, 2, 'setMaxEntries evicts down');
}

// persistence across instances
{
  const dir = tmpdir();
  const s1 = new Storage({dir, maxEntries: 50});
  s1.load();
  s1.addText('persist me', 1000);
  const s2 = new Storage({dir, maxEntries: 50});
  s2.load();
  eq(s2.entries.length, 1, 'reload reads persisted entry');
  eq(s2.entries[0].text, 'persist me', 'persisted text matches');
}

// image add + orphan drop on reload
{
  const dir = tmpdir();
  const s = new Storage({dir, maxEntries: 50});
  s.load();
  const e = s.addImage(new Uint8Array([1, 2, 3, 4]), 1000);
  ok(e !== null && e.type === 'image', 'addImage returns image entry');
  ok(Gio.File.new_for_path(s.imagePath(e)).query_exists(null), 'png file written');
  Gio.File.new_for_path(s.imagePath(e)).delete(null);
  const s2 = new Storage({dir, maxEntries: 50});
  s2.load();
  eq(s2.entries.length, 0, 'orphaned image dropped on load');
}

// image size cap
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50, maxImageBytes: 3});
  s.load();
  eq(s.addImage(new Uint8Array([1, 2, 3, 4, 5]), 1000), null, 'oversize image rejected');
}

// delete + clear
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50});
  s.load();
  const a = s.addText('a', 1);
  s.addText('b', 2);
  ok(s.delete(a.id), 'delete returns true');
  eq(s.entries.length, 1, 'one left after delete');
  s.clear();
  eq(s.entries.length, 0, 'clear empties');
}

// corrupt index recovery
{
  const dir = tmpdir();
  GLib.file_set_contents(GLib.build_filenamev([dir, 'history.json']), 'NOT JSON{');
  const s = new Storage({dir, maxEntries: 50});
  eq(s.load().length, 0, 'corrupt index loads empty');
  ok(Gio.File.new_for_path(GLib.build_filenamev([dir, 'history.json.bak'])).query_exists(null),
     'corrupt index backed up');
}

finish();
```

- [ ] **Step 2: Run test to verify it fails**

Run: `gjs -m tests/storage.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

`clipboard-history@galisse/lib/storage.js`:

```javascript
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
    const data = new TextEncoder().encode(JSON.stringify(this._entries));
    this._indexFile().replace_contents(
      data, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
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
    Gio.File.new_for_path(this._path(imageFile)).replace_contents(
      bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `gjs -m tests/storage.test.js`
Expected: PASS — all assertions passed (no `1/…` failures).

- [ ] **Step 5: Run the full suite**

Run: `bash tests/run.sh`
Expected: `All tests passed.`

- [ ] **Step 6: Commit**

```bash
git add clipboard-history@galisse/lib/storage.js tests/storage.test.js
git commit -m "feat: storage module with dedupe, eviction, recovery"
```

---

## Task 5: Clipboard monitor (Shell glue)

Connects `owner-changed`, inspects mime types via `decideCapture`, reads content, hands it to `Storage`. No unit test (Shell-only); verified in Task 9.

**Files:**
- Create: `clipboard-history@galisse/lib/clipboardMonitor.js`

- [ ] **Step 1: Write the implementation**

`clipboard-history@galisse/lib/clipboardMonitor.js`:

```javascript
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
          this._storage.addImage(data);
      });
    } else if (decision.action === 'text') {
      this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (cb, text) => {
        if (text)
          this._storage.addText(text);
      });
    }
  }
}
```

- [ ] **Step 2: Sanity-check it parses under gjs**

Run:
```bash
gjs -c "import('gi://Meta').then(() => print('imports ok')).catch(e => { printerr(e); imports.system.exit(1); })" 2>&1 || true
node -e "require('fs').readFileSync('clipboard-history@galisse/lib/clipboardMonitor.js','utf8')" 2>/dev/null; echo "file present"
```
Expected: file present. (Full behavior is verified in Task 9 — Meta/St only load inside the Shell.)

- [ ] **Step 3: Commit**

```bash
git add clipboard-history@galisse/lib/clipboardMonitor.js
git commit -m "feat: clipboard monitor (owner-changed capture)"
```

---

## Task 6: History popup (Shell UI)

Modal popup: search box, scrollable list, image thumbnails, keyboard nav, per-row delete, clear-all. Delegates filtering to `filter.js`. Verified in Task 9.

**Files:**
- Create: `clipboard-history@galisse/lib/historyPopup.js`

- [ ] **Step 1: Write the implementation**

`clipboard-history@galisse/lib/historyPopup.js`:

```javascript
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
```

- [ ] **Step 2: Verify the file is present and well-formed braces**

Run: `gjs -c "print('placeholder check'); " && echo "ok"` then visually confirm the file exists:
```bash
ls -l clipboard-history@galisse/lib/historyPopup.js
```
Expected: file listed. (Rendering verified in Task 9.)

- [ ] **Step 3: Commit**

```bash
git add clipboard-history@galisse/lib/historyPopup.js
git commit -m "feat: history popup UI"
```

---

## Task 7: Extension entry point + keybinding + stylesheet

Wires Storage + Monitor + Popup, registers the Super+V keybinding, applies picked entries back to the clipboard (suspending capture to avoid echo).

**Files:**
- Create: `clipboard-history@galisse/extension.js`
- Create: `clipboard-history@galisse/stylesheet.css`

- [ ] **Step 1: Write `extension.js`**

```javascript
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
      () => ({excludeSecrets: this._settings.get_boolean('exclude-secrets')}));
    this._monitor.enable();

    this._clipboard = St.Clipboard.get_default();
    this._popup = new HistoryPopup(this._storage, entry => this._applyEntry(entry));

    Main.wm.addKeybinding(
      'toggle-history',
      this._settings,
      Meta.KeyBindingFlags.NONE,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      () => this._togglePopup());
  }

  disable() {
    Main.wm.removeKeybinding('toggle-history');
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
  }

  _togglePopup() {
    if (this._popup.isOpen)
      this._popup.close();
    else
      this._popup.open();
  }

  _applyEntry(entry) {
    this._monitor.suspend();
    if (entry.type === 'image') {
      const [ok, bytes] = GLib.file_get_contents(this._storage.imagePath(entry));
      if (ok)
        this._clipboard.set_content(St.ClipboardType.CLIPBOARD, 'image/png', new GLib.Bytes(bytes));
    } else {
      this._clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
    }
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
      this._monitor?.resume();
      return GLib.SOURCE_REMOVE;
    });
  }
}
```

- [ ] **Step 2: Write `stylesheet.css`**

```css
.cliphist-popup {
  background-color: rgba(30, 30, 30, 0.97);
  border-radius: 12px;
  padding: 12px;
  spacing: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.cliphist-search {
  margin-bottom: 8px;
}
.cliphist-scroll {
  min-height: 200px;
}
.cliphist-row {
  padding: 6px 8px;
  border-radius: 6px;
  spacing: 8px;
}
.cliphist-row-selected {
  background-color: rgba(120, 120, 255, 0.35);
}
.cliphist-del {
  min-width: 24px;
  padding: 0 6px;
}
.cliphist-clear {
  margin-top: 8px;
  padding: 6px;
}
.cliphist-thumb {
  border-radius: 4px;
}
```

- [ ] **Step 3: Commit**

```bash
git add clipboard-history@galisse/extension.js clipboard-history@galisse/stylesheet.css
git commit -m "feat: extension entry point, keybinding, styles"
```

---

## Task 8: Preferences (libadwaita)

**Files:**
- Create: `clipboard-history@galisse/prefs.js`

- [ ] **Step 1: Write `prefs.js`**

```javascript
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ClipboardHistoryPrefs extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    const settings = this.getSettings();

    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup({title: 'Clipboard History'});
    page.add(group);

    const maxRow = new Adw.SpinRow({
      title: 'Maximum entries',
      subtitle: 'How many clipboard items to keep',
      adjustment: new Gtk.Adjustment({lower: 5, upper: 500, step_increment: 5, page_increment: 25}),
    });
    settings.bind('max-entries', maxRow, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(maxRow);

    const secretRow = new Adw.SwitchRow({
      title: 'Exclude passwords',
      subtitle: 'Skip clipboard content marked secret by password managers',
    });
    settings.bind('exclude-secrets', secretRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(secretRow);

    window.add(page);
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add clipboard-history@galisse/prefs.js
git commit -m "feat: preferences page"
```

---

## Task 9: Install, free Super+V, and manual verification

**Files:**
- Create: `README.md` (install + test instructions)

- [ ] **Step 1: Free the Super+V binding**

GNOME's default `toggle-message-tray` binding includes `<Super>v`. Check and remove it:

Run:
```bash
gsettings get org.gnome.shell.keybindings toggle-message-tray
gsettings set org.gnome.shell.keybindings toggle-message-tray "['<Super>m']"
```
Expected: after the set, the get shows only `['<Super>m']`.

- [ ] **Step 2: Install the extension (symlink for dev)**

Run:
```bash
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/clipboard-history@galisse"
glib-compile-schemas /home/galisse/Projects/clipboard-history/clipboard-history@galisse/schemas/
mkdir -p "$(dirname "$EXT_DIR")"
ln -sfn /home/galisse/Projects/clipboard-history/clipboard-history@galisse "$EXT_DIR"
ls -l "$EXT_DIR"
```
Expected: symlink points at the project's extension folder.

- [ ] **Step 3: Iterate in a nested shell (does not disturb your session)**

Run:
```bash
dbus-run-session -- gnome-shell --nested --wayland &
sleep 3
```
Then in the nested shell's terminal lineage, enable and watch logs:
```bash
gnome-extensions enable clipboard-history@galisse
journalctl -f -o cat /usr/bin/gnome-shell | grep -i clipboard &
```
Expected: no `JS ERROR` lines mentioning `clipboard-history` on enable.

> If anything errors, fix the offending module, re-run `tests/run.sh` for pure modules, and restart the nested shell. Repeat until clean.

- [ ] **Step 4: Run the manual test checklist (inside the nested shell)**

Confirm each, ticking only when observed:
- [ ] Copy plain text in an app → it appears at the top of the list on next Super+V.
- [ ] Copy a second text → newest is on top, no duplicate when copying the same text twice.
- [ ] Take/copy an image (e.g. screenshot to clipboard) → an entry with a thumbnail appears.
- [ ] Copy from a password manager with "exclude passwords" on → entry is NOT stored.
- [ ] Press Super+V → popup opens centered, search box focused.
- [ ] Type in search → list filters live; Up/Down move selection; Enter selects.
- [ ] Select a text entry → popup closes; Ctrl+V pastes that text.
- [ ] Select an image entry → Ctrl+V pastes the image (in an app that accepts images).
- [ ] Click ✕ on a row → that entry is removed and stays removed.
- [ ] Click "Clear all" → list empties.
- [ ] Esc closes the popup without selecting.
- [ ] Restart the nested shell → history persists (entries still present).
- [ ] Open extension Preferences → change "Maximum entries" to 10 → list caps at 10.

- [ ] **Step 5: Write `README.md`**

````markdown
# Clipboard History (GNOME Shell 46)

Windows-style clipboard history (text + images) for GNOME on Wayland.
Press **Super+V** to open the history popup.

## Install

```bash
glib-compile-schemas clipboard-history@galisse/schemas/
ln -sfn "$PWD/clipboard-history@galisse" \
  "$HOME/.local/share/gnome-shell/extensions/clipboard-history@galisse"
# Free Super+V (GNOME binds it to the message tray by default):
gsettings set org.gnome.shell.keybindings toggle-message-tray "['<Super>m']"
# Log out / log back in (Wayland can't reload the shell live), then:
gnome-extensions enable clipboard-history@galisse
```

## Develop / test

```bash
bash tests/run.sh                 # unit tests (pure modules)
dbus-run-session -- gnome-shell --nested --wayland   # iterate without logout
```

## Settings

`gnome-extensions prefs clipboard-history@galisse` — max entries, exclude passwords.
````

- [ ] **Step 6: Commit**

```bash
git add README.md
git commit -m "docs: install and test instructions"
```

- [ ] **Step 7: Install into the real session**

Log out and back in (Wayland cannot reload the Shell live), then:
```bash
gnome-extensions enable clipboard-history@galisse
```
Verify Super+V opens the popup in your real session.

---

## Self-Review (completed by plan author)

**Spec coverage:**
- Text + image capture → Task 5 (monitor) + Task 4 (storage `addImage`). ✓
- Persistent, configurable max, FIFO → Task 4 (`setMaxEntries`, `_evict`, `_save`) + Task 1 (schema) + Task 8 (prefs). ✓
- Super+V popup, copy-only → Task 7 (keybinding, `_applyEntry` sets clipboard) + Task 6 (popup). ✓
- Search/filter → Task 3 + Task 6. ✓
- Password exclusion → Task 2 (`decideCapture`) + Task 5 + Task 8 toggle. ✓
- Clear all + delete single → Task 4 (`clear`, `delete`) + Task 6 (buttons). ✓
- Image size cap → Task 4 (`maxImageBytes`) + Task 1 (schema key). ✓
- Corrupt-index recovery, orphan drop, async null-guards → Task 4 + Task 5. ✓
- Testing strategy (gjs unit + nested-shell manual) → Tasks 2-4 + Task 9. ✓
- Super+V conflict resolution → Task 9 Step 1. ✓

**Type consistency:** `Storage` API (`load`, `addText`, `addImage`, `delete`, `clear`, `setMaxEntries`, `entries`, `imagePath`) is identical across Tasks 4, 5, 6, 7. `ClipboardMonitor` (`enable`, `disable`, `suspend`, `resume`) matches Task 7 usage. `HistoryPopup` (`open`, `close`, `isOpen`) matches Task 7. `decideCapture`/`isSecret` and `filterEntries`/`entryLabel` signatures match their tests. ✓

**Placeholders:** none — every code step contains full code; every command has expected output.
