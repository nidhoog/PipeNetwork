import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {entryValues,fieldBounds} from './app.mjs';

const html = readFileSync(new URL('./index.html',import.meta.url),'utf8');
for (const id of ['entry-mode','diameter','conversion','fluid-scale','solid-scale','section-domain','section-axis',
  'section-location','section-canvas','section-legend','section-coordinates']) {
  assert.ok(html.includes('id="'+id+'"'),'Missing interface control: '+id);
}
for (const view of ['overview','interior','exterior','section']) {
  assert.ok(html.includes('data-rom-view="'+view+'"'),'Missing single-pipe view: '+view);
}
assert.ok(html.includes('value="vonMisesSurface"'),'Missing original surface view');
assert.match(html,/<details class="advanced-options">\s*<summary>色标与结果共享<\/summary>/);
const normal = entryValues('velocity',3,100);
assert.equal(normal.velocity,3);
assert.ok(Math.abs(normal.flow-1413.716694115407) < 1e-9);
assert.ok(Math.abs(entryValues('flow',normal.flow,100).velocity-3) < 1e-12);
assert.ok(Math.abs(entryValues('flow',normal.flow,120).velocity-2.083333333333333) < 1e-12);
assert.equal(entryValues('velocity',3,120).velocity,3);
assert.ok(Number.isNaN(entryValues('flow',1500,0).velocity));
assert.deepEqual(fieldBounds([4,-1,6]),[-1,6]);
const [lo,hi] = fieldBounds([2,2]);
assert.ok(lo < 2 && hi > 2);
assert.throws(()=>fieldBounds([NaN]),/有限/);
console.log('Original UI controls, inlet conversion and color extents passed');
