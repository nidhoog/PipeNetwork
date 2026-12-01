// Browser-compatible port of the delivered MATLAB/C++ direct ROM path.
export const paths = {
  fluid: 'pipe_U5_pressure_POD_9Powmw',
  solid: 'C++/models',
  mesh: 'MATLAB-Coupling/mesh',
  target: 'MATLAB-Coupling/precice/validation-u3/solid-centres-3700.csv',
};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function readArchive(buffer, spec) {
  const view = new DataView(buffer), decoder = new TextDecoder();
  const text = (start, length) => decoder.decode(new Uint8Array(buffer, start, length));
  check(text(0, 8) === 'PYROMBIN' && view.getUint32(8, true) === 1, 'Invalid PYROMBIN version');
  const count = view.getUint32(12, true);
  check(count === Object.keys(spec.arrays).length, 'Model array count differs from manifest');
  const arrays = new Map();
  let offset = 16;
  for (let array = 0; array < count; array++) {
    const nameSize = view.getUint16(offset, true);
    const code = view.getUint8(offset + 2), rank = view.getUint8(offset + 3);
    const bytes = Number(view.getBigUint64(offset + 8, true));
    offset += 16;
    const name = text(offset, nameSize);
    offset += nameSize;
    const entry = spec.arrays[name];
    check(entry && !arrays.has(name) && entry.shape.length === rank &&
      code === (entry.dtype === '<f8' ? 1 : 2), 'Unexpected model array ' + name);
    let size = 1;
    for (const dimension of entry.shape) {
      check(Number(view.getBigUint64(offset, true)) === dimension, 'Wrong shape: ' + name);
      offset += 8;
      size *= dimension;
    }
    check(bytes === size * 8 && offset + bytes <= buffer.byteLength, 'Invalid length: ' + name);
    let values;
    if (code === 1) {
      values = new Float64Array(size);
      for (let i = 0; i < size; i++) values[i] = view.getFloat64(offset + i * 8, true);
    } else {
      values = new Int32Array(size);
      for (let i = 0; i < size; i++) {
        const val = view.getInt32(offset + i * 8, true);
        check(view.getInt32(offset + i * 8 + 4, true) === (val < 0 ? -1 : 0), 'Integer outside Int32 range');
        values[i] = val;
      }
    }
    arrays.set(name, values);
    offset += bytes;
  }
  check(offset === buffer.byteLength, 'Unexpected trailing model data');
  return Object.fromEntries(arrays);
}

export function parseCsv(text, columns) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const names = header.split(',');
  const indices = columns.map(column => names.indexOf(column));
  check(indices.every(index => index >= 0), 'Missing CSV columns: ' + columns.join(', '));
  return lines.map(line => {
    const fields = line.split(',');
    check(fields.length === names.length, 'Wrong CSV row width');
    return indices.map(index => {
      const source = fields[index];
      const number = Number(names[index] === 'pressure_face' ? source.replace(/^P(?=\d+$)/, '') : source);
      check(source.trim() && Number.isFinite(number), 'Invalid number in ' + names[index]);
      return number;
    });
  });
}

function sorted(rows) {
  return rows.sort((a, b) => a[0] - b[0]);
}

function matrixVector(matrix, vector, rowCount) {
  const result = new Float64Array(rowCount);
  for (let row = 0; row < rowCount; row++) {
    let sum = 0;
    const base = row * vector.length;
    for (let column = 0; column < vector.length; column++) sum += matrix[base + column] * vector[column];
    result[row] = sum;
  }
  return result;
}

export function factorize(matrix, n) {
  // Use partial pivoting, as in the original Eigen solver.
  const lu = matrix.slice(), pivots = Int32Array.from({length: n}, (_, i) => i);
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(lu[i*n+k]) > Math.abs(lu[pivot*n+k])) pivot = i;
    check(Number.isFinite(lu[pivot*n+k]) && lu[pivot*n+k] !== 0, 'Singular reduced stiffness');
    if (pivot !== k) {
      [pivots[pivot], pivots[k]] = [pivots[k], pivots[pivot]];
      for (let c = 0; c < n; c++) [lu[pivot*n+c], lu[k*n+c]] = [lu[k*n+c], lu[pivot*n+c]];
    }
    for (let i = k + 1; i < n; i++) {
      lu[i*n+k] /= lu[k*n+k];
      for (let j = k + 1; j < n; j++) lu[i*n+j] -= lu[i*n+k] * lu[k*n+j];
    }
  }
  return rhs => {
    const x = Float64Array.from(pivots, i => rhs[i]);
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) x[i] -= lu[i*n+j] * x[j];
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) x[i] -= lu[i*n+j] * x[j];
      x[i] /= lu[i*n+i];
    }
    return x;
  };
}

