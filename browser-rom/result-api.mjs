import {randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {Worker} from 'node:worker_threads';
import {paths} from './rom.mjs';
import {networkPipe,solveNetworkPipe} from './network-data.mjs';
import {networkCases} from './rom-cases.mjs';
import {pipeLayout,pipeInnerRatio} from '../web/pipe-layout.js';

const prefix = '/api/v1';
const capacity = 6;
const maxBodyBytes = 4096;
const terminal = new Set(['failed','succeeded']);

function schema(columns,association,unit,data,count,extra={}) {
  return {columns:columns.split(','),association,unit,data,rows:count,...extra};
}
function fields(out) {
  const {fluid,wall,mapped,solid,pressure,structuralMPa,romIds} = out;
  const field = (columns,association,unit,data) => schema(columns,association,unit,data,data.ids.length);
  return {
    fluid_pressure:field('cell_id,pressure','cell','Pa',fluid),
    fluid_wall_pressure:field('face_id,pressure','wall_face','Pa',wall),
    mapped_pressure:schema('element_id,pressure_face,p_relative_pa,p_structural_mpa','load_face','mixed',mapped,
      mapped.ids.length,{faceLabel:true,extraValue:structuralMPa,column_units:{p_relative_pa:'Pa',p_structural_mpa:'MPa'}}),
    rom_pressure:field('pressure_face_id,pressure_mpa','rom_load_face','MPa',{ids:romIds,values:pressure,width:1}),
    displacement:field('node_id,U1_mm,U2_mm,U3_mm','node','mm',solid.displacement),
    stress:field('element_id,integration_point_id,S11_MPa,S22_MPa,S33_MPa,S12_MPa,S13_MPa,S23_MPa',
      'integration_point','MPa',solid.stress),
    strain:field('element_id,integration_point_id,E11,E22,E33,E12,E13,E23','integration_point','1',solid.strain),
    von_mises:field('element_id,integration_point_id,von_mises_MPa','integration_point','MPa',solid.vonMises),
  };
}
function* csv(table) {
  const {ids,ip,values,width} = table.data;
  let chunk=table.columns.join(',')+'\n';
  for (let row=0;row<ids.length;row++) {
    chunk += ids[row];
    if (ip) chunk += ','+(table.faceLabel ? 'P' : '')+ip[row];
    for (let col=0;col<width;col++) chunk += ','+values[row*width+col];
    if (table.extraValue) chunk += ','+table.extraValue[row];
    chunk += '\n';
    if (row%2048===2047) {yield chunk;chunk='';}
  }
  if (chunk) yield chunk;
}
function json(response,code,data,headers={}) {
  const body = Buffer.from(JSON.stringify(data),'utf8');
  response.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}).end(body);
}
function failure(response,status,code,message,headers) {
  json(response,status,{error:{code,message}},headers);
}
async function requestInput(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '') ||
      Number(request.headers['content-length'])>maxBodyBytes) {request.resume();return null;}
  const body = [];
  let size=0;
  for await (const chunk of request.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    if (size>maxBodyBytes) {request.resume();return null;}
    body.push(chunk);
  }
  try {
    const {velocity_m_s,reference_pressure_mpa,pipe_id} = JSON.parse(Buffer.concat(body).toString('utf8'));
    if (Number.isFinite(velocity_m_s) && velocity_m_s>=1 && velocity_m_s<=5 && Number.isFinite(reference_pressure_mpa) &&
        (pipe_id===undefined || (typeof pipe_id==='string' && Object.hasOwn(networkCases,pipe_id)))) {
      return {parameters:{velocity_m_s,reference_pressure_mpa},pipe_id};
    }
  } catch {}
  return null;
}
function runUrl(job) {return prefix+'/runs/'+job.id;}
function statusBody(job) {
  const status_url=runUrl(job);
  return {id:job.id,state:job.state,parameters:job.parameters,status_url,
    ...(job.pipe_id && {pipe_id:job.pipe_id}),
    ...(job.state==='succeeded' && {manifest_url:status_url+'/manifest'}),
    ...(job.state==='succeeded' && job.pipe_id && {view_url:status_url+'/view',fields_url:status_url+'/fields',
      model_id:job.model.model_id,metrics:job.metrics,diagnostics:job.diagnostics}),
    ...(job.state==='failed' && {error:job.error})};
}
function manifest(job,model) {
  const files=Object.fromEntries(Object.entries(job.tables).map(([name,table]) => {
    const {rows,columns,unit,association,column_units} = table;
    return [name,{url:runUrl(job)+'/files/'+name+'.csv',rows,columns,unit,association,...(column_units && {column_units})}];
  }));
  return {schema_version:1,id:job.id,model_id:model.model_id,parameters:job.parameters,
    ...(job.pipe_id && {pipe_id:job.pipe_id}),
    metrics:job.metrics,diagnostics:job.diagnostics,geometry:model.geometry,files};
}

