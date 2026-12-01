import { FIELD_INFO as fields, sampleSteady, steadyMetrics } from './steady.js';

export const state = {
  scope: 'overview', mode: 'exterior', field: 'velocity', selected: 'P-01', sample: 0.5,
  labels: true, playing: true, time: 0, speed: 1, cutaway: true, autoRotate: false,
  romNetwork: false, romCases: null, romSurfaces: new Map(), romLimits: null, romUnavailable: new Set(),
  romOpening: 0.55, romPlaying: true, romSection: null, romSampleText: '',
};
const $ = selector => document.querySelector(selector);
const romViews = {
  interior: { name: '管内相对压力', unit: 'Pa' },
  exterior: { name: '管外 Von Mises', unit: 'MPa' },
  velocity: { name: '入口设定流速', unit: 'm/s' },
};
const romSampleFields = {
  interior: { mesh: 'fluid_mesh', field: 'fluid_pressure', scale: 1, name: '截面平均相对压力', chart: '沿程相对压力' },
  exterior: { mesh: 'solid_mesh', field: 'von_mises', scale: 1000, name: '截面峰值 Von Mises', chart: '沿程 Von Mises' },
};
const romFields = [
  ['#rom-velocity', 'parameters', 'velocity_m_s', 2],
  ['#rom-reference-pressure', 'parameters', 'reference_pressure_mpa', 2],
  ['#rom-pressure-min', 'metrics', 'min_relative_pressure_pa', 2],
  ['#rom-pressure-max', 'metrics', 'max_relative_pressure_pa', 2],
  ['#rom-von-mises', 'metrics', 'max_von_mises_mpa', 3],
  ['#rom-displacement', 'metrics', 'max_displacement_mm', 6],
];
let latestMetrics = null;
let pipesById = new Map();
let romBusy = false;
let romReading = false;
let calculatingPipe = null;
const caseDrafts = new Map();
const caseMessages = new Map();
let overviewMode = 'velocity';
let sampling = null;
let samplingFrame = 0;
const meshCache = new Map();
const sampleCaseCache = new Map();

function notify(key) {
  window.dispatchEvent(new CustomEvent('demo:change', { detail: { key, value: state[key] } }));
}

