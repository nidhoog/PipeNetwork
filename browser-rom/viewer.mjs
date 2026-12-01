const vertexSource = [
  'attribute vec3 position, displacement;',
  'attribute float value;',
  'uniform vec2 angle, viewport, pan, limits;',
  'uniform float zoom, exaggeration, pointSize;',
  'uniform vec4 clipping;',
  'varying mediump float fraction, planeDistance;',
  'varying mediump vec3 viewPosition;',
  'void main(){',
  'vec3 p = position + displacement * exaggeration;',
  'float a=angle.x, b=angle.y;',
  'vec3 q=vec3(cos(a)*p.x+sin(a)*p.z,p.y,-sin(a)*p.x+cos(a)*p.z);',
  'q=vec3(q.x,cos(b)*q.y-sin(b)*q.z,sin(b)*q.y+cos(b)*q.z);',
  'viewPosition=q;',
  'planeDistance=dot(clipping.xyz,p)-clipping.w;',
  'gl_Position=vec4(q.xy*zoom*viewport+pan,q.z*.8,1.0);',
  'gl_PointSize=pointSize;',
  'fraction=clamp((value-limits.x)/(limits.y-limits.x),0.0,1.0);',
  '}',
].join('\n');
const fragmentSource = shaded => [
  shaded ? '#extension GL_OES_standard_derivatives : enable' : '',
  'precision mediump float;',
  'varying mediump float fraction, planeDistance;',
  'varying mediump vec3 viewPosition;',
  'uniform vec4 paint;',
  'void main(){',
  shaded ? 'vec3 n=cross(64.0*dFdx(viewPosition),64.0*dFdy(viewPosition));' : '',
  'if(planeDistance > 0.0) discard;',
  'if(paint.a > 0.0){',
  shaded ? 'float shade=length(n)>0.0 ? .72+.28*abs(dot(normalize(n),vec3(-.33,.50,.80))) : 1.0;' : 'float shade=1.0;',
  'gl_FragColor=vec4(paint.rgb*shade,paint.a);',
  'return;',
  '}',
  'vec3 low=vec3(.12,.30,.69), middle=vec3(.16,.80,.71), high=vec3(.98,.50,.20);',
  'vec3 color=fraction < .5 ? mix(low,middle,fraction*2.0) : mix(middle,high,(fraction-.5)*2.0);',
  'gl_FragColor=vec4(color,1.0);',
  '}',
].join('\n');

