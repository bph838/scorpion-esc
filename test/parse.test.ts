import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { parseLog } from '../src/parse.ts';

const synthetic = [
  'Time, s;Throttle, %;Current, A;Battery voltage, V;Power consumption, A*h;CPU/MOSFET temperature, *C;Output power, %;Phase current, A;BEC voltage, V;Electrical power, W;Motor RPM;Errors',
  '1.0;50;10;24;0.5;30 (TMSF);50;12;7;240;1000;--',
  '1.2;60;12;24;0.51;30 (TMSF);60;14;7;288;1100;THRT',
  'ESC RESET;--;--;--;SN: 0x1;BL: 25;FW: 16;--;--;--;--;OK',
  '5.0;0;0;24;0.0;30 (TMSF);0;0;7;0;0;--',
  '5.2;0;0;24;0.0;30 (TMSF);0;0;7;0;0;--',
].join('\n');
const f = parseLog(synthetic, 's');
assert.equal(f.length, 2);
assert.equal(f[0].partial, true);
assert.equal(f[1].meta.sn, '0x1');
assert.equal(f[1].active, null);
assert.equal(f[0].events[0].code, 'THRT');

const p = '.example_log/log.csv';
if (existsSync(p)) {
  const fl = parseLog(readFileSync(p, 'utf8'), 'log.csv');
  for (const x of fl) console.log(x.index, x.number, x.t.length, x.t0, 'partial', x.partial, 'active', x.active, x.stats.usedAh.toFixed(3), x.stats.peakCurrent, x.events.length);
  assert.equal(fl.filter((x) => x.number > 0).length, 8);
}
console.log('ok');
