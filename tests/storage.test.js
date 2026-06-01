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

// pin exempts from FIFO eviction
{
  const s = new Storage({dir: tmpdir(), maxEntries: 2, maxPinned: 10});
  s.load();
  const a = s.addText('keep', 1);
  s.setPinned(a.id, true);
  s.addText('x', 2); s.addText('y', 3); s.addText('z', 4);  // would evict 'keep' if unpinned
  ok(s.entries.some(e => e.id === a.id), 'pinned entry survives eviction');
  eq(s.entries.filter(e => !e.pinned).length, 2, 'unpinned still capped at maxEntries');
}

// clear() keeps pinned; clearAll() wipes everything
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50, maxPinned: 10});
  s.load();
  const p = s.addText('pinned', 1); s.setPinned(p.id, true);
  s.addText('temp', 2);
  s.clear();
  eq(s.entries.length, 1, 'clear leaves only pinned');
  ok(s.entries[0].id === p.id, 'the survivor is the pinned one');
  s.clearAll();
  eq(s.entries.length, 0, 'clearAll wipes pinned too');
}

// separate pinned cap
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50, maxPinned: 2});
  s.load();
  const ids = [];
  for (let i = 0; i < 3; i++) { const e = s.addText('p'+i, i); s.setPinned(e.id, true); ids.push(e.id); }
  eq(s.entries.filter(e => e.pinned).length, 2, 'pinned capped at maxPinned');
}

// pin state persists across reload
{
  const dir = tmpdir();
  const s1 = new Storage({dir, maxEntries: 50, maxPinned: 10}); s1.load();
  const e = s1.addText('persist pin', 1); s1.setPinned(e.id, true);
  const s2 = new Storage({dir, maxEntries: 50, maxPinned: 10}); s2.load();
  ok(s2.entries[0].pinned === true, 'pin flag persisted');
}

// re-copying existing content (not at head) moves it to head without duplicating, preserving pin
{
  const s = new Storage({dir: tmpdir(), maxEntries: 50, maxPinned: 10});
  s.load();
  const a = s.addText('alpha', 1);
  s.setPinned(a.id, true);
  s.addText('beta', 2);                 // beta now at head, alpha not at head
  const again = s.addText('alpha', 3);  // re-copy alpha's content
  eq(s.entries.filter(e => e.text === 'alpha').length, 1, 're-copy does not duplicate');
  eq(s.entries[0].text, 'alpha', 're-copied entry moved to head');
  ok(s.entries[0].pinned === true, 're-copy preserves pin flag');
}

finish();