function program(gl) {
  const result = gl.createProgram();
  const fragment = fragmentSource(Boolean(gl.getExtension('OES_standard_derivatives')));
  for (const [type, source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(result, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(result));
  return result;
}

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl', {antialias:true});
    if (!gl) throw new Error('当前浏览器无法初始化 WebGL。');
    this.program = program(gl);
    this.attributes = Object.fromEntries(['position','displacement','value'].map(name => [name,gl.getAttribLocation(this.program,name)]));
    this.uniforms = Object.fromEntries(['angle','viewport','pan','limits','zoom','exaggeration','pointSize','clipping','paint']
      .map(name => [name,gl.getUniformLocation(this.program,name)]));
    this.data = {};
    this.reset();
    let drag = null;
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('pointerdown', event => {
      if (![0, 2].includes(event.button)) return;
      canvas.setPointerCapture(event.pointerId);
      drag = [event.clientX, event.clientY, event.button];
    });
    for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event, () => { drag = null; });
    canvas.addEventListener('pointermove', event => {
      if (!drag) return;
      const dx=event.clientX-drag[0], dy=event.clientY-drag[1];
      this.fitCut = false;
      if (drag[2] === 2) {
        this.pan[0] += dx / canvas.clientWidth * 2;
        this.pan[1] -= dy / canvas.clientHeight * 2;
      } else {
        this.angle[0] += dx*.009;
        this.angle[1] += dy*.009;
      }
      drag[0] = event.clientX;
      drag[1] = event.clientY;
      this.draw();
    });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      this.fitCut = false;
      this.zoom = Math.max(.2,Math.min(22,this.zoom*Math.exp(-event.deltaY*.001)));
      this.draw();
    }, {passive:false});
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  reset(axis) {
    this.angle = axis === 0 ? [.86,-.30] : axis === 1 ? [.55,-.82] : [.55,-.35];
    this.pan = [0,0];
    this.zoom = 1.58;
    this.fitCut = true;
    this.draw();
  }
  geometry(name, positions, points = false) {
    if (this.data[name]) throw new Error('Geometry already uploaded: ' + name);
    this.upload(name,positions,points ? this.gl.POINTS : this.gl.TRIANGLES);
  }
  upload(name, positions, mode) {
    const gl = this.gl;
    const data = this.data[name] ??= {position:gl.createBuffer(),scalar:gl.createBuffer(),shift:gl.createBuffer()};
    gl.bindBuffer(gl.ARRAY_BUFFER, data.position);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    data.mode = mode;
    data.count = positions.length / 3;
  }
  field(name, values, shift) {
    const gl = this.gl, data = this.data[name];
    if (values.length !== data.count || (shift && shift.length !== 3*data.count)) throw new Error('Field length differs from display geometry');
    gl.bindBuffer(gl.ARRAY_BUFFER, data.scalar);
    gl.bufferData(gl.ARRAY_BUFFER, values, gl.DYNAMIC_DRAW);
    if (shift) {
      gl.bindBuffer(gl.ARRAY_BUFFER, data.shift);
      gl.bufferData(gl.ARRAY_BUFFER, shift, gl.DYNAMIC_DRAW);
      data.deformed = true;
    }
  }
  show(name, limits, exaggeration = 0) {
    this.current = {name,limits,exaggeration};
    this.draw();
  }
  showCut(name, plane, cap, limits) {
    const first = !this.cut;
    if (plane !== this.cut?.plane) this.upload('plane',plane.outline,this.gl.LINE_LOOP);
    if (cap?.values.length && cap !== this.cut?.cap) {
      this.upload('cap',cap.positions,this.gl.TRIANGLES);
      this.field('cap',cap.values);
    }
    this.cut = {name,plane,cap,limits};
    if (first) this.reset(plane.axis);
    else this.draw();
  }
  draw() {
    const gl = this.gl, canvas = this.canvas, ratio = Math.min(devicePixelRatio,2);
    const w = Math.max(1, Math.round(canvas.clientWidth*ratio));
    const h = Math.max(1, Math.round(canvas.clientHeight*ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0,0,w,h);
    gl.clearColor(.038,.073,.113,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    if (!this.current && !this.cut) return;
    gl.useProgram(this.program);
    gl.enable(gl.DEPTH_TEST);
    const viewport = [Math.min(1,h/w),Math.min(1,w/h)];
    if (this.cut && this.fitCut && canvas.clientWidth && canvas.clientHeight) {
      const [a,b] = this.angle, [x,y,z] = this.cut.plane.extent;
      const width = Math.abs(Math.cos(a))*x+Math.abs(Math.sin(a))*z;
      const depth = Math.abs(Math.sin(a))*x+Math.abs(Math.cos(a))*z;
      const height = Math.abs(Math.cos(b))*y+Math.abs(Math.sin(b))*depth;
      this.zoom = Math.min(4.5,.90/Math.max(width*viewport[0],height*viewport[1]));
    }
    gl.uniform2fv(this.uniforms.angle,this.angle);
    gl.uniform2fv(this.uniforms.pan,this.pan);
    gl.uniform2fv(this.uniforms.viewport,viewport);
    gl.uniform1f(this.uniforms.zoom,this.zoom);
    gl.uniform1f(this.uniforms.pointSize,2*ratio);
    if (this.cut) this.drawCut();
    else {
      const {name,limits,exaggeration} = this.current;
      this.drawLayer(name,{limits,exaggeration});
    }
  }
  drawLayer(name, {limits = [0,1], exaggeration = 0, clip = [0,0,0,0], paint = [0,0,0,0]} = {}) {
    const gl = this.gl, data = this.data[name];
    const bind = (name, buffer, width) => {
      const location = this.attributes[name];
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location,width,gl.FLOAT,false,0,0);
    };
    bind('position',data.position,3);
    if (!paint[3]) bind('value',data.scalar,1);
    else {
      gl.disableVertexAttribArray(this.attributes.value);
      gl.vertexAttrib1f(this.attributes.value,0);
    }
    if (data.deformed) bind('displacement',data.shift,3);
    else {
      gl.disableVertexAttribArray(this.attributes.displacement);
      gl.vertexAttrib3f(this.attributes.displacement,0,0,0);
    }
    gl.uniform2fv(this.uniforms.limits,limits);
    gl.uniform1f(this.uniforms.exaggeration,exaggeration);
    gl.uniform4fv(this.uniforms.clipping,clip);
    gl.uniform4fv(this.uniforms.paint,paint);
    gl.drawArrays(data.mode,0,data.count);
  }
  drawCut() {
    const gl = this.gl, {name,plane,cap,limits} = this.cut;
    const [a,b] = this.angle;
    const normalDepth = [-Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)][plane.axis];
    // Smaller depth is closer to the camera. Remove the side facing it.
    const sign = normalDepth < 0 ? 1 : -1;
    const clip = [0,0,0,plane.coordinate*sign];
    clip[plane.axis] = sign;
    this.drawLayer(name,{clip,paint:[.64,.75,.83,1]});

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    this.drawLayer(name,{clip:clip.map(value=>-value),paint:[.52,.68,.80,.09]});
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    if (cap?.values.length && limits) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1,-1);
      this.drawLayer('cap',{limits});
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.disable(gl.DEPTH_TEST);
    this.drawLayer('plane',{paint:[.62,.94,.94,1]});
  }
}