function syncControls() {
  const single = state.scope === 'pipe';
  const view = single ? state.mode : 'overview';
  state.field = single ? (state.mode === 'interior' ? 'pressure' : 'stress') : 'velocity';
  document.body.dataset.scope = state.scope;
  document.body.dataset.mode = state.mode;
  document.body.dataset.field = state.field;
  document.querySelectorAll('button[data-mode]').forEach(button => {
    const active = single && button.dataset.mode === state.mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('button[data-scope]').forEach(button => {
    const active = button.dataset.scope === state.scope;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-for-mode], [data-pipe-only], [data-overview-only], [data-flow-only], [data-view]').forEach(element => {
    element.hidden = (element.hasAttribute('data-pipe-only') && !single)
      || (element.hasAttribute('data-overview-only') && single)
      || (element.hasAttribute('data-for-mode') && (!single || element.dataset.forMode !== state.mode))
      || (element.hasAttribute('data-flow-only') && single)
      || (element.hasAttribute('data-view') && element.dataset.view !== view);
  });
  document.querySelectorAll('[data-toggle]').forEach(button => {
    button.setAttribute('aria-checked', String(state[button.dataset.toggle]));
    button.querySelector('.switch').classList.toggle('on', state[button.dataset.toggle]);
  });
  const field = fields[state.field];
  $('#legend-name').textContent = field.name;
  $('#legend-unit').textContent = field.unit;
  $('#legend-min').textContent = field.min;
  $('#legend-mid').textContent = (field.min + field.max) / 2;
  $('#legend-max').textContent = field.max;
  $('#view-title').textContent = single ? `${state.selected} · ${state.mode === 'interior' ? '单管内部' : '单管外部'}` : '管网模型 · 流速';
  $('#view-subtitle').textContent = single ? `${field.name} · 稳态结果 · 独立管段` : '稳态流速示意 · 选择单管查看应力或压强';
  if (!state.romNetwork) {
    $('#primary-name').textContent = field.name;
    $('#primary-unit').textContent = field.unit;
  }
  $('#play-button').textContent = state.playing ? 'Ⅱ' : '▶';
  $('#play-button').setAttribute('aria-label', state.playing ? '暂停流向示意' : '播放流向示意');
  $('#auto-rotate').setAttribute('aria-pressed', String(state.autoRotate));
  $('#scope-status').textContent = single ? `${field.name} · 稳态结果不随时间变化` : '整体模型 + 流速 · 数值固定，粒子示意流向';
  if (state.romNetwork) {
    const overviewField = state.mode === 'combined' ? '内外同看' : state.mode === 'velocity' ? '流速' : romViews[state.mode].name;
    $('#view-title').textContent = single ? `${state.selected} · ${state.mode === 'interior' ? '单管内部' : '单管外部'}` : `管网模型 · ${overviewField}`;
    $('#view-subtitle').textContent = single ? pipesById.get(state.selected).name : '';
    const url = new URL(location.href);
    if (single) url.searchParams.set('view', state.mode);
    else url.searchParams.delete('view');
    if (url.href !== location.href) history.replaceState(history.state, '', url);
    updateRomOverview();
  }
  if (latestMetrics) updateUI(latestMetrics);
}

function romHref(view) {
  const params = new URLSearchParams({ pipe: state.selected, view });
  const run = state.romCases?.get(state.selected)?.latest;
  if (run) params.set('run', run.id);
  return `/?${params}`;
}

function updateRomSummary() {
  const item = state.romCases?.get(state.selected);
  const result = item?.latest;
  const pipe = pipesById.get(state.selected);
  const diameter = Number.isFinite(item?.inner_diameter_mm) ? `内径 ${item.inner_diameter_mm.toFixed(1)} mm · ` : '';
  $('#selected-spec').textContent = `${diameter}长度 ${pipe.length.toFixed(1)} m`;
  for (const [selector, group, field, precision] of romFields) {
    const value = (result ?? item)?.[group]?.[field];
    $(selector).textContent = Number.isFinite(value) ? value.toFixed(precision) : '—';
  }
  for (const link of document.querySelectorAll('[data-rom-link]')) {
    link.href = romHref(link.dataset.romLink);
  }
  const status = $('#rom-selected-status');
  status.hidden = !item;
  status.textContent = result ? `工况 ${result.id.slice(0, 8)}` : '待计算';
  status.title = result?.id ?? '';
  const note = $('#rom-training-note');
  const diagnostic = result?.diagnostics;
  const outside = diagnostic?.below_training_pressure_count + diagnostic?.above_training_pressure_count;
  note.hidden = !(outside > 0);
  note.textContent = note.hidden ? '' : `${outside} / ${diagnostic.rom_load_count} 个结构载荷位置超出训练压力范围`;
  syncRomCaseForm();
}

function updateRomOverview() {
  const single = state.scope === 'pipe';
  const combined = state.mode === 'combined';
  const velocity = state.mode === 'velocity';
  const showSpeed = combined || velocity;
  const showFlow = velocity ? Boolean(state.romCases) : combined && state.romOpening > 0 && state.romSurfaces.size > 0;
  const metric = combined ? 'interior' : state.mode;
  const view = romViews[metric];
  const limits = velocity ? [1,5] : state.romLimits?.[metric];
  for (const button of document.querySelectorAll('[data-rom-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.romMode === state.mode));
  }
  const fieldName = combined ? '内外同看' : velocity ? '入口流速' : view.name;
  $('#rom-display-field').textContent = fieldName;
  $('#rom-display-unit').textContent = combined ? 'Pa / MPa' : view.unit;
  $('#rom-detail-field').textContent = fieldName;
  $('#rom-detail-unit').textContent = view.unit;
  $('.rom-flow-controls').hidden = !showFlow;
  $('#rom-flow-note').textContent = combined ? '箭头示意流向' : '粒子示意流向';
  $('#rom-wall-control').hidden = !combined;
  $('#rom-wall-opening').disabled = state.romSurfaces.size === 0;
  $('#rom-open-value').textContent = Math.round(state.romOpening*100)+'%';
  $('#rom-flow-play').textContent = state.romPlaying ? 'Ⅱ' : '▶';
  $('#rom-flow-play').setAttribute('aria-label', state.romPlaying ? '暂停流向示意' : '播放流向示意');
  const result = state.romCases?.get(state.selected)?.latest;
  const key = metric === 'interior' ? 'max_relative_pressure_pa' : 'max_von_mises_mpa';
  const overviewValue = showSpeed ? romInletVelocity(state.selected) : result?.metrics[key];
  $('#rom-overview-label').textContent = showSpeed ? '入口流速' : metric === 'interior' ? '最大相对压力' : '峰值 Von Mises';
  $('#rom-overview-unit').textContent = showSpeed ? 'm/s' : view.unit;
  $('#rom-overview-value').textContent = Number.isFinite(overviewValue) ? overviewValue.toFixed(showSpeed ? 2 : 3) : '—';
  $('#rom-overview-status').textContent = result ? `工况 ${result.id.slice(0, 8)}` : romPipeStatus(state.selected);
  const mainLegend = $('.legend');
  const hasSurface = single ? state.romSurfaces.has(state.selected) : state.romSurfaces.size > 0;
  mainLegend.hidden = velocity ? !state.romCases : !limits || !hasSurface || (combined && !showFlow);
  const format = value => Number(value.toPrecision(4)).toString();
  if (limits) {
    $('#legend-name').textContent = view.name;
    $('#legend-unit').textContent = view.unit;
    $('#legend-min').textContent = format(limits[0]);
    $('#legend-mid').textContent = format((limits[0] + limits[1]) / 2);
    $('#legend-max').textContent = format(limits[1]);
  }
  const companion = $('#rom-companion-legend');
  const stress = state.romLimits?.exterior;
  companion.hidden = !combined || !stress || state.romSurfaces.size === 0 || state.romOpening >= 1;
  companion.classList.toggle('rom-companion-alone',mainLegend.hidden);
  if (!companion.hidden) {
    const ticks = [stress[0],(stress[0]+stress[1])/2,stress[1]];
    companion.querySelectorAll('.legend-ticks span').forEach((tick,index)=>{ tick.textContent = format(ticks[index]); });
  }
  for (const row of document.querySelectorAll('.pipe-row')) {
    const id = row.dataset.pipeId;
    const label = row.querySelector('.rom-row-status');
    const speed = romInletVelocity(id), status = romPipeStatus(id);
    label.textContent = showSpeed && Number.isFinite(speed) ? speed.toFixed(2)+' m/s' : state.romCases ? status : '—';
    label.title = status;
  }
  updateRomSummary();
  updateRomSampling();
}

export function romInletVelocity(id) {
  const entry = state.romCases?.get(id);
  return (entry?.latest ?? entry)?.parameters.velocity_m_s;
}

export function romPipeStatus(id) {
  if (!state.romCases) return '等待工况数据';
  if (state.romSurfaces.has(id)) return '已计算';
  if (state.romUnavailable.has(id)) return '云图读取失败';
  return state.romCases.get(id)?.latest ? '等待云图数据' : '待计算';
}

function setRomStatus(message, kind = '') {
  const status = $('#rom-network-status');
  status.hidden = false;
  status.dataset.state = kind;
  status.textContent = message;
}

function syncRomButton() {
  const button = $('#rom-calculate-all');
  button.disabled = romBusy || romReading || Boolean(calculatingPipe) || !state.romCases;
  button.textContent = romBusy ? '正在计算…' : '计算全部管段';
  syncRomCaseForm();
}

function syncRomCaseForm() {
  const item = state.romCases?.get(state.selected);
  const parameters = item?.latest?.parameters ?? item?.parameters;
  const draft = caseDrafts.get(state.selected);
  const active = calculatingPipe === state.selected;
  const form = $('#rom-case-form');
  for (const key of ['velocity_m_s', 'reference_pressure_mpa']) {
    const input = form.elements.namedItem(key);
    const text = draft?.[key] ?? String(parameters?.[key] ?? '');
    if (input.value !== text) input.value = text;
    input.disabled = !item || active;
  }
  const button = $('#rom-calculate-pipe');
  button.disabled = !item || romBusy || romReading || Boolean(calculatingPipe);
  button.textContent = active ? '正在计算…' : '计算此管';
  const status = $('#rom-case-status');
  const entry = caseMessages.get(state.selected);
  const message = active ? `正在计算 ${state.selected}…`
    : calculatingPipe ? `正在计算 ${calculatingPipe}，完成后可计算此管。` : entry?.text ?? '';
  status.hidden = !message;
  status.textContent = message;
  status.dataset.state = !calculatingPipe && entry?.error ? 'error' : '';
}

async function fetchRom(path, options, readText = false) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/v1/')) throw new Error('Unexpected ROM API URL');
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000), ...options });
  if (readText && response.ok) return response.text();
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  return body;
}

