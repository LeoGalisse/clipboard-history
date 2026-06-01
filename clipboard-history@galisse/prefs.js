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

    const group2 = new Adw.PreferencesGroup({
      title: 'Capture exclusions',
      description: 'Patterns apply to TEXT ONLY. Matched content is never recorded.',
    });

    const appsRow = new Adw.EntryRow({
      title: 'Excluded apps (WM classes, comma-separated)',
      show_apply_button: true,
    });
    appsRow.set_text(settings.get_strv('exclude-apps').join(', '));
    appsRow.connect('apply', () => {
      const list = appsRow.get_text().split(',').map(s => s.trim()).filter(s => s.length);
      settings.set_strv('exclude-apps', list);
    });
    group2.add(appsRow);

    const patternsRow = new Adw.EntryRow({
      title: 'Excluded text patterns (regex, comma-separated — avoid commas inside a pattern)',
      show_apply_button: true,
    });
    patternsRow.set_text(settings.get_strv('exclude-patterns').join(', '));
    patternsRow.connect('apply', () => {
      const list = patternsRow.get_text().split(',').map(s => s.trim()).filter(s => s.length);
      settings.set_strv('exclude-patterns', list);
    });
    group2.add(patternsRow);

    page.add(group2);

    window.add(page);
  }
}
