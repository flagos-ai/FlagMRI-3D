import dicomParser from 'dicom-parser';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  build3DAtlas,
  setAtlasClip,
  isolateLayer,
  getAtlasLayers,
  pickAtlasLayer,
} from './atlasLoader';

// --- DOM Elements ---
const dicomInput = document.getElementById('dicomInput');
const invertBtn = document.getElementById('invertBtn');
const resetBtn = document.getElementById('resetBtn');
const clearRulersBtn = document.getElementById('clearRulersBtn');
const toolButtons = document.querySelectorAll('.tool-btn');
const summaryBox = document.getElementById('summaryBox');
const seriesListEl = document.getElementById('seriesList');
const grid4 = document.getElementById('grid4');
const dropOverlay = document.getElementById('dropOverlay');

const axialCanvas = document.getElementById('axialCanvas');
const coronalCanvas = document.getElementById('coronalCanvas');
const sagittalCanvas = document.getElementById('sagittalCanvas');

const axialReadout = document.getElementById('axialReadout');
const coronalReadout = document.getElementById('coronalReadout');
const sagittalReadout = document.getElementById('sagittalReadout');

const axialSlider = document.getElementById('axialSlider');
const coronalSlider = document.getElementById('coronalSlider');
const sagittalSlider = document.getElementById('sagittalSlider');
const thresholdSlider = document.getElementById('thresholdSlider');

const clipX = document.getElementById('clipX');
const clipY = document.getElementById('clipY');
const clipZ = document.getElementById('clipZ');
const renderMode = document.getElementById('renderMode');
const clipXSlider = document.getElementById('clipXSlider');
const clipYSlider = document.getElementById('clipYSlider');
const clipZSlider = document.getElementById('clipZSlider');

const axialInfo = document.getElementById('axialInfo');
const coronalInfo = document.getElementById('coronalInfo');
const sagittalInfo = document.getElementById('sagittalInfo');
const vol3dContainer = document.getElementById('vol3dContainer');

// --- State ---
let allSeries = [];
let activeSeriesIndex = -1;
let volume = null; // { data, dims: [X, Y, Z], spacing: [sx, sy, sz], min, max }
let currentAtlas = null;

let idxX = 0;
let idxY = 0;
let idxZ = 0;
let windowCenter = 0;
let windowWidth = 1;
let defaultWC = 0;
let defaultWW = 1;
let invert = false;
let activeTool = 'crosshair'; // 'crosshair' | 'wl' | 'ruler' | 'zoom' | 'pan'

const viewState = {
  axial: { zoom: 1, panX: 0, panY: 0, rect: null, rulers: [], canvas: axialCanvas, readout: axialReadout },
  coronal: { zoom: 1, panX: 0, panY: 0, rect: null, rulers: [], canvas: coronalCanvas, readout: coronalReadout },
  sagittal: { zoom: 1, panX: 0, panY: 0, rect: null, rulers: [], canvas: sagittalCanvas, readout: sagittalReadout },
};

// --- Three.js 3D Volume Setup ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
camera.position.set(1.6, 1.1, 1.6);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.localClippingEnabled = true;
vol3dContainer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

let volumeMesh = null;
let volumeMaterial = null;
let volumeTexture = null;

function animate3D() {
  requestAnimationFrame(animate3D);
  controls.update();
  renderer.render(scene, camera);
}
animate3D();

function resizeAll() {
  [axialCanvas, coronalCanvas, sagittalCanvas].forEach((c) => {
    c.width = c.parentElement.clientWidth || 400;
    c.height = c.parentElement.clientHeight || 300;
  });
  const w = vol3dContainer.clientWidth || 400;
  const h = vol3dContainer.clientHeight || 300;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  renderAll2D();
}
window.addEventListener('resize', resizeAll);
resizeAll();

// --- Double-Click Full Screen on Any Panel ---
document.querySelectorAll('.panel').forEach((panel) => {
  panel.addEventListener('dblclick', (e) => {
    if (e.target.closest('.panel-hud')) return;
    const isAlreadyMax = panel.classList.contains('is-max');
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('is-max'));
    if (isAlreadyMax) {
      grid4.classList.remove('maximized');
    } else {
      panel.classList.add('is-max');
      grid4.classList.add('maximized');
    }
    setTimeout(resizeAll, 20);
  });
});

// --- Toolbar Tool Selection ---
toolButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    toolButtons.forEach((b) => b.classList.remove('active-tool'));
    btn.classList.add('active-tool');
    activeTool = btn.dataset.tool;
  });
});

