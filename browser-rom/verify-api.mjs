import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {createRomServer} from './serve.mjs';

const server = createRomServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const request = (path,options) => fetch(origin + path,options);
async function json(path,status,options) {
  const response = await request(path,options);
  assert.equal(response.status,status,path);
  return response.json();
}
const post = (velocity,pressure) => ({
  method:'POST', headers:{'content-type':'application/json'},
  body:JSON.stringify({velocity_m_s:velocity,reference_pressure_mpa:pressure}),
});
async function complete(job) {
  for (let i = 0; i < 200; i++) {
    const state = await json(job.status_url,200);
    if (['succeeded','failed'].includes(state.state)) return state;
    await sleep(100);
  }
  assert.fail('Job did not complete: ' + job.id);
}

try {
  const page = await request('/');
  assert.equal(page.status,200);
  assert.match(await page.text(),/ROM 单管 · 流固耦合/);
  const demoPage = await request('/demo/');
  assert.equal(demoPage.status,200);
  const network = await demoPage.text();
  const inspector = network.slice(network.indexOf('<aside class="right-panel"'));
  assert.match(inspector,/<nav class="rom-links" aria-label="完整单管工况">/);
  for (const view of ['interior','exterior','section']) {
    assert.equal(network.split('data-rom-link="'+view+'"').length,2);
    assert.ok(inspector.includes('data-rom-link="'+view+'"'));
  }
  assert.ok(!network.includes('class="rom-entry"'),'Duplicate ROM section chooser in the sidebar');
  assert.match(network,/data-rom-mode="velocity" aria-pressed="true"/);
  assert.ok(network.includes('data-rom-mode="combined"'),'Missing combined view');
  assert.match(network,/<nav class="mode-tabs"[^>]*><button data-scope="overview"[^>]*>.*data-mode="exterior".*data-mode="interior"/);
  assert.match(network,/<input type="range" id="sample-location"/);
  const controls = network.slice(network.indexOf('<aside class="left-panel"'), network.indexOf('<main class="viewport"'));
  const footer = network.slice(network.indexOf('<footer'));
  assert.match(controls, /rom-field-picker/);
  assert.ok(controls.indexOf('class="settings"') < controls.indexOf('id="pipe-list"'));
  assert.match(footer, /id="rom-flow-play"/);
  assert.match(footer, /id="auto-rotate"/);
  assert.match(inspector, /id="rom-inspect-pipe"/);
  const inlineForm = inspector.match(/<form id="rom-case-form"[^>]*>[\s\S]*?<\/form>/)?.[0];
  assert.ok(inlineForm, 'Selected pipe needs an inline form before its results');
  assert.match(inlineForm, /name="velocity_m_s"[^>]*min="1" max="5"/);
  assert.match(inlineForm, /name="reference_pressure_mpa"/);
  assert.match(inlineForm, /type="submit"[^>]*>计算此管/);
  assert.ok(inspector.indexOf(inlineForm) < inspector.indexOf('class="rom-summary rom-extra"'), 'Inputs must be visible above the collapsed details');
  assert.ok(network.includes('id="result-chart"'));
  assert.match(network,/<input id="rom-wall-opening" type="range" min="0" max="100"/);
  assert.ok(network.includes('id="rom-flow-play"') && network.includes('id="rom-companion-legend"'));
  assert.equal((await request('/demo/index.html',{redirect:'manual'})).headers.get('location'),'/demo/');
  assert.equal((await request('/demo?pipe=P-06',{redirect:'manual'})).headers.get('location'),'/demo/?pipe=P-06');
  assert.equal((await request('/demo/vendor/three.module.js')).status,200);
  const preview = await json('/api/v1/network-preview',200);
  assert.equal(preview.schema_version,1);
  assert.deepEqual(preview.pipes.map(pipe=>pipe.id),['P-01','P-02','P-03','P-04','P-05','P-06','P-07']);
  assert.equal(new Set(preview.pipes.map(pipe=>pipe.parameters.velocity_m_s)).size,7);
  assert.notEqual(preview.pipes[0].metrics.max_von_mises_mpa,preview.pipes[6].metrics.max_von_mises_mpa);
  assert.ok(preview.pipes.every(({metrics})=>metrics.max_relative_pressure_pa>metrics.min_relative_pressure_pa));
  const invalid = await json('/api/v1/runs',400,post('1.5',10));
  assert.equal(invalid.error.code,'INVALID_INPUT');
  const job = await json('/api/v1/runs',202,post(1.5,10));
  assert.match(job.id,/^[0-9a-f-]{36}$/);
  const done = await complete(job);
  assert.equal(done.state,'succeeded',JSON.stringify(done));
  const manifest = await json(done.manifest_url,200);
  assert.equal(manifest.schema_version,1);
  assert.equal(manifest.parameters.reference_pressure_mpa,10);
  assert.equal(manifest.parameters.velocity_m_s,1.5);
  assert.equal(preview.model_id,manifest.model_id);
  assert.deepEqual(preview.pipes[1].parameters,manifest.parameters);
  assert.deepEqual(preview.pipes[1].diagnostics,manifest.diagnostics);
  assert.equal(preview.pipes[1].metrics.max_von_mises_mpa,manifest.metrics.max_von_mises_mpa);
  assert.equal(preview.pipes[1].metrics.max_displacement_mm,manifest.metrics.max_displacement_mm);
  assert.ok(Math.abs(manifest.metrics.max_displacement_mm-.01074511816259646)<1e-14);
  assert.ok(Math.abs(manifest.metrics.max_von_mises_mpa-31.5968021369)<1e-9);
  assert.equal(manifest.diagnostics.below_training_pressure_count,1728);
  const model = await json('/api/v1/model',200);
  assert.equal(model.model_id,manifest.model_id);
  assert.deepEqual(model.geometry,manifest.geometry);
  const ip = model.geometry.integration_point_info;
  const ipResponse = await request(ip.url);
  const ipData = Buffer.from(await ipResponse.arrayBuffer());
  assert.equal(createHash('sha256').update(ipData).digest('hex'),ip.sha256);
  assert.equal(ip.rows,167865);
  assert.match(ipData.toString('utf8',0,100),/^element_id,integration_point_id,X_mm,Y_mm,Z_mm\n/);
  assert.equal((await request(ip.url,{headers:{'If-None-Match':'"'+ip.sha256+'"'}})).status,304);
  for (const [key,rows,association,unit] of [
    ['fluid_pressure',671310,'cell','Pa'], ['fluid_wall_pressure',945,'wall_face','Pa'],
    ['mapped_pressure',3700,'load_face','mixed'], ['rom_pressure',1824,'rom_load_face','MPa'],
    ['displacement',31705,'node','mm'], ['stress',167865,'integration_point','MPa'],
    ['strain',167865,'integration_point','1'], ['von_mises',167865,'integration_point','MPa'],
  ]) {
    const file = manifest.files[key];
    assert.equal(file.rows,rows);
    assert.equal(file.association,association);
    assert.equal(file.unit,unit);
    const response = await request(file.url);
    assert.equal(response.status,200);
    const data = (await response.text()).trimEnd().split('\n');
    assert.equal(data.length,rows+1,key);
    assert.equal(data[0],file.columns.join(','));
    assert.ok(data[1].split(',').slice(0,1).every(value => Number.isSafeInteger(Number(value))));
    if (key==='fluid_pressure') {
      let min=Infinity,max=-Infinity;
      for (let i=1;i<data.length;i++) {
        const value=Number(data[i].slice(data[i].indexOf(',')+1));
        min=Math.min(min,value); max=Math.max(max,value);
      }
      assert.equal(preview.pipes[1].metrics.min_relative_pressure_pa,min);
      assert.equal(preview.pipes[1].metrics.max_relative_pressure_pa,max);
    }
  }
  const failure = await complete(await json('/api/v1/runs',202,post(1.5,-1)));
  assert.equal(failure.state,'failed');
  assert.equal(failure.error.code,'PRESSURE_OUT_OF_RANGE');
  assert.equal((await request('/api/v1/runs/'+failure.id+'/manifest')).status,409);
  console.log('Seven independent network cases, reference case summaries, 8 CSV fields, geometry SHA/ETag, model version, and error paths verified.');
} finally {
  await new Promise(resolve => server.close(resolve));
}
