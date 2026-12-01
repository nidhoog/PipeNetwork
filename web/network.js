import * as THREE from './vendor/three.module.js';
import { FIELD_INFO, sampleSteady, steadyMetrics } from './steady.js';
import { makePipeCurve, pipeLayout } from './pipe-layout.js';

// The geometry is schematic. Standalone fields and tracer motion are synthetic.
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;

const heatStops = [
  [0, new THREE.Color('#1766a4')], [0.22, new THREE.Color('#12bcc9')],
  [0.43, new THREE.Color('#41dba4')], [0.64, new THREE.Color('#d7e65b')],
  [0.81, new THREE.Color('#ffac41')], [1, new THREE.Color('#ed493d')],
];

function heatColor(value, target) {
  const v = clamp(value, 0, 1);
  for (let i = 1; i < heatStops.length; i++) {
    if (v <= heatStops[i][0]) {
      const a = heatStops[i - 1];
      const b = heatStops[i];
      return target.copy(a[1]).lerp(b[1], (v - a[0]) / (b[0] - a[0]));
    }
  }
  return target.copy(heatStops.at(-1)[1]);
}

// Match the single-pipe viewer's palette, which interpolates in sRGB.
const romPalette = [[0.12, 0.30, 0.69], [0.16, 0.80, 0.71], [0.98, 0.50, 0.20]];

const stressPalette = [
  [111 / 255, 95 / 255, 206 / 255],
  [217 / 255, 102 / 255, 180 / 255],
  [1, 212 / 255, 121 / 255],
];

function colorRomSurface(surface, limits, target, palette) {
  const colors = surface.geometry.attributes.color;
  const { values } = surface.userData;
  const [min, max] = limits;
  for (let i = 0; i < values.length; i++) {
    const fraction = clamp((values[i] - min) / (max - min), 0, 1) * 2;
    const stop = fraction < 1 ? 0 : 1;
    const from = palette[stop];
    const to = palette[stop + 1];
    const mix = fraction - stop;
    target.setRGB(
      THREE.MathUtils.lerp(from[0], to[0], mix),
      THREE.MathUtils.lerp(from[1], to[1], mix),
      THREE.MathUtils.lerp(from[2], to[2], mix),
      THREE.SRGBColorSpace,
    );
    colors.setXYZ(i, target.r, target.g, target.b);
  }
  colors.needsUpdate = true;
}

function addRomCutAttributes(geometry, pipe) {
  const position = geometry.attributes.position;
  const centers = new Float32Array(position.count * 3);
  const tangents = new Float32Array(position.count * 3);
  const point = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const segment = new THREE.Vector3();
  const candidate = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const path = pipe.points.slice(0, -1).map((start, index) => {
    const delta = pipe.points[index + 1].clone().sub(start);
    return { start, delta, lengthSq: delta.lengthSq() };
  });
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    let nearest = Infinity;
    for (let j = 0; j < path.length; j++) {
      const { start, delta, lengthSq } = path[j];
      const fraction = clamp(offset.subVectors(point, start).dot(delta) / lengthSq, 0, 1);
      candidate.copy(start).addScaledVector(delta, fraction);
      const distance = candidate.distanceToSquared(point);
      if (distance >= nearest) continue;
      nearest = distance;
      segment.copy(candidate);
      direction.copy(pipe.frames.tangents[j]).lerp(pipe.frames.tangents[j + 1], fraction);
    }
    segment.toArray(centers, i * 3);
    direction.normalize().toArray(tangents, i * 3);
  }
  geometry.setAttribute('romCenter', new THREE.BufferAttribute(centers, 3));
  geometry.setAttribute('romTangent', new THREE.BufferAttribute(tangents, 3));
}

function makeRomCutMaterial(cutoff) {
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.romCutoff = cutoff;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 romCenter;
      attribute vec3 romTangent;
      varying vec3 vRomCenter;
      varying vec3 vRomRadial;
      varying vec3 vRomTangent;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vRomCenter = (modelMatrix * vec4(romCenter, 1.0)).xyz;
      vRomRadial = mat3(modelMatrix) * (position - romCenter);
      vRomTangent = mat3(modelMatrix) * romTangent;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      uniform float romCutoff;
      varying vec3 vRomCenter;
      varying vec3 vRomRadial;
      varying vec3 vRomTangent;`).replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      vec3 axis = normalize(vRomTangent);
      vec3 view = cameraPosition - vRomCenter;
      vec3 viewInSection = view - axis * dot(view, axis);
      if (dot(normalize(vRomRadial), viewInSection) > romCutoff * length(viewInSection)) discard;`);
  };
  return material;
}