// --- Sync 2D Slice Positions to 3D Volume & 3D Atlas Clipping ---
function update3DClipping() {
  if (!volume) return;
  const [X, Y, Z] = volume.dims;
  const normX = idxX / Math.max(1, X - 1);
  const normY = idxY / Math.max(1, Y - 1);
  const normZ = idxZ / Math.max(1, Z - 1);

  if (volumeMaterial) {
    volumeMaterial.uniforms.uClipPos.value.set(normX, normY, normZ);
    volumeMaterial.uniforms.uClipEnabled.value.set(
      clipX.checked ? 1.0 : 0.0,
      clipY.checked ? 1.0 : 0.0,
      clipZ.checked ? 1.0 : 0.0
    );
  }

  // Sync the AI 3D Brain (.glb) clipping planes (Three.js Y = volume Z, Three.js Z = volume Y)
  setAtlasClip(currentAtlas, 'x', clipX.checked, normX);
  setAtlasClip(currentAtlas, 'z', clipY.checked, normY);
  setAtlasClip(currentAtlas, 'y', clipZ.checked, normZ);

  clipXSlider.value = idxX;
  clipYSlider.value = idxY;
  clipZSlider.value = idxZ;
}

// --- DICOM Parsing ---
function parseFloatList(str) {
  if (!str) return null;
  const nums = str.split('\\').map(Number);
  return nums.every(Number.isFinite) ? nums : null;
}

function computeSlicePosition(ipp, iop) {
  if (!ipp || ipp.length < 3) return null;
  if (iop && iop.length >= 6) {
    const nx = iop[1] * iop[5] - iop[2] * iop[4];
    const ny = iop[2] * iop[3] - iop[0] * iop[5];
    const nz = iop[0] * iop[4] - iop[1] * iop[3];
    return ipp[0] * nx + ipp[1] * ny + ipp[2] * nz;
  }
  return ipp[2];
}

function parseDicomFile(arrayBuffer, fileName) {
  const byteArray = new Uint8Array(arrayBuffer);
  const dataSet = dicomParser.parseDicom(byteArray);

  const rows = dataSet.uint16('x00280010');
  const cols = dataSet.uint16('x00280011');
  const bitsAllocated = dataSet.uint16('x00280100') || 16;
  const pixelRep = dataSet.uint16('x00280103') || 0;
  const slope = parseFloat(dataSet.string('x00281053')) || 1;
  const intercept = parseFloat(dataSet.string('x00281052')) || 0;

  const pixelElement = dataSet.elements.x7fe00010;
  if (!pixelElement) throw new Error('No pixel data');

  const rawBuffer = byteArray.buffer.slice(
    pixelElement.dataOffset,
    pixelElement.dataOffset + pixelElement.length
  );

  let rawPixels;
  if (bitsAllocated === 16) {
    rawPixels = pixelRep === 1 ? new Int16Array(rawBuffer) : new Uint16Array(rawBuffer);
  } else {
    rawPixels = new Uint8Array(rawBuffer);
  }

  const pixels = new Float32Array(rawPixels.length);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < rawPixels.length; i++) {
    const val = rawPixels[i] * slope + intercept;
    pixels[i] = val;
    if (val < min) min = val;
    if (val > max) max = val;
  }

  const wc = parseFloat(dataSet.string('x00281050'));
  const ww = parseFloat(dataSet.string('x00281051'));
  const seriesUID = dataSet.string('x0020000e') || 'Unknown-Series';
  const seriesDesc = dataSet.string('x0008103e') || 'Unnamed Series';
  const seriesNum = dataSet.string('x00200011') || '?';
  const modality = dataSet.string('x00080060') || 'MR';
  const instanceNum = parseInt(dataSet.string('x00200013'), 10);
  const ipp = parseFloatList(dataSet.string('x00200032'));
  const iop = parseFloatList(dataSet.string('x00200037'));
  const pixelSpacing = parseFloatList(dataSet.string('x00280030'));

  return {
    fileName,
    rows,
    cols,
    pixels,
    min,
    max,
    wc: Number.isFinite(wc) ? wc : (min + max) / 2,
    ww: Number.isFinite(ww) && ww > 0 ? ww : Math.max(1, max - min),
    seriesUID,
    seriesDesc,
    seriesNum,
    modality,
    instanceNum: Number.isFinite(instanceNum) ? instanceNum : 0,
    slicePos: computeSlicePosition(ipp, iop),
    pixelSpacing,
  };
}

// --- 2D MPR Rendering (with Zoom/Pan, Crosshairs, and mm Rulers) ---
function toGray(val, low, range) {
  let norm = (val - low) / range;
  norm = Math.max(0, Math.min(1, norm));
  if (invert) norm = 1 - norm;
  return Math.round(norm * 255);
}

