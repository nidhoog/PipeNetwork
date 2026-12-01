import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {meshFromInp} from './mesh.mjs';
import * as sections from './section.mjs';
import * as sectionView from './section-view.mjs';
import {buildNetworkPipe} from './network-models.mjs';
import {makePipeCurve, pipeLayout} from '../web/pipe-layout.js';
const {sliceMesh} = sections;
const tetra = `*NODE
11,0,0,0
22,2,0,0
33,0,2,0
44,0,0,2
*ELEMENT, TYPE=C3D4
77,11,22,33,44`;
const wedge = `*NODE
11,0,0,0
22,2,0,0
33,0,2,0
44,0,0,4
55,2,0,4
66,0,2,4
*ELEMENT, TYPE=C3D6
177,11,22,33,44,55,66`;

function signedDoubleArea(xy, i) {
  const [ax, ay, bx, by, cx, cy] = xy.subarray(6 * i, 6 * i + 6);
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function area(section) {
  let result = 0;
  for (let i = 0; i < section.triangleIds.length; i++) {
    const twice = signedDoubleArea(section.xy, i);
    assert.ok(twice > 0, 'Each projected triangle has positive area');
    result += twice / 2;
  }
  return result;
}

test('volume opt-in preserves the existing surface and native mesh bounds', () => {
  const surface = meshFromInp(tetra);
  const {volume, ...sameSurface} = meshFromInp(tetra, {volume: true});
  assert.equal(surface.volume, undefined);
  assert.ok(volume, 'Opt-in parsing retains volume connectivity');
  assert.deepEqual(sameSurface, surface);
  assert.deepEqual(volume.bounds, [[0, 2], [0, 2], [0, 2]]);
});

test('cuts a tetrahedron on native coordinates and retains the element ID', () => {
  const mesh = meshFromInp(tetra, {volume: true});
  for (const axis of ['x', 'y', 'z']) {
    const section = sliceMesh(mesh, axis, 0.5);
    assert.equal(section.axis, axis);
    assert.equal(section.coordinate, 1);
    assert.deepEqual(section.axes, ['x', 'y', 'z'].filter(other => other !== axis));
    assert.deepEqual(section.triangleIds, Int32Array.of(77));
    assert.deepEqual(section.xy, Float32Array.of(0, 0, 1, 0, 0, 1));
    assert.equal(area(section), 0.5);
  }
  assert.equal(area(sliceMesh(mesh, 'z', 0)), 2);
  assert.equal(area(sliceMesh(mesh, 'z', 1)), 0);
});

test('cuts a tilted plane into exact mesh triangles in a right-handed native frame', () => {
  const mesh = meshFromInp(tetra, {volume:true});
  const origin = [1/3,1/3,1/3];
  const cut = sections.sliceOriented(mesh,origin,[1,1,1],2);
  assert.deepEqual(cut.origin,origin);
  assert.deepEqual(cut.triangleIds,Int32Array.of(77));
  assert.ok(Math.abs(area(cut)-Math.sqrt(3)/2) < 1e-7);
  const [u,v] = cut.planeAxes;
  const normal = [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  assert.ok(normal.every(component=>Math.abs(component-1/Math.sqrt(3)) < 1e-14));
  const vertices = [];
  for (let i=0;i<cut.xy.length;i+=2) {
    const position = origin.map((value,j)=>value+cut.xy[i]*u[j]+cut.xy[i+1]*v[j]);
    assert.ok(position.every(value=>Math.abs(value-Math.round(value)) < 1e-7));
    vertices.push(position.map(Math.round));
  }
  assert.deepEqual(vertices.map(point=>point.join(',')).sort(),['0,0,1','0,1,0','1,0,0']);
});

test('keeps an exact triangle crossing the local radius and omits another separated leg', () => {
  const text = tetra.replace('*ELEMENT','55,0,8,0\n66,2,8,0\n88,0,10,0\n99,0,8,2\n*ELEMENT') + '\n78,55,66,88,99';
  const mesh = meshFromInp(text, {volume:true});
  const cut = sections.sliceOriented(mesh,[.5,.5,.5],[1,0,0],.1);
  assert.deepEqual(cut.triangleIds,Int32Array.of(77));
  assert.equal(area(cut),1.125);
  assert.deepEqual(sections.sliceOriented(mesh,[.5,.5,.5],[1,0,0],20).triangleIds,Int32Array.of(77,78));
  assert.deepEqual(sections.sliceOriented(mesh,[.5,.8,.8],[1,0,0],.1).triangleIds,Int32Array.of(77));
  assert.equal(sections.sliceOriented(mesh,[.5,.8,.8],[1,0,0],.05).triangleIds.length,0);
});

test('rejects missing or invalid oriented plane inputs', () => {
  const mesh = meshFromInp(tetra,{volume:true});
  assert.throws(()=>sections.sliceOriented(meshFromInp(tetra),[0,0,0],[0,0,1],1),/volume/i);
  for (const origin of [[0,0],[0,Infinity,0],Array(3)]) {
    assert.throws(()=>sections.sliceOriented(mesh,origin,[0,0,1],1),/origin/i);
  }
  assert.throws(()=>sections.sliceOriented(mesh,[0,0,0],[0,0,0],1),/normal/i);
  assert.throws(()=>sections.sliceOriented(mesh,[0,0,0],[0,0,1],0),/radius/i);
});

test('cuts real pipe endpoints and bend midpoints within the local pipe diameter', () => {
  for (const [id,,radius,,coordinates] of pipeLayout) {
    const path = makePipeCurve(coordinates,radius);
    const start = path.curves[0], end = path.curves.at(-1);
    const samples = [[start,0],[end,1],...path.curves.slice(1,-1).map(curve=>[curve,.5])];
    const {fluidInp,solidInp} = buildNetworkPipe(id);
    for (const [input,scale] of [[fluidInp,1],[solidInp,1000]]) {
      const mesh = meshFromInp(input,{volume:true});
      const ids = new Set(mesh.volume.cellIds);
      for (const [curve,s] of samples) {
        const origin = curve.getPointAt(s).multiplyScalar(scale).toArray();
        const normal = curve.getTangentAt(s).toArray();
        const cut = sections.sliceOriented(mesh,origin,normal,radius*scale*1.3);
        assert.ok(cut.triangleIds.length > 0, `${id}, unit scale ${scale}, local station ${s}`);
        assert.equal(cut.xy.length,cut.triangleIds.length*6);
        assert.ok(cut.triangleIds.every(element=>ids.has(element)));
        assert.ok(area(cut) > 0);
        for (let i=0;i<cut.xy.length;i+=2) {
          assert.ok(Math.hypot(cut.xy[i],cut.xy[i+1]) <= radius*scale*1.3, `${id} local radius`);
        }
      }
    }
  }
});

test('places the plane and field triangles in the surface frame on each axis', () => {
  const mesh = meshFromInp(tetra.replace('0,0,0','10,20,30')
    .replace('2,0,0','14,20,30').replace('0,2,0','10,28,30').replace('0,0,2','10,20,46'), {volume:true});
  const frame = {center:mesh.center, scale:mesh.scale, bounds:mesh.volume.bounds};
  for (const [index, axis] of ['x','y','z'].entries()) {
    const section = {...sliceMesh(mesh,axis,.25), values:[123]};
    const plane = sectionView.cutPlane(frame,axis,.25);
    const cap = sectionView.liftSection(section,frame);
    assert.equal(plane.axis,index);
    assert.equal(plane.coordinate,(section.coordinate-frame.center[index])/frame.scale);
    assert.equal(plane.outline.length,12);
    for (let i=0;i<3;i++) {
      assert.equal(cap.positions[3*i+index],plane.coordinate);
      assert.equal(plane.outline[3*i+index],plane.coordinate);
      for (const [column,name] of section.axes.entries()) {
        const component = ['x','y','z'].indexOf(name);
        assert.equal(cap.positions[3*i+component],(section.xy[2*i+column]-frame.center[component])/frame.scale);
      }
    }
    assert.deepEqual(cap.values,Float32Array.of(123,123,123));
  }
});

test('cuts a tetrahedron across four edges into two triangles', () => {
  const mesh = meshFromInp(tetra.replace('33,0,2,0', '33,0,2,2'), {volume: true});
  const section = sliceMesh(mesh, 'z', 0.5);
  assert.deepEqual(section.triangleIds, Int32Array.of(77, 77));
  assert.equal(area(section), 1);
});

test('cuts a regular wedge and its coplanar faces with the original element ID', () => {
  const mesh = meshFromInp(wedge, {volume: true});
  const middle = sliceMesh(mesh, 'x', 0.5);
  assert.ok(middle.triangleIds.length >= 2);
  assert.ok(middle.triangleIds.every(id => id === 177));
  assert.equal(area(middle), 4);
  assert.equal(area(sliceMesh(mesh, 'z', 0.5)), 2);
  assert.equal(area(sliceMesh(mesh, 'z', 1)), 2);
  assert.equal(area(sliceMesh(mesh, 'x', 0)), 8);
  assert.equal(area(sliceMesh(mesh, 'x', 1)), 0);
});

test('handles folded wedges with a repeated node', () => {
  const mesh = meshFromInp(wedge.replace('177,11,22,33,44,55,66', '177,11,22,33,44,22,66'), {volume: true});
  const section = sliceMesh(mesh, 'z', 0.5);
  assert.ok(section.triangleIds.every(id => id === 177));
  assert.equal(area(section), 1.5);
});

test('respects the concave edge of a cut through a warped folded wedge', () => {
  const text = wedge.replace('177,11,22,33,44,55,66', '177,11,22,33,44,22,66').replace('66,0,2,4', '66,0.5,2,4');
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'z', 0.5);
  assert.equal(area(section), 1.5);
  assert.ok(section.xy.some((x, i) => i % 2 === 0 && x === 0.25 && section.xy[i + 1] === 1));
});

test('skips zero-area intersections even if a cell repeats a vertex', () => {
  const text = tetra + '\n78,11,22,44,44';
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'z', 0.5);
  assert.deepEqual(section.triangleIds, Int32Array.of(77));
  assert.equal(area(section), 0.5);
});

