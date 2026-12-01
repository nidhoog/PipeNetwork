import {elementFaces} from './mesh.mjs';

const axes = ['x', 'y', 'z'];
const BELOW = 1, ABOVE = 2, ON = 4;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

function* wedgeTetrahedra(nodes, coordinates) {
  const positionKeys = Array.from(nodes, row => {
    const i = 3 * row;
    return `${coordinates[i]},${coordinates[i + 1]},${coordinates[i + 2]}`;
  });
  const rowsByPosition = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const key = positionKeys[i];
    rowsByPosition.set(key, Math.min(nodes[i], rowsByPosition.get(key) ?? Infinity));
  }
  if (rowsByPosition.size < 4) return;
  if (rowsByPosition.size === 4) {
    yield [...rowsByPosition.values()];
    return;
  }

  const rows = positionKeys.map(key => rowsByPosition.get(key));
  const apex = Math.min(...rows);
  const seen = new Set();
  for (const face of elementFaces.C3D6) {
    const corners = [...new Set(face.map(i => rows[i]))];
    if (corners.length < 3 || corners.includes(apex)) continue;

    // A shared quad always gets the same diagonal, even with reversed corner order.
    const first = corners.indexOf(Math.min(...corners));
    for (let i = 1; i < corners.length - 1; i++) {
      const triangle = [corners[first], corners[(first + i) % corners.length], corners[(first + i + 1) % corners.length]];
      const key = triangle.slice().sort((a, b) => a - b).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      yield [apex, ...triangle];
    }
  }
}

export function sliceMesh(mesh, axis, fraction) {
  if (!mesh?.volume) throw new Error('Section requires volume mesh data');
  const axisIndex = axes.indexOf(axis);
  if (axisIndex < 0) throw new RangeError('Section axis must be x, y, or z');
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new RangeError('Section fraction must be between 0 and 1');
  }

  const [u, v] = [0, 1, 2].filter(i => i !== axisIndex);
  const {bounds, coordinates} = mesh.volume;
  const [low, high] = bounds[axisIndex];
  const coordinate = fraction === 1 ? high : low + fraction * (high - low);
  const tolerance = 8 * Number.EPSILON * Math.max(Math.abs(low), Math.abs(high));
  const section = sliceVolume(mesh.volume,row=>coordinates[3*row+axisIndex]-coordinate,
    row=>[coordinates[3*row+u],coordinates[3*row+v]],tolerance);
  return {axis,coordinate,axes:[axes[u],axes[v]],...section};
}

function nearOrigin(a,b,c,radius) {
  const vertices = [a,b,c], radiusSquared = radius*radius;
  if (vertices.some(([x,y])=>x*x+y*y <= radiusSquared)) return true;
  for (const i of [0,1]) {
    if (vertices.every(point=>point[i]>radius) || vertices.every(point=>point[i]<-radius)) return false;
  }
  const edges = [[a,b],[b,c],[c,a]];
  const turns = edges.map(([[ax,ay],[bx,by]])=>ax*by-ay*bx);
  if (turns.every(turn=>turn>=0) || turns.every(turn=>turn<=0)) return true;
  return edges.some(([[ax,ay],[bx,by]]) => {
    const dx=bx-ax, dy=by-ay;
    const t=-(ax*dx+ay*dy)/(dx*dx+dy*dy);
    if (t<=0 || t>=1) return false;
    const x=ax+t*dx, y=ay+t*dy;
    return x*x+y*y <= radiusSquared;
  });
}

export function sliceOriented(mesh, origin, normal, radius) {
  if (!mesh?.volume) throw new Error('Section requires volume mesh data');
  const vector = value=>Array.isArray(value) && value.length === 3 && Array.from(value).every(Number.isFinite);
  if (!vector(origin)) throw new RangeError('Section origin must be a finite Cartesian point');
  const length = vector(normal) ? Math.hypot(...normal) : NaN;
  if (!(length>0 && Number.isFinite(length))) throw new RangeError('Section normal must be a finite, nonzero vector');
  if (!(Number.isFinite(radius) && radius>0)) throw new RangeError('Section radius must be positive and finite');

  const direction = normal.map(value=>value/length);
  const right = cross(Math.abs(direction[1]) < .9 ? [0,1,0] : [0,0,1],direction);
  const width = Math.hypot(...right);
  const u = right.map(value=>value/width), v = cross(direction,u);
  const {bounds, coordinates} = mesh.volume;
  const tolerance = 8 * Number.EPSILON * Math.max(...bounds.flat().map(Math.abs),...origin.map(Math.abs));
  const component = (row,axis) => coordinates[3*row+axis]-origin[axis];
  const along = (row,axis) => component(row,0)*axis[0]+component(row,1)*axis[1]+component(row,2)*axis[2];
  // Keep whole intersected triangles that touch the local disk so their mesh and field layout stay exact.
  const section = sliceVolume(mesh.volume,row=>along(row,direction),row=>[along(row,u),along(row,v)],tolerance,
    (a,b,c)=>nearOrigin(a,b,c,radius));
  return {origin:[...origin],planeAxes:[u,v],...section};
}