function drawSliceOnCanvas(planeKey, imgW, imgH, physW, physH, pixelFn, crossX, crossY, colorX, colorY) {
  const st = viewState[planeKey];
  const canvas = st.canvas;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!volume) return;

  const off = document.createElement('canvas');
  off.width = imgW;
  off.height = imgH;
  const offCtx = off.getContext('2d');
  const imgData = offCtx.createImageData(imgW, imgH);
  const out = imgData.data;

  const low = windowCenter - windowWidth / 2;
  const range = Math.max(1, windowWidth);

  for (let y = 0; y < imgH; y++) {
    for (let x = 0; x < imgW; x++) {
      const gray = toGray(pixelFn(x, y), low, range);
      const idx = (y * imgW + x) * 4;
      out[idx] = gray;
      out[idx + 1] = gray;
      out[idx + 2] = gray;
      out[idx + 3] = 255;
    }
  }
  offCtx.putImageData(imgData, 0, 0);

  const baseScale = Math.min(canvas.width / physW, canvas.height / physH) * 0.92;
  const drawW = physW * baseScale * st.zoom;
  const drawH = physH * baseScale * st.zoom;
  const drawX = (canvas.width - drawW) / 2 + st.panX;
  const drawY = (canvas.height - drawH) / 2 + st.panY;

  st.rect = { drawX, drawY, drawW, drawH, physW, physH, imgW, imgH };

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, drawX, drawY, drawW, drawH);

  // Linked Crosshairs
  ctx.lineWidth = 1;
  ctx.strokeStyle = colorX;
  ctx.beginPath();
  ctx.moveTo(drawX + crossX * drawW, drawY);
  ctx.lineTo(drawX + crossX * drawW, drawY + drawH);
  ctx.stroke();

  ctx.strokeStyle = colorY;
  ctx.beginPath();
  ctx.moveTo(drawX, drawY + crossY * drawH);
  ctx.lineTo(drawX + drawW, drawY + crossY * drawH);
  ctx.stroke();

  // Millimeter Rulers
  st.rulers.forEach((r) => {
    const x1 = drawX + r.u1 * drawW;
    const y1 = drawY + r.v1 * drawH;
    const x2 = drawX + r.u2 * drawW;
    const y2 = drawY + r.v2 * drawH;
    const distMm = Math.hypot((r.u2 - r.u1) * physW, (r.v2 - r.v1) * physH);

    ctx.strokeStyle = '#ffd33d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.fillStyle = '#ffd33d';
    ctx.beginPath();
    ctx.arc(x1, y1, 3, 0, Math.PI * 2);
    ctx.arc(x2, y2, 3, 0, Math.PI * 2);
    ctx.fill();

    const label = `${distMm.toFixed(1)} mm`;
    const mx = (x1 + x2) / 2 + 8;
    const my = (y1 + y2) / 2 - 6;
    ctx.font = 'bold 12px -apple-system, sans-serif';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(13, 17, 23, 0.85)';
    ctx.fillRect(mx - 4, my - 12, tw + 8, 17);
    ctx.fillStyle = '#ffd33d';
    ctx.fillText(label, mx, my);
  });
}

function renderAll2D() {
  if (!volume) return;
  const { data, dims, spacing } = volume;
  const [X, Y, Z] = dims;
  const [sx, sy, sz] = spacing;

  drawSliceOnCanvas(
    'axial',
    X,
    Y,
    X * sx,
    Y * sy,
    (x, y) => data[idxZ * Y * X + y * X + x],
    idxX / (X - 1),
    idxY / (Y - 1),
    'rgba(240, 136, 62, 0.55)',
    'rgba(126, 231, 135, 0.55)'
  );
  axialInfo.textContent = `Z: ${idxZ + 1} / ${Z}`;
  axialSlider.value = idxZ;

  drawSliceOnCanvas(
    'coronal',
    X,
    Z,
    X * sx,
    Z * sz,
    (x, z) => data[(Z - 1 - z) * Y * X + idxY * X + x],
    idxX / (X - 1),
    1 - idxZ / (Z - 1),
    'rgba(240, 136, 62, 0.55)',
    'rgba(88, 166, 255, 0.55)'
  );
  coronalInfo.textContent = `Y: ${idxY + 1} / ${Y}`;
  coronalSlider.value = idxY;

  drawSliceOnCanvas(
    'sagittal',
    Y,
    Z,
    Y * sy,
    Z * sz,
    (y, z) => data[(Z - 1 - z) * Y * X + y * X + idxX],
    idxY / (Y - 1),
    1 - idxZ / (Z - 1),
    'rgba(126, 231, 135, 0.55)',
    'rgba(88, 166, 255, 0.55)'
  );
  sagittalInfo.textContent = `X: ${idxX + 1} / ${X}`;
  sagittalSlider.value = idxX;

  update3DClipping();
}