test('cuts a wedge collapsed to four distinct nodes only once', () => {
  const text = tetra.replace('C3D4', 'C3D6').replace('77,11,22,33,44', '77,44,33,22,33,22,11');
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'z', 0.5);
  assert.deepEqual(section.triangleIds, Int32Array.of(77));
  assert.equal(area(section), 0.5);
});

test('treats coincident wedge nodes as the same vertex', () => {
  const text = `*NODE
11,0,0,2
22,0,2,0
33,0,0,0
44,2,0,0
55,0,0,0
66,0,0,0
*ELEMENT, TYPE=C3D6
77,11,22,33,44,55,66`;
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'z', 0.5);
  assert.deepEqual(section.triangleIds, Int32Array.of(77));
  assert.equal(area(section), 0.5);
});

test('draws a shared coplanar face once', () => {
  const text = tetra.replace('*ELEMENT', '55,0,0,-2\n*ELEMENT') + '\n78,11,33,22,55';
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'z', 0.5);
  assert.equal(section.triangleIds.length, 1);
  assert.ok([77, 78].includes(section.triangleIds[0]));
  assert.equal(area(section), 2);
});

test('triangulates and draws a shared coplanar wedge quad once', () => {
  const text = wedge.replace('*ELEMENT', '77,-2,0,0\n88,-2,0,4\n*ELEMENT') + '\n178,33,11,77,66,44,88';
  const section = sliceMesh(meshFromInp(text, {volume: true}), 'x', 0.5);
  assert.equal(section.triangleIds.length, 2);
  assert.equal(area(section), 8);
});

