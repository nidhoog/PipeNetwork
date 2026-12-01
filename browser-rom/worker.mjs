import {loadModel, operatingPoint, paths} from './rom.mjs';
import {bindSurface, meshFromInp, normalizeCoordinates} from './mesh.mjs';
import {sliceMesh} from './section.mjs';

async function get(path, binary = false) {
  const response = await fetch('./assets/' + path);
  if (!response.ok) throw new Error('Missing project asset: ' + path + ' (HTTP ' + response.status + ')');
  return binary ? response.arrayBuffer() : response.text();
}

function extent(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min,value); max = Math.max(max,value); }
  return [min,max];
}

let initialization;
let solution, sectionGeometry;

function rowsById(ids) {
  const rows = new Map();
  for (let row = 0; row < ids.length; row++) rows.set(ids[row],row);
  return rows;
}

async function initialize() {
  self.postMessage({progress: '正在校验并读取真实降阶模型…'});
  const model = await loadModel(get);
  self.postMessage({progress: '正在读取固定网格并提取外表面…'});
  const fluid = await get(paths.mesh + '/fluid_mesh.inp');
  const solid = await get(paths.mesh + '/solid_mesh.inp');
  return prepare(model,fluid,solid);
}

async function networkAsset(url) {
  const response=await fetch(url);
  if (!response.ok) throw new Error('无法读取已保存的工况或网格 (HTTP '+response.status+')');
  return response;
}

async function initializeNetwork(data) {
  self.postMessage({progress:'正在读取该管段的固定网格…'});
  const {geometry,fields} = data;
  const asset = entry=>networkAsset(entry.url).then(response=>response.text());
  const [fluid,solid,points] = await Promise.all([asset(geometry.fluid_mesh),asset(geometry.solid_mesh),
    asset(geometry.integration_point_info)]);
  const pointRows=points.trimEnd().split(/\r?\n/).slice(1);
  const {ids,ip}=fields.von_mises;
  const xyz=new Float64Array(pointRows.length*3);
  if (pointRows.length!==ids.length) throw new Error('积分点数量与工况数据不同');
  pointRows.forEach((row,i)=>{
    const [element,point,x,y,z]=row.split(',').map(Number);
    if (element!==ids[i] || point!==ip[i]) throw new Error('积分点编号与工况数据不同');
    xyz.set([x,y,z],3*i);
  });
  const model={elementIds:fields.fluid_pressure.ids,node_ids:fields.displacement.ids,ipElements:ids,ip_xyz_mm:xyz};
  return {...prepare(model,fluid,solid),modelId:data.model_id};
}

function prepare(model,fluidInp,solidInp) {
  const fluid = meshFromInp(fluidInp,{volume:true});
  const solid = meshFromInp(solidInp,{volume:true});
  const ipXYZ = normalizeCoordinates(model.ip_xyz_mm, solid.center, solid.scale);
  const fluidField = bindSurface(fluid, model.elementIds, 'cell');
  const solidField = bindSurface(solid, model.node_ids, 'node');
  const solidElements = [...new Set(model.ipElements)];
  const elementRows = rowsById(solidElements);
  const elementOfIP = Int32Array.from(model.ipElements, id => elementRows.get(id));
  const surfaceScalar = bindSurface(solid,solidElements,'cell');
  function elementVM(values) {
    const maxima = new Float64Array(solidElements.length);
    for (let i = 0; i < values.length; i++) {
      const row = elementOfIP[i];
      maxima[row] = Math.max(maxima[row],values[i]);
    }
    return maxima;
  }
  const frame = mesh=>({bounds:mesh.volume.bounds,center:mesh.center,scale:mesh.scale});
  const info = {fluidXYZ: fluid.xyz, solidXYZ: solid.xyz, ipXYZ, fluidCells: fluid.elements, solidCells: solid.elements,
    sectionFrames:{fluid:frame(fluid),solid:frame(solid)}};
  self.postMessage({geometry: info}, [info.fluidXYZ.buffer, info.solidXYZ.buffer, ipXYZ.buffer]);
  const sectionMeshes = new Map([['fluid',{mesh:fluid,rows:rowsById(model.elementIds)}], ['solid',{mesh:solid,rows:elementRows}]]);
  return {model, fluidField, solidField, elementVM, surfaceScalar, sectionMeshes};
}

function sectionFor(data, sectionMeshes) {
  if (solution?.id !== data.solutionId) throw new Error('切面工况已更新，请重新提取。');
  const source = sectionMeshes.get(data.domain);
  if (!source) throw new Error('未知的切面数据源。');
  const key = [data.domain,data.axis,data.fraction].join('/');
  if (sectionGeometry?.key !== key) {
    const slice = sliceMesh(source.mesh,data.axis,data.fraction);
    const rows = Int32Array.from(slice.triangleIds,id => {
      const row = source.rows.get(id);
      if (row === undefined) throw new Error('切面单元缺少 ROM 结果，单元编号 '+id);
      return row;
    });
    sectionGeometry = {key, xy:slice.xy, rows, axes:slice.axes, coordinate:slice.coordinate};
  }
  const {xy,rows,axes,coordinate} = sectionGeometry;
  const field = data.domain === 'fluid' ? solution.fluid : solution.solid;
  const values = Float64Array.from(rows,row => field[row]);
  const output = {key,axis:data.axis,axes,coordinate,values,limits:values.length ? extent(values) : null};
  if (data.geometryKey !== key) output.xy = xy.slice();
  self.postMessage({section:output,id:data.id},output.xy ? [values.buffer,output.xy.buffer] : [values.buffer]);
}