// --- 3D Raymarching Volume Renderer (4 Clinical Modes + Solid Cut-Planes) ---
function build3DVolume() {
  if (!volume) return;
  const { data, dims, spacing } = volume;
  const [X, Y, Z] = dims;
  const [sx, sy, sz] = spacing;

  if (volumeMesh) {
    scene.remove(volumeMesh);
    volumeMesh.geometry.dispose();
    volumeMaterial.dispose();
    volumeTexture.dispose();
  }

  const u8 = new Uint8Array(data.length);
  const low = Math.max(volume.min, defaultWC - defaultWW * 0.6);
  const high = Math.min(volume.max, defaultWC + defaultWW * 0.8);
  const range = Math.max(1, high - low);
  for (let i = 0; i < data.length; i++) {
    const norm = (data[i] - low) / range;
    u8[i] = Math.max(0, Math.min(255, Math.round(norm * 255)));
  }

  volumeTexture = new THREE.Data3DTexture(u8, X, Y, Z);
  volumeTexture.format = THREE.RedFormat;
  volumeTexture.type = THREE.UnsignedByteType;
  volumeTexture.minFilter = THREE.LinearFilter;
  volumeTexture.magFilter = THREE.LinearFilter;
  volumeTexture.generateMipmaps = false;
  volumeTexture.unpackAlignment = 1;
  volumeTexture.needsUpdate = true;

  const physX = X * sx;
  const physY = Y * sy;
  const physZ = Z * sz;
  const maxPhys = Math.max(physX, physY, physZ);
  const boxScale = new THREE.Vector3(physX / maxPhys, physZ / maxPhys, physY / maxPhys);

  thresholdSlider.value = '0.12';
  renderMode.value = '0';

  volumeMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uVolume: { value: volumeTexture },
      uBoxScale: { value: boxScale },
      uThreshold: { value: 0.12 },
      uClipPos: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
      uClipEnabled: { value: new THREE.Vector3(0, 0, 0) },
      uMode: { value: 0 },
    },
    vertexShader: `
      uniform vec3 uBoxScale;
      out vec3 vOrigin;
      out vec3 vDirection;
      void main() {
        vOrigin = cameraPosition / uBoxScale;
        vDirection = position - vOrigin;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      precision highp sampler3D;
      uniform sampler3D uVolume;
      uniform float uThreshold;
      uniform vec3 uClipPos;
      uniform vec3 uClipEnabled;
      uniform int uMode;
      in vec3 vOrigin;
      in vec3 vDirection;
      out vec4 fragColor;

      vec2 hitBox(vec3 orig, vec3 dir) {
        vec3 invDir = 1.0 / dir;
        vec3 tminTmp = (-0.5 - orig) * invDir;
        vec3 tmaxTmp = (0.5 - orig) * invDir;
        vec3 tmin = min(tminTmp, tmaxTmp);
        vec3 tmax = max(tminTmp, tmaxTmp);
        float t0 = max(tmin.x, max(tmin.y, tmin.z));
        float t1 = min(tmax.x, min(tmax.y, tmax.z));
        return vec2(t0, t1);
      }

      vec3 calcNormal(vec3 tc) {
        float eps = 0.008;
        float dx = texture(uVolume, tc + vec3(eps, 0.0, 0.0)).r - texture(uVolume, tc - vec3(eps, 0.0, 0.0)).r;
        float dy = texture(uVolume, tc + vec3(0.0, eps, 0.0)).r - texture(uVolume, tc - vec3(0.0, eps, 0.0)).r;
        float dz = texture(uVolume, tc + vec3(0.0, 0.0, eps)).r - texture(uVolume, tc - vec3(0.0, 0.0, eps)).r;
        vec3 n = vec3(dx, dz, dy);
        float len = length(n);
        return len > 0.0001 ? normalize(n) : vec3(0.0, 1.0, 0.0);
      }

      vec3 hotMetal(float v) {
        float t = clamp(v * 1.25, 0.0, 1.0);
        return vec3(
          smoothstep(0.0, 0.45, t),
          smoothstep(0.30, 0.80, t),
          smoothstep(0.70, 1.0, t)
        );
      }

      void main() {
        vec3 rayDir = normalize(vDirection);
        vec2 bounds = hitBox(vOrigin, rayDir);
        if (bounds.x > bounds.y) discard;
        bounds.x = max(bounds.x, 0.0);

        const int STEPS = 200;
        float stepSize = (bounds.y - bounds.x) / float(STEPS);
        vec3 p = vOrigin + bounds.x * rayDir;

        // Mode 3: MIP (X-Ray)
        if (uMode == 3) {
          float maxVal = 0.0;
          for (int i = 0; i < STEPS; i++) {
            vec3 tc = vec3(p.x + 0.5, p.z + 0.5, p.y + 0.5);
            bool clipped =
              (uClipEnabled.x > 0.5 && tc.x > uClipPos.x) ||
              (uClipEnabled.y > 0.5 && tc.y > uClipPos.y) ||
              (uClipEnabled.z > 0.5 && tc.z > uClipPos.z);
            if (!clipped) {
              float v = texture(uVolume, tc).r;
              if (v > uThreshold) maxVal = max(maxVal, v);
            }
            p += rayDir * stepSize;
          }
          if (maxVal <= uThreshold) discard;
          fragColor = vec4(vec3(maxVal * 1.15), 1.0);
          return;
        }

        // Modes 0 (Anatomical), 1 (Grayscale), 2 (Hot Metal)
        vec3 lightDir = normalize(vec3(0.6, 0.8, 0.7));
        vec3 viewDir = -rayDir;
        vec4 acc = vec4(0.0);
        bool wasClipped = false;

        for (int i = 0; i < STEPS; i++) {
          vec3 tc = vec3(p.x + 0.5, p.z + 0.5, p.y + 0.5);
          bool clipped =
            (uClipEnabled.x > 0.5 && tc.x > uClipPos.x) ||
            (uClipEnabled.y > 0.5 && tc.y > uClipPos.y) ||
            (uClipEnabled.z > 0.5 && tc.z > uClipPos.z);

          if (!clipped) {
            float val = texture(uVolume, tc).r;

            // Crisp internal slice on cut face
            if (wasClipped && val > uThreshold * 0.7) {
              vec3 sliceCol = (uMode == 2) ? hotMetal(val) : vec3(val * 1.15);
              acc.rgb += (1.0 - acc.a) * sliceCol;
              acc.a = 1.0;
              break;
            }

            if (val > uThreshold) {
              vec3 normal = calcNormal(tc);
              float diff = abs(dot(normal, lightDir));
              vec3 halfVec = normalize(lightDir + viewDir);
              float spec = pow(max(abs(dot(normal, halfVec)), 0.0), 24.0) * 0.35;

              vec3 baseCol;
              if (uMode == 0) {
                baseCol = mix(vec3(0.55, 0.50, 0.48), vec3(0.95, 0.92, 0.88), val);
              } else if (uMode == 1) {
                baseCol = vec3(val * 1.1);
              } else {
                baseCol = hotMetal(val);
              }

              vec3 shaded = baseCol * (0.30 + 0.75 * diff) + vec3(spec);
              float alpha = smoothstep(uThreshold, uThreshold + 0.25, val) * 0.55;
              acc.rgb += (1.0 - acc.a) * shaded * alpha;
              acc.a += (1.0 - acc.a) * alpha;
              if (acc.a > 0.97) break;
            }
          }
          wasClipped = clipped;
          p += rayDir * stepSize;
        }

        if (acc.a < 0.02) discard;
        fragColor = vec4(acc.rgb, acc.a);
      }
    `,
  });

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  volumeMesh = new THREE.Mesh(geometry, volumeMaterial);
  volumeMesh.scale.copy(boxScale);
  scene.add(volumeMesh);

  thresholdSlider.disabled = false;
  renderMode.disabled = false;
  clipX.disabled = false;
  clipY.disabled = false;
  clipZ.disabled = false;

  update3DClipping();
  resizeAll();
}