function makeWall(pipe, cut) {
  const count = pipe.segments;
  const radial = cut ? 24 : 32;
  const arc = cut ? Math.PI * 1.5 : TAU;
  const start = cut ? Math.PI * 0.76 : 0;
  const positions = [];
  const parameters = [];
  const colors = { stress: [], strain: [] };
  const indices = [];
  const color = new THREE.Color();
  const radialVector = new THREE.Vector3();
  const point = new THREE.Vector3();
  const ring = (radial + 1) * 2;
  for (let s = 0; s <= count; s++) {
    const t = s / count;
    const center = pipe.points[s];
    const values = sampleSteady(pipe, t);
    for (let side = 0; side < 2; side++) {
      const radius = pipe.radius * (side ? 0.82 : 1);
      for (let j = 0; j <= radial; j++) {
        const angle = start + j / radial * arc;
        radialVector.copy(pipe.frames.normals[s]).multiplyScalar(Math.cos(angle));
        radialVector.addScaledVector(pipe.frames.binormals[s], Math.sin(angle));
        point.copy(center).addScaledVector(radialVector, radius);
        positions.push(point.x, point.y, point.z);
        parameters.push(t);
        for (const field of ['stress', 'strain']) {
          const info = FIELD_INFO[field];
          heatColor((values[field] - info.min) / (info.max - info.min), color);
          if (side) color.multiplyScalar(0.67);
          colors[field].push(color.r, color.g, color.b);
        }
      }
    }
  }
  for (let s = 0; s < count; s++) {
    for (let j = 0; j < radial; j++) {
      const a = s * ring + j;
      const b = a + ring;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      const c = a + radial + 1;
      const d = b + radial + 1;
      indices.push(c, d, c + 1, c + 1, d, d + 1);
    }
    if (cut) {
      for (const j of [0, radial]) {
        const a = s * ring + j;
        const b = a + radial + 1;
        const c = a + ring;
        const d = b + ring;
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  for (const s of [0, count]) {
    for (let j = 0; j < radial; j++) {
      const a = s * ring + j;
      const b = a + radial + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors.stress, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.userData = {
    original: new Float32Array(positions),
    parameters: new Float32Array(parameters),
    stress: new Float32Array(colors.stress),
    strain: new Float32Array(colors.strain),
  };
  return geometry;
}

export function createNetwork({ romNetwork = false } = {}) {
  const group = new THREE.Group();
  group.name = romNetwork ? 'Network process skid' : 'Synthetic process skid';
  const overview = new THREE.Group();
  overview.name = 'Overview fixtures';
  group.add(overview);
  const pickables = [];
  const pipes = pipeLayout.map(([id, name, radius, zone, points], index) => {
    const curve = makePipeCurve(points, radius);
    const length = curve.getLength();
    const segments = clamp(Math.ceil(length * 9), 60, 220);
    const samples = Array.from({ length: segments + 1 }, (_, i) => curve.getPointAt(i / segments));
    const frames = curve.computeFrenetFrames(segments, false);
    const bends = samples.map((_, i) => {
      const before = frames.tangents[Math.max(0, i - 3)];
      const after = frames.tangents[Math.min(segments, i + 3)];
      return clamp((1 - before.dot(after)) * 4.8, 0, 1);
    });
    return { id, name, radius, zone, curve, length, index, segments, points: samples, frames, bends };
  });
  const byId = new Map(pipes.map(pipe => [pipe.id, pipe]));
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a9aa4, roughness: 0.29, metalness: 0.84 });
  const brightMetal = new THREE.MeshStandardMaterial({ color: 0xc9d0d0, roughness: 0.25, metalness: 0.86 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x23384a, roughness: 0.43, metalness: 0.72 });
  const baseMetal = new THREE.MeshStandardMaterial({ color: 0x26394b, roughness: 0.52, metalness: 0.68 });
  const black = new THREE.MeshStandardMaterial({ color: 0x101d25, roughness: 0.67, metalness: 0.4 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf6bb4e, roughness: 0.32, metalness: 0.62 });
  const cyan = new THREE.MeshBasicMaterial({ color: 0x57ecdc, toneMapped: false });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
  const hexagon = new THREE.CylinderGeometry(1, 1, 1, 6);
  const boltTransforms = [];
  const dummy = new THREE.Object3D();

  function mesh(geometry, material, parent = overview) {
    const object = new THREE.Mesh(geometry, material);
    object.castShadow = true;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  }

  function box(position, scale, material, parent = overview) {
    const object = mesh(unitBox, material, parent);
    object.position.fromArray(position);
    object.scale.fromArray(scale);
    return object;
  }

  function cylinder(position, radius, length, material, axis = Y, parent = overview) {
    const object = mesh(unitCylinder, material, parent);
    object.position.copy(position.isVector3 ? position : new THREE.Vector3(...position));
    object.quaternion.setFromUnitVectors(Y, axis);
    object.scale.set(radius, length, radius);
    return object;
  }

  function rod(from, to, radius, material, parent = overview) {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    return cylinder(a.clone().add(b).multiplyScalar(0.5), radius, a.distanceTo(b), material, b.sub(a).normalize(), parent);
  }

  function bolt(position, axis, radius = 0.046, height = 0.055) {
    dummy.position.copy(position);
    dummy.quaternion.setFromUnitVectors(Y, axis);
    dummy.scale.set(radius, height, radius);
    dummy.updateMatrix();
    boltTransforms.push(dummy.matrix.clone());
  }

  const flangeCache = new Map();
  function flangeGeometry(radius) {
    if (flangeCache.has(radius)) return flangeCache.get(radius);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, radius * 1.58, 0, TAU, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, radius * 0.99, 0, TAU, true);
    shape.holes.push(hole);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      steps: 1, depth: 0.09, bevelEnabled: true, bevelSegments: 1,
      bevelSize: 0.014, bevelThickness: 0.014, curveSegments: 28,
    });
    geometry.translate(0, 0, -0.045);
    flangeCache.set(radius, geometry);
    return geometry;
  }

  function flangeAt(pipe, t, single = false, parent = overview, localBolts = false) {
    const center = pipe.curve.getPointAt(t);
    const tangent = pipe.curve.getTangentAt(t);
    const assembly = new THREE.Group();
    assembly.position.copy(center);
    assembly.quaternion.setFromUnitVectors(Z, tangent);
    parent.add(assembly);
    for (const offset of single ? [0] : [-0.075, 0.075]) {
      const plate = mesh(flangeGeometry(pipe.radius), metal, assembly);
      plate.position.z = offset;
    }
    const gasket = mesh(new THREE.TorusGeometry(pipe.radius * 1.25, 0.018, 5, 32), black, assembly);
    gasket.position.z = 0;
    for (let i = 0; i < 8; i++) {
      const angle = i / 8 * TAU + Math.PI / 8;
      for (const side of [-1, 1]) {
        const position = new THREE.Vector3(Math.cos(angle) * pipe.radius * 1.3, Math.sin(angle) * pipe.radius * 1.3, side * (single ? 0.08 : 0.15));
        if (localBolts) {
          cylinder(position, pipe.radius * 0.14, 0.065, brightMetal, Z, assembly);
        } else {
          assembly.localToWorld(position);
          bolt(position, tangent, pipe.radius * 0.14, 0.065);
        }
      }
    }
    return assembly;
  }

  // Heavy steel rails, crossmembers, leveling feet and a restrained luminous edge.
  for (const z of [-4.95, 2.65]) {
    box([-0.35, 0.38, z], [20.2, 0.36, 0.27], baseMetal);
    box([-0.35, 0.57, z], [20.3, 0.065, 0.41], metal);
    for (const x of [-9.6, -4.6, 4.0, 9.0]) {
      cylinder([x, 0.14, z], 0.20, 0.18, black);
      cylinder([x, 0.27, z], 0.09, 0.20, brightMetal);
      box([x, 0.11, z], [0.52, 0.05, 0.47], metal);
      for (const dx of [-0.17, 0.17]) bolt(new THREE.Vector3(x + dx, 0.16, z), Y);
    }
  }
  for (const x of [-9.6, -6.0, -2.0, 2.0, 5.8, 9.0]) {
    box([x, 0.40, -1.15], [0.19, 0.27, 7.8], baseMetal);
    box([x, 0.55, -1.15], [0.35, 0.05, 7.9], metal);
  }
  box([-0.4, 0.39, 2.80], [17.0, 0.025, 0.023], cyan);
  box([-0.4, 0.39, -5.10], [17.0, 0.025, 0.023], cyan);
  for (const x of [-8.9, 8.3]) {
    for (let i = 0; i < 5; i++) {
      const stripe = box([x + i * 0.13, 0.405, 2.80], [0.065, 0.27, 0.017], i % 2 ? black : yellow);
      stripe.rotation.z = -0.35;
    }
  }
  // Open walk grids hint at a manufactured skid without hiding the return loop.
  for (const x of [-7.1, -3.1, 1.0, 5.1]) {
    box([x, 0.58, 0.0], [2.75, 0.045, 1.35], darkMetal);
    for (let i = 0; i < 11; i++) box([x - 1.25 + i * 0.25, 0.609, 0.0], [0.035, 0.018, 1.20], metal);
  }

  function support(x, y, z, radius) {
    box([x, 0.64, z], [0.64, 0.09, 0.65], metal);
    const top = y - radius - 0.09;
    box([x, (top + 0.68) * 0.5, z], [0.12, top - 0.68, 0.14], baseMetal);
    box([x, top, z], [0.16, 0.09, radius * 2.9], metal);
    const clampRing = mesh(new THREE.TorusGeometry(radius + 0.025, 0.025, 6, 32), metal);
    clampRing.position.set(x, y, z);
    clampRing.rotation.y = Math.PI / 2;
    for (const dx of [-0.21, 0.21]) {
      for (const dz of [-0.21, 0.21]) bolt(new THREE.Vector3(x + dx, 0.72, z + dz), Y, 0.043);
    }
    rod([x, 0.75, z], [x + 0.42, 1.24, z], 0.034, metal);
  }
  for (const x of [-5.8, 1.0, 5.9]) support(x, 4.3, 1.4, 0.34);
  for (const x of [-4.0, 1.0, 6.8]) support(x, 2.3, -2.8, 0.28);
  for (const x of [-3.0, 0.4]) support(x, 2.3, -4.7, 0.20);
  support(3.6, 4.3, -2.8, 0.26);

  // Compact centrifugal pump and finned electric drive at the inlet.
  box([-8.8, 0.70, 1.4], [3.0, 0.16, 1.62], darkMetal);
  const X = new THREE.Vector3(1, 0, 0);
  cylinder([-8.45, 1.22, 1.4], 0.65, 0.48, metal, X);
  cylinder([-8.72, 1.22, 1.4], 0.54, 0.08, brightMetal, X);
  cylinder([-9.42, 1.20, 1.4], 0.43, 1.15, darkMetal, X);
  for (let i = 0; i < 9; i++) cylinder([-9.93 + i * 0.11, 1.20, 1.4], 0.49, 0.028, metal, X);
  cylinder([-10.05, 1.20, 1.4], 0.47, 0.10, baseMetal, X);
  box([-9.35, 1.76, 1.4], [0.54, 0.27, 0.48], baseMetal);
  box([-9.34, 1.91, 1.4], [0.60, 0.045, 0.52], metal);
  box([-9.36, 1.78, 1.67], [0.23, 0.10, 0.012], cyan);
  for (const x of [-9.7, -9.0, -8.4]) {
    box([x, 0.88, 1.4], [0.14, 0.29, 1.1], darkMetal);
    for (const dz of [-0.6, 0.6]) bolt(new THREE.Vector3(x, 0.81, 1.4 + dz), Y, 0.07, 0.08);
  }
  for (let i = 0; i < 8; i++) {
    const angle = i / 8 * TAU;
    bolt(new THREE.Vector3(-8.12, 1.22 + Math.cos(angle) * 0.53, 1.4 + Math.sin(angle) * 0.53), X, 0.056, 0.08);
  }

  function valve(pipe, t, wheelRadius = 0.39) {
    const position = pipe.curve.getPointAt(t);
    const tangent = pipe.curve.getTangentAt(t);
    const body = cylinder(position, pipe.radius * 1.17, 0.40, darkMetal, tangent);
    body.userData.pipeId = pipe.id;
    pickables.push(body);
    for (const offset of [-0.23, 0.23]) {
      const collar = mesh(new THREE.TorusGeometry(pipe.radius * 1.12, 0.034, 7, 32), metal);
      collar.position.copy(position).addScaledVector(tangent, offset);
      collar.quaternion.setFromUnitVectors(Z, tangent);
    }
    const wheelY = position.y + pipe.radius + 0.69;
    rod([position.x, position.y, position.z], [position.x, wheelY, position.z], 0.043, metal);
    box([position.x, position.y + pipe.radius + 0.19, position.z], [0.18, 0.25, 0.18], darkMetal);
    const wheel = mesh(new THREE.TorusGeometry(wheelRadius, 0.038, 7, 40), yellow);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(position.x, wheelY, position.z);
    for (const angle of [0, Math.PI / 2]) {
      const dx = Math.cos(angle) * wheelRadius;
      const dz = Math.sin(angle) * wheelRadius;
      rod([position.x - dx, wheelY, position.z - dz], [position.x + dx, wheelY, position.z + dz], 0.022, yellow);
    }
    cylinder([position.x, wheelY, position.z], 0.078, 0.075, metal);
  }
  valve(pipes[1], 0.43);
  valve(pipes[2], 0.58, 0.32);
  valve(pipes[4], 0.57, 0.28);
  valve(pipes[6], 0.40, 0.28);

  function gauge(position, size = 0.24) {
    const [x, y, z] = position;
    rod([x, y - 0.42, z], [x, y, z], 0.035, brightMetal);
    cylinder([x, y, z], size, 0.10, metal, Z);
    const face = mesh(new THREE.CircleGeometry(size * 0.88, 32), new THREE.MeshStandardMaterial({ color: 0xd9e6e1, roughness: 0.4, metalness: 0.1 }));
    face.position.set(x, y, z + 0.056);
    for (let i = 0; i < 11; i++) {
      const angle = Math.PI * 0.15 + i / 10 * Math.PI * 1.7;
      const tick = box([x + Math.sin(angle) * size * 0.69, y + Math.cos(angle) * size * 0.69, z + 0.065], [0.012, i % 5 ? 0.028 : 0.045, 0.006], darkMetal);
      tick.rotation.z = -angle;
    }
    const needle = box([x + 0.027, y + size * 0.22, z + 0.073], [0.013, size * 0.66, 0.008], yellow);
    needle.rotation.z = -0.56;
  }
  gauge([-6.35, 4.98, 1.4]);
  gauge([6.30, 4.98, 1.4]);
  gauge([3.4, 7.18, -2.8], 0.21);
  flangeAt(pipes[5], 0.96, true);
  cylinder([3.4, 6.99, -2.8], 0.25, 0.11, metal);

  const renderData = [];
  const pendingMaterial = romNetwork && new THREE.MeshBasicMaterial({ color: 0x65747e, side: THREE.DoubleSide, toneMapped: false });
  const surfaceMaterial = romNetwork && new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const openingCutoff = { value: 1 };
  const cutMaterial = romNetwork && makeRomCutMaterial(openingCutoff);
  const combinedFluidMaterial = romNetwork && new THREE.MeshBasicMaterial({
    vertexColors: true, toneMapped: false, transparent: true, opacity: 0.66, depthWrite: false,
  });
  const velocityShellMaterial = romNetwork && new THREE.MeshBasicMaterial({
    color: 0x88b4cd, toneMapped: false, transparent: true, opacity: 0.23, depthWrite: false,
  });
  const combinedArrowMaterial = romNetwork && new THREE.MeshBasicMaterial({
    color: 0xe2fbff, toneMapped: false, transparent: true, opacity: 0.94, depthWrite: false,
  });
  const arrowGeometry = romNetwork && new THREE.LatheGeometry([
    new THREE.Vector2(0, -0.5),
    new THREE.Vector2(0.17, -0.5),
    new THREE.Vector2(0.17, 0.06),
    new THREE.Vector2(0.46, 0.06),
    new THREE.Vector2(0, 0.5),
  ], 8);
  const particleGeometry = new THREE.SphereGeometry(1, 7, 5);
  const particleMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.94,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  for (const pipe of pipes) {
    const pipeGroup = new THREE.Group();
    pipeGroup.name = pipe.id;
    group.add(pipeGroup);
    const selection = new THREE.Group();
    pipeGroup.add(selection);
    const cueMaterial = romNetwork
      ? new THREE.MeshBasicMaterial({ color: 0xc7f3ff, toneMapped: false })
      : new THREE.MeshStandardMaterial({ color: 0xa8c5cf, metalness: 0.6, roughness: 0.36 });
    for (const t of [0.10, 0.52, 0.89]) {
      const ring = mesh(new THREE.TorusGeometry(pipe.radius * 1.065, 0.012, 5, 40), cueMaterial, selection);
      ring.position.copy(pipe.curve.getPointAt(t));
      ring.quaternion.setFromUnitVectors(Z, pipe.curve.getTangentAt(t));
      ring.castShadow = false;
    }
    for (const t of pipe.length > 10 ? [0.17, 0.67] : [0.19, 0.80]) flangeAt(pipe, t);
    if (romNetwork) {
      const full = mesh(new THREE.TubeGeometry(pipe.curve, pipe.segments, pipe.radius, 32, false), pendingMaterial, pipeGroup);
      full.userData.pipeId = pipe.id;
      pickables.push(full);
      const arrows = new THREE.InstancedMesh(arrowGeometry, combinedArrowMaterial, clamp(Math.round(pipe.length / 0.85), 4, 25));
      arrows.name = `${pipe.id} velocity arrows`;
      arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      arrows.frustumCulled = false;
      arrows.renderOrder = 3;
      pipeGroup.add(arrows);
      renderData.push({
        pipe, pipeGroup, full, arrows, selection, resultId: null, surfaces: {},
        ...makeFlowParticles(pipe, pipeGroup, particleMaterial.clone()),
        arrowLength: Math.min(0.58, pipe.radius * 1.8),
        arrowWidth: pipe.radius * 0.83,
      });
      continue;
    }
    const overviewMaterial = metal.clone();
    overviewMaterial.color.set(0x9bc7d1);
    overviewMaterial.transparent = true;
    overviewMaterial.opacity = 0.26;
    overviewMaterial.depthWrite = false;
    const wallMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true, metalness: 0.18, roughness: 0.42,
      side: THREE.DoubleSide,
    });
    const shellMaterial = new THREE.MeshStandardMaterial({
      color: 0xb6d2da, metalness: 0.30, roughness: 0.24,
      transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false,
    });
    const full = mesh(makeWall(pipe, false), overviewMaterial, pipeGroup);
    const cut = mesh(makeWall(pipe, true), shellMaterial, pipeGroup);
    full.renderOrder = 3;
    cut.renderOrder = 3;
    full.userData.pipeId = pipe.id;
    cut.userData.pipeId = pipe.id;
    pickables.push(full, cut);
    const fluidGeometry = new THREE.TubeGeometry(pipe.curve, pipe.segments, pipe.radius * 0.795, 28, false);
    fluidGeometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(fluidGeometry.attributes.position.count * 3), 3));
    const fluidMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide, transparent: true,
      opacity: 0.88, depthWrite: true, toneMapped: false,
    });
    const fluid = mesh(fluidGeometry, fluidMaterial, pipeGroup);
    fluid.name = `${pipe.id} continuous inner field`;
    fluid.castShadow = false;
    fluid.renderOrder = 1;
    const fluidCaps = [0, 1].map(s => {
      const geometry = new THREE.CircleGeometry(pipe.radius * 0.795, 48);
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3));
      const cap = mesh(geometry, fluidMaterial, pipeGroup);
      cap.position.copy(pipe.curve.getPointAt(s));
      cap.quaternion.setFromUnitVectors(Z, pipe.curve.getTangentAt(s));
      cap.castShadow = false;
      cap.renderOrder = 1;
      return cap;
    });
    const internals = new THREE.Group();
    internals.name = `${pipe.id} velocity tracers`;
    pipeGroup.add(internals);
    for (let strand = 0; strand < 4; strand++) {
      const points = pipe.points.map((point, s) => {
        const angle = strand / 4 * TAU + s / pipe.segments * Math.PI * 2.1;
        return point.clone().addScaledVector(pipe.frames.normals[s], Math.cos(angle) * pipe.radius * 0.54)
          .addScaledVector(pipe.frames.binormals[s], Math.sin(angle) * pipe.radius * 0.54);
      });
      const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
      const lineColors = [];
      const strandColor = new THREE.Color();
      for (let s = 0; s <= pipe.segments; s++) {
        heatColor(sampleSteady(pipe, s / pipe.segments, 0.54).velocity / FIELD_INFO.velocity.max, strandColor);
        lineColors.push(strandColor.r, strandColor.g, strandColor.b);
      }
      lineGeometry.setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3));
      const line = new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({
        vertexColors: true, transparent: true, opacity: 0.32,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      line.renderOrder = 4;
      internals.add(line);
    }
    const endFittings = new THREE.Group();
    pipeGroup.add(endFittings);
    for (const s of [0, 1]) flangeAt(pipe, s, true, endFittings, true);
    renderData.push({ pipe, pipeGroup, full, cut, fluid, fluidCaps, overviewMaterial, wallMaterial, shellMaterial, endFittings, internals, ...makeFlowParticles(pipe, internals), selection, field: '', deformation: 0 });
  }

  function makeFlowParticles(pipe, parent, material = particleMaterial) {
    const particleCount = clamp(Math.ceil(pipe.length * 10), 75, 230);
    const particles = new THREE.InstancedMesh(particleGeometry, material, particleCount);
    particles.name = `${pipe.id} flow particles`;
    particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    particles.frustumCulled = false;
    particles.renderOrder = 4;
    parent.add(particles);
    const seeds = Array.from({ length: particleCount }, (_, i) => ({
      phase: i / particleCount,
      angle: i * 2.3999632297,
      radius: Math.sqrt(((i * 73) % 101) / 101) * 0.73,
      speed: 0.7 + ((i * 17) % 29) / 29 * 0.55,
    }));
    return { particles, seeds };
  }

  const bolts = new THREE.InstancedMesh(hexagon, brightMetal, boltTransforms.length);
  boltTransforms.forEach((matrix, i) => bolts.setMatrixAt(i, matrix));
  bolts.castShadow = true;
  bolts.receiveShadow = true;
  overview.add(bolts);
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  const meshBounds = new THREE.Box3();
  group.traverse(object => {
    if (!object.isMesh || object.isInstancedMesh) return;
    object.geometry.computeBoundingBox();
    meshBounds.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
    bounds.union(meshBounds);
  });
  const pipeBounds = new Map(renderData.map(data => {
    const box = new THREE.Box3();
    data.pipeGroup.traverse(object => {
      // Tracer instances begin at the origin; only physical pipe meshes frame the camera.
      if (!object.isMesh || object.isInstancedMesh) return;
      meshBounds.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
      box.union(meshBounds);
    });
    return [data.pipe.id, box];
  }));
  // Add result annotations after physical bounds are frozen: glyphs do not frame the model.
  const sectionMaterial = romNetwork && new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.92,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  for (const data of renderData) {
    const { pipe, pipeGroup } = data;
    const section = new THREE.Group();
    section.name = `${pipe.id} sample section`;
    section.visible = false;
    pipeGroup.add(section);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(pipe.radius * 0.93, 0.016, 8, 56), new THREE.MeshBasicMaterial({
      color: 0xc3fff2, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    ring.renderOrder = romNetwork ? 7 : 5;
    section.add(ring);
    if (romNetwork) {
      // The solved section vertices already use the network's world coordinates.
      const slice = new THREE.Mesh(new THREE.BufferGeometry(), sectionMaterial);
      slice.name = `${pipe.id} solved pressure section`;
      slice.renderOrder = 6;
      slice.visible = false;
      pipeGroup.add(slice);
      Object.assign(data, { section, slice });
      continue;
    }
    const disk = new THREE.Mesh(new THREE.CircleGeometry(pipe.radius * 0.79, 48), new THREE.MeshBasicMaterial({
      color: 0xc3fff2, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    disk.renderOrder = 4;
    section.add(disk);
    const forceArrows = new THREE.Group();
    forceArrows.name = `${pipe.id} section force arrows`;
    section.add(forceArrows);
    const offset = pipe.radius * 0.43;
    for (const [x, y] of [[0, 0], [offset, 0], [-offset, 0], [0, offset], [0, -offset]]) {
      const arrow = new THREE.ArrowHelper(Z, new THREE.Vector3(x, y, 0), 0.8, 0xffd36c, 0.15, pipe.radius * 0.35);
      for (const part of [arrow.line, arrow.cone]) {
        // Keep the glyph in the transparent pass, after the translucent fluid.
        part.material.transparent = true;
        part.material.depthTest = false;
        part.material.depthWrite = false;
        part.material.toneMapped = false;
        part.renderOrder = 6;
      }
      forceArrows.add(arrow);
    }
    Object.assign(data, { section, disk, forceArrows, sectionSample: null, sectionField: '' });
  }
  const position = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const color = new THREE.Color();
  const particleObject = new THREE.Object3D();
  let activeSurfaces;
  let activeLimits;
  let activeMode;
  let activeSelection;
  let activeOpening;
  let activeDetail;
  let activeCutaway;

  function replaceRomSurfaces(data, result) {
    for (const item of Object.values(data.surfaces)) {
      pickables.splice(pickables.indexOf(item), 1);
      item.removeFromParent();
      item.geometry.dispose();
    }
    data.surfaces = {};
    data.resultId = result?.id ?? null;
    if (!result) return;
    for (const [domain, { positions, values }] of Object.entries(result.surfaces)) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(values.length * 3), 3));
      if (domain === 'solid') addRomCutAttributes(geometry, data.pipe);
      const surface = mesh(geometry, surfaceMaterial, data.pipeGroup);
      surface.name = `${data.pipe.id} ${domain} field`;
      surface.userData = { pipeId: data.pipe.id, values, limits: null, palette: null };
      surface.renderOrder = domain === 'fluid' ? 2 : 1;
      data.surfaces[domain] = surface;
      pickables.push(surface);
    }
  }

  function updateRomArrows(data, time, speed, visible) {
    const { pipe, arrows, arrowLength, arrowWidth } = data;
    arrows.visible = visible && Number.isFinite(speed);
    if (!arrows.visible) return;
    if (data.arrowTime === time && data.arrowSpeed === speed) return;
    data.arrowTime = time;
    data.arrowSpeed = speed;
    // Reserve half a glyph at each end so the shaft and head stay inside the span.
    const travelLength = pipe.length - arrowLength;
    const shift = time * speed / travelLength;
    particleObject.scale.set(arrowWidth, arrowLength, arrowWidth);
    for (let i = 0; i < arrows.count; i++) {
      const phase = THREE.MathUtils.euclideanModulo((i + 0.5) / arrows.count + shift, 1);
      const distance = arrowLength / 2 + phase * travelLength;
      const sample = distance * pipe.segments / pipe.length;
      const a = Math.floor(sample);
      const fraction = sample - a;
      particleObject.position.copy(pipe.points[a]).lerp(pipe.points[a + 1], fraction);
      tangent.copy(pipe.frames.tangents[a]).lerp(pipe.frames.tangents[a + 1], fraction).normalize();
      particleObject.quaternion.setFromUnitVectors(Y, tangent);
      particleObject.updateMatrix();
      arrows.setMatrixAt(i, particleObject.matrix);
    }
    arrows.instanceMatrix.needsUpdate = true;
  }

  function updateRomSection(data, visible, sample, result, runId, limits) {
    const { pipe, section, slice } = data;
    section.visible = visible;
    slice.visible = visible && Boolean(limits && runId && result?.positions.length &&
      result.pipeId === pipe.id && result.runId === runId && result.sample === sample);
    if (!visible) return;
    if (data.sectionSample !== sample) {
      section.position.copy(pipe.curve.getPointAt(sample));
      section.quaternion.setFromUnitVectors(Z, pipe.curve.getTangentAt(sample));
      data.sectionSample = sample;
    }
    if (!slice.visible) return;
    if (data.sectionSource !== result) {
      slice.geometry.dispose();
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(result.positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(result.values.length * 3), 3));
      slice.geometry = geometry;
      slice.userData = { values: result.values, limits: null };
      data.sectionSource = result;
    }
    if (slice.userData.limits?.[0] !== limits[0] || slice.userData.limits?.[1] !== limits[1]) {
      colorRomSurface(slice, limits, color, romPalette);
      slice.userData.limits = limits;
    }
  }

  function updateRomNetwork(time, {
    mode, scope, romSurfaces, romLimits, romCases, romOpening, romSection, selected, sample, cutaway,
  }) {
    const detail = scope === 'pipe';
    const interior = mode === 'interior';
    const combined = !detail && mode === 'combined';
    const velocity = !detail && mode === 'velocity';
    const showWallContext = detail && interior && !cutaway;
    const sampleLocation = clamp(Number.isFinite(sample) ? sample : 0.5, 0, 1);
    overview.visible = !detail;
    const opening = combined ? clamp(romOpening ?? 0.55, 0, 1) : 0;
    if (opening !== activeOpening) openingCutoff.value = Math.cos(Math.PI * opening);
    const surfacesChanged = romSurfaces !== activeSurfaces || romLimits !== activeLimits ||
      mode !== activeMode || opening !== activeOpening || selected !== activeSelection ||
      detail !== activeDetail || cutaway !== activeCutaway;
    activeSurfaces = romSurfaces;
    activeLimits = romLimits;
    activeMode = mode;
    activeOpening = opening;
    activeSelection = selected;
    activeDetail = detail;
    activeCutaway = cutaway;
    for (const data of renderData) {
      const isSelected = data.pipe.id === selected;
      data.pipeGroup.visible = !detail || isSelected;
      if (surfacesChanged) {
        const result = romSurfaces?.get(data.pipe.id);
        if (data.resultId !== (result?.id ?? null)) replaceRomSurfaces(data, result);
        const { fluid, solid } = data.surfaces;
        if (fluid) {
          const showPressure = interior || combined && opening > 0;
          configureRomSurface(fluid, showPressure, romLimits?.interior,
            combined || showWallContext ? combinedFluidMaterial : surfaceMaterial, romPalette);
        }
        if (solid) {
          const showStress = mode === 'exterior' || combined && opening < 1;
          const showGhost = velocity || showWallContext;
          const material = showGhost ? velocityShellMaterial : combined && opening > 0 ? cutMaterial : surfaceMaterial;
          configureRomSurface(solid, showStress, romLimits?.exterior, material, stressPalette);
          if (showGhost) solid.visible = true;
        }
        data.full.visible = !fluid?.visible && !solid?.visible;
        data.full.material = velocity ? velocityShellMaterial : pendingMaterial;
        data.selection.visible = !detail && isSelected;
      }
      const item = romCases?.get(data.pipe.id);
      updateRomSection(data, detail && isSelected && interior, sampleLocation, romSection,
        item?.latest?.id ?? data.resultId, romLimits?.interior);
      const speed = item?.latest?.parameters?.velocity_m_s ?? item?.parameters?.velocity_m_s;
      updateRomArrows(data, time, speed, combined && data.surfaces.fluid?.visible);
      data.particles.visible = velocity && Number.isFinite(speed);
      if (data.particles.visible && (data.particleTime !== time || data.particleSpeed !== speed)) {
        if (data.particleSpeed !== speed) heatColor((speed - 1) / 4, data.particles.material.color);
        data.particleSpeed = speed;
        data.particleTime = time;
        updateFlowParticles(data, time, speed, true);
      }
    }
  }

  function configureRomSurface(surface, showField, limits, material, palette) {
    surface.visible = showField && Boolean(limits);
    surface.material = material;
    // Shadow shaders do not use the angular discard. Keep the full tube shadow
    // for pure results and let the fixtures supply context in the mixed views.
    surface.castShadow = material === surfaceMaterial;
    const previous = surface.userData;
    if (surface.visible && (previous.palette !== palette || previous.limits?.[0] !== limits[0] || previous.limits?.[1] !== limits[1])) {
      colorRomSurface(surface, limits, color, palette);
      previous.palette = palette;
      previous.limits = limits;
    }
  }

  function isVisibleHit({object,point,face,barycoord},camera) {
    if (object.material !== cutMaterial || !face || !barycoord) return true;
    const {romCenter,romTangent} = object.geometry.attributes;
    const corner = new THREE.Vector3();
    function interpolate(attribute) {
      return new THREE.Vector3().fromBufferAttribute(attribute,face.a).multiplyScalar(barycoord.x)
        .addScaledVector(corner.fromBufferAttribute(attribute,face.b),barycoord.y)
        .addScaledVector(corner.fromBufferAttribute(attribute,face.c),barycoord.z);
    }
    const center = object.localToWorld(interpolate(romCenter));
    const axis = interpolate(romTangent).transformDirection(object.matrixWorld);
    const view = camera.getWorldPosition(new THREE.Vector3()).sub(center);
    view.addScaledVector(axis,-view.dot(axis));
    const radial = new THREE.Vector3().subVectors(point,center).normalize();
    return radial.dot(view) <= openingCutoff.value * view.length();
  }

  function deform(geometry, amount, index) {
    const { original, parameters } = geometry.userData;
    const array = geometry.attributes.position.array;
    for (let i = 0; i < parameters.length; i++) {
      const s = parameters[i];
      const envelope = Math.sin(s * Math.PI);
      const wave = Math.sin(s * Math.PI * 2 + index * 0.7) * envelope * amount;
      array[i * 3] = original[i * 3] + wave * 0.055;
      array[i * 3 + 1] = original[i * 3 + 1] + wave * 0.15;
      array[i * 3 + 2] = original[i * 3 + 2] + wave * 0.045;
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }

  function colorFluid(data, field) {
    const info = FIELD_INFO[field];
    const { pipe, fluid, fluidCaps } = data;
    const colors = fluid.geometry.attributes.color;
    const fluidRadial = fluid.geometry.parameters.radius / pipe.radius;
    for (let i = 0; i < colors.count; i++) {
      const s = Math.floor(i / 29) / pipe.segments;
      const value = sampleSteady(pipe, s, field === 'velocity' ? fluidRadial : 0)[field];
      heatColor((value - info.min) / (info.max - info.min), color);
      colors.setXYZ(i, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
    fluidCaps.forEach((cap, s) => {
      const capColors = cap.geometry.attributes.color;
      const capPositions = cap.geometry.attributes.position;
      for (let i = 0; i < capColors.count; i++) {
        const radial = Math.hypot(capPositions.getX(i), capPositions.getY(i)) / pipe.radius;
        const value = sampleSteady(pipe, s, radial)[field];
        heatColor((value - info.min) / (info.max - info.min), color);
        capColors.setXYZ(i, color.r, color.g, color.b);
      }
      capColors.needsUpdate = true;
    });
  }

  function update(time = 0, state = {}) {
    if (romNetwork) {
      updateRomNetwork(time, state);
      return;
    }
    const singlePipe = state.scope === 'pipe';
    const interior = state.mode === 'interior';
    // Each view has one fixed result; stale or contradictory UI state cannot add channels.
    const field = !singlePipe ? 'velocity' : interior ? 'pressure' : 'stress';
    const sample = clamp(Number.isFinite(state.sample) ? state.sample : 0.5, 0, 1);
    overview.visible = !singlePipe;
    for (const data of renderData) {
      const { pipe, pipeGroup, full, cut, fluid, fluidCaps, overviewMaterial, wallMaterial, shellMaterial, selection, internals, endFittings } = data;
      const selected = state.selected === pipe.id;
      pipeGroup.visible = !singlePipe || selected;
      const detail = singlePipe && selected;
      data.section.visible = detail && interior;
      data.forceArrows.visible = false;
      if (data.section.visible && (data.sectionSample !== sample || data.sectionField !== field)) {
        data.section.position.copy(pipe.curve.getPointAt(sample));
        data.section.quaternion.setFromUnitVectors(Z, pipe.curve.getTangentAt(sample));
        const result = sampleSteady(pipe, sample);
        const info = FIELD_INFO[field];
        heatColor((result[field] - info.min) / (info.max - info.min), data.disk.material.color);
        data.sectionSample = sample;
        data.sectionField = field;
      }
      full.visible = !detail || !interior || !state.cutaway;
      cut.visible = detail && interior && Boolean(state.cutaway);
      full.material = !detail ? overviewMaterial : interior ? shellMaterial : wallMaterial;
      full.castShadow = detail && !interior;
      cut.castShadow = false;
      shellMaterial.opacity = state.cutaway ? 0.22 : 0.12;
      selection.visible = !singlePipe && selected;
      endFittings.visible = detail;
      fluid.visible = !singlePipe || detail && interior;
      fluidCaps.forEach(cap => { cap.visible = detail && interior; });
      internals.visible = !singlePipe;
      fluid.material.opacity = singlePipe ? 0.88 : 0.11;
      fluid.material.depthWrite = singlePipe;
      if (pipeGroup.visible && data.field !== field) {
        if (!singlePipe || interior) colorFluid(data, field);
        else for (const object of [full, cut]) {
          object.geometry.attributes.color.array.set(object.geometry.userData[field]);
          object.geometry.attributes.color.needsUpdate = true;
        }
        data.field = field;
      }
      if (data.deformation !== 0) {
        for (const object of [full, cut]) deform(object.geometry, 0, pipe.index);
        data.deformation = 0;
      }
      if (!internals.visible) continue;
      updateFlowParticles(data, time, steadyMetrics(pipe).velocity, false);
    }
  }

  function updateFlowParticles({ pipe, particles, seeds }, time, velocity, useInletValue) {
    const travel = time * velocity / pipe.length * 0.55;
    for (let i = 0; i < seeds.length; i++) {
      const seed = seeds[i];
      const s = THREE.MathUtils.euclideanModulo(seed.phase + travel * (useInletValue ? 1 : seed.speed), 1);
      const sample = s * pipe.segments;
      const a = Math.floor(sample);
      const b = Math.min(a + 1, pipe.segments);
      const fraction = sample - a;
      position.copy(pipe.points[a]).lerp(pipe.points[b], fraction);
      tangent.copy(pipe.frames.tangents[a]).lerp(pipe.frames.tangents[b], fraction).normalize();
      normal.copy(pipe.frames.normals[a]).lerp(pipe.frames.normals[b], fraction);
      binormal.copy(pipe.frames.binormals[a]).lerp(pipe.frames.binormals[b], fraction);
      const angle = seed.angle + s * Math.PI * 2.1;
      position.addScaledVector(normal, Math.cos(angle) * seed.radius * pipe.radius);
      position.addScaledVector(binormal, Math.sin(angle) * seed.radius * pipe.radius);
      particleObject.position.copy(position);
      particleObject.quaternion.setFromUnitVectors(Y, tangent);
      const width = pipe.radius * 0.10;
      particleObject.scale.set(width, 0.09 + seed.speed * 0.07, width);
      particleObject.updateMatrix();
      particles.setMatrixAt(i, particleObject.matrix);
      if (!useInletValue) {
        const value = sampleSteady(pipe, s, seed.radius).velocity;
        heatColor(value / FIELD_INFO.velocity.max, color);
        particles.setColorAt(i, color);
      }
    }
    particles.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
  }

  function getMetrics(id) {
    const pipe = byId.get(id) || pipes[0];
    return steadyMetrics(pipe);
  }

  update(0, { scope: 'overview', mode: 'interior', field: 'pressure', selected: 'P-01', cutaway: true });
  return {
    group, pipes, pickables, update, getMetrics, isVisibleHit,
    getAnchor: (id, s = 0.5) => (byId.get(id) || pipes[0]).curve.getPointAt(clamp(s, 0, 1)),
    getBounds: id => (pipeBounds.get(id) || bounds).clone(),
  };
}