export function createResultApi() {
  let worker,nextId=0,closed=false,modelPromise,legacyPreviewPromise,draining=false;
  const pending=new Map(),jobs=new Map(),latest=new Map(),prepared=new Map();
  function send(command,parameters) {
    if (closed) return Promise.reject({code:'ROM_UNAVAILABLE',message:'The ROM service is closing.'});
    if (!worker) {
      const instance=worker=new Worker(new URL('./rom-native-worker.mjs',import.meta.url));
      function lost() {
        if (worker!==instance) return;
        worker=undefined;
        modelPromise=undefined;
        legacyPreviewPromise=undefined;
        const error={code:'ROM_UNAVAILABLE',message:'The local ROM worker stopped.'};
        for (const {reject} of pending.values()) reject(error);
        pending.clear();
      }
      instance.on('error',error => {console.error(error);lost();});
      instance.on('exit',lost);
      instance.on('message',({requestId,value,error}) => {
        const task=pending.get(requestId);
        if (!task) return;
        pending.delete(requestId);
        if (error) task.reject(error); else task.resolve(value);
      });
    }
    const requestId=++nextId;
    return new Promise((resolve,reject) => {
      pending.set(requestId,{resolve,reject});
      worker.postMessage({requestId,command,parameters});
    });
  }
  function model() {
    modelPromise ??= send('model').catch(error => {modelPromise=undefined;throw error;});
    return modelPromise;
  }
  function preparedPipe(pipeId) {
    if (!prepared.has(pipeId)) prepared.set(pipeId,networkPipe(pipeId));
    return prepared.get(pipeId);
  }
  function pipeCases() {
    return {schema_version:1,pipes:pipeLayout.map(([id,name,radius])=>({
      id,name,inner_diameter_mm:radius*pipeInnerRatio*2000,parameters:networkCases[id],
      latest:latest.has(id) ? statusBody(latest.get(id)) : null,
    }))};
  }
  async function drain() {
    if (draining) return;
    draining=true;
    try {
      while (!closed) {
        const job=[...jobs.values()].find(item => item.state==='queued');
        if (!job) return;
        job.state='running';
        try {
          const solved=job.pipe_id
            ? solveNetworkPipe(preparedPipe(job.pipe_id),job.parameters)
            : await send('solve',job.parameters);
          const info=job.pipe_id ? solved.model : await model();
          const modelId = job.pipe_id ? solved.model.model_id : solved.modelId;
          if (modelId!==info.model_id) {
            throw {code:'MODEL_CHANGED',message:'The model was reloaded while this job was running.'};
          }
          job.model=info;
          job.tables=fields(solved.fields);
          job.metrics=solved.metrics;
          job.diagnostics=solved.diagnostics;
          job.surfaces=solved.surfaces;
          job.state='succeeded';
          if (job.pipe_id) latest.set(job.pipe_id,job);
        } catch (error) {
          const pressureError=error.message==='Structure ROM pressure outside 0–225 MPa';
          job.error={code:error.code ?? (pressureError ? 'PRESSURE_OUT_OF_RANGE' : 'ROM_FAILURE'),
            message:error.message ?? 'The local ROM failed.'};
          job.state='failed';
        }
      }
    } finally {draining=false;}
  }
  function queue({parameters,pipe_id}) {
    const removable=[...jobs.values()].filter(job=>latest.get(job.pipe_id)!==job);
    while (removable.length>=capacity) {
      const index=removable.findIndex(job=>terminal.has(job.state));
      if (index<0) return null;
      jobs.delete(removable[index].id);
      removable.splice(index,1);
    }
    const job={id:randomUUID(),state:'queued',parameters,pipe_id};
    jobs.set(job.id,job);
    return job;
  }
  function networkGeometry(request,response,pipeId,name) {
    const asset=preparedPipe(pipeId).assets.get(name);
    const etag='"'+asset.sha256+'"';
    if (request.headers['if-none-match']===etag) {response.writeHead(304,{ETag:etag}).end();return;}
    response.writeHead(200,{'Content-Type':name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'text/plain',
      'Content-Length':asset.bytes.length,'Cache-Control':'no-cache',ETag:etag,'X-Content-Type-Options':'nosniff'});
    response.end(request.method==='HEAD' ? undefined : asset.bytes);
  }
  async function geometry(request,response,url) {
    const info=await model();
    const asset=Object.values(info.geometry).find(entry => entry.url===url);
    if (!asset) {failure(response,404,'NOT_FOUND','Unknown geometry asset.');return;}
    const etag='"'+asset.sha256+'"';
    if (request.headers['if-none-match']===etag) {response.writeHead(304,{ETag:etag}).end();return;}
    const name=url.split('/').at(-1), points=name.endsWith('.csv');
    const file=new URL('./assets/'+paths.mesh+'/'+name,import.meta.url);
    const length=points ? info.integrationCsv.byteLength : (await stat(file)).size;
    if (response.destroyed) return;
    response.writeHead(200,{'Content-Type':points ? 'text/csv; charset=utf-8' : 'text/plain',
      'Content-Length':length,'Cache-Control':'no-cache',ETag:etag,'X-Content-Type-Options':'nosniff'});
    if (request.method==='HEAD') response.end();
    else if (points) response.end(info.integrationCsv);
    else stream(response,createReadStream(file));
  }
  async function handle(request,response,path) {
    const method=request.method;
    if (method==='POST' && path===prefix+'/runs') {
      const origin=request.headers.origin;
      if (origin && origin!=='http://'+request.headers.host) {
        failure(response,403,'ORIGIN_DENIED','This endpoint accepts local same-origin submissions.');return;
      }
      const params=await requestInput(request);
      if (!params) {failure(response,400,'INVALID_INPUT','Expected JSON with a known optional pipe_id, velocity_m_s within 1–5 and finite reference_pressure_mpa.');return;}
      const job=queue(params);
      if (!job) {failure(response,429,'QUEUE_FULL','Too many active local jobs.',{'Retry-After':'2'});return;}
      json(response,202,statusBody(job),{Location:runUrl(job)});
      void drain();
      return;
    }
    const generatedAsset=/^\/api\/v1\/geometry\/(P-0[1-7])_(fluid_mesh\.inp|solid_mesh\.inp|integration_point_info\.csv)$/.exec(path);
    if ((method==='GET' || method==='HEAD') && generatedAsset) {
      networkGeometry(request,response,generatedAsset[1],generatedAsset[2]);return;
    }
    if ((method==='GET' || method==='HEAD') && path.startsWith(prefix+'/geometry/')) {
      await geometry(request,response,path);return;
    }
    if (method==='GET' && path===prefix+'/model') {
      const {model_id,geometry} = await model();
      json(response,200,{schema_version:1,model_id,geometry});return;
    }
    if (method==='GET' && path===prefix+'/network/cases') {
      json(response,200,pipeCases());return;
    }
    if (method==='GET' && path===prefix+'/network-preview') {
      legacyPreviewPromise ??= send('network-preview').catch(error => {legacyPreviewPromise=undefined;throw error;});
      json(response,200,await legacyPreviewPromise);return;
    }
    if (method==='GET') {
      const match=/^\/api\/v1\/runs\/([a-f0-9-]{36})(?:\/(manifest|view|fields|files\/([a-z_]+)\.csv))?$/.exec(path);
      if (match) {
        const [,id,action,field]=match,job=jobs.get(id);
        if (!job) {failure(response,404,'UNKNOWN_RUN','Run is unknown or has expired.');return;}
        if (!action) {json(response,200,statusBody(job));return;}
        if (job.state!=='succeeded') {failure(response,409,'RESULT_NOT_READY','Run has not succeeded. Check its status.');return;}
        if (action==='manifest') {json(response,200,manifest(job,job.model));return;}
        if (job.pipe_id && (action==='view' || action==='fields')) {
          const body={...statusBody(job),geometry:job.model.geometry};
          if (action==='view') body.surfaces=job.surfaces;
          else {
            body.fields={};
            for (const key of ['fluid_pressure','displacement','stress','strain','von_mises']) {
              const {data}=job.tables[key];
              body.fields[key]={ids:Array.from(data.ids),values:Array.from(data.values),width:data.width,
                ...(data.ip && {ip:Array.from(data.ip)})};
            }
          }
          json(response,200,body);return;
        }
        if (Object.hasOwn(job.tables,field)) {
          response.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff'});
          stream(response,Readable.from(csv(job.tables[field])));
          return;
        }
      }
    }
    failure(response,404,'NOT_FOUND','Unknown ROM endpoint.');
  }
  return {
    async handle(request,response,path) {
      try {await handle(request,response,path);}
      catch (error) {
        if (response.headersSent) response.destroy(error instanceof Error ? error : undefined);
        else failure(response,503,'ROM_UNAVAILABLE','The local ROM or its asset is unavailable.');
      }
    },
    close() {closed=true;void worker?.terminate();},
  };
}

function stream(response,source) {
  response.once('close',() => source.destroy());
  source.on('error',error => response.destroy(error)).pipe(response);
}
