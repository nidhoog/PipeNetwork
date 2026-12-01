import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {buildNetworkPipe} from './network-models.mjs';
import {elementFaces, meshFromInp, bindSurface} from './mesh.mjs';
import {operatingPoint} from './rom.mjs';
import {pipeLayout} from '../web/pipe-layout.js';

const cases = pipeLayout.map(([id]) => {
  const prepared = buildNetworkPipe(id);
  return {
    id, ...prepared,
    fluid: meshFromInp(prepared.fluidInp, {volume: true}),
    solid: meshFromInp(prepared.solidInp, {volume: true}),
  };
});

const close = (actual, expected, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};

function points(volume, cell) {
  return Array.from(volume.connectivity.subarray(volume.offsets[cell], volume.offsets[cell + 1]), node =>
    Array.from(volume.coordinates.subarray(node * 3, node * 3 + 3)));
}

function determinant([a, b, c, d]) {
  const [u, v, w] = [b, c, d].map(p => p.map((x, i) => x - a[i]));
  return u[0] * (v[1] * w[2] - v[2] * w[1]) -
    u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
}

function faceKey(corners, scale) {
  return corners.map(point => point.map(x => Math.round(x * scale * 1e8)).join(',')).sort().join('/');
}

test('each layout has distinct, closed fluid and solid meshes made of positive tetrahedra', () => {
  assert.equal(cases.length, 7);
  for (const domain of ['fluid', 'solid']) {
    const geometry = new Set();
    for (const pipe of cases) {
      const {volume} = pipe[domain];
      geometry.add(createHash('sha256').update(pipe[domain + 'Inp']).digest('hex'));
      for (let i = 0; i < volume.cellIds.length; i++) {
        assert.ok(determinant(points(volume, i)) > 0, `${pipe.id} ${domain} cell ${i + 1} has invalid volume`);
      }
      const edges = new Map();
      const {vertices} = pipe[domain];
      for (let i = 0; i < vertices.length; i += 3) {
        for (let j = 0; j < 3; j++) {
          const a = vertices[i+j];
          const b = vertices[i+(j+1)%3];
          const key = [Math.min(a,b),Math.max(a,b)].join(',');
          const edge = edges.get(key) ?? {count: 0, direction: 0};
          edge.count++;
          edge.direction += Math.sign(a-b);
          edges.set(key, edge);
        }
      }
      assert.ok([...edges.values()].every(edge => edge.count === 2 && edge.direction === 0),
        `${pipe.id} ${domain} exterior is not a closed oriented surface`);
    }
    assert.equal(geometry.size, cases.length);
  }
});

test('the wetted solid faces match the fluid surface and its exact owner-cell pressure', () => {
  for (const {id, fluid, solid, model} of cases) {
    const result = operatingPoint(model, 3, 10);
    const fluidFaces = new Map();
    const f = fluid.volume;
    for (let offset = 0; offset < fluid.vertices.length; offset += 3) {
      const corners = Array.from(fluid.vertices.subarray(offset, offset + 3), node =>
        Array.from(f.coordinates.subarray(node * 3, node * 3 + 3)));
      fluidFaces.set(faceKey(corners, 1), fluid.cells[offset] - 1);
    }
    const solidFaces = new Set();
    const s = solid.volume;
    for (let offset = 0; offset < solid.vertices.length; offset += 3) {
      const corners = Array.from(solid.vertices.subarray(offset, offset + 3), node =>
        Array.from(s.coordinates.subarray(node * 3, node * 3 + 3)));
      solidFaces.add(faceKey(corners, .001));
    }
    const seen = new Set();
    for (let i = 0; i < model.targetIds.length; i++) {
      const face = elementFaces.C3D4[model.targetFace[i] - 1];
      const cell = points(s, model.targetIds[i] - 1);
      const key = faceKey(face.map(index => cell[index]), .001);
      assert.ok(solidFaces.has(key) && fluidFaces.has(key) && !seen.has(key), `${id} face ${i} is not conforming`);
      seen.add(key);
      const fluidRow = fluidFaces.get(key);
      close(result.mapped.values[i], result.fluid.values[fluidRow]);
      close(result.pressure[i], 10 + result.fluid.values[fluidRow] / 1e6);
    }
    // The remaining fluid triangles are the two 16-triangle end caps.
    assert.equal(seen.size, fluidFaces.size - 32);
  }
});