async function prepareSample(run, mode) {
  const config = romSampleFields[mode];
  let cached = sampleCaseCache.get(run.pipe_id);
  if (cached?.runId !== run.id) {
    cached = { runId: run.id, detail: fetchRom(run.fields_url), modes: new Map() };
    sampleCaseCache.set(run.pipe_id, cached);
  }
  if (cached.modes.has(mode)) return cached.modes.get(mode);
  const prepared = (async () => {
    const detail = await cached.detail;
    const geometry = detail.geometry?.[config.mesh];
    const field = detail.fields?.[config.field];
    if (detail.id !== run.id || detail.pipe_id !== run.pipe_id || detail.model_id !== run.model_id
        || !geometry?.sha256 || geometry.unit !== (mode === 'interior' ? 'm' : 'mm')
        || field?.width !== 1 || !Array.isArray(field.ids) || !Array.isArray(field.values)
        || field.ids.length !== field.values.length || !field.ids.length) throw new Error('ROM sample data mismatch');
    if (!meshCache.has(geometry.sha256)) {
      const mesh = Promise.all([fetchRom(geometry.url, undefined, true), import('../mesh.mjs')])
        .then(([text, parser]) => parser.meshFromInp(text, { volume: true }));
      meshCache.set(geometry.sha256, mesh);
      mesh.catch(() => meshCache.delete(geometry.sha256));
    }
    const [mesh, { sliceOriented }] = await Promise.all([meshCache.get(geometry.sha256), import('../section.mjs')]);
    const valuesById = new Map();
    field.ids.forEach((id, index) => {
      const value = field.values[index];
      if (!Number.isInteger(id) || !Number.isFinite(value)) throw new Error('Invalid ROM sample value');
      valuesById.set(id, Math.max(value, valuesById.get(id) ?? -Infinity));
    });
    const pipe = pipesById.get(run.pipe_id);
    const evaluate = (station, includeSurface = false) => {
      const origin = pipe.curve.getPointAt(station).multiplyScalar(config.scale).toArray();
      const normal = pipe.curve.getTangentAt(station).toArray();
      const { xy, triangleIds, planeAxes: [u, v] } = sliceOriented(mesh, origin, normal, pipe.radius * config.scale * 1.3);
      const weighted = mode === 'interior';
      const surface = includeSurface && weighted ? {
        pipeId: run.pipe_id, runId: run.id, sample: station,
        positions: new Float32Array(triangleIds.length * 9),
        values: new Float32Array(triangleIds.length * 3),
      } : null;
      let area = 0, sum = 0, peak = -Infinity;
      for (let triangle = 0; triangle < triangleIds.length; triangle++) {
        const value = valuesById.get(triangleIds[triangle]);
        if (!Number.isFinite(value)) throw new Error('ROM mesh and field element IDs differ');
        const offset = triangle * 6;
        const [ax, ay, bx, by, cx, cy] = xy.subarray(offset, offset + 6);
        const doubleArea = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
        area += doubleArea;
        sum += doubleArea * value;
        peak = Math.max(peak, value);
        if (surface) {
          for (let vertex = 0; vertex < 3; vertex++) {
            const x = xy[offset + vertex * 2], y = xy[offset + vertex * 2 + 1];
            const index = triangle * 3 + vertex;
            for (let axis = 0; axis < 3; axis++) {
              surface.positions[index * 3 + axis] = origin[axis] + x * u[axis] + y * v[axis];
            }
            surface.values[index] = value;
          }
        }
      }
      return { value: area > 0 ? (weighted ? sum / area : peak) : null, surface: area > 0 ? surface : null };
    };
    const chart = Array.from({ length: 33 }, (_, i) => evaluate(i / 32).value);
    return { evaluate, chart };
  })();
  cached.modes.set(mode, prepared);
  prepared.catch(() => {
    if (sampleCaseCache.get(run.pipe_id) === cached) sampleCaseCache.delete(run.pipe_id);
  });
  return prepared;
}

