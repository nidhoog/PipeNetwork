const VELOCITY_UNITS_M = 1000;
export const elementFaces = {
  C3D4: [[0,2,1], [0,1,3], [1,2,3], [2,0,3]],
  C3D6: [[0,2,1], [3,4,5], [0,1,4,3], [1,2,5,4], [2,0,3,5]],
};

export function normalizeCoordinates(data, center, scale) {
  return Float32Array.from(data, (value, i) => (value - center[i % 3]) / scale);
}

export function meshFromInp(text, {volume: keepVolume = false} = {}) {
  const ids = [], coordinates = [], rows = new Map(), boundary = new Map();
  const seenCells = new Set();
  const volume = keepVolume ? {cellIds: [], offsets: [0], connectivity: []} : null;
  let mode = '', faces = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('**')) continue;
    if (line.startsWith('*')) {
      mode = line.split(',')[0].toUpperCase();
      if (mode === '*ELEMENT') {
        const type = line.match(/\bTYPE\s*=\s*(C3D[46])\b/i)?.[1]?.toUpperCase();
        if (!type) throw new Error('Unsupported element section: ' + line);
        faces = elementFaces[type];
      }
      continue;
    }
    if (mode !== '*NODE' && mode !== '*ELEMENT') continue;
    const [id, ...values] = line.split(',').map(value => value.trim() ? Number(value) : NaN);
    if (!(Number.isSafeInteger(id) && id > 0) || !values.every(Number.isFinite)) throw new Error('Invalid INP row');
    if (mode === '*NODE') {
      if (rows.has(id) || values.length !== 3) throw new Error('Invalid node record: ' + id);
      rows.set(id, ids.length);
      ids.push(id);
      coordinates.push(...values);
    } else {
      if (seenCells.has(id) || values.length !== (faces.length === 4 ? 4 : 6)) throw new Error('Invalid element: ' + id);
      seenCells.add(id);
      const nodes = values.map(node => {
        if (!rows.has(node)) throw new Error('Missing node ' + node + ' in element ' + id);
        return rows.get(node);
      });
      if (volume) {
        if (id > 0x7fffffff) throw new Error('Element ID is too large for section data: ' + id);
        volume.cellIds.push(id);
        volume.connectivity.push(...nodes);
        volume.offsets.push(volume.connectivity.length);
      }
      for (const face of faces) {
        // Folded wedges repeat local nodes. Reduce those facets before matching neighbors.
        const corners = [...new Set(face.map(index => nodes[index]))];
        if (corners.length < 3) continue;
        const key = corners.slice().sort((a, b) => a-b).join(',');
        if (!boundary.delete(key)) boundary.set(key, {corners, id});
      }
    }
  }
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < coordinates.length; i++) {
    const axis = i % 3;
    low[axis] = Math.min(low[axis], coordinates[i]);
    high[axis] = Math.max(high[axis], coordinates[i]);
  }
  const center = low.map((value, i) => (value + high[i]) / 2);
  const scale = Math.max(...high.map((value, i) => value - low[i]));
  if (!(scale > 0 && Number.isFinite(scale))) throw new Error('Invalid INP dimensions');
  const xyz = [], vertices = [], cells = [];
  const point = row => coordinates.slice(row*3, row*3+3);
  for (const {corners, id} of boundary.values()) {
    for (let i = 1; i < corners.length - 1; i++) {
      const triangle = [corners[0], corners[i], corners[i + 1]];
      const [a, b, c] = triangle.map(point);
      const d = b.map((x, j) => x - a[j]), e = c.map((x, j) => x - a[j]);
      if (Math.hypot(d[1]*e[2]-d[2]*e[1], d[2]*e[0]-d[0]*e[2], d[0]*e[1]-d[1]*e[0]) === 0) continue;
      xyz.push(...a, ...b, ...c);
      vertices.push(...triangle);
      cells.push(id, id, id);
    }
  }
  if (!vertices.length) throw new Error('Mesh has no external facets');
  const mesh = {
    ids: Int32Array.from(ids), vertices: Int32Array.from(vertices), cells: Int32Array.from(cells),
    xyz: normalizeCoordinates(xyz, center, scale), center, scale, elements: seenCells.size,
  };
  if (volume) {
    mesh.volume = {
      bounds: low.map((value, i) => [value, high[i]]),
      coordinates: Float64Array.from(coordinates),
      cellIds: Int32Array.from(volume.cellIds),
      offsets: Int32Array.from(volume.offsets),
      connectivity: Int32Array.from(volume.connectivity),
    };
  }
  return mesh;
}

export function bindSurface(mesh, ids, location) {
  const index = new Map();
  for (let i = 0; i < ids.length; i++) index.set(ids[i], i);
  const vertices = location === 'cell' ? mesh.cells : mesh.vertices;
  const rows = Int32Array.from(vertices, vertex => {
    const id = location === 'cell' ? vertex : mesh.ids[vertex];
    const row = index.get(id);
    if (row === undefined) throw new Error('No field row for mesh ID ' + id);
    return row;
  });
  if (location === 'cell') return values => Float32Array.from(rows, row => values[row]);
  const scale = mesh.scale;
  return displacements => {
    const values = new Float32Array(rows.length), shift = new Float32Array(rows.length * 3);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] * 3;
      const u = displacements[row], v = displacements[row+1], w = displacements[row+2];
      values[i] = Math.hypot(u, v, w);
      shift.set([u / scale, v / scale, w / scale], i*3);
    }
    return {values, shift};
  };
}
