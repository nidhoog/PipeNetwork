import {Viewer} from './viewer.mjs';
import {cutPlane, drawSection, liftSection} from './section-view.mjs';
import {networkCases} from './rom-cases.mjs';

const $ = id => document.getElementById(id);
const read = id => $(id).valueAsNumber;
const status = (message, error=false) => {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
};
const fields = {
  vonMisesSurface: {unit:'MPa', location:'未变形外表面 · 单元内积分点最大值'},
  displacement: {unit:'mm', location:'节点位移 · 参考坐标单位 mm'},
  vonMises: {unit:'MPa', location:'积分点 · 参考位置'},
  stress: {unit:'MPa', location:'积分点 · 参考位置', tensor:'S'},
  strain: {unit:'无量纲', location:'积分点 · 参考位置 · 张量剪切分量', tensor:'E'},
};
const axes = ['x','y','z'];
const sectionFields = {
  fluid:{unit:'Pa',coordinateUnit:'m',range:'fluid',source:'流体 INP 原始单元的相对压力。'},
  solid:{unit:'MPa',coordinateUnit:'mm',range:'vonMises',source:'结构参考网格，颜色取被切单元内积分点 Von Mises 最大值。'},
};

export function entryValues(mode, entered, diameterMm) {
  const areaFactor = Math.PI * (diameterMm / 2000)**2 * 60000;
  if (!Number.isFinite(entered) || !Number.isFinite(areaFactor) || diameterMm < .001 || !(areaFactor > 0)) {
    return {velocity:NaN,flow:NaN};
  }
  return mode === 'flow' ? {velocity:entered / areaFactor,flow:entered}
    : {velocity:entered,flow:entered * areaFactor};
}

export function fieldBounds(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min,value); max = Math.max(max,value); }
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error('色标缺少有限结果。');
  if (min === max) {
    const step = Math.max(1e-12,Math.abs(min)*1e-6);
    return [min-step,max+step];
  }
  return [min,max];
}

function snapVelocity(value) {
  if (Math.abs(value-1) <= 1e-12) return 1;
  if (Math.abs(value-5) <= 1e-12) return 5;
  return value;
}

function validScale([min,max]) {
  const lo = Math.fround(min), hi = Math.fround(max);
  return Number.isFinite(lo) && Number.isFinite(hi) && lo < hi && Number.isFinite(Math.fround(hi-lo));
}