// --- Series Selection & Volume Packing ---
function selectSeries(index) {
  activeSeriesIndex = index;
  const series = allSeries[index];
  const slices = series.slices;
  const X = series.cols;
  const Y = series.rows;
  const Z = slices.length;

  const data = new Float32Array(X * Y * Z);
  let min = Infinity;
  let max = -Infinity;

  for (let z = 0; z < Z; z++) {
    const px = slices[z].pixels;
    data.set(px, z * Y * X);
    if (slices[z].min < min) min = slices[z].min;
    if (slices[z].max > max) max = slices[z].max;
  }

  const sx = series.pixelSpacing ? series.pixelSpacing[1] : 1;
  const sy = series.pixelSpacing ? series.pixelSpacing[0] : 1;
  const sz = series.zStep || 1;

  volume = { data, dims: [X, Y, Z], spacing: [sx, sy, sz], min, max };

  idxX = Math.floor(X / 2);
  idxY = Math.floor(Y / 2);
  idxZ = Math.floor(Z / 2);

  defaultWC = slices[idxZ].wc;
  defaultWW = slices[idxZ].ww;
  windowCenter = defaultWC;
  windowWidth = defaultWW;
  invert = false;

  Object.values(viewState).forEach((st) => {
    st.zoom = 1;
    st.panX = 0;
    st.panY = 0;
    st.rulers = [];
  });

  axialSlider.disabled = false;
  axialSlider.max = Z - 1;
  coronalSlider.disabled = false;
  coronalSlider.max = Y - 1;
  sagittalSlider.disabled = false;
  sagittalSlider.max = X - 1;

  clipZSlider.disabled = false;
  clipZSlider.max = Z - 1;
  clipYSlider.disabled = false;
  clipYSlider.max = Y - 1;
  clipXSlider.disabled = false;
  clipXSlider.max = X - 1;

  renderInspectorList();
  renderAll2D();
  build3DVolume();
}

function renderInspectorList() {
  seriesListEl.innerHTML = '';
  allSeries.forEach((series, idx) => {
    const card = document.createElement('div');
    card.className = `series-card ${idx === activeSeriesIndex ? 'active' : ''}`;
    const is3DReady = series.slices.length >= 20 && series.has3DPos;
    const spacingText = series.pixelSpacing
      ? `${series.pixelSpacing[0].toFixed(2)} × ${series.pixelSpacing[1].toFixed(2)} mm`
      : 'Unknown';
    const zStepText = series.zStep !== null ? `${series.zStep.toFixed(2)} mm` : 'N/A';

    card.innerHTML = `
      <div class="series-title">
        <span>#${series.seriesNum} ${series.seriesDesc}</span>
        <span class="badge ${is3DReady ? 'ready' : 'small'}">${is3DReady ? '3D Ready' : series.slices.length + ' slices'}</span>
      </div>
      <div class="series-meta">
        Modality: ${series.modality} | Slices: <strong>${series.slices.length}</strong><br/>
        Matrix: ${series.cols} × ${series.rows}<br/>
        Spacing: ${spacingText} | Z: ${zStepText}
      </div>
    `;
    card.addEventListener('click', () => selectSeries(idx));
    seriesListEl.appendChild(card);
  });
}

