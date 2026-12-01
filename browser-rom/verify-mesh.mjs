import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {bindSurface, meshFromInp} from './mesh.mjs';

const root = process.argv[2];
assert.ok(root, 'Pass the original liantiao project folder');
for (const [kind, nodes, cells] of [['fluid', 135114, 671310], ['solid', 31705, 160938]]) {
  const file = join(root, 'MATLAB-Coupling', 'mesh', kind + '_mesh.inp');
  const mesh = meshFromInp(await readFile(file, 'utf8'));
  assert.equal(mesh.ids.length, nodes);
  assert.equal(mesh.elements, cells);
  assert.equal(mesh.vertices.length, mesh.cells.length);
  assert.equal(mesh.xyz.length, mesh.vertices.length * 3);
  assert.ok(mesh.vertices.length > 0 && mesh.vertices.length % 3 === 0);
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    assert.equal(new Set(mesh.vertices.subarray(i, i + 3)).size, 3);
  }
  if (kind === 'fluid') {
    const ids = Int32Array.from(new Set(mesh.cells));
    const map = bindSurface(mesh, ids, 'cell');
    assert.deepEqual(map(ids), Float32Array.from(mesh.cells));
  } else {
    const ids = mesh.ids.slice().reverse();
    const displacement = new Float64Array(ids.length * 3);
    displacement[3 * ids.indexOf(mesh.ids[mesh.vertices[0]])] = 2;
    const {values, shift} = bindSurface(mesh, ids, 'node')(displacement);
    assert.equal(values[0], 2);
    assert.equal(shift[0], Math.fround(2 / mesh.scale));
  }
  console.log(kind, mesh.cells.length / 3, 'triangles');
}