function updateRomSampling() {
  if (state.scope !== 'pipe') {
    state.romSection = null;
    sampling = null;
    return;
  }
  const run = state.romCases?.get(state.selected)?.latest;
  const runId = run === null ? null : run?.id;
  if (sampling?.pipeId === state.selected && sampling.mode === state.mode && sampling.runId === runId) return;
  const current = { pipeId: state.selected, mode: state.mode, runId, data: null };
  sampling = current;
  const config = romSampleFields[state.mode];
  const unit = romViews[state.mode].unit;
  $('#primary-name').textContent = config.name;
  $('#primary-unit').textContent = unit;
  $('#result-chart-title').textContent = config.chart;
  $('#result-chart-units').textContent = unit;
  $('#result-chart').setAttribute('aria-label', `${config.chart}（${unit}），横轴从入口到出口`);
  const message = run ? '正在读取沿程数据…' : state.romCases ? '此管段待计算' : '正在读取工况…';
  showRomSample(null, message);
  if (!run) return;
  current.fail = error => {
    if (sampling !== current) return;
    console.error('ROM sample unavailable', current.pipeId, error);
    current.data = null;
    showRomSample(null, '沿程数据读取失败，请刷新重试。');
  };
  void prepareSample(run, state.mode).then(data => {
    if (sampling !== current) return;
    current.data = data;
    refreshRomSample();
  }).catch(current.fail);
}

function refreshRomSample() {
  if (!sampling?.data) return;
  const { evaluate, chart } = sampling.data;
  const { value, surface } = evaluate(state.sample, true);
  state.romSection = surface;
  showRomSample(value, value === null ? '此位置没有有效切面' : '', chart);
}

function showRomSample(value, message, chart = []) {
  const singleValue = Number.isFinite(value);
  const unit = romViews[state.mode].unit;
  const pipe = pipesById.get(state.selected);
  const format = number => Number(number.toPrecision(5)).toString();
  $('#primary-value').textContent = singleValue ? format(value) : '—';
  $('#rom-sampling-status').textContent = message || `距入口 ${(state.sample * pipe.length).toFixed(2)} m · ${Math.round(state.sample * 100)}%`;
  state.romSampleText = singleValue ? `${format(value)} ${unit}` : message;
  if (!chart.length) state.romSection = null;
  const valid = chart.filter(Number.isFinite).concat(singleValue ? [value] : []);
  const min = Math.min(...valid), max = Math.max(...valid);
  const pressure = state.mode === 'interior';
  const inlet = chart[0], outlet = chart.at(-1);
  const peak = state.romCases?.get(state.selected)?.latest?.metrics.max_von_mises_mpa;
  const values = pressure ? [inlet, outlet, Number.isFinite(inlet) && Number.isFinite(outlet) ? inlet - outlet : null]
    : [peak, Math.min(...chart.filter(Number.isFinite)), value];
  const labels = pressure ? ['入口平均压力', '出口平均压力', '沿程压降'] : ['全管峰值', '曲线最低峰值', '取样应力'];
  ['first', 'second', 'third'].forEach((position, index) => {
    $(`#rom-profile-${position}-label`).textContent = labels[index];
    $(`#rom-profile-${position}`).textContent = Number.isFinite(values[index]) ? `${format(values[index])} ${unit}` : '—';
  });
  $('#rom-profile-length').textContent = `${pipe.length.toFixed(2)} m`;
  const padding = Math.max((max - min) * 0.13, Math.abs(max) * 0.002, 0.0001);
  const y = number => 68 - (number - min + padding) / (max - min + 2 * padding) * 60;
  const points = chart.map((number, index) => Number.isFinite(number) ? [index * 240 / (chart.length - 1), y(number)] : null);
  plot(points, singleValue ? [state.sample * 240, y(value)] : null);
  $('#result-chart-units').textContent = valid.length ? `${format(min)} 至 ${format(max)} ${unit}` : unit;
}

