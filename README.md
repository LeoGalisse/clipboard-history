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