function start() {
  const fluid = new Viewer($('fluid')), solid = new Viewer($('solid'));
  const sectionViewer = new Viewer($('section-model'));
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {type:'module'});
  let result, ranges, box, pending, sharing = false, workerFailure, serial = 0, currentJob;
  let sectionFrames, sectionPlane, sectionData, sectionDrawn, sectionTimer, sectionVersion = 0, sectionAxisChosen = false;
  const views = [...document.querySelectorAll('[data-rom-view]')];
  let view;
  const url = new URL(location.href);
  const pipeId = url.searchParams.get('pipe');
  const preset = Object.hasOwn(networkCases,pipeId) ? networkCases[pipeId] : null;
  if (preset) {
    $('pipe-title').textContent = pipeId+' 管段';
    $('pipe-note').hidden = false;
    $('model-source').textContent = '管网示例模型';
    $('back-to-network').href = '/demo/?pipe='+pipeId;
    $('velocity').value = preset.velocity_m_s;
    $('pressure').value = preset.reference_pressure_mpa;
    $('diameter').readOnly = true;
    $('exaggeration').value = 1;
    $('range').hidden = true;
    for (const id of ['fluid-scale-mode','solid-scale-mode']) $(id).options[0].textContent = '全网已算结果';
  }
  let inletMode = 'velocity';
  const currentEntry = () => entryValues(inletMode, read('velocity'), read('diameter'));
  function refreshConversion() {
    const {velocity:raw,flow} = currentEntry();
    const velocity = snapVelocity(raw);
    const input = $('velocity');
    input.setCustomValidity(Number.isFinite(velocity) && velocity >= 1 && velocity <= 5
      ? '' : '请填写能换算为 1–5 m/s 的入口参数。');
    $('conversion').textContent = Number.isFinite(velocity) && Number.isFinite(flow)
      ? velocity.toFixed(4) + ' m/s · ' + flow.toFixed(2) + ' L/min' : '等待有效的入口参数';
  }
  function markInputChange() {
    if (!preset || pending || !result) return;
    const velocity = snapVelocity(currentEntry().velocity);
    status(velocity===result.velocity && read('pressure')===result.pressure
      ? '已载入当前工况' : '入参已修改 · 仍显示上次计算结果');
  }
  $('entry-mode').addEventListener('change',() => {
    const previous = currentEntry();
    inletMode = $('entry-mode').value;
    const flowMode = inletMode === 'flow', input = $('velocity');
    $('entry-label').textContent = flowMode ? '体积流量 (L/min)' : '入口流速 (m/s)';
    input.min = flowMode ? '0' : '1';
    if (flowMode) input.removeAttribute('max'); else input.max = '5';
    const value = flowMode ? previous.flow : snapVelocity(previous.velocity);
    input.value = Number.isFinite(value) ? value : '';
    refreshConversion();
  });
  $('velocity').addEventListener('input',() => {refreshConversion();markInputChange();});
  $('pressure').addEventListener('input',markInputChange);
  $('diameter').addEventListener('input',refreshConversion);
  refreshConversion();
  const messages = new Map();
  worker.onmessage = ({data}) => {
    if (data.progress) { status(data.progress); return; }
    if (data.geometry) {
      const geo = data.geometry;
      try {
        fluid.geometry('outer',geo.fluidXYZ);
        solid.geometry('outer',geo.solidXYZ);
        solid.geometry('ip',geo.ipXYZ,true);
        sectionViewer.geometry('fluid',geo.fluidXYZ);
        sectionViewer.geometry('solid',geo.solidXYZ);
        sectionFrames = geo.sectionFrames;
        defaultSectionAxis();
        queueSection();
      } catch (error) { stopWorker(error); }
      return;
    }
    const task = messages.get(data.id);
    if (!task) return;
    messages.delete(data.id);
    if (data.error) task.reject(new Error(data.error));
    else task.resolve(data);
  };
  function stopWorker(error) {
    workerFailure = error;
    worker.terminate();
    for (const task of messages.values()) task.reject(error);
    messages.clear();
    status(error.message,true);
  }
  worker.onerror = event => {
    stopWorker(new Error(event.message || '浏览器计算线程无法启动，请重新加载页面。'));
  };
  function send(data) {
    if (workerFailure) return Promise.reject(workerFailure);
    return new Promise((resolve,reject) => {
      const id = ++serial;
      messages.set(id,{resolve,reject});
      worker.postMessage({...data,id});
    });
  }
  function legend(id, [min,max], unit) {
    const [low,,high,label] = $(id).children;
    low.textContent = min.toPrecision(5);
    high.textContent = max.toPrecision(5);
    label.textContent = unit;
  }
  const sectionCanvas = $('section-canvas');
  function repaintSection() {
    if (view !== 'section') return;
    const domain = $('section-domain').value;
    const meta = sectionFields[domain];
    const limits = ranges?.[meta.range][0];
    if (limits) legend('section-legend',limits,meta.unit);
    if (sectionPlane) sectionViewer.showCut(domain,sectionPlane,sectionDrawn?.cap,limits);
    drawSection(sectionCanvas,sectionDrawn,limits);
  }
  function defaultSectionAxis() {
    const bounds = sectionFrames?.[$('section-domain').value].bounds;
    if (bounds && !sectionAxisChosen) {
      const lengths = bounds.map(([min,max])=>max-min);
      $('section-axis').value = axes[lengths.indexOf(Math.max(...lengths))];
    }
  }
  function syncSectionLocation() {
    const domain = $('section-domain').value, axis = $('section-axis').value, percent = read('section-location');
    const meta = sectionFields[domain];
    const coordinate = sectionPlane?.nativeCoordinate ?? null;
    $('section-position').textContent = percent+'%'+(coordinate === null ? '' :
      ' · '+axis.toUpperCase()+' = '+Number(coordinate.toPrecision(7))+' '+meta.coordinateUnit);
    $('section-coordinate-system').textContent = (domain === 'fluid' ? '流体' : '结构')+'原始坐标 · '+meta.coordinateUnit;
    $('section-source').textContent = meta.source+(preset ? ' 色标与管网总览一致。' : ' 色标由左侧工况范围固定。');
    $('section-coordinates').textContent = sectionDrawn?.values.length
      ? sectionDrawn.axes[0].toUpperCase()+' →　'+sectionDrawn.axes[1].toUpperCase()+' ↑' : '';
    $('section-legend').lastElementChild.textContent = meta.unit;
  }
  function queueSection() {
    clearTimeout(sectionTimer);
    const version = ++sectionVersion;
    const domain = $('section-domain').value, axis = $('section-axis').value, fraction = read('section-location')/100;
    const frame = sectionFrames?.[domain];
    sectionPlane = frame && cutPlane(frame,axis,fraction);
    sectionDrawn = undefined;
    syncSectionLocation();
    repaintSection();
    if (view !== 'section' || !result) return;
    $('section-stat').textContent = '正在提取体网格切面…';
    sectionTimer = setTimeout(async () => {
      const sourceResult = result;
      try {
        const {section} = await send({kind:'section',domain,axis,fraction,solutionId:sourceResult.solutionId,geometryKey:sectionData?.key});
        if (version !== sectionVersion || sourceResult !== result) return;
        section.xy ??= sectionData?.xy;
        section.cap = liftSection(section,frame);
        sectionDrawn = sectionData = section;
        const unit = sectionFields[domain].unit;
        const values = section.limits?.map(value=>Number(value.toPrecision(7)));
        $('section-stat').textContent = values ? '切面数值 '+values[0]+' 至 '+values[1]+' '+unit : '此位置没有可显示的截面，请移动切面。';
        syncSectionLocation();
        repaintSection();
      } catch (error) {
        if (version === sectionVersion && sourceResult === result) $('section-stat').textContent = error.message;
      }
    }, 80);
  }
  function showView(next) {
    view = views.some(button=>button.dataset.romView === next) ? next : 'overview';
    for (const button of views) button.setAttribute('aria-pressed',String(button.dataset.romView === view));
    $('surface-panels').hidden = $('surface-help').hidden = view === 'section';
    $('section-panel').hidden = view !== 'section';
    $('interior-panel').hidden = view === 'exterior';
    $('exterior-panel').hidden = view === 'interior';
    $('surface-panels').classList.toggle('single',view !== 'overview');
    queueSection();
  }
  for (const button of views) button.addEventListener('click',() => {
    showView(button.dataset.romView);
    if (view === 'overview') url.searchParams.delete('view');
    else url.searchParams.set('view',view);
    history.replaceState(null,'',url);
  });
  $('section-domain').addEventListener('change',() => {
    defaultSectionAxis();
    queueSection();
  });
  $('section-axis').addEventListener('change',() => {sectionAxisChosen = true;queueSection();});
  $('section-location').addEventListener('input',queueSection);
  $('reset-section').addEventListener('click',() => sectionViewer.reset(axes.indexOf($('section-axis').value)));
  new ResizeObserver(repaintSection).observe(sectionCanvas);
  showView(url.searchParams.get('view'));
  function updateSolid(reloadField = false) {
    const name = $('field').value, meta = fields[name], component = Number($('component').value) || 0;
    $('solid-location').textContent = meta.location;
    if (!result || !ranges) return;
    const outer = name === 'displacement' || name === 'vonMisesSurface';
    const target = outer ? 'outer' : 'ip';
    const field = result[name];
    const values = meta.tensor ? Float32Array.from({length:field.length/6}, (_, i) => field[6*i+component])
      : outer ? field : Float32Array.from(field);
    const defaultRange = ranges[name === 'vonMisesSurface' ? 'vonMises' : name][component];
    const limits = solidScale.limits(result.autoLimits[name] ?? values,defaultRange);
    if (reloadField) solid.field(target,values,name === 'displacement' ? result.shift : undefined);
    const value = name === 'displacement' ? read('exaggeration') : 0;
    solid.show(target,limits,Number.isFinite(value) ? Math.max(0,Math.min(10000,value)) : 0);
    legend('solid-legend',limits,meta.unit);
  }
  function updateFluid() {
    if (!result || !ranges) return;
    const limits = fluidScale.limits(result.autoLimits.fluid,ranges.fluid[0]);
    fluid.show('outer',limits);
    legend('fluid-legend',limits,'Pa');
  }
  function scaleControls(panel, key, defaults, redraw) {
    const mode = $(panel+'-scale-mode'), low = $(panel+'-scale-min'), high = $(panel+'-scale-max');
    const apply = $(panel+'-scale-apply'), error = $(panel+'-scale-error'), saved = new Map();
    const storageKey = 'browser-rom.scale.'+(preset ? pipeId+'.' : '')+panel;
    try {
      for (const [name,entry] of Object.entries(JSON.parse(localStorage.getItem(storageKey) ?? '{}'))) {
        if (['box','manual','auto'].includes(entry?.mode) && Array.isArray(entry.manual) &&
            entry.manual.length === 2 && entry.manual.every(Number.isFinite) && validScale(entry.manual)) {
          saved.set(name,entry);
        }
      }
    } catch {}
    const state = () => saved.get(key()) ?? {mode:'box',manual:defaults()};
    function save(entry) {
      saved.set(key(),entry);
      try { localStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(saved))); } catch {}
      sync();
      redraw();
    }
    function sync() {
      const entry = state();
      mode.value = entry.mode;
      low.value = entry.manual[0];
      high.value = entry.manual[1];
      low.parentElement.hidden = high.parentElement.hidden = apply.hidden = entry.mode !== 'manual';
      error.textContent = '';
    }
    mode.addEventListener('change',() => save({...state(),mode:mode.value}));
    $(panel+'-scale-reset').addEventListener('click',() => save({mode:'manual',manual:defaults()}));
    $(panel+'-scale').addEventListener('submit',event => {
      event.preventDefault();
      if (state().mode !== 'manual') return;
      const min = low.valueAsNumber, max = high.valueAsNumber;
      if (!validScale([min,max])) {
        error.textContent = '色标上限须大于下限，且数值与间距必须在绘图精度内。';
        return;
      }
      save({mode:'manual',manual:[min,max]});
    });
    return {
      sync,
      mode:() => state().mode,
      limits(values,fixed) {
        const entry = state();
        return entry.mode === 'manual' ? entry.manual : entry.mode === 'auto' ? fieldBounds(values) : fixed;
      },
    };
  }
  const fluidScale = scaleControls('fluid',() => 'fluid',() => [-15,550],updateFluid);
  const activeSolid = () => $('field').value + ':' + ($('component').value || '0');
  const solidScale = scaleControls('solid',activeSolid,() => {
    const name = $('field').value;
    if (name === 'displacement') return [0,.011];
    if (name === 'vonMises' || name === 'vonMisesSurface') return [0,32];
    return ranges?.[name]?.[Number($('component').value) || 0] ?? (name === 'stress' ? [-40,40] : [-.001,.001]);
  },() => updateSolid());
  function selectField() {
    const {tensor} = fields[$('field').value];
    $('component-label').hidden = !tensor;
    $('exaggeration-label').hidden = Boolean(tensor) || $('field').value !== 'displacement';
    $('component').replaceChildren(...(tensor ? ['11','22','33','12','13','23'].map((part,i) => new Option(tensor+part,i)) : []));
    solidScale.sync();
    updateSolid(true);
  }
  async function lockRange(useDefaults = false) {
    const form = $('range');
    if (!useDefaults && !form.checkValidity()) {
      form.closest('details').open = true;
      form.reportValidity();
      throw new Error('请填写有效的色标工况范围。');
    }
    const baseline = preset?.reference_pressure_mpa ?? 10;
    const range = useDefaults ? [1,5,baseline,baseline] : ['umin','umax','pmin','pmax'].map(read);
    status('正在计算固定色标…');
    const {ranges: next} = await send({kind:'range',range});
    ranges = next;
    box = range;
    $('range-label').textContent = range[0] + '–' + range[1] + ' m/s · ' + range[2] + '–' + range[3] + ' MPa';
    updateFluid();
    updateSolid(true);
    repaintSection();
  }
  function inRange() {
    if (!result || !box) return true;
    return result.velocity >= box[0] && result.velocity <= box[1] && result.pressure >= box[2] && result.pressure <= box[3];
  }
  async function perform(operation) {
    if (pending) return;
    pending = true;
    $('run').disabled = $('apply').disabled = true;
    try { await operation(); }
    catch (error) { status(error.message,true); }
    finally { pending = false; $('run').disabled = $('apply').disabled = false; }
  }
  async function request(path,options={},deadline=Date.now()+30000) {
    const response=await fetch(path,{...options,signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))});
    const data=await response.json();
    if (!response.ok) {
      const error=new Error(data.error?.message ?? '无法访问本机 ROM 接口。');
      error.code=data.error?.code;
      throw error;
    }
    return data;
  }
  async function submit(parameters) {
    const deadline=Date.now()+30000;
    let job=await request('/api/v1/runs',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(parameters)},deadline);
    while (job.state==='queued' || job.state==='running') {
      if (Date.now()>=deadline) throw new Error('等待本机 ROM 超时，工况 ID '+job.id);
      await new Promise(resolve => setTimeout(resolve,120));
      job=await request(job.status_url,{},deadline);
    }
    if (job.state!=='succeeded') throw new Error(job.error?.message ?? '工况未完成。');
    return job;
  }
  function display(output) {
    result = output;
    fluid.field('outer',result.fluidValues);
    updateFluid();
    updateSolid(true);
    queueSection();
    $('peak-u').textContent = result.maxDisplacement.toPrecision(8);
    $('peak-vm').textContent = result.maxVonMises.toPrecision(8);
    $('computed').textContent = Number(result.velocity.toFixed(6)) + ' m/s · ' + result.pressure + ' MPa';
    $('publish').disabled = sharing;
    $('publish-status').replaceChildren();
  }
  async function displayNetwork(job,entries) {
    if (job.pipe_id!==pipeId) throw new Error('工况与当前管段不匹配。');
    const {output}=await send({kind:'networkResult',url:job.fields_url});
    const summaries=entries.filter(entry=>entry.latest).map(entry=>entry.latest.metrics);
    if (!summaries.length) summaries.push(job.metrics);
    ranges=Object.fromEntries(Object.entries(output.displayRanges)
      .map(([key,pairs])=>[key,pairs.map(fieldBounds)]));
    ranges.fluid=[fieldBounds(summaries.flatMap(metrics=>[metrics.min_relative_pressure_pa,metrics.max_relative_pressure_pa]))];
    ranges.vonMises=[fieldBounds([0,...summaries.map(metrics=>metrics.max_von_mises_mpa)])];
    currentJob=job;
    display(output);
    status('已载入工况 '+job.id.slice(0,8));
  }
  async function loadNetwork() {
    status('正在检查已有工况…');
    const {pipes}=await request('/api/v1/network/cases');
    const entry=pipes.find(pipe=>pipe.id===pipeId);
    if (!entry) throw new Error('管段不存在。');
    $('pipe-title').textContent = pipeId+' · '+entry.name;
    $('diameter').value = Number(entry.inner_diameter_mm.toFixed(3));
    const pinned=url.searchParams.get('run');
    let job=entry.latest;
    let unavailable=false;
    if (pinned && pinned!==job?.id) {
      if (!/^[a-f0-9-]{36}$/.test(pinned)) throw new Error('工况编号无效。');
      try {
        const requested=await request('/api/v1/runs/'+pinned);
        if (requested.pipe_id!==pipeId || requested.state!=='succeeded') throw new Error('工况与当前管段不匹配或尚未完成。');
        job=requested;
      } catch (error) {
        if (error.code!=='UNKNOWN_RUN') throw error;
        unavailable=true;
      }
    }
    const parameters=job?.parameters ?? entry.parameters;
    $('velocity').value=parameters.velocity_m_s;
    $('pressure').value=parameters.reference_pressure_mpa;
    refreshConversion();
    if (job) await displayNetwork(job,pipes);
    if (unavailable) {
      if (job) url.searchParams.set('run',job.id);
      else url.searchParams.delete('run');
      history.replaceState(history.state,'',url);
      status(job ? '原工况已过期 · 已载入该管段最近一次成功结果' : '原工况已过期 · 请重新计算');
    }
    else if (!job) status('待计算 · 确认参数后点「计算工况」');
  }
  $('case').addEventListener('submit', event => {
    event.preventDefault();
    const velocity = snapVelocity(currentEntry().velocity), pressure = read('pressure');
    perform(async () => {
      if (preset) {
        status('正在计算 '+pipeId+' 的流固响应…');
        const job=await submit({pipe_id:pipeId,velocity_m_s:velocity,reference_pressure_mpa:pressure});
        const {pipes}=await request('/api/v1/network/cases');
        await displayNetwork(job,pipes);
        url.searchParams.set('run',job.id);
        history.replaceState(history.state,'',url);
        return;
      }
      if (!ranges) await lockRange(fluidScale.mode() !== 'box' && solidScale.mode() !== 'box');
      status('正在浏览器中计算流固响应…');
      const {output} = await send({kind:'solve',velocity,pressure});
      display(output);
      status(inRange() ? '计算完成' : '计算完成 · 工况超出所选色标工况范围');
    });
  });
  $('range').addEventListener('submit', event => {
    event.preventDefault();
    perform(async () => { await lockRange(); status(inRange() ? '已应用固定色标范围' : '已应用色标范围 · 当前结果超出所选工况范围'); });
  });
  $('publish').addEventListener('click',async () => {
    if (!result || sharing) return;
    const published = result, button = $('publish'), text = $('publish-status');
    sharing = true;
    button.disabled = true;
    text.textContent = '向本机 ROM 服务提交同一工况…';
    try {
      const job = currentJob ?? await submit({velocity_m_s:published.velocity,reference_pressure_mpa:published.pressure});
      if (result!==published) return;
      const link=document.createElement('a');
      link.href=job.manifest_url;
      link.textContent='结果清单';
      text.replaceChildren('工况 ID '+job.id+' · ',link);
    } catch (error) {
      if (result===published) text.textContent='共享失败 · '+error.message;
    } finally {sharing=false;button.disabled=!result;}
  });
  $('field').addEventListener('change',selectField);
  $('component').addEventListener('change',() => {solidScale.sync();updateSolid(true);});
  $('exaggeration').addEventListener('input',() => updateSolid());
  $('reset-fluid').addEventListener('click',() => fluid.reset());
  $('reset-solid').addEventListener('click',() => solid.reset());
  fluidScale.sync();
  selectField();
  if (preset) void perform(loadNetwork);
}

if (typeof document !== 'undefined') {
  try { start(); }
  catch (error) { status(error.message,true); }
}