function readRomCases(body) {
  if (body.schema_version !== 1 || !Array.isArray(body.pipes)) throw new Error('Unexpected ROM case format');
  const cases = new Map(body.pipes.map(pipe => [pipe.id, pipe]));
  const valid = ([id]) => {
    const item = cases.get(id);
    if (!Number.isFinite(item?.parameters?.velocity_m_s) || !Number.isFinite(item?.parameters?.reference_pressure_mpa)) return false;
    const run = item.latest;
    if (run === null) return true;
    return run?.pipe_id === id && typeof run.id === 'string' && typeof run.view_url === 'string'
      && typeof run.fields_url === 'string' && typeof run.model_id === 'string'
      && romFields.every(([, group, field]) => Number.isFinite(run[group]?.[field]))
      && run.metrics.min_relative_pressure_pa <= run.metrics.max_relative_pressure_pa
      && run.metrics.max_von_mises_mpa >= 0;
  };
  if (body.pipes.length !== pipesById.size || cases.size !== pipesById.size || ![...pipesById].every(valid)) {
    throw new Error('Incomplete ROM network cases');
  }
  return cases;
}

function caseLimits(cases) {
  const metrics = [...cases.values()].flatMap(item => item.latest ? [item.latest.metrics] : []);
  if (!metrics.length) return null;
  const min = Math.min(...metrics.map(item => item.min_relative_pressure_pa));
  const max = Math.max(...metrics.map(item => item.max_relative_pressure_pa));
  return {
    interior: min === max ? [min - 1, max + 1] : [min, max],
    exterior: [0, Math.max(...metrics.map(item => item.max_von_mises_mpa)) || 1],
  };
}

async function readRomSurface(run) {
  const body = await fetchRom(run.view_url);
  if (body.id !== run.id || body.pipe_id !== run.pipe_id) throw new Error('ROM surface case mismatch');
  const surfaces = {};
  for (const domain of ['fluid', 'solid']) {
    const { positions, values } = body.surfaces?.[domain] ?? {};
    if (!Array.isArray(positions) || !Array.isArray(values) || positions.length !== values.length * 3
        || !values.length || values.length % 3 || !positions.every(Number.isFinite) || !values.every(Number.isFinite)) {
      throw new Error(`Invalid ${domain} ROM surface for ${run.pipe_id}`);
    }
    surfaces[domain] = { positions: Float32Array.from(positions), values: Float32Array.from(values) };
  }
  return { id: run.id, surfaces };
}

async function loadRomCases({ announce = true } = {}) {
  romReading = true;
  syncRomButton();
  if (announce) setRomStatus('正在读取管段工况…');
  try {
    const cases = readRomCases(await fetchRom('/api/v1/network/cases'));
    const surfaces = new Map();
    const pending = [];
    for (const [id, item] of cases) {
      if (!item.latest) continue;
      const cached = state.romSurfaces.get(id);
      if (cached?.id === item.latest.id) surfaces.set(id, cached);
      else pending.push(item.latest);
    }
    state.romCases = cases;
    state.romLimits = caseLimits(cases);
    state.romSurfaces = new Map(surfaces);
    state.romUnavailable = new Set();
    updateRomOverview();
    const failed = [];
    await Promise.all(pending.map(async run => {
      try {
        surfaces.set(run.pipe_id, await readRomSurface(run));
      } catch (error) {
        console.error('ROM surface unavailable', run.pipe_id, error);
        failed.push(run.pipe_id);
      }
    }));
    state.romSurfaces = surfaces;
    state.romUnavailable = new Set(failed);
    updateRomOverview();
    if (announce) showRomCompletion(failed);
    return failed;
  } catch (error) {
    if (!announce) throw error;
    console.error('ROM network cases unavailable', error);
    setRomStatus('工况读取失败，请刷新重试。', 'error');
  } finally {
    romReading = false;
    syncRomButton();
  }
}