// --- File Loading (Input + Drag & Drop Folders) ---
async function processFiles(files) {
  if (!files.length) return;
  summaryBox.innerHTML = `Scanning ${files.length} files...`;
  const seriesMap = new Map();
  let parsedCount = 0;

  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseDicomFile(buf, file.name);
      parsedCount++;

      if (!seriesMap.has(parsed.seriesUID)) {
        seriesMap.set(parsed.seriesUID, {
          uid: parsed.seriesUID,
          seriesDesc: parsed.seriesDesc,
          seriesNum: parsed.seriesNum,
          modality: parsed.modality,
          rows: parsed.rows,
          cols: parsed.cols,
          pixelSpacing: parsed.pixelSpacing,
          slices: [],
        });
      }
      seriesMap.get(parsed.seriesUID).slices.push(parsed);
    } catch {
      // Skip non-DICOM files silently
    }
  }

  if (!parsedCount) {
    summaryBox.innerHTML = 'No valid DICOM files found.';
    return;
  }

  allSeries = Array.from(seriesMap.values()).map((series) => {
    const has3DPos = series.slices.every((s) => s.slicePos !== null);
    series.has3DPos = has3DPos;
    if (has3DPos) series.slices.sort((a, b) => a.slicePos - b.slicePos);
    else series.slices.sort((a, b) => a.instanceNum - b.instanceNum);

    series.zStep = null;
    if (has3DPos && series.slices.length > 1) {
      const diffs = [];
      for (let i = 1; i < series.slices.length; i++) {
        diffs.push(Math.abs(series.slices[i].slicePos - series.slices[i - 1].slicePos));
      }
      diffs.sort((a, b) => a - b);
      series.zStep = diffs[Math.floor(diffs.length / 2)];
    }
    return series;
  });

  allSeries.sort((a, b) => b.slices.length - a.slices.length);
  summaryBox.innerHTML = `<strong>Parsed:</strong> ${parsedCount} / ${files.length} files<br/><strong>Series:</strong> ${allSeries.length}`;
  selectSeries(0);
}

dicomInput.addEventListener('change', (e) => processFiles(Array.from(e.target.files)));

async function readEntryFiles(entry) {
  if (entry.isFile) {
    return new Promise((resolve) => entry.file((f) => resolve([f]), () => resolve([])));
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const entries = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
    const nested = await Promise.all(entries.map(readEntryFiles));
    return nested.flat();
  }
  return [];
}

let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  dropOverlay.classList.add('visible');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragCounter--;
  if (dragCounter <= 0) {
    dragCounter = 0;
    dropOverlay.classList.remove('visible');
  }
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragCounter = 0;
  dropOverlay.classList.remove('visible');

  const items = Array.from(e.dataTransfer.items || []);
  const entries = items.map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const nested = await Promise.all(entries.map(readEntryFiles));
    processFiles(nested.flat());
  } else {
    processFiles(Array.from(e.dataTransfer.files || []));
  }
});

// --- 2D Panel Interactions ---
function canvasToNormalized(planeKey, clientX, clientY) {
  const st = viewState[planeKey];
  if (!st.rect) return null;
  const bounds = st.canvas.getBoundingClientRect();
  const mx = clientX - bounds.left;
  const my = clientY - bounds.top;
  const u = (mx - st.rect.drawX) / st.rect.drawW;
  const v = (my - st.rect.drawY) / st.rect.drawH;
  return { u, v };
}

function navigateFromPlane(planeKey, clientX, clientY) {
  if (!volume) return;
  const uv = canvasToNormalized(planeKey, clientX, clientY);
  if (!uv) return;
  const u = Math.max(0, Math.min(1, uv.u));
  const v = Math.max(0, Math.min(1, uv.v));
  const [X, Y, Z] = volume.dims;

  if (planeKey === 'axial') {
    idxX = Math.round(u * (X - 1));
    idxY = Math.round(v * (Y - 1));
  } else if (planeKey === 'coronal') {
    idxX = Math.round(u * (X - 1));
    idxZ = Math.round((1 - v) * (Z - 1));
  } else if (planeKey === 'sagittal') {
    idxY = Math.round(u * (Y - 1));
    idxZ = Math.round((1 - v) * (Z - 1));
  }
  renderAll2D();
}

let dragInfo = null;