function sliceVolume(volume,distanceFrom,project,tolerance,acceptsTriangle) {
  const {coordinates,cellIds,offsets,connectivity} = volume;
  const distances = new Float64Array(coordinates.length / 3);
  const sides = new Uint8Array(distances.length);
  for (let i = 0; i < distances.length; i++) {
    const distance = distanceFrom(i);
    sides[i] = distance < -tolerance ? BELOW : distance > tolerance ? ABOVE : ON;
    distances[i] = sides[i] === ON ? 0 : distance;
  }

  const triangleIds = [], xy = [];
  const coplanarFaces = new Set();

  function intersectEdge(row1, row2) {
    // Match the arithmetic on edges that are shared by neighboring cells.
    const a = Math.min(row1, row2), b = Math.max(row1, row2);
    const t = distances[a] / (distances[a] - distances[b]);
    const [au,av] = project(a), [bu,bv] = project(b);
    return [au + t * (bu - au), av + t * (bv - av)];
  }

  function addTriangle(a, b, c, id) {
    const left = (b[0] - a[0]) * (c[1] - a[1]);
    const right = (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(left - right) <= 8 * Number.EPSILON * (Math.abs(left) + Math.abs(right))) return;
    if (acceptsTriangle && !acceptsTriangle(a,b,c)) return;

    // Float32 rounding can also collapse a point or reverse the winding.
    const ax = Math.fround(a[0]), ay = Math.fround(a[1]);
    const bx = Math.fround(b[0]), by = Math.fround(b[1]);
    const cx = Math.fround(c[0]), cy = Math.fround(c[1]);
    const twiceArea = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!Number.isFinite(twiceArea) || twiceArea === 0) return;
    if (twiceArea > 0) xy.push(ax, ay, bx, by, cx, cy);
    else xy.push(ax, ay, cx, cy, bx, by);
    triangleIds.push(id);
  }

  function addTetrahedron(nodes, first, id) {
    const below = [], above = [], on = [];
    for (let j = 0; j < 4; j++) {
      const row = nodes[first + j];
      if (sides[row] === BELOW) below.push(row);
      else if (sides[row] === ABOVE) above.push(row);
      else on.push(row);
    }

    if (below.length === 2 && above.length === 2) {
      // Walk the quad in face order so the two triangles share an interior diagonal.
      const a = intersectEdge(below[0], above[0]), b = intersectEdge(below[0], above[1]);
      const c = intersectEdge(below[1], above[1]), d = intersectEdge(below[1], above[0]);
      addTriangle(a, b, c, id);
      addTriangle(a, c, d, id);
    } else if (below.length && above.length) {
      const points = on.map(project);
      for (const a of below) for (const b of above) points.push(intersectEdge(a, b));
      addTriangle(points[0], points[1], points[2], id);
    } else if (on.length === 3) {
      const points = on.map(project);
      const key = points.map(point => point.join(',')).sort().join(';');
      if (coplanarFaces.has(key)) return;
      coplanarFaces.add(key);
      addTriangle(points[0], points[1], points[2], id);
    }
  }

  for (let i = 0; i < cellIds.length; i++) {
    const first = offsets[i], end = offsets[i + 1];
    let sidesInCell = 0;
    for (let j = first; j < end; j++) sidesInCell |= sides[connectivity[j]];
    if (sidesInCell === ABOVE || sidesInCell === BELOW || sidesInCell === ON) continue;

    if (end - first === 4) {
      addTetrahedron(connectivity, first, cellIds[i]);
    } else {
      for (const tetrahedron of wedgeTetrahedra(connectivity.subarray(first, end), coordinates)) {
        addTetrahedron(tetrahedron, 0, cellIds[i]);
      }
    }
  }

  return {triangleIds: Int32Array.from(triangleIds), xy: Float32Array.from(xy)};
}
