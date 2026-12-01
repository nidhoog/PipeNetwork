// Fixed synthetic load cases for visual demonstration; no transient solver.
export const FIELD_INFO = Object.freeze({
  stress: { name: '等效应力', unit: 'MPa', min: 0, max: 240, precision: 1 },
  strain: { name: '等效应变', unit: 'με', min: 0, max: 1200, precision: 0 },
  velocity: { name: '流速', unit: 'm/s', min: 0, max: 6, precision: 2 },
  pressure: { name: '压强（表压）', unit: 'kPa', min: 0, max: 400, precision: 1 },
  force: { name: '截面压力', unit: 'kN', min: 0, max: 180, precision: 2 },
});

// Radius and length are in metres. Lengths describe the demo's rounded paths.
const profiles = [
  ['P-01', '主供水管', 0.34, 10.761764121200304, 2.4, 390, 215],
  ['P-02', '输送主管', 0.34, 9.536254751425115, 2.4, 350, 210],
  ['P-03', '分配支路', 0.26, 11.559168655953407, 1.8, 310, 205],
  ['P-04', '低位回流管', 0.28, 24.93513877913283, 2.6, 280, 215],
  ['P-05', '高位旁通管', 0.18, 11.994809069506205, 1.3, 300, 210],
  ['P-06', '压力立管', 0.22, 4.6, 0.8, 275, 190],
  ['P-07', '辅助循环管', 0.20, 12.291348449177008, 1.4, 240, 180],
].map(([id, name, radius, length, velocity, inletPressure, pressureDrop], index) => ({
  id, name, radius, length, velocity, inletPressure, pressureDrop, index,
}));

function profileFor(pipeOrId) {
  const id = typeof pipeOrId === 'string' ? pipeOrId : pipeOrId?.id;
  const canonical = id?.replace(/^P(\d{2})$/, 'P-$1');
  const profile = profiles.find(pipe => pipe.id === canonical) || profiles[0];
  return typeof pipeOrId === 'object' && pipeOrId
    ? { ...profile, radius: pipeOrId.radius ?? profile.radius, length: pipeOrId.length ?? profile.length }
    : profile;
}

export function sampleSteady(pipeOrId, s = 0.5, radial = 0) {
  const pipe = profileFor(pipeOrId);
  const x = Math.max(0, Math.min(1, s));
  const r = Math.max(0, Math.min(1, Math.abs(radial)));
  const pressure = pipe.inletPressure - pipe.pressureDrop * x;
  const area = Math.PI * pipe.radius ** 2;
  const peak = 0.22 + pipe.index * 0.065;
  const hotspot = Math.exp(-(((x - peak) / 0.085) ** 2));
  const stress = 38 + pipe.index * 8 + 110 * hotspot + 48 * Math.sin(Math.PI * x) ** 2;
  return {
    pressure,
    // kPa × m² = kN: force on this section, not the pipe's net resultant force.
    force: pressure * area,
    velocity: 2 * pipe.velocity * (1 - r ** 2),
    stress,
    strain: stress * 5,
  };
}

export function steadyMetrics(pipeOrId) {
  const pipe = profileFor(pipeOrId);
  const sample = sampleSteady(pipeOrId);
  const area = Math.PI * pipe.radius ** 2;
  return {
    id: pipe.id, name: pipe.name, diameter: pipe.radius * 2000,
    length: pipe.length, area, flow: area * pipe.velocity * 3600,
    velocity: pipe.velocity, pressure: sample.pressure, force: sample.force,
    stress: sample.stress, strain: sample.strain,
    inletPressure: pipe.inletPressure,
    outletPressure: pipe.inletPressure - pipe.pressureDrop,
    pressureDrop: pipe.pressureDrop, status: '稳态演示工况',
  };
}