['axial', 'coronal', 'sagittal'].forEach((planeKey) => {
  const st = viewState[planeKey];
  const c = st.canvas;

  c.addEventListener('contextmenu', (e) => e.preventDefault());

  c.addEventListener('mousedown', (e) => {
    if (!volume) return;
    let mode = activeTool;
    if (e.button === 2) mode = 'zoom';
    else if (e.button === 1) mode = 'pan';

    if (mode === 'crosshair') {
      dragInfo = { planeKey, mode: 'crosshair' };
      navigateFromPlane(planeKey, e.clientX, e.clientY);
    } else if (mode === 'ruler') {
      const uv = canvasToNormalized(planeKey, e.clientX, e.clientY);
      if (!uv) return;
      const ruler = { u1: uv.u, v1: uv.v, u2: uv.u, v2: uv.v };
      st.rulers.push(ruler);
      dragInfo = { planeKey, mode: 'ruler', ruler };
      renderAll2D();
    } else {
      dragInfo = { planeKey, mode, lastX: e.clientX, lastY: e.clientY };
    }
  });

  c.addEventListener('mousemove', (e) => {
    if (!volume) return;
    const uv = canvasToNormalized(planeKey, e.clientX, e.clientY);
    if (!uv || uv.u < 0 || uv.u > 1 || uv.v < 0 || uv.v > 1) {
      st.readout.style.display = 'none';
      return;
    }
    const [X, Y, Z] = volume.dims;
    const [sx, sy, sz] = volume.spacing;
    let vx = idxX, vy = idxY, vz = idxZ;
    if (planeKey === 'axial') {
      vx = Math.round(uv.u * (X - 1));
      vy = Math.round(uv.v * (Y - 1));
    } else if (planeKey === 'coronal') {
      vx = Math.round(uv.u * (X - 1));
      vz = Math.round((1 - uv.v) * (Z - 1));
    } else if (planeKey === 'sagittal') {
      vy = Math.round(uv.u * (Y - 1));
      vz = Math.round((1 - uv.v) * (Z - 1));
    }
    const val = volume.data[vz * Y * X + vy * X + vx];
    st.readout.textContent = `(${(vx * sx).toFixed(1)}, ${(vy * sy).toFixed(1)}, ${(vz * sz).toFixed(1)}) mm | Val: ${Math.round(val)}`;
    st.readout.style.display = 'block';
  });

  c.addEventListener('mouseleave', () => {
    st.readout.style.display = 'none';
  });

  c.addEventListener('wheel', (e) => {
    if (!volume) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? 1 : -1;
    if (planeKey === 'axial') idxZ = Math.max(0, Math.min(volume.dims[2] - 1, idxZ + delta));
    else if (planeKey === 'coronal') idxY = Math.max(0, Math.min(volume.dims[1] - 1, idxY + delta));
    else if (planeKey === 'sagittal') idxX = Math.max(0, Math.min(volume.dims[0] - 1, idxX + delta));
    renderAll2D();
  }, { passive: false });
});

window.addEventListener('mousemove', (e) => {
  if (!dragInfo || !volume) return;
  const { planeKey, mode } = dragInfo;
  const st = viewState[planeKey];

  if (mode === 'crosshair') {
    navigateFromPlane(planeKey, e.clientX, e.clientY);
  } else if (mode === 'ruler') {
    const uv = canvasToNormalized(planeKey, e.clientX, e.clientY);
    if (uv) {
      dragInfo.ruler.u2 = uv.u;
      dragInfo.ruler.v2 = uv.v;
      renderAll2D();
    }
  } else if (mode === 'wl') {
    windowWidth = Math.max(1, windowWidth + (e.clientX - dragInfo.lastX) * 2);
    windowCenter += (e.clientY - dragInfo.lastY) * 2;
    dragInfo.lastX = e.clientX;
    dragInfo.lastY = e.clientY;
    renderAll2D();
  } else if (mode === 'zoom') {
    st.zoom = Math.max(0.4, Math.min(8, st.zoom * (1 - (e.clientY - dragInfo.lastY) * 0.008)));
    dragInfo.lastY = e.clientY;
    renderAll2D();
  } else if (mode === 'pan') {
    st.panX += e.clientX - dragInfo.lastX;
    st.panY += e.clientY - dragInfo.lastY;
    dragInfo.lastX = e.clientX;
    dragInfo.lastY = e.clientY;
    renderAll2D();
  }
});

window.addEventListener('mouseup', () => { dragInfo = null; });

// --- Sliders & Buttons ---
axialSlider.addEventListener('input', (e) => { idxZ = Number(e.target.value); renderAll2D(); });
coronalSlider.addEventListener('input', (e) => { idxY = Number(e.target.value); renderAll2D(); });
sagittalSlider.addEventListener('input', (e) => { idxX = Number(e.target.value); renderAll2D(); });

thresholdSlider.addEventListener('input', (e) => {
  if (volumeMaterial) volumeMaterial.uniforms.uThreshold.value = parseFloat(e.target.value);
});
renderMode.addEventListener('change', (e) => {
  if (volumeMaterial) volumeMaterial.uniforms.uMode.value = parseInt(e.target.value, 10);
});
[clipX, clipY, clipZ].forEach((cb) => cb.addEventListener('change', update3DClipping));

clipZSlider.addEventListener('input', (e) => {
  idxZ = Number(e.target.value);
  clipZ.checked = true;
  renderAll2D();
});
clipYSlider.addEventListener('input', (e) => {
  idxY = Number(e.target.value);
  clipY.checked = true;
  renderAll2D();
});
clipXSlider.addEventListener('input', (e) => {
  idxX = Number(e.target.value);
  clipX.checked = true;
  renderAll2D();
});

