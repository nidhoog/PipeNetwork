import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { createNetwork } from './network.js';
import { state, initUI, selectPipe, enterPipe, romPipeStatus, romInletVelocity, updateUI } from './ui.js';
import { FIELD_INFO, sampleSteady } from './steady.js';

state.romNetwork = location.pathname === '/demo/';

const host = document.querySelector('#scene');
const labelsHost = document.querySelector('#labels');

try {
  const network = createNetwork({ romNetwork: state.romNetwork });
  initUI(network.pipes);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  renderer.setClearColor(0x09111c);
  renderer.domElement.setAttribute('aria-label', '可旋转和缩放的三维管网，点击管段查看详情');
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x09111c, 0.014);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 160);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 2;
  controls.maxDistance = 125;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.autoRotateSpeed = 0.65;

  scene.add(new THREE.HemisphereLight(0xc5e6ff, 0x233044, 2.7));
  const key = new THREE.DirectionalLight(0xffedda, 3.4);
  key.position.set(-6, 16, 10);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -18, right: 18, top: 16, bottom: -16, near: 1, far: 45 });
  key.shadow.normalBias = 0.035;
  key.shadow.bias = -0.00015;
  key.shadow.radius = 3;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x61aaff, 3.5);
  rim.position.set(7, 8, -12);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x68e6db, 1.5);
  fill.position.set(10, 4, 9);
  scene.add(fill);

  // Procedural studio reflections, so the demo needs no HDR images.
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x273343);
  for (const [position, size, color] of [
    [[0, 8, 0], [12, 8], 0xffffff],
    [[-8, 3, 0], [3, 12], 0xc4e4ff],
    [[7, 4, -4], [5, 9], 0x698cb8],
    [[0, 2, 8], [10, 2], 0x91cfcf],
  ]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color }));
    panel.position.fromArray(position);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(studio, 0.04);
  scene.environment = environment.texture;
  pmrem.dispose();
  for (const mesh of studio.children) { mesh.geometry.dispose(); mesh.material.dispose(); }

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0x101d2a, roughness: 0.77, metalness: 0.28 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new THREE.GridHelper(64, 64, 0x35526b, 0x25394c);
  grid.position.y = -0.109;
  grid.material.transparent = true;
  grid.material.opacity = 0.24;
  scene.add(grid);

  const boundary = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-13.2, -0.095, -7), new THREE.Vector3(13.2, -0.095, -7),
    new THREE.Vector3(13.2, -0.095, 7), new THREE.Vector3(-13.2, -0.095, 7),
    new THREE.Vector3(-13.2, -0.095, -7),
  ]);
  const boundaryLine = new THREE.Line(boundary, new THREE.LineDashedMaterial({ color: 0x456e80, dashSize: 0.22, gapSize: 0.18, transparent: true, opacity: 0.5 }));
  boundaryLine.computeLineDistances();
  scene.add(boundaryLine);

  scene.add(network.group);
  const bounds = network.getBounds();
  const center = bounds.getCenter(new THREE.Vector3());
  center.y = Math.max(2, center.y - 0.5);
  const size = bounds.getSize(new THREE.Vector3());

  function view(direction = 'iso', focus = false) {
    const single = state.scope === 'pipe' || focus;
    const selectedBounds = single ? network.getBounds(state.selected) : bounds;
    const target = single ? selectedBounds.getCenter(new THREE.Vector3()) : center.clone();
    const aspect = host.clientWidth / Math.max(1, host.clientHeight);
    const baseDistance = Math.max(30, Math.max(size.x, size.z) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.min(1.45, aspect) * 1.35);
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const fitAngle = Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect));
    const distance = single ? Math.max(4, selectedBounds.getSize(new THREE.Vector3()).length() / 2 / Math.sin(fitAngle) * 1.12) : baseDistance;
    const orientation = direction === 'top' ? new THREE.Vector3(0.01, 1, 0.01)
      : direction === 'front' ? new THREE.Vector3(0, 0.18, 1)
        : new THREE.Vector3(1.15, 0.9, 1.4);
    camera.position.copy(target).addScaledVector(orientation.normalize(), distance);
    controls.target.copy(target);
    controls.update();
  }

  let firstResize = true;
  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (firstResize) { view(); firstResize = false; }
  }
  new ResizeObserver(resize).observe(host);
  resize();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function visibleInScene(object) {
    for (let current = object; current; current = current.parent) if (!current.visible) return false;
    return true;
  }
  function pipeAt(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(network.pickables.filter(visibleInScene), false)
      .find(hit => network.isVisibleHit(hit,camera))?.object.userData.pipeId;
  }
  let down = null;
  renderer.domElement.addEventListener('pointerdown', event => { down = [event.clientX, event.clientY]; });
  renderer.domElement.addEventListener('pointerup', event => {
    if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 6) return;
    down = null;
    const id = pipeAt(event);
    if (id) selectPipe(id);
  });
  renderer.domElement.addEventListener('dblclick', event => {
    if (state.romNetwork) {
      const id = pipeAt(event);
      if (!id) return;
      selectPipe(id);
    }
    enterPipe('interior');
  });

  let viewedScope = state.scope;
  let viewedSelected = state.selected;
  window.addEventListener('demo:change', () => {
    if (viewedScope !== state.scope || (state.scope === 'pipe' && viewedSelected !== state.selected)) view();
    viewedScope = state.scope;
    viewedSelected = state.selected;
  });

  window.addEventListener('demo:action', event => {
    if (event.detail.action === 'focus') view('iso', true);
    else if (event.detail.action === 'reset') view();
    else if (event.detail.action === 'view') view(event.detail.value);
  });

  function createLabel(pipe, station = null) {
    const element = document.createElement('div');
    element.className = 'scene-label';
    const dot = document.createElement('span');
    dot.className = 'label-dot';
    const content = document.createElement('div');
    content.className = 'label-content';
    const heading = document.createElement('b');
    heading.textContent = `${pipe.id} · ${pipe.name}`;
    const value = document.createElement('span');
    content.append(heading, value);
    element.append(dot, content);
    labelsHost.append(element);
    return { pipe, element, value, heading, station };
  }
  const labelElements = network.pipes.map(pipe => createLabel(pipe));
  const detailLabels = [0, 0.5, 1].map(station => createLabel(network.pipes[0], station));
  const projected = new THREE.Vector3();
  function updateLabels(updateValues) {
    const placed = [];
    const single = state.scope === 'pipe';
    for (const label of labelElements) label.element.hidden = single || !state.labels;
    for (const label of detailLabels) label.element.hidden = !single || !state.labels || (state.romNetwork && label.station !== 0.5);
    const selectedPipe = network.pipes.find(pipe => pipe.id === state.selected);
    if (single) detailLabels.forEach(label => { label.pipe = selectedPipe; });
    // The selected label is placed first and always has priority.
    const ordered = single ? (state.romNetwork ? [detailLabels[1]] : [detailLabels[1], detailLabels[0], detailLabels[2]])
      : [...labelElements].sort((a, b) => Number(b.pipe.id === state.selected) - Number(a.pipe.id === state.selected));
    for (const { pipe, element, value, heading, station } of ordered) {
      if (!state.labels) { element.hidden = true; continue; }
      const s = station === null ? 0.5 : station === 0.5 ? state.sample : station;
      projected.copy(network.getAnchor(pipe.id, s));
      projected.y += pipe.radius + 0.6;
      projected.project(camera);
      const labelWidth = single ? 198 : 145;
      const screenX = (projected.x * 0.5 + 0.5) * host.clientWidth;
      const screenY = (-projected.y * 0.5 + 0.5) * host.clientHeight;
      const x = single ? THREE.MathUtils.clamp(screenX, 12, Math.max(12, host.clientWidth - labelWidth - 12)) : screenX;
      const y = single ? THREE.MathUtils.clamp(screenY, 60, host.clientHeight - 70) : screenY;
      const overlaps = placed.some(p => Math.abs(p[0] - x) < labelWidth + 10 && Math.abs(p[1] - y) < 62);
      element.hidden = projected.z > 1 || projected.z < -1 || x < 10 || x > host.clientWidth - labelWidth || y < 40 || y > host.clientHeight - 55 || overlaps;
      if (element.hidden) continue;
      placed.push([x, y]);
      element.style.transform = `translate(${x}px, ${y}px)`;
      element.classList.toggle('is-selected', pipe.id === state.selected);
      if (updateValues) {
        if (!single) {
          heading.textContent = `${pipe.id} · ${pipe.name}`;
          if (state.romNetwork) {
            const metrics = state.romCases?.get(pipe.id)?.latest?.metrics;
            if (state.mode === 'combined' || state.mode === 'velocity') {
              const speed = romInletVelocity(pipe.id);
              value.textContent = Number.isFinite(speed) ? `入口 ${speed.toFixed(2)} m/s` : romPipeStatus(pipe.id);
            } else {
              value.textContent = !state.romSurfaces.has(pipe.id) ? romPipeStatus(pipe.id) : state.mode === 'interior'
                ? `最大 ${Number(metrics.max_relative_pressure_pa.toPrecision(4))} Pa`
                : `峰值 ${Number(metrics.max_von_mises_mpa.toPrecision(4))} MPa`;
            }
          } else {
            value.textContent = `平均流速 ${network.getMetrics(pipe.id).velocity.toFixed(2)} m/s`;
          }
        } else if (state.romNetwork) {
          heading.textContent = `取样 ${Math.round(s * 100)}% · ${pipe.id}`;
          value.textContent = state.romSampleText;
        } else {
          const data = sampleSteady(pipe, s, 0);
          const field = FIELD_INFO[state.field];
          heading.textContent = `${station === 0 ? '入口' : station === 1 ? '出口' : `取样 ${Math.round(s * 100)}%`} · ${pipe.id}`;
          value.textContent = state.mode === 'interior'
            ? `压强 ${data.pressure.toFixed(1)} kPa`
            : `${field.name} ${data[state.field].toFixed(field.precision)} ${field.unit}`;
        }
      }
    }
  }

  let previous = performance.now();
  let uiAt = -1;
  function animate(now) {
    const dt = THREE.MathUtils.clamp((now - previous) / 1000, 0, 0.05);
    previous = now;
    const showFlow = Boolean(state.mode === 'velocity' ? state.romCases
      : state.mode === 'combined' && state.romOpening > 0 && state.romSurfaces.size > 0);
    const playing = state.romNetwork ? state.romPlaying && showFlow : state.playing && state.scope === 'overview';
    if (playing) state.time += dt * state.speed;
    network.update(state.time, state);
    boundaryLine.visible = state.scope === 'overview';
    controls.autoRotate = state.autoRotate;
    controls.update();
    const refreshUI = now - uiAt > 140;
    if (refreshUI) {
      if (!state.romNetwork) updateUI(network.getMetrics(state.selected));
      uiAt = now;
    }
    updateLabels(refreshUI);
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  document.documentElement.classList.add('demo-ready');
} catch (error) {
  console.error(error);
  const message = document.createElement('div');
  message.className = 'scene-error';
  message.textContent = `三维视图暂时无法启动：${error.message}。请使用支持 WebGL 2 的浏览器。`;
  host.append(message);
}
