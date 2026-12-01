// Local workbench, demo navigation, and shared ROM endpoint for VTK/Java.
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createResultApi} from './result-api.mjs';

const publicFiles = new Set(['index.html','style.css','app.mjs','viewer.mjs','worker.mjs','mesh.mjs','section.mjs','section-view.mjs','rom.mjs','rom-cases.mjs']);
const demoFiles = new Set(['index.html','styles.css','main.js','network.js','steady.js','ui.js','pipe-layout.js',
  'vendor/three.module.js','vendor/three.core.min.js','vendor/OrbitControls.js']);
const types = new Map([
  ['.html','text/html; charset=utf-8'], ['.css','text/css; charset=utf-8'],
  ['.mjs','text/javascript; charset=utf-8'], ['.json','application/json'],
  ['.js','text/javascript; charset=utf-8'],
  ['.csv','text/csv; charset=utf-8'], ['.inp','text/plain'], ['.bin','application/octet-stream'],
]);

const host = '127.0.0.1';
export function createRomServer() {
const api = createResultApi();
const server = createServer(async (request, response) => {
  try {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(request.headers.host ?? '')) {
      response.writeHead(403).end(); return;
    }
    const url = new URL(request.url, 'http://' + host);
    if (url.pathname.startsWith('/api/')) {
      await api.handle(request,response,url.pathname); return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, {Allow:'GET, HEAD'}).end();
      return;
    }
    if (url.pathname==='/demo' || url.pathname==='/demo/index.html') {
      response.writeHead(308,{Location:'/demo/'+url.search}).end();return;
    }
    const raw = decodeURIComponent(url.pathname).slice(1);
    const demo = raw.startsWith('demo/');
    const path = (demo ? raw.slice(5) : raw) || 'index.html';
    const safeAsset = path.startsWith('assets/') && !path.split('/').some(segment => !segment || segment === '.' || segment === '..') &&
      /^[a-z0-9_+./-]+$/i.test(path) && /\.(csv|bin|inp|json)$/i.test(path);
    if (demo ? !demoFiles.has(path) : (!publicFiles.has(path) && !safeAsset)) {
      response.writeHead(404).end(); return;
    }
    const local = fileURLToPath(new URL(demo ? '../web/'+path : path,import.meta.url));
    const info = await stat(local);
    if (response.destroyed) return;
    if (!info.isFile()) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      'Content-Type': types.get(extname(path).toLowerCase()),
      'Content-Length': info.size,
      'Cache-Control':'no-cache',
      'X-Content-Type-Options':'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else {
      const stream=createReadStream(local);
      response.once('close',() => stream.destroy());
      stream.on('error',error => response.destroy(error)).pipe(response);
    }
  } catch (error) {
    if (response.headersSent) response.destroy(error);
    else response.writeHead(error instanceof URIError ? 400 : 404).end();
  }
});
server.on('close',() => api.close());
return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const port=Number(process.env.ROM_PORT ?? 8766);
  if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('ROM_PORT must be a TCP port.');
  const server=createRomServer();
  server.on('error',error => {console.error(error.message);process.exitCode=1;});
  server.listen(port,host,() => console.log('Open http://'+host+':'+port+'/demo/'));
}
