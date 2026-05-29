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

// A malformed text entry (no text) must not throw and must be filterable.
const malformed = [{type: 'text', ts: 9}];
eq(filterEntries(malformed, 'anything').length, 0, 'missing text does not throw, no match');
ok(entryLabel(malformed[0]) === '', 'missing text yields empty label');

finish();
