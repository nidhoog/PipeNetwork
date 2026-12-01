import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadModel, operatingPoint} from './rom.mjs';
import {meshFromInp} from './mesh.mjs';
import {sliceMesh} from './section.mjs';

const originalArchive = process.argv[2];
const root = originalArchive ?? fileURLToPath(new URL('../data/liantiao/', import.meta.url));
const assetRoot = originalArchive ?? fileURLToPath(new URL('./assets/', import.meta.url));
const getFrom = directory => async (path, binary = false) => {
  const b = await readFile(join(directory, path));
  return binary ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b.toString('utf8');
};
const get = getFrom(root);
const getAsset = getFrom(assetRoot);
const folder = 'MATLAB-Coupling/results/velocity_1p5/data-7656915745399760354/';
const manifest = JSON.parse(await get(folder + 'result_manifest.json'));
const model = await loadModel(getAsset);
const original = operatingPoint(model, 1.5, 10);
const {fluid, wall, mapped, solid} = original;
for (const [name, data, skip, tolerance] of [
  ['fluid_pressure', fluid, 1, 1e-9], ['fluid_wall_pressure', wall, 4, 1e-9],
  ['mapped_pressure', mapped, 5, 1e-9], ['displacement', solid.displacement, 1, 1e-11],
  ['strain', solid.strain, 2, 1e-11], ['stress', solid.stress, 2, 1e-7],
  ['von_mises', solid.vonMises, 2, 1e-7],
]) {
  const results = (await get(folder + manifest[name])).trim().split(/\r?\n/).slice(1);
  assert.equal(data.ids.length, results.length, name);
  let maxError = 0;
  for (let i = 0; i < results.length; i++) {
    const row = results[i].split(',');
    assert.equal(data.ids[i], Number(row[0]));
    if (data.ip) assert.equal(data.ip[i], Number(row[1].replace(/^P/, '')));
    for (let k = 0; k < data.width; k++) {
      const expected = Number(row[skip + k]), computed = data.values[i * data.width + k];
      const difference = Math.abs(expected - computed);
      assert.ok(difference <= tolerance, name + ' ' + [i, k, expected, computed]);
      maxError = Math.max(difference, maxError);
    }
  }
  console.log(name, results.length, 'max abs diff', maxError);
}
const inc = (await get(folder + manifest.structural_pressure_include)).trim().split(/\r?\n/);
assert.equal(inc.shift().trim().toUpperCase(), '*DLOAD');
assert.equal(inc.length, 3700);
const referenceLoads = new Map(inc.map(line => {
  const [element, face, pressure] = line.split(',').map(part => part.trim());
  return [element + ':' + face, Number(pressure)];
}));
for (let i = 0; i < mapped.ids.length; i++) {
  const expected = referenceLoads.get(mapped.ids[i] + ':P' + mapped.ip[i]);
  assert.ok(Math.abs(original.structuralMPa[i] - expected) < 1e-12);
}
console.log('structural pressure INC: 3700 matching face keys and converted MPa loads');
const pointInfo = (await get(folder + manifest.integration_point_info)).trim().split(/\r?\n/).slice(1);
for (let i = 0; i < pointInfo.length; i++) {
  const [element, point, x, y, z] = pointInfo[i].split(',').map(Number);
  assert.equal(solid.stress.ids[i], element);
  assert.equal(solid.stress.ip[i], point);
  for (const [axis, coordinate] of [x, y, z].entries()) {
    assert.ok(Math.abs(model.ip_xyz_mm[3*i + axis] - coordinate) < 1e-10);
  }
}
assert.equal(pointInfo.length, 167865);
console.log('reference integration point coordinates: 167865 matching compound keys');
const otherPressure = operatingPoint(model, 1.5, 7.25);
assert.deepEqual(otherPressure.fluid.values, fluid.values);
assert.notEqual(otherPressure.solid.displacement.values[0], solid.displacement.values[0]);
for (const speed of [1, 2, 3, 4, 5]) {
  const result = operatingPoint(model, speed, 10);
  const field = await get('pipe_U5_pressure_POD_9Powmw/rom_fields/U'+speed+'/pROM');
  const body = field.match(/internalField\s+nonuniform\s+List<scalar>\s+(\d+)\s*\(([^)]*)\)/s);
  assert.ok(body);
  const expected = body[2].trim().split(/\s+/).map(Number);
  assert.equal(expected.length, 11510);
  let maxError = 0;
  for (let i = 0; i < expected.length; i++) maxError = Math.max(maxError, Math.abs(result.fluidCellsPa[i] - expected[i] * 1000));
  assert.ok(maxError < 2e-8, 'U' + speed + ' ' + maxError);
  assert.notEqual(result.solid.displacement.values[0], solid.displacement.values[0]);
  console.log('U'+speed, 'CFD pressure relative Pa, max abs diff', maxError);
}

// Run the browser Worker with file-backed fetch and actual transfer semantics.
const responses = new Map();
globalThis.self = {postMessage(message, transfer = []) {
  if (message.id !== undefined) responses.set(message.id,structuredClone(message,{transfer}));
}};
globalThis.fetch = async path => {
  assert.ok(path.startsWith('./assets/'));
  const local = path.slice('./assets/'.length);
  return {ok:true, text:()=>getAsset(local), arrayBuffer:()=>getAsset(local,true)};
};
await import('./worker.mjs');
async function workerMessage(data) {
  await self.onmessage({data});
  const response = responses.get(data.id);
  responses.delete(data.id);
  assert.ok(response && !response.error,response?.error);
  return response;
}
const solved = (await workerMessage({kind:'solve',id:1,velocity:1.5,pressure:10})).output;
assert.equal(solved.solutionId,1);
for (const [index,domain] of ['fluid','solid'].entries()) {
  const mesh = meshFromInp(await get('MATLAB-Coupling/mesh/'+domain+'_mesh.inp'),{volume:true});
  const slice = sliceMesh(mesh,'z',.5);
  const file = manifest[domain === 'fluid' ? 'fluid_pressure' : 'von_mises'];
  const rows = (await get(folder+file)).trim().split(/\r?\n/).slice(1);
  const expected = new Map();
  for (const row of rows) {
    const columns = row.split(',');
    const id = Number(columns[0]), value = Number(columns.at(-1));
    expected.set(id,domain === 'fluid' ? value : Math.max(value,expected.get(id) ?? 0));
  }
  const request = {kind:'section',domain,axis:'z',fraction:.5,solutionId:1};
  const section = (await workerMessage({...request,id:2+2*index})).section;
  assert.deepEqual(section.xy,slice.xy);
  assert.equal(section.coordinate,slice.coordinate);
  assert.equal(section.values.length,slice.triangleIds.length);
  for (let row=0;row<section.values.length;row++) {
    const id = slice.triangleIds[row];
    assert.ok(Math.abs(section.values[row]-expected.get(id))<1e-9,domain+' ID '+id);
  }
  const cached = (await workerMessage({...request,id:3+2*index,geometryKey:section.key})).section;
  assert.equal(cached.xy,undefined);
  assert.deepEqual(cached.values,section.values);
  console.log(domain,'midpoint section',section.coordinate,slice.triangleIds.length,'triangles',section.limits.join(' .. '));
}