function showRomCompletion(unavailable, failed = []) {
  const completed = [...state.romCases.values()].filter(item => item.latest).length;
  let message = `${completed} / ${pipesById.size} 段已有结果`;
  if (completed < pipesById.size || unavailable.length) message += ' · 灰色管段暂无云图';
  if (failed.length) message += ` · 计算失败：${failed.sort().join('、')}`;
  if (unavailable.length) message += ` · 云图读取失败：${unavailable.sort().join('、')}`;
  setRomStatus(message, failed.length || unavailable.length ? 'error' : '');
}

async function waitForRomRun(statusUrl) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const run = await fetchRom(statusUrl);
    if (run.state === 'succeeded' || run.state === 'failed') return run;
    if (run.state !== 'queued' && run.state !== 'running') throw new Error('Unexpected ROM run state');
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  throw new Error('Timed out waiting for ROM run');
}

async function submitRomPipe(id, { velocity_m_s, reference_pressure_mpa }) {
  const queued = await fetchRom('/api/v1/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pipe_id: id, velocity_m_s, reference_pressure_mpa }),
  });
  const run = await waitForRomRun(queued.status_url);
  if (run.id !== queued.id || run.pipe_id !== id) throw new Error('ROM result does not match the submitted pipe');
  return run;
}

async function calculateSelectedPipe(event) {
  event.preventDefault();
  const id = state.selected;
  if (romBusy || romReading || calculatingPipe || !state.romCases?.has(id)) return;
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const parameters = {
    velocity_m_s: form.elements.namedItem('velocity_m_s').valueAsNumber,
    reference_pressure_mpa: form.elements.namedItem('reference_pressure_mpa').valueAsNumber,
  };
  calculatingPipe = id;
  syncRomButton();
  let solved = false;
  let outcome;
  try {
    const run = await submitRomPipe(id, parameters);
    if (run.state === 'failed') {
      console.error('ROM calculation failed', id, run.error);
      const message = run.error?.code === 'PRESSURE_OUT_OF_RANGE' ? '结构载荷超出模型压力范围，请调整工作基准压力。'
        : '计算失败，请检查输入后重试。';
      outcome = { text: message, error: true };
      return;
    }
    solved = true;
    const cases = readRomCases(await fetchRom('/api/v1/network/cases'));
    const item = cases.get(id);
    if (!item.latest) throw new Error('Successful run is missing from the current cases');
    const surface = await readRomSurface(item.latest);
    state.romCases = new Map(state.romCases).set(id, item);
    state.romSurfaces = new Map(state.romSurfaces).set(id, surface);
    state.romUnavailable.delete(id);
    state.romLimits = caseLimits(state.romCases);
    caseDrafts.delete(id);
    updateRomOverview();
    outcome = { text: item.latest.id === run.id ? '计算完成，已更新显示。' : '计算完成。当前显示该管的最新工况。' };
    showRomCompletion([...state.romUnavailable]);
  } catch (error) {
    console.error('ROM pipe calculation interrupted', id, error);
    outcome = {
      text: solved ? '计算完成，结果暂未读到。请刷新查看。' : '暂时无法确认计算结果。请刷新查看。',
      error: true,
    };
  } finally {
    calculatingPipe = null;
    caseMessages.set(id, outcome);
    if (state.selected !== id) setRomStatus(`${id} · ${outcome.text}`, outcome.error ? 'error' : '');
    syncRomButton();
  }
}

async function calculateAllPipes() {
  if (romBusy || romReading || calculatingPipe || !state.romCases) return;
  romBusy = true;
  syncRomButton();
  const ids = [...pipesById.keys()];
  const failed = [];
  let unavailable = [];
  let activePipe;
  try {
    for (const [index, id] of ids.entries()) {
      activePipe = id;
      setRomStatus(`正在计算 ${id} · ${index + 1} / ${ids.length}`);
      const item = state.romCases.get(id);
      const parameters = item.latest?.parameters ?? item.parameters;
      const run = await submitRomPipe(id, parameters);
      if (run.state === 'failed') {
        console.error('ROM calculation failed', id, run.error);
        failed.push(id);
      }
      unavailable = await loadRomCases({ announce: false });
    }
    showRomCompletion(unavailable, failed);
  } catch (error) {
    console.error('ROM calculation interrupted', activePipe, error);
    try { await loadRomCases({ announce: false }); } catch (readError) {
      console.error('ROM network cases unavailable', readError);
    }
    setRomStatus(`批量计算在 ${activePipe} 中断。请刷新查看结果后重试。`, 'error');
  } finally {
    romBusy = false;
    syncRomButton();
  }
}

export function enterPipe(mode = 'interior') {
  state.scope = 'pipe';
  state.mode = mode;
  state.field = mode === 'interior' ? 'pressure' : 'stress';
  syncControls();
  notify('scope');
}