const key = (element, face) => element + ':' + face;
function nearest(wall, targets) {
  const points = wall.map(row => row.slice(2).map(value => value / 1000));
  return Int32Array.from(targets, ([, , x, y, z]) => {
    let best = Infinity, index = -1;
    for (let i = 0; i < points.length; i++) {
      const dx = x - points[i][0], dy = y - points[i][1], dz = z - points[i][2];
      const d = dx*dx + dy*dy + dz*dz;
      if (d < best) { best = d; index = i; }
    }
    check(index >= 0, 'Invalid nearest-neighbor result');
    return index;
  });
}

export async function loadModel(get) {
  check(globalThis.crypto?.subtle, 'Model SHA256 requires loopback HTTP or HTTPS');
  const {fluid, solid, mesh, target} = paths;
  const model = JSON.parse(await get(solid + '/model_manifest.json'));
  check(model.version === 1, 'Unsupported structural model version');
  const assets = [
    [fluid + '/matlab_export/pressure_coefficients.csv', ['inlet_speed_m_s', 'pressure_coefficient']],
    [fluid + '/matlab_export/pressure_mode_cells.csv', ['cell_id', 'pressure_mode_value']],
    [fluid + '/rom_fields/wall_xyz_calculix_mm_pressure_MPa.csv', ['face_id', 'owner_cell', 'X_mm', 'Y_mm', 'Z_mm']],
    [target, ['element_id', 'pressure_face', 'x_m', 'y_m', 'z_m']],
    [mesh + '/fluid_element_map.csv', ['exported_element_id', 'original_cell_id']],
  ];
  const [coefficients, modes, wall, targets, elements] = await Promise.all(
    assets.map(async ([file, columns]) => parseCsv(await get(file), columns)));
  sorted(coefficients); sorted(modes); sorted(wall); sorted(elements);
  check(coefficients.map(row => row[0]).join(',') === '1,3,5' &&
    modes.length === 11510 && modes.every(([id], i) => id === i) &&
    wall.length === 945 && targets.length === 3700 && elements.length === 671310,
  'Unexpected sizes in fixed geometry/model data');
  for (const [rows, label] of [[wall, 'wall'], [elements, 'fluid element']]) {
    check(rows.every(([id, owner], i) => Number.isInteger(id) && id > 0 &&
      (!i || id > rows[i-1][0]) && Number.isInteger(owner) && owner >= 0 && owner < modes.length),
    'Invalid ' + label + ' ID / owner');
  }
  const files = ['reduced_model.bin', 'pod_basis.bin', 'stress_recovery.bin', 'pressure_mapping.bin'];
  const arrays = {};
  // Read sequentially to bound peak memory while decoding large archives.
  for (const file of files) {
    const buffer = await get(solid + '/' + file, true);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
    const sha = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    check(sha === model.files[file].sha256, 'Model SHA256 differs: ' + file);
    Object.assign(arrays, readArchive(buffer, model.files[file]));
  }
  const lookup = new Map(targets.map(([element, face], i) => [key(element, face), i]));
  check(lookup.size === targets.length, 'Duplicate target face');
  const sourceIndex = Int32Array.from({length: targets.length}, (_, i) => {
    const index = lookup.get(key(arrays.source_keys[2*i], arrays.source_keys[2*i+1]));
    check(index !== undefined, 'Missing target face from 3700→1824 map');
    return index;
  });
  check(arrays.matrix_shape[0] === 1824 && arrays.matrix_shape[1] === 3700 &&
    arrays.reference_pressure_mpa.every(x => x === 0), 'Unexpected model pressure definition');
  return {
    ...arrays, coefficients, mode: Float64Array.from(modes, row => row[1]),
    wallIds: Int32Array.from(wall, row => row[0]), wallOwners: Int32Array.from(wall, row => row[1]),
    elementIds: Int32Array.from(elements, row => row[0]), elementOwners: Int32Array.from(elements, row => row[1]),
    targetIds: Int32Array.from(targets, row => row[0]), targetFace: Int32Array.from(targets, row => row[1]),
    ipElements: Int32Array.from({length: arrays.point_sort_order.length}, (_, i) => arrays.ip_keys[i*3]),
    ipIds: Int32Array.from({length: arrays.point_sort_order.length}, (_, i) => arrays.ip_keys[i*3+1]),
    nearest: nearest(wall, targets), sourceIndex, solve: factorize(arrays.Kr, 100),
  };
}