test('rejects unsupported section inputs', () => {
  const mesh = meshFromInp(tetra, {volume: true});
  assert.throws(() => sliceMesh(meshFromInp(tetra), 'x', 0.5), /volume/i);
  assert.throws(() => sliceMesh(mesh, 'X', 0.5), /axis/i);
  for (const fraction of [-0.1, 1.1, NaN, Infinity, '0.5']) {
    assert.throws(() => sliceMesh(mesh, 'x', fraction), /fraction/i);
  }
});

for (const [kind, cells] of [['fluid', 671310], ['solid', 160938]]) {
  test(`cuts the bundled ${kind} mesh without zero-area triangles or invalid IDs`, async () => {
    const file = new URL(`./assets/MATLAB-Coupling/mesh/${kind}_mesh.inp`, import.meta.url);
    const mesh = meshFromInp(await readFile(file, 'utf8'), {volume: true});
    assert.equal(mesh.elements, cells);
    const cellIds = new Set(mesh.volume.cellIds);
    for (const axis of ['x', 'y', 'z']) {
      const start = performance.now();
      const section = sliceMesh(mesh, axis, 0.5);
      const elapsed = performance.now() - start;
      assert.ok(section.triangleIds.length > 0);
      assert.equal(section.xy.length, section.triangleIds.length * 6);
      assert.ok(section.triangleIds.every(id => cellIds.has(id)));
      assert.ok(Number.isFinite(area(section)));
      console.log(`${kind} ${axis}: ${section.triangleIds.length} triangles in ${elapsed.toFixed(1)} ms`);
    }
  });
}
