import * as THREE from './vendor/three.module.js';

export const pipeInnerRatio = 0.82;

export const pipeLayout = [
  ['P-01', '主供水管', 0.34, '主供水', [[-8.4, 1.65, 1.4], [-8.4, 4.3, 1.4], [0, 4.3, 1.4]]],
  ['P-02', '输送主管', 0.34, '主供水', [[0, 4.3, 1.4], [7.8, 4.3, 1.4], [7.8, 2.3, 1.4]]],
  ['P-03', '分配支路', 0.26, '分配支路', [[0, 4.3, 1.4], [0, 4.3, -2.8], [5.8, 4.3, -2.8], [5.8, 2.3, -2.8]]],
  ['P-04', '低位回流管', 0.28, '回流水路', [[7.8, 2.3, 1.4], [7.8, 2.3, -2.8], [-6.8, 2.3, -2.8], [-6.8, 2.3, 1.4], [-6.8, 1.2, 1.4], [-8.4, 1.2, 1.4]]],
  ['P-05', '高位旁通管', 0.18, '旁通回路', [[-4.4, 4.3, 1.4], [-4.4, 6.4, 1.4], [3.7, 6.4, 1.4], [3.7, 4.3, 1.4]]],
  ['P-06', '压力立管', 0.22, '压力支路', [[3.4, 2.3, -2.8], [3.4, 6.9, -2.8]]],
  ['P-07', '辅助循环管', 0.20, '辅助回路', [[-5.5, 2.3, -2.8], [-5.5, 2.3, -4.7], [1.5, 2.3, -4.7], [1.5, 4.3, -4.7], [1.5, 4.3, -2.8]]],
];

function roundedPath(coordinates, bendRadius = 0.66) {
  const points = coordinates.map(p => new THREE.Vector3(...p));
  const path = new THREE.CurvePath();
  let previous = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const incoming = points[i].clone().sub(points[i - 1]);
    const outgoing = points[i + 1].clone().sub(points[i]);
    const radius = Math.min(bendRadius, incoming.length() * 0.35, outgoing.length() * 0.35);
    incoming.normalize();
    outgoing.normalize();
    const before = points[i].clone().addScaledVector(incoming, -radius);
    const after = points[i].clone().addScaledVector(outgoing, radius);
    path.add(new THREE.LineCurve3(previous, before));
    path.add(new THREE.QuadraticBezierCurve3(before, points[i], after));
    previous = after;
  }
  path.add(new THREE.LineCurve3(previous, points.at(-1)));
  path.arcLengthDivisions = 900;
  return path;
}

export function makePipeCurve(coordinates, radius) {
  return roundedPath(coordinates, radius * 2.25);
}
