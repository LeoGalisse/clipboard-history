import {shouldCapture} from '../clipboard-history@galisse/lib/captureGate.js';
import {ok, eq, finish} from './harness.js';

print('# captureGate');

// composes with the existing secret decision
eq(shouldCapture({decision:{action:'skip',reason:'secret'}}).capture, false, 'secret skips');
eq(shouldCapture({decision:{action:'text'}}).capture, true, 'plain text captures');

// pause blocks everything
eq(shouldCapture({decision:{action:'text'}, paused:true}).capture, false, 'pause blocks');

// app exclusion
eq(shouldCapture({decision:{action:'text'}, sourceApp:'org.gnome.Terminal',
                  excludeApps:['org.gnome.Terminal']}).capture, false, 'excluded app blocked');

// regex exclusion on text only; never returns the matched content
{
  const r = shouldCapture({decision:{action:'text'}, text:'4111 1111 1111 1111',
                           excludePatterns:['\\d{4} \\d{4} \\d{4} \\d{4}']});
  eq(r.capture, false, 'card-shaped text excluded');
  ok(!('text' in r), 'gate result never echoes matched content');
}
// regex never applies to images
eq(shouldCapture({decision:{action:'image'}, excludePatterns:['x']}).capture, true,
   'patterns ignored for images');
// invalid regex is ignored, not fatal
eq(shouldCapture({decision:{action:'text'}, text:'hi', excludePatterns:['(']}).capture, true,
   'invalid regex ignored');

finish();