export function selectPipe(id) {
  if (!pipesById.has(id)) return;
  state.selected = id;
  document.querySelectorAll('.pipe-row').forEach(button => {
    button.classList.toggle('active', button.dataset.pipeId === id);
    button.setAttribute('aria-pressed', String(button.dataset.pipeId === id));
  });
  $('#selected-id').textContent = id;
  const pipe = pipesById.get(id);
  $('#selected-name').textContent = pipe.name;
  $('#mobile-pipe').value = id;
  if (state.romNetwork) {
    const url = new URL(location.href);
    if (url.searchParams.get('pipe') !== id) {
      url.searchParams.set('pipe',id);
      history.replaceState(history.state,'',url);
    }
  } else {
    latestMetrics = steadyMetrics(pipe);
    updateUI(latestMetrics);
  }
  syncControls();
  notify('selected');
}

export function initUI(pipes) {
  pipesById = new Map(pipes.map(pipe => [pipe.id, pipe]));
  if (state.romNetwork) {
    const params = new URLSearchParams(location.search);
    const requested = params.get('pipe');
    if (pipesById.has(requested)) state.selected = requested;
    const requestedView = params.get('view');
    if (requestedView === 'interior' || requestedView === 'exterior') {
      state.scope = 'pipe';
      state.mode = requestedView;
    } else state.mode = overviewMode;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    state.romPlaying = !reducedMotion.matches;
    reducedMotion.addEventListener('change',event=>{
      if (event.matches) {
        state.romPlaying = false;
        updateRomOverview();
      }
    });
    document.body.dataset.networkSource = 'rom';
    document.title = 'Pipe / Lab · 管网三维';
    $('#inspect-open').textContent = '工况与结果';
    const caseForm = $('#rom-case-form');
    caseForm.addEventListener('input', () => {
      caseDrafts.set(state.selected, Object.fromEntries(new FormData(caseForm)));
      caseMessages.delete(state.selected);
      syncRomCaseForm();
    });
    caseForm.addEventListener('submit', event => void calculateSelectedPipe(event));
    $('.rom-flow-controls').append($('#speed').closest('.speed-label'));
    $('.scene-heading').append($('.mobile-toolbar'));
    const sampleControls = $('.sample-controls');
    const fieldControls = $('.rom-field-controls');
    const smallScreen = matchMedia('(max-width: 640px)');
    const placeSampleControls = () => {
      if (smallScreen.matches) $('.scene-heading').append(fieldControls, sampleControls);
      else {
        $('.settings').prepend(fieldControls);
        $('.settings').append(sampleControls);
      }
    };
    smallScreen.addEventListener('change', placeSampleControls);
    placeSampleControls();
    $('.legend').hidden = true;
    const summary = $('.rom-summary');
    summary.before($('.primary-metric'), $('.rom-profile'), $('.chart-section'));
    $('#rom-inspect-pipe').addEventListener('click', () => {
      enterPipe(overviewMode === 'exterior' ? 'exterior' : 'interior');
      if ($('#pipe-inspector').classList.contains('mobile-open')) setInspectorOpen(false);
      else $('.mode-tabs .active').focus();
    });
    $('#rom-calculate-all').addEventListener('click', () => void calculateAllPipes());
    for (const button of document.querySelectorAll('[data-rom-mode]')) {
      button.addEventListener('click', () => {
        state.mode = overviewMode = button.dataset.romMode;
        syncControls();
        notify('mode');
        $('.rom-field-picker').open = false;
        $('.rom-field-picker summary').focus();
      });
    }
    $('#rom-wall-opening').addEventListener('input',event=>{
      const atEnd = value => value === 0 || value === 1;
      const previous = state.romOpening;
      state.romOpening = event.target.valueAsNumber/100;
      if (atEnd(previous) || atEnd(state.romOpening)) updateRomOverview();
      else $('#rom-open-value').textContent = event.target.value+'%';
    });
    $('#rom-flow-play').addEventListener('click',()=>{
      state.romPlaying = !state.romPlaying;
      updateRomOverview();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && !romBusy && !romReading && !calculatingPipe) void loadRomCases();
    });
  }
  $('#pipe-count').textContent = `${pipes.length} 段`;
  for (const pipe of pipes) {
    const button = document.createElement('button');
    button.className = 'pipe-row';
    button.dataset.pipeId = pipe.id;
    const code = document.createElement('span');
    code.className = 'pipe-id';
    code.textContent = pipe.id;
    const text = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'pipe-name';
    name.textContent = pipe.name;
    const sub = document.createElement('small');
    if (state.romNetwork) sub.className = 'rom-row-status';
    else sub.textContent = `DN ${Math.round(pipe.radius * 2000)} / ${pipe.length.toFixed(1)} m`;
    text.append(name, sub);
    button.append(code, text);
    button.addEventListener('click', () => selectPipe(pipe.id));
    $('#pipe-list').append(button);
    const option = document.createElement('option');
    option.value = pipe.id;
    option.textContent = `${pipe.id} ${pipe.name}`;
    $('#mobile-pipe').append(option);
  }
  document.querySelectorAll('button[data-mode]').forEach(button => button.addEventListener('click', () => {
    enterPipe(button.dataset.mode);
  }));
  document.querySelectorAll('button[data-scope]').forEach(button => button.addEventListener('click', () => {
    state.scope = button.dataset.scope;
    if (state.romNetwork) state.mode = overviewMode;
    syncControls();
    notify('scope');
  }));
  document.querySelectorAll('[data-toggle]').forEach(button => button.addEventListener('click', () => {
    state[button.dataset.toggle] = !state[button.dataset.toggle];
    syncControls();
    notify(button.dataset.toggle);
  }));
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('demo:action', { detail: { action: button.dataset.action, value: button.dataset.value } }));
  }));
  $('#sample-location').addEventListener('input', event => {
    state.sample = Number(event.target.value) / 100;
    $('#sample-value').textContent = `${Math.round(state.sample * 100)}%`;
    if (latestMetrics) updateUI(latestMetrics);
    if (state.romNetwork && !samplingFrame) {
      samplingFrame = requestAnimationFrame(() => {
        samplingFrame = 0;
        try {
          refreshRomSample();
        } catch (error) {
          sampling?.fail?.(error);
        }
      });
    }
    notify('sample');
  });
  $('#inspect-pipe').addEventListener('click', () => enterPipe('interior'));
  $('#mobile-pipe').addEventListener('change', event => selectPipe(event.target.value));
  const inspector = $('#pipe-inspector');
  const openInspector = $('#inspect-open');
  const closeInspector = $('#inspect-close');
  function setInspectorOpen(open) {
    inspector.classList.toggle('mobile-open',open);
    openInspector.setAttribute('aria-expanded',String(open));
    (open ? closeInspector : openInspector).focus();
  }
  openInspector.addEventListener('click', () => setInspectorOpen(true));
  closeInspector.addEventListener('click', () => setInspectorOpen(false));
  inspector.addEventListener('keydown',event => {
    if (event.key === 'Escape' && inspector.classList.contains('mobile-open')) setInspectorOpen(false);
  });
  $('#speed').addEventListener('change', event => { state.speed = Number(event.target.value); notify('speed'); });
  $('#play-button').addEventListener('click', () => { state.playing = !state.playing; syncControls(); notify('playing'); });
  $('#auto-rotate').addEventListener('click', () => { state.autoRotate = !state.autoRotate; syncControls(); notify('autoRotate'); });
  selectPipe(state.selected);
  if (state.romNetwork) void loadRomCases();
}

