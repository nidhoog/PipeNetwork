const stops = [[31,77,176],[41,204,181],[250,128,51]];
const axes = ['x','y','z'];
const palette = Array.from({length:256},(_,i) => {
  const fraction = i / 255 * 2;
  const band = Math.min(1,Math.floor(fraction));
  const rgb = stops[band].map((value,ch) => Math.round(value+(stops[band+1][ch]-value)*(fraction-band)));
  return 'rgb('+rgb.join(',')+')';
});

export function cutPlane(frame, axis, fraction) {
  const index = axes.indexOf(axis);
  const [low,high] = frame.bounds[index];
  const nativeCoordinate = low+(high-low)*fraction;
  const coordinate = (nativeCoordinate-frame.center[index])/frame.scale;
  const [u,v] = [0,1,2].filter(component=>component !== index);
  const outline = new Float32Array(12);
  const bounds = frame.bounds.map(([low,high],component)=> {
    const min = (low-frame.center[component])/frame.scale;
    const max = (high-frame.center[component])/frame.scale;
    const padding = Math.max(.025,(max-min)*.08);
    return [min-padding,max+padding];
  });
  for (const [i,[a,b]] of [[0,0],[1,0],[1,1],[0,1]].entries()) {
    outline[3*i+index] = coordinate;
    outline[3*i+u] = bounds[u][a];
    outline[3*i+v] = bounds[v][b];
  }
  const extent = bounds.map(([min,max])=>Math.max(-min,max));
  return {axis:index,coordinate,nativeCoordinate,outline,extent};
}

export function liftSection(section, frame) {
  const {xy,values,coordinate} = section;
  const axis = axes.indexOf(section.axis);
  const [u,v] = section.axes.map(name=>axes.indexOf(name));
  const positions = new Float32Array(values.length*9), vertexValues = new Float32Array(values.length*3);
  for (let vertex=0;vertex<vertexValues.length;vertex++) {
    positions[3*vertex+axis] = (coordinate-frame.center[axis])/frame.scale;
    positions[3*vertex+u] = (xy[2*vertex]-frame.center[u])/frame.scale;
    positions[3*vertex+v] = (xy[2*vertex+1]-frame.center[v])/frame.scale;
    vertexValues[vertex] = values[Math.floor(vertex/3)];
  }
  return {positions,values:vertexValues};
}

export function drawSection(canvas, section, limits) {
  const ratio = globalThis.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth*ratio), height = Math.round(canvas.clientHeight*ratio);
  if (!width || !height) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  context.clearRect(0,0,width,height);
  if (!section?.values.length || !limits) return;

  const {xy,values} = section;
  let xmin=Infinity, xmax=-Infinity, ymin=Infinity, ymax=-Infinity;
  for (let i=0;i<xy.length;i+=2) {
    xmin = Math.min(xmin,xy[i]); xmax = Math.max(xmax,xy[i]);
    ymin = Math.min(ymin,xy[i+1]); ymax = Math.max(ymax,xy[i+1]);
  }
  const scale = Math.min(width*.86/(xmax-xmin),height*.82/(ymax-ymin));
  if (!(scale>0 && Number.isFinite(scale))) return;
  const left = (width-scale*(xmax-xmin))/2;
  const bottom = (height+scale*(ymax-ymin))/2;
  const [min,max] = limits;
  const paths = [];
  for (let triangle=0;triangle<values.length;triangle++) {
    const color = Math.round(255*Math.max(0,Math.min(1,(values[triangle]-min)/(max-min))));
    const path = paths[color] ??= new Path2D();
    const row = triangle*6;
    path.moveTo(left+(xy[row]-xmin)*scale,bottom-(xy[row+1]-ymin)*scale);
    for (let i=row+2;i<row+6;i+=2) path.lineTo(left+(xy[i]-xmin)*scale,bottom-(xy[i+1]-ymin)*scale);
    path.closePath();
  }
  context.lineWidth = .6;
  for (let i=0;i<paths.length;i++) {
    if (!paths[i]) continue;
    context.fillStyle = context.strokeStyle = palette[i];
    context.fill(paths[i]);
    context.stroke(paths[i]);
  }
}