function updateRange(range, field, count = 1) {
  for (let i = 0; i < field.length; i++) {
    const pair = range[i % count], value = field[i];
    if (value < pair[0]) pair[0] = value;
    if (value > pair[1]) pair[1] = value;
  }
}

export function rangesFor(model, [umin, umax, pmin, pmax]) {
  if (![umin, umax, pmin, pmax].every(Number.isFinite) || umin < 1 || umax > 5 || umin > umax || pmin > pmax) {
    throw new Error('工况范围需要满足 1 ≤ U 最小值 ≤ U 最大值 ≤ 5，且工作压力范围有序。');
  }
  const pairs = count => Array.from({length: count}, () => [Infinity, -Infinity]);
  const ranges = {fluid: pairs(1), displacement: [[0, 0]], vonMises: [[0, 0]], stress: pairs(6), strain: pairs(6)};
  // Pressure and tensor components are affine in each velocity interval.
  // Norms are convex on each rectangle, so their maxima are at its vertices.
  const speeds = new Set([umin, umax]);
  if (umin < 3 && umax > 3) speeds.add(3);
  for (const speed of speeds) for (const pressure of new Set([pmin, pmax])) {
    const result = operatingPoint(model, speed, pressure);
    updateRange(ranges.fluid, result.fluidCellsPa);
    updateRange(ranges.vonMises, result.solid.vonMises.values);
    updateRange(ranges.stress, result.solid.stress.values, 6);
    updateRange(ranges.strain, result.solid.strain.values, 6);
    const values = result.solid.displacement.values;
    for (let i = 0; i < values.length; i += 3) {
      ranges.displacement[0][1] = Math.max(ranges.displacement[0][1], Math.hypot(values[i], values[i+1], values[i+2]));
    }
  }
  for (const rangesOfField of Object.values(ranges)) for (const pair of rangesOfField) {
    if (pair[0] === pair[1]) {
      const margin = Math.max(1e-12, Math.abs(pair[0]) * 1e-6);
      pair[0] -= margin;
      pair[1] += margin;
    }
  }
  return ranges;
}

self.onmessage = async ({data}) => {
  try {
    const network = data.kind==='networkResult' ? await networkAsset(data.url).then(response=>response.json()) : null;
    if (!initialization) initialization = (network ? initializeNetwork(network) : initialize())
      .catch(error => { initialization = undefined; throw error; });
    const {model, modelId, fluidField, solidField, elementVM, surfaceScalar, sectionMeshes} = await initialization;
    if (network && modelId!==network.model_id) throw new Error('管段模型已更新，请刷新再读取工况。');
    if (data.kind === 'range') {
      self.postMessage({ranges: rangesFor(model, data.range), id: data.id});
      return;
    }
    if (data.kind === 'section') {
      sectionFor(data,sectionMeshes);
      return;
    }
    const values = field=>Float64Array.from(network.fields[field].values);
    const networkFluid = network ? values('fluid_pressure') : null;
    const result = network ? {fluid:{values:networkFluid},fluidCellsPa:networkFluid,solid:{
      displacement:{values:values('displacement')},stress:{values:values('stress')},strain:{values:values('strain')},
      vonMises:{values:values('von_mises')},
    }} : operatingPoint(model, data.velocity, data.pressure);
    const fluidValues = fluidField(result.fluid.values);
    const {values: displacement, shift} = solidField(result.solid.displacement.values);
    const stress = result.solid.stress.values, strain = result.solid.strain.values, vonMises = result.solid.vonMises.values;
    const elementMaxima = elementVM(vonMises);
    const vonMisesSurface = surfaceScalar(elementMaxima);
    const output = {fluidValues, displacement, shift, stress, strain, vonMises, vonMisesSurface,
      autoLimits:{fluid:extent(result.fluidCellsPa), vonMisesSurface:extent(elementMaxima)},
      maxDisplacement: 0, maxVonMises: 0, velocity: network?.parameters.velocity_m_s ?? data.velocity,
      pressure: network?.parameters.reference_pressure_mpa ?? data.pressure, solutionId:data.id};
    const displacements = result.solid.displacement.values;
    let smallestDisplacement = Infinity;
    for (let i = 0; i < displacements.length; i += 3) {
      const magnitude = Math.hypot(displacements[i], displacements[i+1], displacements[i+2]);
      output.maxDisplacement = Math.max(output.maxDisplacement,magnitude);
      smallestDisplacement = Math.min(smallestDisplacement,magnitude);
    }
    output.autoLimits.displacement = [smallestDisplacement,output.maxDisplacement];
    for (const value of vonMises) output.maxVonMises = Math.max(value, output.maxVonMises);
    solution = {id:data.id, fluid:result.fluid.values, solid:elementMaxima};
    if (network) {
      const pairs = count=>Array.from({length:count},()=>[Infinity,-Infinity]);
      output.displayRanges = {fluid:[output.autoLimits.fluid],displacement:[[0,output.maxDisplacement]],
        vonMises:[[0,output.maxVonMises]],stress:pairs(6),strain:pairs(6)};
      updateRange(output.displayRanges.stress,stress,6);
      updateRange(output.displayRanges.strain,strain,6);
    }
    self.postMessage({output, id: data.id},
      [fluidValues, displacement, shift, stress, strain, vonMises, vonMisesSurface].map(values => values.buffer));
  } catch (error) {
    self.postMessage({error: error.message, id: data.id});
  }
};
