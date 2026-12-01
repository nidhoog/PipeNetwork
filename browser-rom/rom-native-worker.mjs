import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,readdir} from 'node:fs/promises';
import {parentPort} from 'node:worker_threads';
import {loadModel,operatingPoint,paths} from './rom.mjs';
import {networkCases} from './rom-cases.mjs';

const asset = path => new URL('./assets/'+path,import.meta.url);
async function digest(url) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(url)) hash.update(chunk);
  return hash.digest('hex');
}
async function inputs(folder = '', hash) {
  const children = await readdir(asset(folder),{withFileTypes:true});
  for (const item of children.sort((a,b) => a.name.localeCompare(b.name,'en'))) {
    const path = folder+item.name;
    if (item.isDirectory()) await inputs(path+'/',hash);
    else if (item.isFile()) hash.update(path+'\0'+await digest(asset(path))+'\n');
  }
}
async function initialize() {
  const model = await loadModel(async (path,binary) => {
    const bytes = await readFile(asset(path));
    return binary ? bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) : bytes.toString('utf8');
  });
  const hash = createHash('sha256');
  hash.update('rom.mjs\0'+await digest(new URL('./rom.mjs',import.meta.url))+'\n');
  await inputs('',hash);
  const model_id = hash.digest('hex');
  const mesh = (file,unit) => ({
    url:'/api/v1/geometry/'+file, unit,
  });
  const fluid_mesh = mesh('fluid_mesh.inp','m');
  const solid_mesh = mesh('solid_mesh.inp','mm');
  [fluid_mesh.sha256,solid_mesh.sha256] = await Promise.all([
    digest(asset(paths.mesh+'/fluid_mesh.inp')),digest(asset(paths.mesh+'/solid_mesh.inp')),
  ]);
  const lines = ['element_id,integration_point_id,X_mm,Y_mm,Z_mm\n'];
  for (let i=0;i<model.ipIds.length;i++) {
    const index = 3*i;
    lines.push(model.ipElements[i]+','+model.ipIds[i]+','+model.ip_xyz_mm[index]+','+
      model.ip_xyz_mm[index+1]+','+model.ip_xyz_mm[index+2]+'\n');
  }
  const integrationCsv = Buffer.from(lines.join(''),'utf8');
  const integration_point_info = {
    ...mesh('integration_point_info.csv','mm'), rows:model.ipIds.length,
    sha256:createHash('sha256').update(integrationCsv).digest('hex'),
  };
  return {model, modelInfo:{model_id,geometry:{fluid_mesh,solid_mesh,integration_point_info}},integrationCsv};
}
let ready;
function setup() {
  ready ??= initialize().catch(error => {ready=undefined;throw error;});
  return ready;
}
function summary(result,model) {
  const disp = result.solid.displacement.values, vm = result.solid.vonMises.values;
  let max_displacement_mm=0,max_von_mises_mpa=0,below=0,above=0;
  for (let i=0;i<disp.length;i+=3) {
    max_displacement_mm=Math.max(max_displacement_mm,Math.hypot(disp[i],disp[i+1],disp[i+2]));
  }
  for (const value of vm) max_von_mises_mpa=Math.max(max_von_mises_mpa,value);
  result.pressure.forEach((value,i) => {
    if (value<model.training_pressure_min_mpa[i]) below++;
    if (value>model.training_pressure_max_mpa[i]) above++;
  });
  return {
    metrics:{max_displacement_mm,max_von_mises_mpa},
    diagnostics:{rom_load_count:result.pressure.length,below_training_pressure_count:below,
      above_training_pressure_count:above},
  };
}
function networkPreview(model, modelId) {
  const pipes = Object.entries(networkCases).map(([id,parameters]) => {
    const result = operatingPoint(model,parameters.velocity_m_s,parameters.reference_pressure_mpa);
    const {metrics,diagnostics} = summary(result,model);
    let min_relative_pressure_pa=Infinity, max_relative_pressure_pa=-Infinity;
    for (const value of result.fluid.values) {
      min_relative_pressure_pa=Math.min(min_relative_pressure_pa,value);
      max_relative_pressure_pa=Math.max(max_relative_pressure_pa,value);
    }
    return {id,parameters,metrics:{...metrics,min_relative_pressure_pa,max_relative_pressure_pa},diagnostics};
  });
  return {schema_version:1,model_id:modelId,pipes};
}
parentPort.on('message',async ({requestId,command,parameters}) => {
  try {
    const {model,modelInfo,integrationCsv} = await setup();
    if (command==='model') {
      parentPort.postMessage({requestId,value:{...modelInfo,integrationCsv}});
      return;
    }
    if (command==='network-preview') {
      parentPort.postMessage({requestId,value:networkPreview(model,modelInfo.model_id)});
      return;
    }
    const {velocity_m_s,reference_pressure_mpa} = parameters;
    const result = operatingPoint(model,velocity_m_s,reference_pressure_mpa);
    const {fluid,wall,mapped,pressure,structuralMPa,solid} = result;
    const value = {...summary(result,model), modelId:modelInfo.model_id,
      fields:{fluid,wall,mapped,pressure,structuralMPa,solid,romIds:model.pressure_face_ids}};
    const dynamic = [fluid.values,wall.values,mapped.values,pressure,structuralMPa,
      ...Object.values(solid).map(field => field.values)];
    parentPort.postMessage({requestId,value},dynamic.map(array => array.buffer));
  } catch (error) {
    const outside = error.message==='Structure ROM pressure outside 0–225 MPa';
    parentPort.postMessage({requestId,error:outside
      ? {code:'PRESSURE_OUT_OF_RANGE',message:'Mapped structural pressure must be within 0–225 MPa.'}
      : {code:'ROM_FAILURE',message:'Could not load or execute the local ROM. See launcher output.'}});
    if (!outside) console.error(error);
  }
});
