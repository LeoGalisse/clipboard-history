# Clipboard History (GNOME Shell 46)

Windows-style clipboard history (text + images) for GNOME on Wayland.
Press **Super+V** to open the history popup.

## Features

- Text **and** image history with thumbnails, newest first.
- Live search, keyboard navigation, and **quick-paste digit keys** (`1`–`9`).
- **Pinned entries** kept in their own section with a separate cap — exempt from
  the usual FIFO eviction and from "Clear".
- **Opt-in auto-paste**: pick an entry and have it pasted into the app you were
  in (needs a backend — see below). Off by default; copy-only otherwise.
- **Capture control**: pause capture for the session, or permanently exclude
  specific apps (by WM class) and text matching regex patterns. Password-manager
  secrets are skipped independently.
- Configure everything from the popup's gear, or with `gnome-extensions prefs`.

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

## Using the popup (Super+V)

| Action | Key / control |
|--------|---------------|
| Open / close | **Super+V** (rebindable) |
| Search | just type |
| Move selection | **↑ / ↓** |
| Paste / copy the selected entry | **Enter** |
| Pick the Nth visible entry | **1**–**9** |
| Force copy-only (skip auto-paste) | hold **Ctrl** with Enter / digit / click |
| Pin / unpin the selected entry | **p** (when the search box is empty), or the pin button on the row |
| Delete an entry | the **✕** button on the row |
| Clear history | **Clear all** → confirm (pinned entries survive; "Clear everything" wipes them too) |
| Pause / resume capture | the pause toggle in the header |
| Toggle auto-paste | the auto-paste toggle in the header |
| Open all settings | the gear in the header |
| Dismiss a confirmation / close | **Esc** |

The entry currently on the clipboard opens pre-selected. Pinned entries render
first; digit numbers and arrow navigation follow that visible order.

### Auto-paste backend

Auto-paste synthesises **Ctrl+V** into the previously focused window, which needs
one of:

- **ydotool** (preferred) — also requires the `ydotoold` daemon running and your
  user in the `input` group, **or**
- **wtype**.

```bash
sudo apt install ydotool   # or: wtype   (package names vary by distro)
```

With no backend installed, auto-paste falls back to copy-only and shows a notice
once per session. Image entries are always copy-only.

## Settings

`gnome-extensions prefs clipboard-history@galisse` (or the gear in the popup):

- **Maximum entries** — cap on the unpinned recency timeline.
- **Maximum pinned entries** — separate cap for pinned items.
- **Exclude passwords** — skip clipboard content password managers mark secret.
- **Auto-paste on select** — paste into the focused app on pick (needs a backend).
- **Excluded apps** — WM classes whose copies are never stored (comma-separated).
- **Excluded text patterns** — regexes (text only) whose matches are never stored;
  matched content is never recorded. Comma-separated, so avoid commas inside a
  pattern.
- **Shortcut** — rebind the open-history keybinding; takes effect immediately.

Pause is session-scoped and resets when the shell restarts.

## Develop / test

```bash
bash tests/run.sh                                    # unit tests (pure modules)
dbus-run-session -- gnome-shell --nested --wayland   # iterate without logout
```

Pure, CLI-testable modules (`storage`, `filter`, `captureGate`, `mime`) import
only `gi://GLib`/`gi://Gio` so they run under the `gjs` harness; UI modules that
touch `St`/`Clutter`/`Main` are exercised in the nested shell.