function plot(points, marker) {
  const segments = [];
  let segment = [];
  for (const point of points) {
    if (point) segment.push(point);
    else if (segment.length) {
      segments.push(segment);
      segment = [];
    }
  }
  if (segment.length) segments.push(segment);
  const path = run => run.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  $('#result-line').setAttribute('d', segments.map(path).join(' '));
  const dot = $('#result-dot');
  dot.toggleAttribute('hidden', !marker);
  if (marker) {
    dot.setAttribute('cx', marker[0]);
    dot.setAttribute('cy', marker[1]);
  }
  $('#result-area').setAttribute('d', segments.map(run => `${path(run)} L${run.at(-1)[0]},76 L${run[0][0]},76 Z`).join(' '));
}

function updateSpatialCharts(pipe, metrics) {
  const values = Array.from({ length: 49 }, (_, i) => sampleSteady(pipe, i / 48)[state.field]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = Math.max(4, (max - min) * 0.2);
  const y = value => 67 - (value - min + padding) / (max - min + padding * 2) * 58;
  plot(values.map((value, i) => [i * 5, y(value)]), [state.sample * 240, y(sampleSteady(pipe, state.sample)[state.field])]);
  $('#result-chart-title').textContent = state.mode === 'interior' ? '沿程压强' : '沿程应力';
  $('#result-chart-units').textContent = `${fields[state.field].unit} / s/L`;
  $('#metric-stress-max').textContent = state.field === 'stress' ? max.toFixed(1) : '—';
  $('#metric-stress-min').textContent = state.field === 'stress' ? min.toFixed(1) : '—';
}

export function updateUI(metrics) {
  latestMetrics = metrics;
  const pipe = pipesById.get(metrics.id);
  if (!pipe) return;
  $('#overview-velocity').textContent = metrics.velocity.toFixed(2);
  $('#selected-spec').textContent = `DN ${Math.round(metrics.diameter)}  ·  ${metrics.length.toFixed(1)} m${state.scope === 'pipe' ? `  ·  s/L=${state.sample.toFixed(2)}` : ''}`;
  if (state.scope !== 'pipe') return;
  const point = sampleSteady(pipe, state.sample, 0);
  const field = fields[state.field];
  $('#primary-value').textContent = point[state.field].toFixed(field.precision);
  $('#metric-stress').textContent = point.stress.toFixed(1);
  $('#metric-pressure').textContent = point.pressure.toFixed(1);
  $('#metric-length').textContent = metrics.length.toFixed(1);
  $('#metric-pin').textContent = metrics.inletPressure.toFixed(1);
  $('#metric-pout').textContent = metrics.outletPressure.toFixed(1);
  $('#metric-dp').textContent = metrics.pressureDrop.toFixed(1);
  updateSpatialCharts(pipe, metrics);
}
