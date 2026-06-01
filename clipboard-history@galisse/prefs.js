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

    const maxPinnedRow = new Adw.SpinRow({
      title: 'Maximum pinned entries',
      subtitle: 'Pinned items are kept separately and survive Clear',
      adjustment: new Gtk.Adjustment({lower: 5, upper: 500, step_increment: 5, page_increment: 25}),
    });
    settings.bind('max-pinned', maxPinnedRow, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(maxPinnedRow);

    const secretRow = new Adw.SwitchRow({
      title: 'Exclude passwords',
      subtitle: 'Skip clipboard content marked secret by password managers',
    });
    settings.bind('exclude-secrets', secretRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(secretRow);

    const pasteRow = new Adw.SwitchRow({
      title: 'Auto-paste on select',
      subtitle: 'Paste into the focused app on pick. Requires ydotool (with ydotoold) or wtype.',
    });
    settings.bind('auto-paste', pasteRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(pasteRow);

    window.add(page);
  }
}
