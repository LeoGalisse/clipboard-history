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

eq(decideCapture([]).action, 'skip', 'empty mime list skips (default excludeSecrets)');
ok(isSecret(['application/x-secret']), 'isSecret detects x-secret');
ok(isSecret(['text/x-moz-password']), 'isSecret detects moz password');
ok(!isSecret(['text/plain']), 'isSecret false for plain text');

finish();
