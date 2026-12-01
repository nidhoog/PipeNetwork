import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {createRomServer} from './serve.mjs';
import {meshFromInp} from './mesh.mjs';

const server = createRomServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:'+server.address().port;
async function json(path,status=200,options) {
  const response = await fetch(origin+path,options);
  assert.equal(response.status,status,path);
  return response.json();
}
async function run(pipe_id,velocity_m_s,reference_pressure_mpa) {
  const job = await json('/api/v1/runs',202,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({pipe_id,velocity_m_s,reference_pressure_mpa})});
  for (let i=0;i<60;i++) {
    const next=await json(job.status_url);
    if (next.state==='succeeded' || next.state==='failed') return next;
    await sleep(100);
  }
  assert.fail('Run timed out: '+job.id);
}
try {
  const path='/api/v1/network/cases';
  const before=(await json(path)).pipes;
  assert.equal(before.length,7);
  assert.ok(before.every(pipe=>pipe.latest===null),'Reading the overview must not solve');
  const runs=[];
  for (const {id,parameters} of before) {
    const solved=await run(id,parameters.velocity_m_s,parameters.reference_pressure_mpa);
    assert.equal(solved.state,'succeeded',JSON.stringify(solved));
    runs.push(solved);
  }
  const after=(await json(path)).pipes;
  assert.deepEqual(after.map(pipe=>pipe.latest.id),runs.map(job=>job.id));
  const modelIds=new Set(), geometries=new Set();
  for (const {latest} of after) {
    const [view, detail, manifest]=await Promise.all([
      json(latest.view_url),json(latest.fields_url),json(latest.manifest_url),
    ]);
    assert.equal(view.id,detail.id);
    assert.equal(detail.id,manifest.id);
    assert.equal(manifest.pipe_id,latest.pipe_id);
    assert.deepEqual(view.metrics,manifest.metrics);
    assert.equal(view.surfaces.fluid.positions.length,3*view.surfaces.fluid.values.length);
    assert.equal(view.surfaces.solid.positions.length,3*view.surfaces.solid.values.length);
    assert.ok(view.surfaces.fluid.values.length>0 && view.surfaces.solid.values.length>0);
    assert.ok(new Set(view.surfaces.fluid.values).size>1 && new Set(view.surfaces.solid.values).size>1);
    for (const [domain,asset] of [['fluid',manifest.geometry.fluid_mesh],['solid',manifest.geometry.solid_mesh]]) {
      assert.ok(asset.url.startsWith('/api/v1/geometry/'+latest.pipe_id+'_'));
      const response=await fetch(origin+asset.url);
      assert.equal(response.status,200);
      const bytes=Buffer.from(await response.arrayBuffer());
      assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256);
      const mesh=meshFromInp(bytes.toString('utf8'));
      const field=detail.fields[domain==='fluid' ? 'fluid_pressure' : 'von_mises'];
      const byId=new Map();
      for (let i=0;i<field.ids.length;i++) byId.set(field.ids[i],Math.max(field.values[i],byId.get(field.ids[i]) ?? -Infinity));
      assert.deepEqual(view.surfaces[domain].values,Array.from(mesh.cells,id=>Math.fround(byId.get(id))));
    }
    modelIds.add(manifest.model_id);
    geometries.add(manifest.geometry.fluid_mesh.sha256);
  }
  assert.equal(modelIds.size,7);
  assert.equal(geometries.size,7);
  const pipe=after[3].latest;
  const invalid=await run(pipe.pipe_id,pipe.parameters.velocity_m_s,-1);
  assert.equal(invalid.state,'failed');
  assert.equal((await json(path)).pipes[3].latest.id,pipe.id);
  const changed=await run(pipe.pipe_id,pipe.parameters.velocity_m_s,pipe.parameters.reference_pressure_mpa+1);
  assert.equal(changed.state,'succeeded');
  const latest=(await json(path)).pipes[3].latest;
  assert.equal(latest.id,changed.id);
  assert.deepEqual(latest.metrics,(await json(changed.fields_url)).metrics);
  assert.notEqual(latest.metrics.max_von_mises_mpa,pipe.metrics.max_von_mises_mpa);
  assert.equal(latest.metrics.max_relative_pressure_pa,pipe.metrics.max_relative_pressure_pa);
  console.log('Seven pipe-specific models, lazy runs, matched overview/details and latest-on-success verified');
} finally {
  await new Promise(resolve=>server.close(resolve));
}