test('the pressure loss is quadratic in inlet speed and elastic stress and motion respond to pressure', () => {
  for (const {id, model, fluid, solid} of cases) {
    const a = operatingPoint(model, 1, 0);
    const b = operatingPoint(model, 3, 0);
    const c = operatingPoint(model, 3, 10);
    const d = operatingPoint(model, 3, 20);
    assert.ok(a.fluid.values.every(value => value > 0), id);
    assert.ok(a.fluid.values[0] > a.fluid.values.at(-1), id);
    for (let i = 0; i < a.fluid.values.length; i++) close(b.fluid.values[i], a.fluid.values[i] * 9);
    for (const key of ['displacement', 'strain', 'stress']) {
      const x = b.solid[key].values;
      const y = c.solid[key].values;
      const z = d.solid[key].values;
      assert.ok(y.some(value => Math.abs(value) > 0), `${id} ${key}`);
      for (let i = 0; i < x.length; i++) close(z[i] - y[i], y[i] - x[i]);
    }
    assert.ok(c.solid.vonMises.values.every(value => Number.isFinite(value) && value >= 0));
    assert.deepEqual(c.fluid.ids, fluid.volume.cellIds);
    assert.deepEqual(c.solid.displacement.ids, solid.ids);
    assert.deepEqual(c.solid.vonMises.ids, solid.volume.cellIds);
    for (const i of [0, model.ipIds.length - 1]) {
      const centroid = points(solid.volume, i).reduce((total, p) => total.map((x, j) => x + p[j] / 4), [0, 0, 0]);
      centroid.forEach((x, j) => close(model.ip_xyz_mm[i * 3 + j], x));
    }
    const surfaceValues = bindSurface(fluid, c.fluid.ids, 'cell')(c.fluid.values);
    assert.ok(surfaceValues.every(Number.isFinite), id);
  }
});

test('the straight riser follows the analytical pressure and expansion scales', () => {
  const {model, fluid, solid} = cases.find(pipe => pipe.id === 'P-06');
  const result = operatingPoint(model, 3, 10);
  const {coordinates} = solid.volume;
  const [low, high] = solid.volume.bounds[1];
  const mid = (low + high) / 2;
  const [axisX, axisZ] = [3400, -2800];
  const [inner, outer] = [180.4, 220];
  const midDistance = Math.min(...Array.from(solid.ids, (_, i) => Math.abs(coordinates[i*3 + 1] - mid)));
  for (const i of [0, fluid.elements - 1]) {
    const y = points(fluid.volume, i).reduce((sum, point) => sum + point[1]/4, 0);
    const expected = 0.02 * (high/1000 - y) * 998 * 3**2 / (4 * inner/1000);
    close(result.fluid.values[i], expected);
  }
  const radial = [];
  for (let i = 0; i < solid.ids.length; i++) {
    const offset = i*3;
    const [x, y, z] = coordinates.subarray(offset, offset+3);
    const [ux, uy, uz] = result.solid.displacement.values.subarray(offset, offset+3);
    if (y === low || y === high) assert.deepEqual([ux, uy, uz], [0, 0, 0]);
    const radius = Math.hypot(x - axisX, z - axisZ);
    if (Math.abs(Math.abs(y - mid) - midDistance) < 1e-7 && Math.abs(radius - inner) < 1e-7) {
      radial.push(((x - axisX)*ux + (z - axisZ)*uz) / radius);
    }
  }
  assert.ok(radial.length >= 16);
  // Lamé plane-strain thick-cylinder solution at 10 MPa for a long straight riser.
  const a = 10 * inner**2 / (outer**2 - inner**2);
  const b = a * outer**2;
  const reference = 1.3 / 200000 * (0.4 * a * inner + b / inner);
  const mean = radial.reduce((sum, value) => sum + value, 0) / radial.length;
  assert.ok(radial.every(value => value > 0));
  close(mean, reference, reference * 0.2);
});

