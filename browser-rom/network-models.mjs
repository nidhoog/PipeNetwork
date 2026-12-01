import {elementFaces} from './mesh.mjs';
import {factorize} from './rom.mjs';
import {makePipeCurve, pipeInnerRatio, pipeLayout} from '../web/pipe-layout.js';

const sides = 16;
const densityKgM3 = 998;
const darcyFriction = 0.02;
const youngMPa = 200000;
const poisson = 0.30;
const rank = 10;

const range = count => Array.from({length: count}, (_, index) => index);
const difference = (a, b) => a.map((value, i) => value - b[i]);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

function sampleStations(path, radius) {
  const stations = [];
  const totalLength = path.getLength();
  let from = 0;
  let normal, previousTangent;
  for (const curve of path.curves) {
    const length = curve.getLength();
    const lineSteps = Math.ceil(length / Math.max(0.55, 2 * radius));
    // Keep the central sweep longer at the sharpest bends to avoid a folded
    // intrados while retaining the centerline samples and full ring radii.
    const fractions = curve.isLineCurve3 ? range(lineSteps + 1).map(i => i/lineSteps)
      : length < 3 * radius ? [0, 0.2, 0.8, 1] : [0, 0.2, 0.4, 0.6, 0.8, 1];
    for (const u of fractions.slice(stations.length ? 1 : 0)) {
      const center = curve.getPointAt(u);
      const tangent = curve.getTangentAt(u);
      if (!normal) {
        normal = center.clone().set(1, 0, 0);
        if (Math.abs(normal.dot(tangent)) > 0.9) normal.set(0, 0, 1);
        normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
      } else {
        const axis = previousTangent.clone().cross(tangent);
        if (axis.lengthSq() > 1e-20) {
          const angle = Math.atan2(axis.length(), previousTangent.dot(tangent));
          normal.applyAxisAngle(axis.normalize(), angle);
        }
      }
      const binormal = tangent.clone().cross(normal);
      stations.push({center, normal: normal.clone(), binormal, s: (from + length*u) / totalLength});
      previousTangent = tangent;
    }
    from += length;
  }
  return stations;
}