clearRulersBtn.addEventListener('click', () => {
  Object.values(viewState).forEach((st) => { st.rulers = []; });
  renderAll2D();
});

invertBtn.addEventListener('click', () => { invert = !invert; renderAll2D(); });

resetBtn.addEventListener('click', () => {
  windowCenter = defaultWC;
  windowWidth = defaultWW;
  invert = false;
  clipX.checked = false;
  clipY.checked = false;
  clipZ.checked = false;
  renderMode.value = '0';
  if (volumeMaterial) volumeMaterial.uniforms.uMode.value = 0;
  Object.values(viewState).forEach((st) => {
    st.zoom = 1;
    st.panX = 0;
    st.panY = 0;
    st.rulers = [];
  });
  update3DClipping();
  camera.position.set(1.6, 1.1, 1.6);
  controls.reset();
  renderAll2D();
});

// --- AI 3D Brain & Structure Isolation UI ---
const buildAtlasBtn = document.getElementById('buildAtlasBtn');
const view3dMode = document.getElementById('view3dMode');
let isolatedLayerName = null;

// Floating BrainFacts-style Anatomy HUD inside the 3D viewport
const atlasHud = document.createElement('div');
atlasHud.style.cssText = `
  position: absolute; top: 10px; right: 10px; z-index: 20;
  background: rgba(13, 17, 23, 0.85); border: 1px solid #30363d;
  border-radius: 8px; padding: 8px 10px; color: #e6edf3;
  font-size: 12px; min-width: 150px; display: none;
`;
vol3dContainer.style.position = 'relative';
vol3dContainer.appendChild(atlasHud);

function renderAtlasHud() {
  if (!currentAtlas || view3dMode?.value !== 'atlas') {
    atlasHud.style.display = 'none';
    return;
  }
  const layers = getAtlasLayers(currentAtlas);
  atlasHud.style.display = 'block';
  atlasHud.innerHTML = `
    <div style="font-weight:600; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center;">
      <span>Structures</span>
      <button id="showAllStructures" style="font-size:10px; background:#21262d; color:#e6edf3; border:1px solid #30363d; border-radius:4px; padding:2px 6px; cursor:pointer;">All</button>
    </div>
    ${layers.map((l) => `
      <div data-layer="${l.name}" style="
        display:flex; align-items:center; gap:6px; padding:4px 6px; border-radius:4px; cursor:pointer;
        background: ${isolatedLayerName === l.name ? '#1f6feb44' : 'transparent'};
      ">
        <span style="width:10px; height:10px; border-radius:50%; background:${l.hex}; display:inline-block;"></span>
        <span>${l.label}</span>
      </div>
    `).join('')}
  `;

  atlasHud.querySelector('#showAllStructures')?.addEventListener('click', () => {
    isolatedLayerName = null;
    isolateLayer(currentAtlas, null);
    renderAtlasHud();
  });

  atlasHud.querySelectorAll('[data-layer]').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.layer;
      isolatedLayerName = isolatedLayerName === name ? null : name;
      isolateLayer(currentAtlas, isolatedLayerName);
      renderAtlasHud();
    });
  });
}

function set3DViewMode(mode) {
  if (view3dMode) view3dMode.value = mode;
  if (volumeMesh) volumeMesh.visible = mode === 'volume';
  if (currentAtlas) currentAtlas.visible = mode === 'atlas';
  renderAtlasHud();
}

view3dMode?.addEventListener('change', (e) => set3DViewMode(e.target.value));

// Click directly on the 3D Brain to isolate a structure
renderer.domElement.addEventListener('click', (e) => {
  if (view3dMode?.value !== 'atlas' || !currentAtlas) return;
  const hit = pickAtlasLayer(e, camera, renderer, currentAtlas);
  if (hit) {
    isolatedLayerName = isolatedLayerName === hit ? null : hit;
    isolateLayer(currentAtlas, isolatedLayerName);
    renderAtlasHud();
  }
});

buildAtlasBtn?.addEventListener('click', async () => {
  const files = dicomInput?.files;
  if (!files || files.length < 10) {
    alert('Please load a DICOM folder (at least 10 .dcm slices) first.');
    return;
  }

  buildAtlasBtn.disabled = true;
  buildAtlasBtn.textContent = 'Running AI...';

  try {
    currentAtlas = await build3DAtlas(files, scene, renderer);
    isolatedLayerName = null;
    update3DClipping();
    if (view3dMode) view3dMode.disabled = false;
    set3DViewMode('atlas');
    buildAtlasBtn.textContent = 'AI 3D Brain';
  } catch (err) {
    console.error(err);
    alert('AI 3D Brain failed. Make sure the FastAPI backend is running on port 8000.');
    buildAtlasBtn.textContent = 'AI 3D Brain';
  } finally {
    buildAtlasBtn.disabled = false;
  }
});