export function operatingPoint(model, velocity, referenceMPa) {
  check(Number.isFinite(velocity) && velocity >= 1 && velocity <= 5, 'Velocity must be 1–5 m/s');
  check(Number.isFinite(referenceMPa), 'Working pressure must be finite');
  const factor = model.pressureFactor ? model.pressureFactor(velocity) : interpolateCoefficient(model.coefficients, velocity);
  const fluidCellsPa = Float64Array.from(model.mode, value => (value * factor) * 1000);
  const fluidPa = Float64Array.from(model.elementOwners, id => fluidCellsPa[id]);
  const wallPa = Float64Array.from(model.wallOwners, id => fluidCellsPa[id]);
  const mappedPa = Float64Array.from(model.nearest, id => wallPa[id]);
  const structuralMPa = Float64Array.from(mappedPa, p => p / 1e6 + referenceMPa);
  const pressure = new Float64Array(model.matrix_shape[0]);
  for (let row = 0; row < pressure.length; row++) {
    let value = 0;
    for (let col = model.indptr[row]; col < model.indptr[row + 1]; col++) {
      value += model.weights[col] * structuralMPa[model.sourceIndex[model.indices[col]]];
    }
    check(Number.isFinite(value) && value >= 0 && value <= 225, 'Structure ROM pressure outside 0–225 MPa');
    pressure[row] = value;
  }
  const q = model.solve(matrixVector(model.Br, pressure, model.rank ?? 100));
  const increment = matrixVector(model.basis, q, model.free_full_indices.length);
  const displacement = model.gravity_displacement_mm.slice();
  model.free_full_indices.forEach((index, i) => { displacement[index] += increment[i]; });
  const strain = new Float64Array(model.ipIds.length * 6);
  const engineering = new Float64Array(strain.length);
  let offset = 0;
  const blocks = model.recoveryBlocks ?? [4, 6, 6].map((width, block) => ({
    indices: model['block_' + block + '_node_rows'],
    op: model['block_' + block + '_engineering_operator'],
    width,
  }));
  for (const {indices, op, width} of blocks) {
    const stride = width * 3;
    const count = indices.length / width;
    for (let row = 0; row < count; row++) for (let c = 0; c < 6; c++) {
      let value = 0;
      const base = (row * 6 + c) * stride;
      for (let node = 0; node < width; node++) for (let j = 0; j < 3; j++) {
        value += op[base + node*3 + j] * displacement[indices[row*width + node]*3 + j];
      }
      engineering[(offset + row)*6 + c] = value;
    }
    offset += count;
  }
  const [young] = model.young_mpa, [poisson] = model.poisson;
  const mu2 = young / (1 + poisson), lambda = young * poisson / ((1 + poisson) * (1 - 2*poisson));
  const stress = new Float64Array(strain.length), vonMises = new Float64Array(model.ipIds.length);
  for (let i = 0; i < vonMises.length; i++) {
    const o = i * 6, raw = model.point_sort_order[i] * 6;
    for (let c = 0; c < 6; c++) strain[o + c] = engineering[raw + c] * (c < 3 ? 1 : .5);
    const hydro = lambda * (strain[o] + strain[o+1] + strain[o+2]);
    for (let c = 0; c < 6; c++) stress[o+c] = mu2 * strain[o+c] + (c < 3 ? hydro : 0);
    const ab = stress[o]-stress[o+1], ac = stress[o]-stress[o+2], bc = stress[o+1]-stress[o+2];
    vonMises[i] = Math.sqrt((ab*ab+ac*ac+bc*bc)/2 + 3*(stress[o+3]**2+stress[o+4]**2+stress[o+5]**2));
  }
  for (const result of [q, displacement, stress, strain, vonMises]) check(result.every(Number.isFinite), 'Non-finite structural result');
  const field = (ids, values, width = 1, ip) => ({ids, values, width, ip});
  return {
    fluidCellsPa, structuralMPa, pressure,
    fluid: field(model.elementIds, fluidPa), wall: field(model.wallIds, wallPa),
    mapped: field(model.targetIds, mappedPa, 1, model.targetFace),
    solid: {
      displacement: field(model.node_ids, displacement, 3),
      strain: field(model.ipElements, strain, 6, model.ipIds),
      stress: field(model.ipElements, stress, 6, model.ipIds),
      vonMises: field(model.ipElements, vonMises, 1, model.ipIds),
    },
  };
}

function interpolateCoefficient(coefficients, velocity) {
  const [start, end] = velocity <= 3 ? [0, 1] : [1, 2];
  const [x0, y0] = coefficients[start], [x1, y1] = coefficients[end];
  return y0 + (velocity - x0) / (x1 - x0) * (y1 - y0);
}