function sweep(stations, innerRadius, outerRadius) {
  const ring = radius => range(sides).map(i => {
    const angle = 2 * Math.PI * i / sides;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
  const outer = outerRadius !== null;
  const section = [...ring(innerRadius), ...(outer ? ring(outerRadius) : [[0, 0]])];
  const nodes = stations.flatMap(({center, normal, binormal, s}) => section.map(([x, y]) => ({
    xyz: center.clone().addScaledVector(normal, x).addScaledVector(binormal, y).toArray(),
    s,
  })));
  const triangles = range(sides).flatMap(i => {
    const j = (i + 1) % sides;
    // Both domains use the same ordered inner-ring edges.
    return outer ? [[i,j,i+sides], [j,i+sides,j+sides]] : [[i,j,sides]];
  });
  const cells = [];
  const walls = new Map();
  const width = section.length;
  for (let station = 0; station < stations.length - 1; station++) {
    for (const triangle of triangles) {
      const [a,b,c] = triangle.sort((x, y) => x-y);
      const [p,q,r] = [a,b,c].map(row => section[row]);
      const ccw = (q[0]-p[0])*(r[1]-p[1]) > (q[1]-p[1])*(r[0]-p[0]);
      const first = station * width;
      const [low, high] = [first, first + width];
      const prisms = [
        [low+a, low+b, low+c, high+c],
        [low+a, high+b, low+b, high+c],
        [low+a, high+a, high+b, high+c],
      ];
      for (const corners of prisms) {
        if (!ccw) [corners[1], corners[2]] = [corners[2], corners[1]];
        const [x, y, z, w] = corners.map(node => nodes[node].xyz);
        const volume6 = dot(difference(y, x), cross(difference(z, x), difference(w, x)));
        if (!(volume6 > 0)) throw new Error('Invalid swept tetra at station ' + station);
        const owner = cells.length;
        cells.push(corners);
        for (const [face, local] of elementFaces.C3D4.entries()) {
          const rows = local.map(i => corners[i]);
          if (!rows.every(i => i % width < sides) || rows.every(i => Math.floor(i/width) === Math.floor(rows[0]/width))) continue;
          const key = rows.map(i => Math.floor(i/width)*sides + i%width).sort((a,b) => a-b).join(',');
          if (walls.has(key)) throw new Error('Duplicate swept wall face');
          walls.set(key, {owner, face, rows});
        }
      }
    }
  }
  return {nodes, cells, walls};
}

function meshInp({nodes, cells}, scale) {
  return ['*NODE',
    ...nodes.map(({xyz}, i) => [i+1, ...xyz.map(value => value * scale)].join(',')),
    '*ELEMENT, TYPE=C3D4',
    ...cells.map((corners, i) => [i+1, ...corners.map(node => node+1)].join(',')),
    '',
  ].join('\n');
}

function displacementBasis(stations) {
  const basis = new Float64Array(stations.length * sides * 2 * 3 * rank);
  for (let i = 1; i < stations.length - 1; i++) {
    const {s, normal, binormal} = stations[i];
    // Three smooth breathing profiles, independent on the bore and outside.
    // Two ovalization modes and two bending directions add section flexibility.
    const envelope = Math.sin(Math.PI * s);
    const breathing = [envelope, Math.sin(2*Math.PI*s), Math.sin(3*Math.PI*s)];
    for (let ring = 0; ring < 2; ring++) for (let j = 0; j < sides; j++) {
      const angle = 2 * Math.PI * j / sides;
      const radial = normal.clone().multiplyScalar(Math.cos(angle)).addScaledVector(binormal, Math.sin(angle));
      const directions = [radial.x, radial.y, radial.z];
      const node = (i*2+ring)*sides+j;
      for (let d = 0; d < 3; d++) {
        const row = (node * 3 + d) * rank;
        for (let k = 0; k < 3; k++) basis[row + ring*3 + k] = directions[d] * breathing[k];
        basis[row+6] = directions[d] * envelope * Math.cos(2*angle);
        basis[row+7] = directions[d] * envelope * Math.sin(2*angle);
        basis[row+8] = normal.getComponent(d) * envelope;
        basis[row+9] = binormal.getComponent(d) * envelope;
      }
    }
  }
  return basis;
}

function strainOperator([a,b,c,d]) {
  const [u,v,w] = [b,c,d].map(point => difference(point, a));
  const volume6 = dot(u, cross(v, w));
  const gradients = [cross(v,w), cross(w,u), cross(u,v)].map(vec => vec.map(x => x / volume6));
  const zero = [0,1,2].map(i => -gradients[0][i]-gradients[1][i]-gradients[2][i]);
  const operator = new Float64Array(6 * 12);
  for (const [i,[x,y,z]] of [zero, ...gradients].entries()) {
    const offset = i*3;
    operator.set([x,0,0], offset);
    operator.set([0,y,0], 12+offset);
    operator.set([0,0,z], 24+offset);
    operator.set([y,x,0], 36+offset);
    operator.set([z,0,x], 48+offset);
    operator.set([0,z,y], 60+offset);
  }
  return {operator, volume: volume6/6};
}

function elasticModel(stations, solid, mapped) {
  const basis = displacementBasis(stations);
  const points = solid.nodes.map(({xyz}) => xyz.map(x => x*1000));
  const count = solid.cells.length;
  const indices = Int32Array.from(solid.cells.flat());
  const op = new Float64Array(count * 6 * 12);
  const ipXYZ = new Float64Array(count * 3);
  const stiffness = new Float64Array(rank * rank);
  const project = new Float64Array(6 * rank);
  const mu = youngMPa/(2*(1+poisson));
  const lambda = youngMPa*poisson/((1+poisson)*(1-2*poisson));
  for (const [row, corners] of solid.cells.entries()) {
    const tet = corners.map(node => points[node]);
    ipXYZ.set(tet[0].map((x, i) => (x + tet[1][i] + tet[2][i] + tet[3][i])/4), row*3);
    const {operator, volume} = strainOperator(tet);
    op.set(operator, row * operator.length);
    project.fill(0);
    for (let c = 0; c < 6; c++) for (let i = 0; i < 12; i++) {
      const factor = operator[c*12+i];
      if (!factor) continue;
      const base = (corners[Math.floor(i/3)]*3+i%3) * rank;
      for (let k = 0; k < rank; k++) project[c*rank+k] += factor*basis[base+k];
    }
    for (let i = 0; i < rank; i++) for (let j = 0; j <= i; j++) {
      let energy = lambda*(project[i]+project[rank+i]+project[2*rank+i]) *
        (project[j]+project[rank+j]+project[2*rank+j]);
      for (let c = 0; c < 6; c++) energy += (c < 3 ? 2*mu : mu) * project[c*rank+i] * project[c*rank+j];
      stiffness[i*rank+j] += energy * volume;
    }
  }
  for (let i = 0; i < rank; i++) for (let j = 0; j < i; j++) stiffness[j*rank+i] = stiffness[i*rank+j];
  const loads = new Float64Array(rank * mapped.length);
  for (const [column, {rows}] of mapped.entries()) {
    const [a,b,c] = rows.map(node => points[node]);
    // A positive pressure acts opposite the outward normal of the solid face.
    // Dividing the cross product by six gives one node's share of area.
    const nodeForce = cross(difference(b,a), difference(c,a)).map(x => -x/6);
    for (const node of rows) for (let d = 0; d < 3; d++) {
      const base = (node*3+d)*rank;
      for (let k = 0; k < rank; k++) loads[k*mapped.length+column] += basis[base+k]*nodeForce[d];
    }
  }
  const dofs = solid.nodes.length*3;
  const fixed = sides*2*3;
  return {
    rank, Br: loads, solve: factorize(stiffness, rank),
    basis: basis.subarray(fixed*rank, (dofs-fixed)*rank),
    free_full_indices: Int32Array.from({length:dofs-2*fixed}, (_, i) => fixed+i),
    gravity_displacement_mm: new Float64Array(dofs),
    young_mpa: [youngMPa], poisson: [poisson],
    node_ids: Int32Array.from(solid.nodes, (_, i) => i+1),
    ipElements: Int32Array.from(solid.cells, (_, i) => i+1),
    ipIds: new Int32Array(count).fill(1),
    ip_xyz_mm: ipXYZ,
    point_sort_order: Int32Array.from(solid.cells, (_, i) => i),
    recoveryBlocks: [{indices, op, width: 4}],
  };
}

export function buildNetworkPipe(pipeId) {
  const layout = pipeLayout.find(([id]) => id === pipeId);
  if (!layout) throw new Error('Unknown pipe ID: ' + pipeId);
  const [, , radius, , coordinates] = layout;
  const path = makePipeCurve(coordinates, radius);
  const stations = sampleStations(path, radius);
  const inner = radius*pipeInnerRatio;
  const fluid = sweep(stations, inner, null);
  const solid = sweep(stations, inner, radius);
  if (fluid.walls.size !== solid.walls.size) throw new Error('Different fluid and solid wall face counts');
  const mapped = [...solid.walls.values()];
  const donors = [...solid.walls.keys()].map(key => fluid.walls.get(key));
  if (donors.some(face => !face)) throw new Error('A solid wall face lacks its fluid owner');

  // Darcy–Weisbach relative to the outlet, in kPa per unit of inlet velocity squared.
  // The demonstrator assumes constant density and friction, omitting minor losses and elevation head.
  const pressureLoss = darcyFriction * path.getLength() * densityKgM3 / (4 * inner * 1000);
  const mode = Float64Array.from(fluid.cells, corners =>
    pressureLoss * (1 - corners.reduce((sum, row) => sum + fluid.nodes[row].s, 0)/4));
  const faceRows = Int32Array.from(mapped, (_, i) => i);
  const pressureFaceIds = faceRows.map(i => i+1);
  const model = {
    ...elasticModel(stations, solid, mapped),
    pressureFactor: speed => speed*speed,
    mode,
    elementIds: Int32Array.from(fluid.cells, (_, i) => i+1),
    elementOwners: Int32Array.from(fluid.cells, (_, i) => i),
    wallIds: pressureFaceIds,
    wallOwners: Int32Array.from(donors, face => face.owner),
    targetIds: Int32Array.from(mapped, face => face.owner+1),
    targetFace: Int32Array.from(mapped, face => face.face+1),
    nearest: faceRows, sourceIndex: faceRows, indices: faceRows,
    indptr: Int32Array.from({length: mapped.length+1}, (_, i) => i),
    matrix_shape: [mapped.length, mapped.length],
    weights: new Float64Array(mapped.length).fill(1),
    pressure_face_ids: pressureFaceIds,
  };
  return {model, fluidInp: meshInp(fluid, 1), solidInp: meshInp(solid, 1000)};
}

