# Clipboard History — GNOME Shell Extension (Design)

**Date:** 2026-05-29
**Status:** Approved — ready for implementation plan
**Target:** GNOME Shell 46 (Ubuntu, Wayland)

## Goal

A Windows-style clipboard history for GNOME on Wayland: press **Super+V** to open a
popup of recent clipboard entries (text and images), pick one to put it back on the
clipboard, then paste with Ctrl+V.

## Why a GNOME Shell extension (not a Go daemon)

The standard event-driven Wayland clipboard-watch path (`wl-paste --watch`, used by
`cliphist` and similar) relies on the **wlroots `data-control` protocol**, which
**Mutter / GNOME Shell 46 does not implement**. Verified on the target machine:

```
$ wl-paste --watch ...
Watch mode requires a compositor that supports the wlroots data-control protocol
```

One-shot reads (`wl-paste`, `wl-copy`) work, so a polling Go daemon would be possible,
but the sanctioned and event-driven way to access the clipboard in the background on
GNOME is from inside the Shell. GNOME exposes the clipboard to extensions via
`global.display.get_selection()` and its `owner-changed` signal — this is how
Clipboard Indicator and Pano work. We accept the tradeoffs: the extension is **GJS
(JavaScript)** and is **pinned to a GNOME Shell version** (target 46; metadata bump
required on Shell upgrades).

## Scope (MVP)

In scope:

- Capture **text and images** (`image/png`).
- **Persistent** history on disk, **configurable** max entries (default **50**, FIFO eviction).
- Open via **Super+V** popup; selecting an entry sets the clipboard (**copy-only** — user presses Ctrl+V).
- **Search/filter** in the popup.
- **Password/secret exclusion** (skip concealed clipboard content).
- **Clear all** + **delete single entry**.
- **Preferences UI** (max entries, exclusion toggle, keybinding) via GSettings.

Explicitly deferred (YAGNI): pinning/favorites, auto-paste (synthetic Ctrl+V),
top-bar panel indicator, file/URI capture, rich-text preservation, sync.

## Architecture

Three layers, split so pure logic is testable without the Shell:

```
copy happens in any app
        │
        ▼
Mutter selection: global.display.get_selection()
   └─ 'owner-changed' (Meta.SelectionType.SELECTION_CLIPBOARD)   ◄── event-driven, no polling
        │
        ▼
ClipboardMonitor ─ inspect mime types → read text or image/png
        │           (skip concealed/secret mimes when exclusion on)
        ▼
Storage ─ dedupe (hash vs head) → prepend → evict > max → persist to disk
        │
        ▼  (Super+V)
HistoryPopup ─ search box + scrollable list / image thumbnails + keyboard nav
        │ select
        ▼
St.Clipboard.set_text / set_content   →   user presses Ctrl+V
```

## Components / file layout

```
clipboard-history@galisse/
├── metadata.json        # uuid, shell-version ["46"], settings-schema, name/description
├── extension.js         # enable()/disable(); wires monitor + keybinding + popup controller
├── prefs.js             # Adw/GTK4 preferences (max entries, exclusion toggle, keybind)
├── lib/
│   ├── clipboardMonitor.js  # owner-changed handler; mime inspection; read content
│   ├── storage.js           # JSON index + PNG files; dedupe; FIFO; load/save; clear/delete
│   └── historyPopup.js      # modal popup: search, list, thumbnails, keyboard navigation
├── schemas/
│   ├── org.gnome.shell.extensions.clipboard-history.gschema.xml
│   └── gschemas.compiled
└── stylesheet.css
```

GNOME 46 uses **ESM** modules
(`import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js'`) and
**libadwaita + GTK4** for `prefs.js`.

### Storage format

- Index: `~/.local/share/clipboard-history@galisse/history.json`
- Each entry: `{ id, type: 'text' | 'image', text?, imageFile?, hash, ts }`
- Image blobs: PNG files in the same directory, referenced by `imageFile`.
- JSON (not SQLite): standard for extensions, sufficient for ~50 entries.

### Settings (GSettings)

- `max-entries` (int, default 50)
- `exclude-secrets` (bool, default true)
- `toggle-history` (keybinding `as`, default `['<Super>v']`)
- `max-image-bytes` (int, default 10485760 / 10 MB)

## Data flow & behavior

- **Capture:** on `owner-changed` for `SELECTION_CLIPBOARD`, query available mime types.
  If a concealed/secret mime is present (e.g. `x-kde-passwordManagerHint`) and
  `exclude-secrets` is on → skip. Otherwise prefer `image/png` if offered, else read
  text via `St.Clipboard.get_text`.
- **Dedupe:** hash content; if equal to the current head entry, ignore. This also
  suppresses the echo from our own `set_content`/`set_text` when a user re-selects.
- **Evict:** keep newest `max-entries`; delete the PNG files of evicted image entries.
- **Image size cap:** skip images larger than `max-image-bytes` (default 10 MB).
- **Pick:** set clipboard via `set_text` (text) or `set_content` with `image/png`
  (image), then close the popup. Copy-only — no synthetic paste.
- **Manage:** popup offers **Clear all** and a per-row **delete (×)**; both update the
  index and remove orphaned PNGs.

### Popup UX

- Opened by the `toggle-history` keybinding (Super+V).
- `St.Entry` search box at top; live fuzzy/substring filter over text entries (image
  entries match on a synthetic label, e.g. "image • <ts>").
- `St.ScrollView` + `St.BoxLayout` list; text rows show a one-line preview, image rows
  show a thumbnail (rendered from the stored PNG via St texture).
- Keyboard: arrows to move, Enter to select, Esc to close, typing filters.

## Error handling

- Clipboard reads are async callbacks → null-guard all results; a failed/empty read
  simply skips that event.
- Corrupt or missing `history.json` → log, back it up, start empty. `enable()` must
  never throw on bad state.
- File IO wrapped via Gio with failures logged, not fatal.
- Orphaned PNGs (referenced file missing) → entry is dropped on load.

## Testing strategy

- **Unit tests (pure logic, run under the `gjs` CLI outside the Shell):**
  - `storage.js`: dedupe-vs-head, FIFO eviction, max-entries change, clear/delete,
    load of corrupt index, orphaned-image handling.
  - search/filter matching.
  - mime-decision logic (image vs text vs excluded-secret).
- **Manual (Shell-dependent glue):** iterate in a **nested shell**
  (`dbus-run-session -- gnome-shell --nested --wayland`), watch `journalctl -f
  /usr/bin/gnome-shell`, and use Looking Glass. Follow a written manual-test checklist
  covering: text capture, image capture, password exclusion, Super+V open, search,
  select-and-paste, clear all, delete single, persistence across Shell restart, and
  prefs changes.

## Open follow-ups (post-MVP)

- Pinned/favorites with separate retention.
- Optional auto-paste via `ydotool` (opt-in, best-effort).
- Top-bar panel indicator.
- File/URI and rich-text capture.
- Portability layer to wlroots compositors via `ext-data-control` / `wlr-data-control`.
