import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {bindSurface,meshFromInp} from './mesh.mjs';
import {buildNetworkPipe} from './network-models.mjs';
import {operatingPoint} from './rom.mjs';

const sources = ['network-models.mjs','rom.mjs','../web/pipe-layout.js'];
const revision = createHash('sha256');
for (const file of sources) revision.update(readFileSync(new URL(file,import.meta.url)));
const version = revision.digest('hex');

export function extent(values) {
  let min=Infinity,max=-Infinity;
  for (const value of values) { min=Math.min(min,value); max=Math.max(max,value); }
  return [min,max];
}

export function networkPipe(pipeId) {
  const {model,fluidInp,solidInp} = buildNetworkPipe(pipeId);
  const fluid = meshFromInp(fluidInp);
  const solid = meshFromInp(solidInp);
  const ipRows = ['element_id,integration_point_id,X_mm,Y_mm,Z_mm\n'];
  for (let i=0;i<model.ipIds.length;i++) {
    ipRows.push([model.ipElements[i],model.ipIds[i],...model.ip_xyz_mm.subarray(3*i,3*i+3)].join(',')+'\n');
  }
  const assets = new Map();
  const geometry = {};
  for (const [key,name,unit,content] of [
    ['fluid_mesh','fluid_mesh.inp','m',fluidInp],
    ['solid_mesh','solid_mesh.inp','mm',solidInp],
    ['integration_point_info','integration_point_info.csv','mm',ipRows.join('')],
  ]) {
    const bytes = Buffer.from(content,'utf8');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assets.set(name,{bytes,sha256});
    geometry[key] = {url:'/api/v1/geometry/'+pipeId+'_'+name,unit,sha256};
  }
  geometry.integration_point_info.rows = model.ipIds.length;
  const model_id = createHash('sha256').update(version+geometry.fluid_mesh.sha256+geometry.solid_mesh.sha256).digest('hex');
  return {model,assets,info:{model_id,geometry},fluidField:bindSurface(fluid,model.elementIds,'cell'),
    solidSurfaceIds:solid.cells,positions:{fluid:coordinates(fluid,1),solid:coordinates(solid,1000)}};
}

function coordinates(mesh,divisor) {
  return Array.from(mesh.xyz,(value,index)=>(mesh.center[index%3]+mesh.scale*value)/divisor);
}

export function solveNetworkPipe(prepared,parameters) {
  const {model,fluidField,solidSurfaceIds,positions,info} = prepared;
  const result = operatingPoint(model,parameters.velocity_m_s,parameters.reference_pressure_mpa);
  const [min_relative_pressure_pa,max_relative_pressure_pa] = extent(result.fluid.values);
  const vm = result.solid.vonMises.values;
  const max_von_mises_mpa = extent(vm)[1];
  let max_displacement_mm=0;
  const displacement = result.solid.displacement.values;
  for (let i=0;i<displacement.length;i+=3) {
    max_displacement_mm=Math.max(max_displacement_mm,Math.hypot(displacement[i],displacement[i+1],displacement[i+2]));
  }
  const maxima = new Map();
  for (let i=0;i<vm.length;i++) {
    const id=model.ipElements[i];
    maxima.set(id,Math.max(maxima.get(id) ?? 0,vm[i]));
  }
  const fluidValues = fluidField(result.fluid.values);
  const vmValues = Float32Array.from(solidSurfaceIds,id=>maxima.get(id));
  if (!vmValues.every(Number.isFinite)) throw new Error('Solid elements missing Von Mises results');
  return {
    model:info,
    fields:{...result,romIds:model.pressure_face_ids},
    metrics:{min_relative_pressure_pa,max_relative_pressure_pa,max_von_mises_mpa,max_displacement_mm},
    diagnostics:{rom_load_count:result.pressure.length,data_source:'network-demo'},
    surfaces:{fluid:{positions:positions.fluid,values:Array.from(fluidValues)},
      solid:{positions:positions.solid,values:Array.from(vmValues)}},
  };
}
