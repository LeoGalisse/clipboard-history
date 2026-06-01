import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Returns 'ydotool' | 'wtype' | null. ydotool preferred (needs ydotoold + input group);
// wtype is the simpler wlroots tool but not always present on Mutter.
export function detectBackend() {
  if (GLib.find_program_in_path('ydotool')) return 'ydotool';
  if (GLib.find_program_in_path('wtype')) return 'wtype';
  return null;
}

// Spawn a Ctrl+V keystroke. Best-effort: returns true if the subprocess launched,
// false if it threw. Never blocks the Shell (async spawn, no wait).
export function emitPaste(backend) {
  const argv = backend === 'ydotool'
    ? ['ydotool', 'key', '29:1', '47:1', '47:0', '29:0']   // LCTRL down, V down/up, LCTRL up
    : ['wtype', '-M', 'ctrl', 'v', '-m', 'ctrl'];
  try {
    const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
    return !!proc;
  } catch (e) {
    return false;
  }
}
