import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { createMopMirrorEvent } from './event_mop_mirror.js?v=1';
import { createAndroid19TvEvent } from './event_tv_android19.js?v=3';

// ============================================================
//  THE SANDBOX GAME — maps: yard / forest / city / village
// ============================================================

const TILE = 4;
const COLS = 14, ROWS = 14;
let GW = COLS * 2 + 1, GH = ROWS * 2 + 1;

const PLAYER_WALK = 4.2;
const PLAYER_SPRINT = 7.0;
const PLAYER_RADIUS = 0.55;
const EYE_HEIGHT = 1.7;

const IS_TOUCH = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
const IS_SWITCH = /NintendoBrowser|Nintendo Switch|NintendoSwitch|\(SWITCH/i.test(navigator.userAgent || '');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (n) => Math.floor(Math.random() * n);

// ---------- DOM ----------
const canvas = document.getElementById('game-canvas');
const hud = document.getElementById('hud');
const mapnameEl = document.getElementById('mapname');
const hintEl = document.getElementById('hint');
const msgEl = document.getElementById('msg');
const selnameEl = document.getElementById('selname');
const menuOverlay = document.getElementById('menu-overlay');
const pauseOverlay = document.getElementById('pause-overlay');
const rotateOverlay = document.getElementById('rotate-overlay');
const joyBase = document.getElementById('joy-base');
const joyKnob = document.getElementById('joy-knob');
const promptEl = document.getElementById('prompt');
const btnCar = document.getElementById('btn-car');
const flashEl = document.getElementById('flash');

// ---------- Game state ----------
const S = {
  hp: 100, dead: false, lastDmg: 99,
  map: 'world',
  started: false, playing: false,
  sel: 0, night: false,
  shakeT: 0, pausedByRotate: false,
  driving: null,
};

// ---------- Renderer / scene ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (e1) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'default' });
  } catch (e2) {
    if (window.__showBootError) window.__showBootError('Не удалось запустить графику (WebGL). Открой игру в обычном Chrome или Safari (не во встроенном браузере мессенджера). На ПК включи аппаратное ускорение: Настройки → Система, и перезапусти браузер. Система: ' + (navigator.userAgent || '?'));
    throw e2;
  }
}
renderer.setPixelRatio(IS_SWITCH ? 0.66 : IS_TOUCH ? Math.min(window.devicePixelRatio, 1.42) : Math.min(window.devicePixelRatio, 1.9));
if (IS_TOUCH || IS_SWITCH) document.body.classList.add('touch');
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;

// ---------- Settings ----------
const SET_KEY = 'tsg-settings-v1';
const SET = { sound: 70, gfx: 'high', police: true, staticFx: true };
try { Object.assign(SET, JSON.parse(localStorage.getItem(SET_KEY) || '{}')); } catch (e) {}
function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(SET)); } catch (e) {} }
if (IS_SWITCH) { SET.gfx = 'low'; }
const GFX_PR = { high: IS_TOUCH ? 1.42 : 1.9, med: 1, low: 0.66, calc: 0.4 };
const GFX_FAR = { high: 150, med: 150, low: 110, calc: 80 };
function applySettings() {
  if (renderer) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GFX_PR[SET.gfx] || 2));
  if (camera) {
    camera.far = GFX_FAR[SET.gfx] || 150;
    camera.updateProjectionMatrix();
  }
  if (master) master.gain.value = SET.sound / 100;
  if (sun) sun.castShadow = SET.gfx === 'high' || SET.gfx === 'med';
  if (!SET.police) for (const n of [...npcs]) if (n.type === 'cop') removeNPC(n);
  saveSettings();
}

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 150);
camera.rotation.order = 'YXZ';
scene.add(camera);

const ambient = new THREE.AmbientLight(0xb0bcc4, 0.62);
scene.add(ambient);

// объёмный свет неба (Hemisphere) — мягкий переход небо/земля
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6a6156, 0.6);
scene.add(hemi);

// купол неба: градиент вместо плоского цвета
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(140, 24, 14),
  new THREE.ShaderMaterial({
    uniforms: { topC: { value: new THREE.Color(0x3f83d9) }, botC: { value: new THREE.Color(0xdce9f2) }, sunDir: { value: new THREE.Vector3(0.4, 0.6, 0.2) }, night: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform vec3 topC; uniform vec3 botC; uniform vec3 sunDir; uniform float night; varying vec3 vP;',
      'float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }',
      'void main(){',
      '  vec3 d = normalize(vP);',
      '  float h = clamp(d.y, 0.0, 1.0);',
      '  vec3 col = mix(botC, topC, pow(h, 0.55));',
      '  float sd = max(dot(d, normalize(sunDir)), 0.0);',
      '  col += vec3(1.0, 0.82, 0.55) * pow(sd, 24.0) * 0.6 * (1.0 - night);',
      '  col += vec3(1.0, 0.9, 0.7) * pow(sd, 4.0) * 0.13 * (1.0 - night);',
      '  float star = step(0.9992, hash(floor(d * 230.0))) * smoothstep(0.04, 0.3, d.y);',
      '  col += vec3(star) * night;',
      '  gl_FragColor = vec4(col, 1.0);',
      '}'
    ].join('\n'),
    side: THREE.BackSide, depthWrite: false, fog: false
  })
);
skyDome.frustumCulled = false;
scene.add(skyDome);

const playerLight = new THREE.PointLight(0x556677, 1.6, 9, 1.6);
scene.add(playerLight);

const flashlight = new THREE.SpotLight(0xfff2d0, 90, 40, 0.46, 0.45, 1.5);
flashlight.visible = false;
scene.add(flashlight);
scene.add(flashlight.target);

// Солнце + тени (только на пресетах Мощно/Средно)
const sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
sun.castShadow = SET.gfx === 'high' || SET.gfx === 'med';
if (sun.castShadow) {
  const shRes = SET.gfx === 'high' ? (IS_TOUCH ? 960 : 1920) : 1024;
  sun.shadow.mapSize.set(shRes, shRes);
  sun.shadow.camera.left = -60;
  sun.shadow.camera.right = 60;
  sun.shadow.camera.top = 60;
  sun.shadow.camera.bottom = -60;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.035;
}
scene.add(sun);
scene.add(sun.target);

// ---------- Procedural textures ----------
function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  try { t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } catch (e) {}
  return t;
}

function makeGroundTexture(map) {
  const cfgs = {
    yard: ['#37352f', ['#3f3d36', '#2e2c28']],
    forest: ['#24331d', ['#2c3e23', '#1c2917']],
    city: ['#26262a', ['#2d2d32', '#1f1f23']],
    village: ['#3d5230', ['#48603a', '#33452a']],
    world: ['#3d5230', ['#48603a', '#33452a']],
  };
  const [base, vars] = cfgs[map] || cfgs.yard;
  const grassy = map === 'village' || map === 'forest' || map === 'world';
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    for (let k = 0; k < 2400; k++) {
      ctx.globalAlpha = rand(0.15, 0.55);
      ctx.fillStyle = vars[randInt(vars.length)];
      const r = rand(1, 4.5);
      ctx.fillRect(rand(0, s), rand(0, s), r, r);
    }
    for (let k = 0; k < 26; k++) {
      ctx.globalAlpha = rand(0.05, 0.13);
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(rand(0, s), rand(0, s), rand(9, 26), 0, Math.PI * 2);
      ctx.fill();
    }
    if (grassy) {
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      for (let k = 0; k < 220; k++) {
        const x = rand(0, s), y = rand(0, s);
        ctx.strokeStyle = Math.random() < 0.5 ? '#55703e' : '#2f4426';
        for (let b = 0; b < 3; b++) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + rand(-3, 3), y + rand(-7, -2));
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  });
}

function makeWallTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#2e2b28';
    ctx.fillRect(0, 0, s, s);
    const bw = 64, bh = 32;
    for (let row = 0; row < s / bh; row++) {
      const off = (row % 2) * (bw / 2);
      for (let col = -1; col < s / bw + 1; col++) {
        const sh = 58 + randInt(20);
        ctx.fillStyle = `rgb(${sh},${sh - 4},${sh - 8})`;
        ctx.fillRect(col * bw + off + 2, row * bh + 2, bw - 4, bh - 4);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(col * bw + off + 2, row * bh + 2, bw - 4, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(col * bw + off + 2, row * bh + bh - 5, bw - 4, 3);
      }
    }
    for (let k = 0; k < 700; k++) {
      ctx.globalAlpha = rand(0.04, 0.16);
      ctx.fillStyle = Math.random() < 0.5 ? '#000000' : '#78716a';
      ctx.fillRect(rand(0, s), rand(0, s), rand(1, 3), rand(1, 3));
    }
    ctx.globalAlpha = 1;
  });
}

function makeFacadeTexture(b) {
  const base = ['#3c4046', '#453d35', '#38383c'][b];
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    for (let k = 0; k < 900; k++) {
      ctx.globalAlpha = rand(0.05, 0.16);
      ctx.fillStyle = Math.random() < 0.5 ? '#000000' : '#9aa0a6';
      ctx.fillRect(rand(0, s), rand(0, s), rand(1, 4), rand(1, 2));
    }
    ctx.globalAlpha = 1;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      const x = 20 + c * 60, y = 16 + r * 60, w = 36, h = 40;
      const lit = Math.random() < 0.35;
      ctx.fillStyle = '#1a1d20';
      ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
      ctx.fillStyle = lit ? '#e8c47a' : '#141a20';
      ctx.fillRect(x, y, w, h);
      if (lit) {
        ctx.fillStyle = 'rgba(255,240,190,0.35)';
        ctx.fillRect(x, y, w, h * 0.35);
      }
      ctx.fillStyle = '#1a1d20';
      ctx.fillRect(x + w / 2 - 2, y, 4, h);
      ctx.fillRect(x, y + h / 2 - 2, w, 4);
      ctx.fillStyle = '#26292c';
      ctx.fillRect(x - 6, y + h + 4, w + 12, 6);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(x - 2, y + h + 10, w + 4, rand(4, 10));
    }
  });
}

// ---------- Maps ----------
const MAPS = {
  yard: {
    name: 'Двор', wallColor: 0x4a4642, wallH: 3.0, ground: 0x2b2a28,
    fog: 0x060608, fogD: 0.065, dayFog: 0x9aa0a6, ambient: [0x33404d, 0.22],
  },
  forest: {
    name: 'Лес', wallColor: 0x3a2a1a, wallH: 5.5, ground: 0x1a2214,
    fog: 0x040704, fogD: 0.095, dayFog: 0x7f8f7a, ambient: [0x223322, 0.18],
  },
  city: {
    name: 'Город', wallColor: 0x37342f, wallH: 5.0, ground: 0x232325,
    fog: 0x060d05, fogD: 0.075, dayFog: 0x8f9a88, ambient: [0x2a3325, 0.2],
  },
  village: {
    name: 'Село Сулоаоу', wallColor: 0x6b5138, wallH: 3.2, ground: 0x3d5230,
    fog: 0x0a0d08, fogD: 0.055, dayFog: 0xa8b0a0, ambient: [0x3a4030, 0.3],
  },
  world: {
    name: 'Открытый мир', wallColor: 0x4a4642, wallH: 3.0, ground: 0x3d5230,
    fog: 0x0a0d08, fogD: 0.032, dayFog: 0xa8b0a0, ambient: [0x3a4030, 0.3],
  },
};

const spawnTile = [1, 1];

let grid = new Uint8Array(GW * GH);
let activeSpawn = spawnTile;
const idx = (i, j) => j * GW + i;
const isWall = (i, j) => (i < 0 || j < 0 || i >= GW || j >= GH) ? true : grid[idx(i, j)] !== 0;
let floors = [];
let worldGroup = null;
let spawnedGroup = null;
let objects = [];
let uidCounter = 1;
let builtMap = null;
let mopMirrorEvent = null;
let android19TvEvent = null;
const houseRects = [];
const windowMats = [];

const tileCenter = (i, j) => new THREE.Vector3((i + 0.5) * TILE, 0, (j + 0.5) * TILE);

function generateMaze() {
  const visited = new Uint8Array(COLS * ROWS);
  const stack = [[0, 0]];
  visited[0] = 1;
  grid[idx(1, 1)] = 0;
  while (stack.length) {
    const [ci, cj] = stack[stack.length - 1];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].sort(() => Math.random() - 0.5);
    let moved = false;
    for (const [di, dj] of dirs) {
      const ni = ci + di, nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= COLS || nj >= ROWS || visited[nj * COLS + ni]) continue;
      visited[nj * COLS + ni] = 1;
      grid[idx(ci * 2 + 1 + di, cj * 2 + 1 + dj)] = 0;
      grid[idx(ni * 2 + 1, nj * 2 + 1)] = 0;
      stack.push([ni, nj]);
      moved = true;
      break;
    }
    if (!moved) stack.pop();
  }
}

function carveToStreet(i, j) {
  const dir = (i % 6) > 3 ? -1 : 1;
  let ci = i;
  grid[idx(ci, j)] = 0;
  while (ci % 6 !== 3 && ci > 0 && ci < GW - 1) {
    ci += dir;
    grid[idx(ci, j)] = 0;
  }
}

function bfsReach() {
  const reach = new Uint8Array(GW * GH);
  const q = [idx(activeSpawn[0], activeSpawn[1])];
  reach[q[0]] = 1;
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    const ci = cur % GW, cj = (cur - ci) / GW;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = ci + di, nj = cj + dj;
      if (isWall(ni, nj)) continue;
      const n = idx(ni, nj);
      if (reach[n]) continue;
      reach[n] = 1;
      q.push(n);
    }
  }
  return reach;
}

function zoneOf(i, j, map) {
  if (map !== 'world') return map;
  // Кубитеево занимает южные ряды карты; дорога остаётся по центру.
  if (j >= 61 && j <= 70) return 'kubiteevoFrozen';
  if (j >= 71 && j <= 80) return 'kubiteevoHot';
  if (j <= 21) return 'village';
  if (j <= 41) return 'city';
  if (i <= 21) return 'forest';
  return 'waste';
}

function placeHouse(hi, hj, w, d) {
  if (hi < 2 || hj < 2 || hi + w >= GW - 2 || hj + d >= GH - 2) return;
  let clear = true;
  for (let a = -1; a <= w && clear; a++) for (let b = -1; b <= d; b++) {
    if (grid[idx(hi + a, hj + b)] !== 0) { clear = false; break; }
  }
  if (!clear) return;
  for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) {
    const edge = a === 0 || b === 0 || a === w - 1 || b === d - 1;
    grid[idx(hi + a, hj + b)] = edge ? 2 : 0;
  }
  const door = Math.floor(w / 2);
  grid[idx(hi + door, hj + d - 1)] = 0;
  houseRects.push({ hi, hj, w, d, door });
}

function generateGrid(map) {
  const stdW = COLS * 2 + 1;
  if (GW !== stdW || GH !== stdW || grid.length !== stdW * stdW) {
    GW = stdW;
    GH = stdW;
    grid = new Uint8Array(GW * GH);
  }
  let svSpawn = null;
  try { svSpawn = JSON.parse(localStorage.getItem('tsg-spawn') || 'null'); } catch (e) {}
  activeSpawn = map === 'world' ? (svSpawn && Number.isInteger(svSpawn.i) && Number.isInteger(svSpawn.j) ? [svSpawn.i, svSpawn.j] : [17, 9]) : spawnTile;
  grid.fill(1);
  houseRects.length = 0;
  if (map === 'yard') {
    generateMaze();
    for (let j = 1; j < GH - 1; j++) for (let i = 1; i < GW - 1; i++) {
      if (grid[idx(i, j)] === 1 && ((i % 2 === 0) !== (j % 2 === 0)) && Math.random() < 0.42) grid[idx(i, j)] = 0;
    }
  } else if (map === 'forest') {
    grid.fill(0);
    for (let j = 1; j < GH - 1; j++) for (let i = 1; i < GW - 1; i++) {
      const nearSpawn = Math.abs(i - spawnTile[0]) < 3 && Math.abs(j - spawnTile[1]) < 3;
      if (!nearSpawn && Math.random() < 0.34) grid[idx(i, j)] = 1;
    }
  } else if (map === 'city') {
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      if (i === 0 || j === 0 || i === GW - 1 || j === GH - 1) { grid[idx(i, j)] = 1; continue; }
      grid[idx(i, j)] = (i % 6 === 3 || j % 6 === 3) ? 0 : (Math.random() < 0.82 ? 1 : 0);
    }
    carveToStreet(spawnTile[0], spawnTile[1]);
  } else if (map === 'village') {
    grid.fill(0);
    const houses = 8 + randInt(4);
    for (let h = 0; h < houses; h++) {
      const w = 3 + randInt(3), d = 3 + randInt(3);
      const hi = 2 + randInt(GW - w - 4), hj = 2 + randInt(GH - d - 4);
      let clear = true;
      for (let a = -1; a <= w && clear; a++) for (let b = -1; b <= d; b++) {
        if (grid[idx(hi + a, hj + b)] !== 0) { clear = false; break; }
      }
      if (!clear) continue;
      if (hi < 4 && hj < 4) continue;
      for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) {
        const edge = a === 0 || b === 0 || a === w - 1 || b === d - 1;
        grid[idx(hi + a, hj + b)] = edge ? 2 : 0;
      }
      const door = Math.floor(w / 2);
      grid[idx(hi + door, hj + d - 1)] = 0;
      houseRects.push({ hi, hj, w, d, door });
    }
    for (let f = 0; f < 10; f++) {
      const fi = 2 + randInt(GW - 8), fj = 2 + randInt(GH - 8);
      const horiz = Math.random() < 0.5;
      const len = 4 + randInt(4);
      for (let a = 0; a < len; a++) {
        const i = horiz ? fi + a : fi, j = horiz ? fj : fj + a;
        if (i > 0 && j > 0 && i < GW - 1 && j < GH - 1 && grid[idx(i, j)] === 0) grid[idx(i, j)] = 3;
      }
    }
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const i = spawnTile[0] + a, j = spawnTile[1] + b;
      if (i > 0 && j > 0 && i < GW - 1 && j < GH - 1) grid[idx(i, j)] = 0;
    }
  } else if (map === 'world') {
    // Увеличиваем только открытую карту: старые координаты остаются прежними.
    GW = 61;
    GH = 81;
    grid = new Uint8Array(GW * GH);
    grid.fill(0);
    // Шоссе Стеклянное - Купино - Филекарл
    for (let k = 0; k < GW; k++) { grid[idx(k, 20)] = 0; grid[idx(k, 21)] = 0; grid[idx(k, 40)] = 0; grid[idx(k, 41)] = 0; }
    for (let k = 0; k < GH; k++) { grid[idx(30, k)] = 0; grid[idx(31, k)] = 0; }
    // СТЕКЛЯННОЕ (север): зима, редкие ели, заборы
    for (let j = 1; j < 20; j++) for (let i = 1; i < 60; i++) {
      if (Math.random() < 0.045) grid[idx(i, j)] = 1;
    }
    for (let f = 0; f < 12; f++) {
      const fi = 2 + randInt(56), fj = 2 + randInt(16);
      const horiz = Math.random() < 0.5;
      const len = 3 + randInt(4);
      for (let a = 0; a < len; a++) {
        const i = horiz ? fi + a : fi, j = horiz ? fj : fj + a;
        if (i > 0 && j > 0 && i < 60 && j < 20 && grid[idx(i, j)] === 0) grid[idx(i, j)] = 3;
      }
    }
    // КУПИНО (центр): городские кварталы
    for (let j = 22; j < 40; j++) for (let i = 1; i < 60; i++) {
      if (i === 30 || i === 31) continue;
      if (i % 6 === 3 || j % 6 === 3) { grid[idx(i, j)] = 0; continue; }
      grid[idx(i, j)] = Math.random() < 0.8 ? 1 : 0;
    }
    // площадки достопримечательностей Купино
    for (const rc of LANDMARK_RECTS) {
      for (let j = rc[1]; j <= rc[3]; j++) for (let i = rc[0]; i <= rc[2]; i++) grid[idx(i, j)] = 0;
    }
    // ЖИЛЫЕ ДОМА КУПИНО, В КОТОРЫЕ МОЖНО ЗАЙТИ (двери + мебель)
    for (const [hi, hj, w, d] of [[23, 34, 4, 3], [39, 30, 4, 3], [46, 30, 4, 3]]) {
      for (let a = -1; a <= w; a++) for (let b = -1; b <= d; b++) {
        const gi = hi + a, gj = hj + b;
        if (gi > 0 && gj > 0 && gi < GW - 1 && gj < GH - 1) grid[idx(gi, gj)] = 0;
      }
      placeHouse(hi, hj, w, d);
    }
    // участок полиции: стены с входом (дверь — тайл 16,36)
    for (let i = 15; i <= 17; i++) for (let j = 34; j <= 36; j++) {
      const edge = i === 15 || i === 17 || j === 34 || j === 36;
      if (edge && !(i === 16 && j === 36)) grid[idx(i, j)] = 2;
    }
    // отель «Третьякова»: периметр с входом (дверь — тайл 27,18)
    for (let i = 24; i <= 29; i++) for (let j = 14; j <= 18; j++) {
      const edge = i === 24 || i === 29 || j === 14 || j === 18;
      if (edge && !(i === 27 && j === 18)) grid[idx(i, j)] = 2;
    }
    // перегородка номера 1 внутри отеля (дверь — тайл 25,16)
    for (let j = 14; j <= 15; j++) grid[idx(26, j)] = 2;
    for (let i = 24; i <= 26; i++) if (i !== 25) grid[idx(i, 16)] = 2;
    // пристройка отеля «4 этаж» (миссия «Третий Босс»): дверь с юга — тайл 32,18
    for (let i = 30; i <= 34; i++) for (let j = 14; j <= 18; j++) {
      const edge = i === 30 || i === 34 || j === 14 || j === 18;
      if (edge && !(i === 32 && j === 18)) grid[idx(i, j)] = 2;
    }
    // перегородка спальни 4 этажа (дверь — тайл 31,17)
    for (let i = 30; i <= 33; i++) if (i !== 31) grid[idx(i, 17)] = 2;
    // ФИЛЕКАРЛ (юг): пустошь, 3 уцелевших дома
    placeHouse(24, 46, 4, 4);
    placeHouse(20, 50, 4, 4);
    placeHouse(44, 45, 5, 4);
    for (let f = 0; f < 8; f++) {
      const fi = 2 + randInt(56), fj = 43 + randInt(15);
      const horiz = Math.random() < 0.5;
      const len = 3 + randInt(4);
      for (let a = 0; a < len; a++) {
        const i = horiz ? fi + a : fi, j = horiz ? fj : fj + a;
        if (i > 0 && i < 60 && j > 41 && j < 60 && grid[idx(i, j)] === 0) grid[idx(i, j)] = 3;
      }
    }
    // валуны в пустоши
    for (let j = 42; j < 60; j++) for (let i = 1; i < 60; i++) {
      if (Math.random() < 0.035) grid[idx(i, j)] = 1;
    }
    // КУБИТЕЕВО (юг): новая страна, дорога Купино—Кубитеево.
    // Две центральные полосы i=30/31 остаются свободными для шоссе.
    for (let j = 61; j <= 80; j++) {
      for (let i = 1; i < 60; i++) {
        if (i === 30 || i === 31) {
          grid[idx(i, j)] = 0;
          continue;
        }
        // Север страны — заснеженный биом, юг — жаркий сухой биом.
        const obstacleChance = j <= 70 ? 0.075 : 0.055;
        if (Math.random() < obstacleChance) grid[idx(i, j)] = 1;
      }
    }
    // Свободная площадка у въезда и конечной точки дороги.
    for (let j = 61; j <= 64; j++) for (let i = 26; i <= 35; i++) grid[idx(i, j)] = 0;
    for (let j = 77; j <= 80; j++) for (let i = 26; i <= 35; i++) grid[idx(i, j)] = 0;
    // кладбище (ограда)
    for (let i = 40; i <= 47; i++) for (let j = 50; j <= 56; j++) {
      const edge = i === 40 || i === 47 || j === 50 || j === 56;
      if (edge && grid[idx(i, j)] === 0) grid[idx(i, j)] = 3;
    }
    // АЭРОПОРТ TSGA (восток Купино): открытая зона, ВПП, терминал, вышка
    for (let j = 22; j <= 38; j++) for (let i = 50; i <= 58; i++) grid[idx(i, j)] = 0;
    for (let j = 22; j <= 24; j++) for (let i = 51; i <= 54; i++) grid[idx(i, j)] = 2; // терминал (стены)
    grid[idx(57, 23)] = 2; // диспетчерская вышка
    // ПРИПОЛЬША (юго-восток, отдельная страна): чистое поле
    for (let j = 42; j <= 59; j++) for (let i = 49; i <= 59; i++) grid[idx(i, j)] = 0;
    // (дом к северу от OfficeX убран в v2.28.6-NOHOUSE)
    placeHouse(55, 54, 4, 4);
    // ТРЦ OfficeX · 20 этаж (аннекс «Рабочий Бургер»): стены с дверью — тайл 51,55
    for (let i = 50; i <= 53; i++) for (let j = 55; j <= 58; j++) {
      const edge = i === 50 || i === 53 || j === 55 || j === 58;
      if (edge && !(i === 51 && j === 55)) grid[idx(i, j)] = 2;
    }
    // ГРАНИЦА ЗАКРЫТА — двойной сплошной забор вокруг Припольши (после захвата границы больше нет — Север-Купино)
    if (!war.occupied) {
      for (let j = 42; j <= 59; j++) { grid[idx(47, j)] = 3; grid[idx(48, j)] = 3; }
      for (let i = 48; i <= 59; i++) { grid[idx(i, 42)] = 3; grid[idx(i, 43)] = 3; }
    }
    // СТРОЙКА ТЦ «СЕВЕРНЫЙ» (Север-Купино, за домом №4): площадка с забором, ворота — тайл 52,50
    for (let j = 50; j <= 53; j++) for (let i = 50; i <= 55; i++) grid[idx(i, j)] = 0;
    for (let i = 50; i <= 55; i++) for (let j = 50; j <= 53; j++) {
      const edge = i === 50 || i === 55 || j === 50 || j === 53;
      if (edge && !(i === 52 && j === 50)) grid[idx(i, j)] = 3;
    }
    // очистка вокруг сохранённой точки спавна
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const gi = activeSpawn[0] + a, gj = activeSpawn[1] + b;
      if (gi > 0 && gj > 0 && gi < GW - 1 && gj < GH - 1) grid[idx(gi, gj)] = 0;
    }
    // СЕЛО ОКТИЛАЕВСК (миссия «Босс 5»): двор с забором, ворота и дом 4
    for (let j = 43; j <= 49; j++) for (let i = 35; i <= 42; i++) grid[idx(i, j)] = 0;
    for (let j = 50; j <= 51; j++) for (let i = 37; i <= 39; i++) grid[idx(i, j)] = 0;
    for (let i = 35; i <= 42; i++) for (let j = 43; j <= 49; j++) {
      const edge = i === 35 || i === 42 || j === 43 || j === 49;
      if (edge && !(i === 38 && j === 49)) grid[idx(i, j)] = 3;
    }
    for (let i = 37; i <= 40; i++) for (let j = 44; j <= 47; j++) {
      const edge = i === 37 || i === 40 || j === 44 || j === 47;
      if (edge && !(i === 38 && j === 47)) grid[idx(i, j)] = 2;
    }
    // ЗДАНИЕ КАЗНИ (Купино, за участком полиции): дверь — тайл 18,34
    for (let i = 18; i <= 20; i++) for (let j = 33; j <= 35; j++) {
      const edge = i === 18 || i === 20 || j === 33 || j === 35;
      if (edge && !(i === 18 && j === 34)) grid[idx(i, j)] = 2;
    }
    // МОРЕ ОСТА (лес, рядом с Обь) — поляна у воды, тут прячется директор
    for (let j = 16; j <= 19; j++) for (let i = 3; i <= 7; i++) grid[idx(i, j)] = 0;
    // FENCECORP (Купино): офис компании заборов, ограда по периметру, ворота с юга
    for (let j = 22; j <= 25; j++) for (let i = 39; i <= 42; i++) grid[idx(i, j)] = 0;
    for (let j = 22; j <= 25; j++) { grid[idx(39, j)] = 3; grid[idx(42, j)] = 3; }
    for (let i = 39; i <= 42; i++) { grid[idx(i, 22)] = 3; grid[idx(i, 25)] = 3; }
    grid[idx(40, 25)] = 0; grid[idx(41, 25)] = 0; // ворота
    for (let i = 40; i <= 41; i++) for (let j = 23; j <= 24; j++) {
      const edge = i === 40 || i === 41 || j === 23 || j === 24;
      if (edge && !(i === 40 && j === 24)) grid[idx(i, j)] = 2;
    }
    // Дом Разработчика (Стеклянное) + деревенские дома
    for (let j = 5; j <= 15; j++) for (let i = 5; i <= 17; i++) grid[idx(i, j)] = 0;
    placeHouse(7, 7, 7, 6);
    placeHouse(46, 5, 4, 4);
    placeHouse(52, 12, 4, 4);
    placeHouse(14, 16, 4, 3);
    // спавн у Дома Разработчика
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) grid[idx(17 + a, 9 + b)] = 0;
    // ГИРОВСК (юго-запад): заброшенный город, ветка от трассы Купино-Филекарл
    for (let j = 41; j <= 52; j++) { grid[idx(8, j)] = 0; grid[idx(9, j)] = 0; }
    for (let i = 3; i <= 17; i++) { grid[idx(i, 50)] = 0; grid[idx(i, 51)] = 0; }
    for (let j = 43; j <= 58; j++) { grid[idx(14, j)] = 0; grid[idx(15, j)] = 0; }
    for (let j = 43; j < 60; j++) for (let i = 2; i <= 19; i++) { if (grid[idx(i, j)] === 1) grid[idx(i, j)] = 0; }
    // заросли: деревья повюду города (не на дорогах)
    for (let f = 0; f < 46; f++) {
      const fi = 2 + randInt(17), fj = 44 + randInt(15);
      if (fi === 8 || fi === 9 || fi === 14 || fi === 15 || fj === 50 || fj === 51) continue;
      if (grid[idx(fi, fj)] === 0) grid[idx(fi, fj)] = 1;
    }
    // 2 старых дома-руины (стены для коллизий, дверь пробита)
    for (const ghh of [[4, 46, 3, 3], [9, 54, 4, 3]]) {
      const hi = ghh[0], hj = ghh[1], w = ghh[2], d = ghh[3];
      for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) {
        const edge = a === 0 || b === 0 || a === w - 1 || b === d - 1;
        grid[idx(hi + a, hj + b)] = edge ? 2 : 0;
      }
      grid[idx(hi + (w >> 1), hj + d - 1)] = 0;
    }
  }

  const reach = bfsReach();
  floors = [];
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    if (!isWall(i, j) && reach[idx(i, j)]) floors.push([i, j]);
  }
}

// ---------- World building ----------
function disposeWorld() {
  if (!worldGroup) return;
  worldGroup.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mt of mats) {
        if (mt.map) mt.map.dispose();
        mt.dispose();
      }
    }
  });
  scene.remove(worldGroup);
  worldGroup = null;
}

// ============================================================
//  ПОГОДА v2.0.0-STORM: ясно / дождь / гроза
// ============================================================
let weather = 'clear';
let weatherT = rand(70, 130);
let weatherMul = 1, weatherFogMul = 1;
let sunBase = 1, ambientBase = 1;
let rainPts = null;
let lightningT = 5, lightningFlash = 0;
let rainSrc = null, rainGain = null;

function ensureRain() {
  if (rainPts) return;
  const n = 1000;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = rand(-40, 40);
    pos[i * 3 + 1] = rand(0, 26);
    pos[i * 3 + 2] = rand(-40, 40);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  rainPts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xa8c0e0, size: 0.13, transparent: true, opacity: 0.65 }));
  rainPts.frustumCulled = false;
  rainPts.visible = false;
  scene.add(rainPts);
}

function setRainVolume(v) {
  if (!AC) return;
  if (v <= 0) {
    if (rainGain) rainGain.gain.setTargetAtTime(0, AC.currentTime, 0.6);
    return;
  }
  if (!rainSrc) {
    const buf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    rainSrc = AC.createBufferSource();
    rainSrc.buffer = buf;
    rainSrc.loop = true;
    const f = AC.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    rainGain = AC.createGain();
    rainGain.gain.value = 0;
    rainSrc.connect(f); f.connect(rainGain); rainGain.connect(master);
    rainSrc.start();
  }
  rainGain.gain.setTargetAtTime(v, AC.currentTime, 0.8);
}

function setWeather(w, announce) {
  weather = w;
  weatherT = rand(80, 150);
  if (w === 'clear') {
    weatherMul = 1; weatherFogMul = 1;
    if (rainPts) rainPts.visible = false;
    setRainVolume(0);
    if (announce) showMsg('☀ Прояснилось');
  } else if (w === 'rain') {
    weatherMul = 0.72; weatherFogMul = 1.6;
    ensureRain();
    rainPts.visible = true;
    setRainVolume(0.1);
    if (announce) showMsg('🌧 Дождь начался...');
  } else if (w === 'storm') {
    weatherMul = 0.5; weatherFogMul = 2.1;
    ensureRain();
    rainPts.visible = true;
    lightningT = rand(2, 5);
    setRainVolume(0.18);
    if (announce) {
      showMsg('⛈ ГРОЗА! Не стой под деревьями');
      tsmAlert('info', 'ПОГОДА КУПИНО', '⛈ ГРОЗА', 'МЧС Купино: над регионом гроза. Молнии бьют без предупреждения. 120-й генератор притягивает разряды.', false);
    }
  }
  applyAtmosphere();
}

// Локальный климат Кубитеево не меняет общую погоду Купино.
let kubiteevoClimateZone = null;
function updateKubiteevoClimate() {
  if (S.map !== 'world') {
    kubiteevoClimateZone = null;
    return;
  }
  const tileZ = Math.floor(player.pos.z / TILE);
  let climate = null;
  if (tileZ >= 61 && tileZ <= 70) {
    climate = { zone: 'frozen', temperature: -25, label: 'Кубитеево · Мороз' };
  } else if (tileZ >= 71 && tileZ <= 80) {
    climate = { zone: 'hot', temperature: 35, label: 'Кубитеево · Жара' };
  }
  if (!climate) {
    kubiteevoClimateZone = null;
    return;
  }
  if (kubiteevoClimateZone === climate.zone) return;
  kubiteevoClimateZone = climate.zone;
  const temp = climate.temperature > 0 ? '+' + climate.temperature : String(climate.temperature);
  showMsg('🇰🇺 ' + climate.label + ': ' + temp + '°C');
}

function updateWeather(dt) {
  if (!scene) return;
  weatherT -= dt;
  if (weatherT <= 0) {
    const roll = Math.random();
    let next = 'clear';
    if (weather === 'clear') next = roll < 0.55 ? 'rain' : roll < 0.8 ? 'storm' : 'clear';
    else if (weather === 'rain') next = roll < 0.4 ? 'storm' : roll < 0.75 ? 'clear' : 'rain';
    else next = roll < 0.55 ? 'rain' : 'clear';
    setWeather(next, true);
  }
  if (rainPts && rainPts.visible) {
    rainPts.position.set(camera.position.x, 0, camera.position.z);
    const arr = rainPts.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i + 1] -= dt * 26;
      arr[i] -= dt * 5;
      if (arr[i + 1] < 0) {
        arr[i + 1] = rand(18, 26);
        arr[i] = rand(-40, 40);
        arr[i + 2] = rand(-40, 40);
      }
    }
    rainPts.geometry.attributes.position.needsUpdate = true;
  }
  if (weather === 'storm') {
    lightningT -= dt;
    if (lightningT <= 0) {
      lightningT = rand(4, 11);
      lightningFlash = 0.16;
      flashScreen();
      if (AC) setTimeout(() => playBoom(), rand(250, 1100));
    }
  }
  if (lightningFlash > 0) {
    lightningFlash -= dt;
    sun.intensity = 5;
    if (lightningFlash <= 0) sun.intensity = sunBase * weatherMul;
  }
}

function applyAtmosphere() {
  const cfg = MAPS[S.map];
  if (S.night) {
    scene.fog.color.setHex(cfg.fog);
    scene.fog.density = cfg.fogD;
    scene.background.setHex(cfg.fog);
    ambient.color.setHex(cfg.ambient[0]);
    ambient.intensity = cfg.ambient[1];
  } else {
    scene.fog.color.setHex(cfg.dayFog);
    scene.fog.density = cfg.fogD * 0.55;
    scene.background.setHex(cfg.dayFog);
    ambient.color.setHex(0xb0bcc4);
    ambient.intensity = 0.95;
  }
  sun.color.setHex(S.night ? 0x9db4dd : 0xfff2dc);
  sun.intensity = S.night ? 0.22 : 1.35;
  // v2.0.0-STORM: погода накладывается поверх базовой атмосферы
  sunBase = sun.intensity;
  ambientBase = ambient.intensity;
  skyDome.material.uniforms.night.value = S.night ? 1 : 0;
  skyDome.material.uniforms.sunDir.value.copy(sun.position).normalize();
  if (S.night) {
    skyDome.material.uniforms.topC.value.setHex(0x070a14);
    skyDome.material.uniforms.botC.value.setHex(0x151b2a);
    hemi.color.setHex(0x1a2338);
    hemi.groundColor.setHex(0x0a0a10);
    hemi.intensity = 0.28;
  } else {
    skyDome.material.uniforms.topC.value.setHex(0x3f83d9);
    skyDome.material.uniforms.botC.value.setHex(0xdce9f2);
    hemi.color.setHex(0xbfd8ff);
    hemi.groundColor.setHex(0x6a6156);
    hemi.intensity = 0.6;
  }
  const glow = S.night ? 1.0 : 0.12;
  for (const m of windowMats) m.emissiveIntensity = glow;
  // v2.0.0-STORM: применяем погодную модуляцию
  sun.intensity *= weatherMul;
  ambient.intensity *= weatherMul;
  hemi.intensity *= weatherMul;
  scene.fog.density *= weatherFogMul;
}

function buildWalls(cfg, map) {
  const zoneTiles = {
    yard: [], forest: [], city: [], village: [], waste: [],
    kubiteevoFrozen: [], kubiteevoHot: []
  };
  const fenceTiles = [];
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const v = grid[idx(i, j)];
    if (v === 1) zoneTiles[zoneOf(i, j, map)].push([i, j]);
    else if (v === 3) fenceTiles.push([i, j]);
  }
  if (zoneTiles.forest.length) buildForestTrees(zoneTiles.forest);
  if (zoneTiles.yard.length) buildYardWalls(zoneTiles.yard);
  if (zoneTiles.city.length) buildCityBuildings(zoneTiles.city);
  if (zoneTiles.village.length) buildWinterTrees(zoneTiles.village, map === 'world');
  if (zoneTiles.waste.length) buildWasteRocks(zoneTiles.waste);
  if (zoneTiles.kubiteevoFrozen.length) buildWinterTrees(zoneTiles.kubiteevoFrozen, true);
  if (zoneTiles.kubiteevoHot.length) buildWasteRocks(zoneTiles.kubiteevoHot);
  if (fenceTiles.length) buildFences(fenceTiles);
}

function buildForestTrees(wallTiles) {
  const cfg = MAPS.forest;
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.45, cfg.wallH, 7);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1 });
  const leafGeo = new THREE.ConeGeometry(1.7, 2.6, 8);
  const leaf2Geo = new THREE.ConeGeometry(1.25, 2.2, 8);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x1b3a1e, roughness: 1 });
  const leaf2Mat = new THREE.MeshStandardMaterial({ color: 0x234a24, roughness: 1 });
  const n = wallTiles.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, n);
  const leaves2 = new THREE.InstancedMesh(leaf2Geo, leaf2Mat, n);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  wallTiles.forEach(([i, j], k) => {
    const c = tileCenter(i, j);
    const ox = rand(-1.0, 1.0), oz = rand(-1.0, 1.0);
    const s = rand(0.8, 1.35);
    e.set(0, rand(0, Math.PI * 2), 0);
    q.setFromEuler(e);
    sc.set(s, s, s);
    p.set(c.x + ox, (cfg.wallH / 2) * s, c.z + oz);
    m.compose(p, q, sc); trunks.setMatrixAt(k, m);
    p.set(c.x + ox, cfg.wallH * s + 0.9 * s, c.z + oz);
    m.compose(p, q, sc); leaves.setMatrixAt(k, m);
    p.set(c.x + ox, cfg.wallH * s + 2.1 * s, c.z + oz);
    m.compose(p, q, sc); leaves2.setMatrixAt(k, m);
  });
  worldGroup.add(trunks, leaves, leaves2);
}

function buildYardWalls(wallTiles) {
  const cfg = MAPS.yard;
  const wallGeo = new THREE.BoxGeometry(TILE, cfg.wallH, TILE);
  const wallMat = new THREE.MeshStandardMaterial({ map: makeWallTexture(), roughness: 0.95 });
  const walls = new THREE.InstancedMesh(wallGeo, wallMat, wallTiles.length);
  const m = new THREE.Matrix4();
  wallTiles.forEach(([i, j], n2) => {
    m.setPosition((i + 0.5) * TILE, cfg.wallH / 2, (j + 0.5) * TILE);
    walls.setMatrixAt(n2, m);
  });
  worldGroup.add(walls);
}

function buildCityBuildings(wallTiles) {
  const buckets = [[], [], []];
  wallTiles.forEach(t => buckets[randInt(3)].push(t));
  const heights = [5, 8.5, 12.5];
  const m = new THREE.Matrix4();
  buckets.forEach((tiles, b) => {
    if (!tiles.length) return;
    const h = heights[b];
    const facTex = makeFacadeTexture(b);
    facTex.repeat.set(2, Math.max(2, Math.round(h / 2.4)));
    const facMat = new THREE.MeshStandardMaterial({ map: facTex, roughness: 0.9 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 1 });
    const geo = new THREE.BoxGeometry(TILE, h, TILE);
    const mesh = new THREE.InstancedMesh(geo, [facMat, facMat, roofMat, roofMat, facMat, facMat], tiles.length);
    mesh.userData.h = h;
    tiles.forEach(([i, j], n2) => {
      m.setPosition((i + 0.5) * TILE, h / 2, (j + 0.5) * TILE);
      mesh.setMatrixAt(n2, m);
    });
    worldGroup.add(mesh);
  });
}

function buildFences(tiles) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 1 });
  const postGeo = new THREE.BoxGeometry(0.14, 1.15, 0.14);
  const railGeo = new THREE.BoxGeometry(TILE + 0.14, 0.1, 0.06);
  const solid = (i, j) => i >= 0 && j >= 0 && i < GW && j < GH && grid[idx(i, j)] !== 0;
  for (const [i, j] of tiles) {
    const c = tileCenter(i, j);
    const post = new THREE.Mesh(postGeo, woodMat);
    post.position.set(c.x, 0.58, c.z);
    worldGroup.add(post);
    if (solid(i + 1, j)) {
      for (const y of [0.45, 0.9]) {
        const rail = new THREE.Mesh(railGeo, woodMat);
        rail.position.set(c.x + TILE / 2, y, c.z);
        worldGroup.add(rail);
      }
    }
    if (solid(i, j + 1)) {
      for (const y of [0.45, 0.9]) {
        const rail = new THREE.Mesh(railGeo, woodMat);
        rail.position.set(c.x, y, c.z + TILE / 2);
        rail.rotation.y = Math.PI / 2;
        worldGroup.add(rail);
      }
    }
  }
}

function addYardProps(zone) {
  const spots = floors.filter(([i, j]) =>
    zoneOf(i, j, zone) === zone && Math.abs(i - activeSpawn[0]) + Math.abs(j - activeSpawn[1]) > 8
  );
  spots.sort(() => Math.random() - 0.5);
  for (let k = 0; k < 6 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const lamp = buildLamp();
    lamp.position.set(c.x, 0, c.z);
    lamp.rotation.y = rand(0, Math.PI * 2);
    worldGroup.add(lamp);
  }
  for (let k = 6; k < 12 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const box = buildBox();
    box.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
    box.rotation.y = rand(0, Math.PI);
    worldGroup.add(box);
  }
}

function addCityProps(zone) {
  const spots = floors.filter(([i, j]) =>
    zoneOf(i, j, zone) === zone && Math.abs(i - activeSpawn[0]) + Math.abs(j - activeSpawn[1]) > 8
  );
  spots.sort(() => Math.random() - 0.5);
  const toxicMat = new THREE.MeshStandardMaterial({ color: 0x1e3320, emissive: 0x2fbf2f, emissiveIntensity: 0.4, roughness: 0.6 });
  for (let k = 0; k < 8 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.95, 10), toxicMat);
    b.position.set(c.x + rand(-1.1, 1.1), 0.48, c.z + rand(-1.1, 1.1));
    worldGroup.add(b);
  }
  for (let k = 8; k < 14 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const car = buildCar();
    car.position.set(c.x, 0, c.z);
    car.rotation.y = Math.random() < 0.5 ? 0 : Math.PI / 2;
    worldGroup.add(car);
    objects.push({ mesh: car, vel: new THREE.Vector3(), tnt: false, type: 'car', id: 'car' });
  }
}

function addVillageProps(zone) {
  const inHouse = (i, j) => houseRects.some(r => i >= r.hi && i < r.hi + r.w && j >= r.hj && j < r.hj + r.d);
  const spots = floors.filter(([i, j]) =>
    zoneOf(i, j, zone) === zone && Math.abs(i - activeSpawn[0]) + Math.abs(j - activeSpawn[1]) > 6 && !inHouse(i, j)
  );
  spots.sort(() => Math.random() - 0.5);
  for (let k = 0; k < 8 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const tree = buildTree();
    tree.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
    worldGroup.add(tree);
  }
  for (let k = 8; k < 14 && k < spots.length; k++) {
    const c = tileCenter(spots[k][0], spots[k][1]);
    const hay = buildHay();
    hay.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
    hay.rotation.y = rand(0, Math.PI);
    worldGroup.add(hay);
  }
  if (spots.length > 14) {
    const c = tileCenter(spots[14][0], spots[14][1]);
    const well = buildWell();
    well.position.set(c.x, 0, c.z);
    worldGroup.add(well);
  }
}

const HOUSE_WALLS = [0xcfc3a8, 0xb8c0a8, 0xc9a88a, 0xb0a494, 0xd8cdb4];
const ROOF_COLS = [0x6b3a2e, 0x4a4a52, 0x5a4632, 0x3e4a3e];
// Общий резервный материал: защищает редкие/старые вызовы крыш,
// где roofMat используется без локального объявления.
const roofMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 });

function addHouseFurniture(g, r) {
  const W = r.w * TILE, D = r.d * TILE;
  const woodM = new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 0.85 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.9 });
  const clothM = new THREE.MeshStandardMaterial({ color: 0xb8b2a4, roughness: 1 });
  const rugCols = [0x8a4a3a, 0x3a6a4a, 0x4a5a8a];
  const rug = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.03, 1.6), new THREE.MeshStandardMaterial({ color: rugCols[randInt(3)], roughness: 1 }));
  rug.position.set(0.2, 0.135, 0.6);
  g.add(rug);
  const table = new THREE.Group();
  const ttop = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.9), woodM);
  ttop.position.y = 0.78;
  table.add(ttop);
  for (const [lx, lz] of [[-0.6, -0.35], [0.6, -0.35], [-0.6, 0.35], [0.6, 0.35]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.78, 0.09), darkM);
    leg.position.set(lx, 0.39, lz);
    table.add(leg);
  }
  table.position.set(0.2, 0.12, 0.7);
  g.add(table);
  const stoolG = new THREE.CylinderGeometry(0.24, 0.2, 0.5, 10);
  const st1 = new THREE.Mesh(stoolG, darkM);
  st1.position.set(-1.3, 0.37, 1.1);
  const st2 = new THREE.Mesh(stoolG, darkM);
  st2.position.set(1.5, 0.37, 0.7);
  g.add(st1, st2);
  const bed = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.35, 2.15), darkM);
  frame.position.y = 0.18;
  const matt = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.18, 2.0), clothM);
  matt.position.y = 0.44;
  const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.14, 0.42), new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 1 }));
  pillow.position.set(0, 0.56, -0.72);
  const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.07, 0.06, 1.2), new THREE.MeshStandardMaterial({ color: 0x7a3a3a, roughness: 1 }));
  blanket.position.set(0, 0.55, 0.35);
  bed.add(frame, matt, pillow, blanket);
  bed.position.set(-1.3, 0.12, -0.9);
  g.add(bed);
  const night = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.45), woodM);
  night.position.set(0.3, 0.37, -1.55);
  g.add(night);
  const shelf = new THREE.Group();
  for (const sy of [0.5, 1.0, 1.5]) {
    const sh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.35), woodM);
    sh.position.y = sy;
    shelf.add(sh);
  }
  for (const sx of [-0.78, 0.78]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.6, 0.35), darkM);
    side.position.set(sx, 1.0, 0);
    shelf.add(side);
  }
  shelf.rotation.y = Math.PI / 2;
  shelf.position.set(W / 2 - 4.25, 0.12, -0.3);
  g.add(shelf);
}

function buildVillageHouses() {
  const winGeo = new THREE.BoxGeometry(0.95, 1.05, 0.1);
  const frameGeo = new THREE.BoxGeometry(1.15, 1.25, 0.08);
  for (const r of houseRects) {
    const W = r.w * TILE, D = r.d * TILE;
    const g = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({ color: HOUSE_WALLS[randInt(HOUSE_WALLS.length)], roughness: 0.95 });
    const roofMat = new THREE.MeshStandardMaterial({ color: ROOF_COLS[randInt(ROOF_COLS.length)], roughness: 0.9 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 1 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1c2833, emissive: 0xffc866, emissiveIntensity: 0.12, roughness: 0.3 });
    windowMats.push(glassMat);

    const H = 3.0;
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(W - 0.2, 0.12, D - 0.2),
      new THREE.MeshStandardMaterial({ color: 0x6a4e2c, roughness: 1 })
    );
    floor.position.y = 0.06;
    const found = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.3, 0.3, D + 0.3),
      new THREE.MeshStandardMaterial({ color: 0x8a8a84, roughness: 1 })
    );
    found.position.y = 0.15;
    const ceil = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, D), ceilMat);
    ceil.position.y = H + 0.1;
    g.add(floor, found, ceil);

    const wallSeg = (x0, x1, z0, z1) => {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry((x1 - x0) * TILE, H, (z1 - z0) * TILE),
        wallMat
      );
      seg.position.set(((x0 + x1) / 2 - r.w / 2) * TILE, H / 2, ((z0 + z1) / 2 - r.d / 2) * TILE);
      g.add(seg);
    };
    wallSeg(0, r.w, 0, 1);
    wallSeg(0, r.door, r.d - 1, r.d);
    wallSeg(r.door + 1, r.w, r.d - 1, r.d);
    wallSeg(0, 1, 1, r.d - 1);
    wallSeg(r.w - 1, r.w, 1, r.d - 1);

    const ridgeZ = D >= W;
    const span = (ridgeZ ? W : D) / 2 + 0.45;
    const ridgeLen = (ridgeZ ? D : W) + 0.7;
    const rise = Math.min(2.3, span * 0.85);
    const slopeLen = Math.hypot(span, rise);
    const ang = Math.atan2(rise, span);
    for (const s of [-1, 1]) {
      const slope = ridgeZ
        ? new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.16, ridgeLen), roofMat)
        : new THREE.Mesh(new THREE.BoxGeometry(ridgeLen, 0.16, slopeLen), roofMat);
      if (ridgeZ) {
        slope.position.set(s * span / 2, H + rise / 2 + 0.15, 0);
        slope.rotation.z = -s * ang;
      } else {
        slope.position.set(0, H + rise / 2 + 0.15, s * span / 2);
        slope.rotation.x = s * ang;
      }
      g.add(slope);
    }

    const shape = new THREE.Shape();
    shape.moveTo(-((ridgeZ ? W : D) / 2), 0);
    shape.lineTo((ridgeZ ? W : D) / 2, 0);
    shape.lineTo(0, rise);
    const gabGeo = new THREE.ShapeGeometry(shape);
    for (const s of [1, -1]) {
      const gab = new THREE.Mesh(gabGeo, wallMat);
      if (ridgeZ) gab.position.set(0, H + 0.15, s * D / 2);
      else { gab.rotation.y = Math.PI / 2; gab.position.set(s * W / 2, H + 0.15, 0); }
      if (s === -1) gab.rotation.y += Math.PI;
      g.add(gab);
    }

    const brickMat = new THREE.MeshStandardMaterial({ color: 0x6a4a3a, roughness: 1 });
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.7, 0.5), brickMat);
    if (ridgeZ) chim.position.set(rand(-0.6, 0.6), H + rise * 0.75 + 0.5, rand(-D / 4, D / 4));
    else chim.position.set(rand(-W / 4, W / 4), H + rise * 0.75 + 0.5, rand(-0.6, 0.6));
    g.add(chim);

    const doorX = (r.door + 0.5 - r.w / 2) * TILE;
    for (const px of [doorX - TILE / 2, doorX + TILE / 2]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, H, 0.4), trimMat);
      post.position.set(px, H / 2, D / 2 - 0.1);
      g.add(post);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(TILE, 0.45, 0.4), trimMat);
    lintel.position.set(doorX, H - 0.22, D / 2 - 0.1);
    g.add(lintel);

    const addWin = (x, z, ry) => {
      const frame = new THREE.Mesh(frameGeo, trimMat);
      frame.position.set(x, 1.75, z);
      frame.rotation.y = ry;
      const win = new THREE.Mesh(winGeo, glassMat);
      win.position.set(x, 1.75, z);
      win.rotation.y = ry;
      win.translateZ(0.03);
      g.add(frame, win);
    };
    if (r.door > 0) addWin(((0 + r.door) / 2 - r.w / 2) * TILE, D / 2 + 0.06, 0);
    if (r.door < r.w - 1) addWin(((r.door + 1 + r.w) / 2 - r.w / 2) * TILE, D / 2 + 0.06, 0);
    addWin(W / 2 + 0.06, 0, Math.PI / 2);
    if (r.d >= 5) {
      addWin(W / 2 + 0.06, (D / 2 - TILE) * 0.55, Math.PI / 2);
      addWin(W / 2 + 0.06, -(D / 2 - TILE) * 0.55, Math.PI / 2);
    }
    addWin(-W / 2 - 0.06, 0, Math.PI / 2);
    addWin(-W / 4, -D / 2 - 0.06, 0);
    if (W > 7) addWin(W / 4, -D / 2 - 0.06, 0);

    addHouseFurniture(g, r);
    g.position.set((r.hi + r.w / 2) * TILE, 0, (r.hj + r.d / 2) * TILE);
    worldGroup.add(g);
  }
}


function buildKubiteevoDirectorHome() {
  // Дом директора расположен в южной части Кубитеево.
  if (!worldGroup || worldGroup.getObjectByName('kubiteevoDirectorHome')) return;
  const g = new THREE.Group();
  g.name = 'kubiteevoDirectorHome';
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xb9a58b, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b4140, roughness: 0.95 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x253d50, metalness: 0.35, roughness: 0.25, emissive: 0x142535, emissiveIntensity: 0.2 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.18, 9), new THREE.MeshStandardMaterial({ color: 0x76634e }));
  floor.position.set(0, 0.09, 0); g.add(floor);
  const back = new THREE.Mesh(new THREE.BoxGeometry(10, 3.2, 0.35), wallMat);
  back.position.set(0, 1.6, -4.4); g.add(back);
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 8.5), wallMat);
  left.position.set(-4.85, 1.6, 0); g.add(left);
  const right = left.clone(); right.position.x = 4.85; g.add(right);
  const frontA = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 0.35), wallMat);
  frontA.position.set(-3.4, 1.6, 4.4); g.add(frontA);
  const frontB = frontA.clone(); frontB.position.x = 3.4; g.add(frontB);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.65, 0.35), wallMat);
  lintel.position.set(0, 2.88, 4.4); g.add(lintel);
  // ☃️ v3.1.8-WINTER: крыша ОБВАЛИЛАСЬ — плиты рухнули внутрь, стропила торчат, зимой дом замело
  const dhSnowM = new THREE.MeshStandardMaterial({ color: 0xe8eef4, roughness: 0.95 });
  const dhRuinM = new THREE.MeshStandardMaterial({ color: 0x3a332f, roughness: 1 });
  const roofA = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.4, 5.2), roofMat);
  roofA.position.set(-1.6, 1.9, -1.2); roofA.rotation.set(0.5, 0.35, 0.12); g.add(roofA); // плита рухнула внутрь
  const roofB = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.4, 4.0), roofMat);
  roofB.position.set(2.6, 0.9, 2.4); roofB.rotation.set(-0.65, -0.5, 0.2); g.add(roofB);
  for (let i = 0; i < 7; i++) { // обломки стропил
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 3 + (i % 3)), dhRuinM);
    beam.position.set(-3.5 + (i % 4) * 2.3, 0.35 + (i % 2) * 0.3, -3.4 + (i % 3) * 3.2);
    beam.rotation.set((i % 2) * 0.5, i * 0.9, (i % 3) * 0.4);
    g.add(beam);
  }
  const topShard = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.5, 0.3), wallMat); // зазубренный остаток стены
  topShard.position.set(-2.8, 3.35, -4.35); topShard.rotation.z = 0.18; g.add(topShard);
  const window1 = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.15, 0.12), glassMat);
  window1.position.set(-2.8, 1.95, 4.62); g.add(window1);
  const window2 = window1.clone(); window2.position.x = 2.8; g.add(window2);
  // окна заколочены — дом заброшен
  const dhBoardM = new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 1 });
  for (const wx of [-2.8, 2.8]) {
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 0.08), dhBoardM);
    b1.position.set(wx, 1.95, 4.72); b1.rotation.z = 0.28; g.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 0.08), dhBoardM);
    b2.position.set(wx, 2.15, 4.74); b2.rotation.z = -0.35; g.add(b2);
  }
  const sign = makeSign('ДОМ ДИРЕКТОРА', 0x343b45, 0xffe0a0);
  sign.scale.set(0.55, 0.55, 1);
  sign.position.set(0, 4.2, 4.65); g.add(sign);
  // --- внутри остались вещи, но там никого нет ---
  const dhWood = new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.85 });
  // кровать с красным одеялом
  const dhBed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 1.7), dhWood);
  dhBed.position.set(-3.1, 0.25, -3.1);
  const dhMatt = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.25, 1.5), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 }));
  dhMatt.position.set(-3.1, 0.62, -3.1);
  const dhQuilt = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 1.5), new THREE.MeshStandardMaterial({ color: 0xb32a2a, roughness: 0.8 }));
  dhQuilt.position.set(-2.2, 0.7, -2.55); dhQuilt.rotation.y = 0.5; dhQuilt.rotation.z = 0.25;
  g.add(dhBed, dhMatt, dhQuilt);
  // стол: бумаги и недоеденная банка тушёнки
  const dhTable = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.72, 0.9), dhWood);
  dhTable.position.set(2.9, 0.36, -1.6);
  const dhTop = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 1.1), dhWood);
  dhTop.position.set(2.9, 0.78, -1.6);
  const dhPaper = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.7), new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.9 }));
  dhPaper.position.set(2.6, 0.85, -1.7); dhPaper.rotation.y = 0.4;
  const dhCan = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 10), new THREE.MeshStandardMaterial({ color: 0xc8a43c, metalness: 0.6, roughness: 0.4 }));
  dhCan.position.set(3.3, 0.94, -1.5);
  const dhChair = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.9, 0.55), dhWood);
  dhChair.position.set(1.6, 0.3, -0.8); dhChair.rotation.z = Math.PI / 2; // стул валяется
  g.add(dhTable, dhTop, dhPaper, dhCan, dhChair);
  // полка с тушёнкой «Премиум»
  const dhShelf = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.5), dhWood);
  dhShelf.position.set(0.5, 1.7, -4.0);
  for (let ci = 0; ci < 4; ci++) {
    const shCan = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0xc8a43c, metalness: 0.6, roughness: 0.4 }));
    shCan.position.set(-0.1 + ci * 0.4, 1.85, -4.0);
    g.add(shCan);
  }
  g.add(dhShelf);
  // старый диван
  const dhSofaM = new THREE.MeshStandardMaterial({ color: 0x3a4a3a, roughness: 0.95 });
  const dhSofa = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.45, 1.0), dhSofaM);
  dhSofa.position.set(-1.0, 0.22, 2.8);
  const dhSofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.8, 0.25), dhSofaM);
  dhSofaBack.position.set(-1.0, 0.85, 3.3);
  g.add(dhSofa, dhSofaBack);
  // выключенный телевизор на тумбе
  const dhTvStand = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 0.7), dhWood);
  dhTvStand.position.set(-4.0, 0.25, 0.6);
  // 📺 телевизор разбился В ХЛАМ — упал с тумбы экраном в пол, платы вылезли, осколки вперемешку со снегом
  const dhTv = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.9, 1.2), new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.6 }));
  dhTv.position.set(-3.2, 0.28, 1.9); dhTv.rotation.set(Math.PI / 2, 0.5, 0);
  const dhTvBoard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.5), new THREE.MeshStandardMaterial({ color: 0x1a4a2a, roughness: 0.7 }));
  dhTvBoard.position.set(-2.7, 0.12, 2.5); dhTvBoard.rotation.y = 0.8;
  g.add(dhTvStand, dhTv, dhTvBoard);
  const dhShardM = new THREE.MeshStandardMaterial({ color: 0x7a94a8, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.7 });
  for (const [sx, sz, sr] of [[-2.9, 1.2, 0.4], [-3.4, 2.3, 1.2], [-2.5, 2.7, 2.1], [-3.8, 1.7, 0.8]]) {
    const sh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.2), dhShardM);
    sh.position.set(sx, 0.14, sz); sh.rotation.y = sr; g.add(sh);
  }
  // чемодан у двери
  const dhCase = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.3, 0.6), new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 0.8 }));
  dhCase.position.set(3.3, 0.15, 3.2); dhCase.rotation.y = 0.5;
  g.add(dhCase);
  // пыльный ковёр
  const dhRug = new THREE.Mesh(new THREE.BoxGeometry(5, 0.05, 3.5), new THREE.MeshStandardMaterial({ color: 0x5a3a2a, roughness: 1 }));
  dhRug.position.set(0, 0.13, 0.5);
  g.add(dhRug);
  // ☃️ зима внутри — крыши нет, снег идёт прямо в гостиную
  for (const [px, pz, w, d] of [[-1.5, -2.0, 3.2, 2.6], [2.8, 1.4, 2.4, 2.0], [0.2, 3.4, 4.0, 2.2], [-3.4, -3.4, 2.0, 1.6]]) {
    const drift = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), dhSnowM);
    drift.position.set(px, 0.28, pz); drift.rotation.y = (px + pz) * 0.1;
    g.add(drift);
  }
  const dhSnowBed = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.2, 1.5), dhSnowM);
  dhSnowBed.position.set(-3.1, 0.82, -3.1); g.add(dhSnowBed); // одеяло не спасти
  const dhSnowSofa = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 1.0), dhSnowM);
  dhSnowSofa.position.set(-1.0, 0.5, 2.8); g.add(dhSnowSofa);
  const dhIceM = new THREE.MeshStandardMaterial({ color: 0xa8c8e0, transparent: true, opacity: 0.75, roughness: 0.15 });
  for (const wx of [-2.8, 2.8]) for (let k = 0; k < 4; k++) { // сосульки на заколоченных окнах
    const ic = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3 + (k % 2) * 0.14, 6), dhIceM);
    ic.position.set(wx - 0.6 + k * 0.4, 1.28, 4.68); ic.rotation.x = Math.PI;
    g.add(ic);
  }
  // заброшенность: паутина по углам
  const dhWebM = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  for (const [wx, wy, wz, ry] of [[-4.5, 2.8, -4.0, 0.8], [4.5, 2.8, -4.0, -0.8], [-4.5, 2.7, 4.0, 2.4], [4.5, 2.7, 4.0, -2.4]]) {
    const web = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.1, 4, 1, true), dhWebM);
    web.position.set(wx, wy, wz); web.rotation.y = ry; web.rotation.x = Math.PI;
    g.add(web);
  }
  // бумаги разбросаны по полу
  for (const [px, pz, ry] of [[0.6, 1.8, 1.2], [1.8, 2.6, -0.7], [-0.4, 2.2, 2.3], [2.4, 0.6, 0.5]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.02, 0.6), new THREE.MeshStandardMaterial({ color: 0xd8d4c4, roughness: 1 }));
    p.position.set(px, 0.16, pz); p.rotation.y = ry;
    g.add(p);
  }
  // пустые банки валяются
  for (const [px, pz, ry, rz] of [[-2.2, 0.4, 0.3, Math.PI / 2], [3.6, 2.2, 1.4, Math.PI / 2], [-1.4, -2.2, 2.2, Math.PI / 2]]) {
    const fc = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0x8a7430, metalness: 0.5, roughness: 0.6 }));
    fc.position.set(px, 0.12, pz); fc.rotation.y = ry; fc.rotation.z = rz;
    g.add(fc);
  }
  // портрет директора в рамке
  const dhPortrait = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 320;
    const x = c.getContext('2d');
    x.fillStyle = '#cfc4a8'; x.fillRect(0, 0, 256, 320);
    x.fillStyle = '#1c2340'; x.fillRect(88, 160, 80, 130);
    x.beginPath(); x.ellipse(128, 290, 95, 60, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#d8a878'; x.beginPath(); x.ellipse(128, 120, 46, 54, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#2a2018'; x.beginPath(); x.ellipse(128, 78, 50, 24, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#a02020'; x.fillRect(118, 190, 20, 70);
    x.strokeStyle = '#8a6a2a'; x.lineWidth = 16; x.strokeRect(8, 8, 240, 304);
    x.fillStyle = '#2a2a2a'; x.fillRect(48, 252, 160, 42);
    x.fillStyle = '#ffe0a0'; x.font = '900 26px Arial'; x.textAlign = 'center';
    x.fillText('ДИРЕКТОР', 128, 282);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.9), new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 }));
  })();
  dhPortrait.position.set(0, 2.1, -4.18);
  g.add(dhPortrait);
  // тусклая лампа — дома тихо и никого
  const dhLamp = new THREE.PointLight(0x9ab0c8, 1.4, 8, 1.8); // заброшенно и тускло
  dhLamp.position.set(0, 2.9, 0);
  g.add(dhLamp);
  // Южная зона Кубитеево: рядом с трассой, но не на проезжей части.
  g.position.set(148, 0, 300);
  worldGroup.add(g);
}
function dirHomeInteract() {
  if (S.map !== 'world' || !worldGroup || !worldGroup.getObjectByName('kubiteevoDirectorHome')) return false;
  const pts = [
    [148, 295.6, '📸 ФОТО ДИРЕКТОРА в рамке на стене... Директора больше нет, а дом остался. 🕯'],
    [150.9, 298.4, '📝 Записка на столе: «Пельменей не трогать. Тушёнку — наследникам».'],
    [150.5, 296, '🥫 Пустые банки тушёнки валяются по полу... Он тут жил ОДИН.'],
    [144.2, 300.6, '📺 Телевизор упал с тумбы и разбился В ХЛАМ — осколки экрана вперемешку со снегом.'],
    [148, 297.5, '☃️ Крыша ОБВАЛИЛАСЬ — теперь в гостиной идёт снег. Кровать и диван замело, сосульки на окнах.'],
    [149.6, 299.2, '🪑 Стул упал... и лежит так уже месяц.'],
    [151.3, 303.2, '🧳 Чемодан собран... он так и не успел никуда уехать.'],
  ];
  for (const [px, pz, m] of pts) {
    if (Math.hypot(player.pos.x - px, player.pos.z - pz) < 2.2) { showMsg(m); return true; }
  }
  return false;
}

function buildWorld(map) {
  if (mopMirrorEvent) { mopMirrorEvent.dispose(); mopMirrorEvent = null; }
  if (android19TvEvent) { android19TvEvent.dispose(); android19TvEvent = null; }
  clearTrafficAI();
  clearTrains();
  disposeWorld();
  clearChickens();
  removeSnow();
  generateGrid(map);
  const cfg = MAPS[map];
  worldGroup = new THREE.Group();
  objects = [];
  for (const n of [...npcs]) removeNPC(n);
  crimes = 0;
  if (S.driving) { S.driving = null; stopEngine(); }

  windowMats.length = 0;
  const groundTex = makeGroundTexture(map);
  groundTex.repeat.set(GW / 2, GH / 2);
  try { groundTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } catch (e) {}
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GW * TILE, GH * TILE),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(GW * TILE / 2, 0, GH * TILE / 2);
  ground.receiveShadow = true;
  worldGroup.add(ground);

  buildWalls(cfg, map);
  if (map === 'village' || map === 'world') buildVillageHouses();
  if (map === 'yard') addYardProps('yard');
  if (map === 'city') addCityProps('city');
  if (map === 'village') addVillageProps('village');
  if (map === 'world') {
    addCityProps('city');
    addVillageProps('village');
    buildRoadsAndWinter();
    buildRailway();
    buildKupinoLandmarks();
    buildSchool();
    buildFilekarl();
    buildGirovsk();
    buildHighwayProps();
    buildTSGA();
    buildBoss3Floor();
    buildSeverMall();
    buildOx20();
    buildTvcableServer();
    buildKupinoHomeStuff();
    buildAutoshow();
    buildMyHome();
    buildOktilaevsk();
    buildExecutionBuilding();
    buildKubiteevoDirectorHome();
    buildChaseLandmarks();
    armGeneratorEvent();
    spawnChickens();
    initSnow();
  } else {
    clearChickens();
    removeSnow();
  }

  spawnedGroup = new THREE.Group();
  worldGroup.add(spawnedGroup);
  lampLights = 0;
  if (map === 'world') restoreHomeItems();

  scene.add(worldGroup);
  worldGroup.traverse(o => {
    if (o.isMesh) {
      o.castShadow = o !== ground;
      o.receiveShadow = true;
    }
  });
  scene.fog = new THREE.FogExp2(cfg.fog, cfg.fogD);
  scene.background = new THREE.Color(cfg.fog);
  applyAtmosphere();

  player.pos.copy(tileCenter(activeSpawn[0], activeSpawn[1]));
  player.pos.y = EYE_HEIGHT;
  player.yaw = Math.PI * 0.75;
  player.pitch = 0;
  builtMap = map;
  if (map === 'world') {
    mopMirrorEvent = createMopMirrorEvent({ THREE, parent: worldGroup, getPlayerPosition: () => player.pos, showMessage: showMsg });
    android19TvEvent = createAndroid19TvEvent({ THREE, parent: worldGroup, showMessage: showMsg, isPlaying: () => S.playing, setPlaying: value => { S.playing = value; } });
  }

  if (map === 'world') { spawnWorldCivs(); spawnHotelNpcs(); spawnBoss3Npcs(); spawnSeverMallNpcs(); spawnProtestNpcs(); restoreBoss5(); tvcableNewsOnce(); spawnChase(); }
  else { for (let k = 0; k < 8; k++) spawnCiv(); }
  clearKbRain();
  spawnBreadMonster();
}

// ---------- Автосалон (Купино) ----------
function buildAutoshow() {
  const cx = 18.5 * TILE, cz = 26.5 * TILE;
  const g = new THREE.Group();
  const glassM = new THREE.MeshStandardMaterial({ color: 0x223244, roughness: 0.15, metalness: 0.7, emissive: 0x33506a, emissiveIntensity: 0.3 });
  const wallM = new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.6 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(16, 0.2, 14), new THREE.MeshStandardMaterial({ color: 0xd4ccc0, roughness: 0.35, metalness: 0.1 }));
  floor.position.set(cx, 0.1, cz);
  floor.receiveShadow = true;
  const backW = new THREE.Mesh(new THREE.BoxGeometry(16, 4, 0.5), wallM);
  backW.position.set(cx, 2, cz - 7);
  const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4, 14), wallM);
  sideL.position.set(cx - 8, 2, cz);
  const sideR = sideL.clone();
  sideR.position.x = cx + 8;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(17, 0.4, 15), new THREE.MeshStandardMaterial({ color: 0x565e68, roughness: 0.8 }));
  roof.position.set(cx, 4.2, cz);
  const glassFrontL = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 0.2), glassM);
  glassFrontL.position.set(cx - 6, 1.3, cz + 7);
  const glassFrontR = glassFrontL.clone();
  glassFrontR.position.x = cx + 6;
  const glassTop = new THREE.Mesh(new THREE.BoxGeometry(16, 1.2, 0.2), glassM);
  glassTop.position.set(cx, 3.4, cz + 7);
  const signA = makeSign('АВТОСАЛОН', 0x1a3a6a, 0xffd870);
  signA.scale.set(0.85, 0.85, 1);
  signA.position.set(cx, 5.2, cz + 7.3);
  g.add(floor, backW, sideL, sideR, roof, glassFrontL, glassFrontR, glassTop, signA);
  // витрины с машинами
  const kinds = ['granta', 'fedralil', 'lariri'];
  for (let k = 0; k < 3; k++) {
    const stX = cx - 5 + k * 5;
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.8, 0.3, 18), new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.4 }));
    stand.position.set(stX, 0.25, cz - 3);
    const car = buildCar(kinds[k]);
    car.position.set(stX, 0.4, cz - 3);
    car.rotation.y = [0.35, -0.25, 0.9][k];
    g.add(stand, car);
  }
  const pl = new THREE.PointLight(0xffe8c8, 8, 20, 1.5);
  pl.position.set(cx, 3.8, cz);
  g.add(pl);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
  // стены с входом (юг — тайлы 18,19 / 28)
  for (let i = 16; i <= 20; i++) for (let j = 24; j <= 28; j++) {
    const edge = i === 16 || i === 20 || j === 24 || j === 28;
    if (edge && !(i === 18 && j === 28) && !(i === 19 && j === 28)) grid[idx(i, j)] = 2;
  }
}

// ---------- ТВОЙ ДОМ (Стеклянное): мебель сохраняется ----------
const MYHOME_KEY = 'tsg-home';
function homeRect(x, z) { return x >= 19 * TILE && x <= 24 * TILE && z >= 5 * TILE && z <= 9 * TILE; }
function homeLoad() {
  try {
    const arr = JSON.parse(localStorage.getItem(MYHOME_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function homeSave(items) { try { localStorage.setItem(MYHOME_KEY, JSON.stringify(items)); } catch (e) {} }
function restoreHomeItems() {
  const items = homeLoad();
  for (const it of items) {
    const def = CATALOG.find(d => d.id === it.id);
    if (!def || def.weapon) continue;
    if ([it.x, it.z].some(Number.isNaN)) continue;
    if (objects.some(o => o.id === it.id && Math.abs(o.mesh.position.x - it.x) < 0.5 && Math.abs(o.mesh.position.z - it.z) < 0.5)) continue;
    try { addSpawned(def, it.x, it.y || 0, it.z, it.ry || 0); } catch (e) {}
  }
}
function buildMyHome() {
  const cx = 21.5 * TILE, cz = 7 * TILE;
  const g = new THREE.Group();
  const woodM = new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.85 });
  const wallH = 3.2;
  // северная, западная, восточная стены
  const wN = new THREE.Mesh(new THREE.BoxGeometry(14, wallH, 0.4), woodM);
  wN.position.set(cx, wallH / 2, cz - 7);
  const wW = new THREE.Mesh(new THREE.BoxGeometry(0.4, wallH, 14), woodM);
  wW.position.set(cx - 7, wallH / 2, cz);
  const wE = wW.clone();
  wE.position.x = cx + 7;
  // южная стена с дверью (проём 3 м по центру)
  const segW = (14 - 3) / 2;
  const wS1 = new THREE.Mesh(new THREE.BoxGeometry(segW, wallH, 0.4), woodM);
  wS1.position.set(cx - 1.5 - segW / 2, wallH / 2, cz + 7);
  const wS2 = wS1.clone();
  wS2.position.x = cx + 1.5 + segW / 2;
  const wTop = new THREE.Mesh(new THREE.BoxGeometry(3, wallH - 2.4, 0.4), woodM);
  wTop.position.set(cx, 2.4 + (wallH - 2.4) / 2, cz + 7);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(15, 0.5, 15), new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.9 }));
  roof.position.set(cx, wallH + 0.25, cz);
  const floorH = new THREE.Mesh(new THREE.BoxGeometry(13.6, 0.12, 13.6), new THREE.MeshStandardMaterial({ color: 0xb99a6a, roughness: 0.6 }));
  floorH.position.set(cx, 0.06, cz);
  floorH.receiveShadow = true;
  const signH = makeSign('ТВОЙ ДОМ', 0x2a5a2a, 0xffe8a0);
  signH.scale.set(0.6, 0.6, 1);
  signH.position.set(cx, 3.9, cz + 7.15);
  // окно
  const winH = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, 0.1), new THREE.MeshStandardMaterial({ color: 0x223244, roughness: 0.15, metalness: 0.7, emissive: 0x33506a, emissiveIntensity: 0.25 }));
  winH.position.set(cx - 3, 1.8, cz - 6.85);
  // лампа внутри
  const lampH = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2dc, emissiveIntensity: 1.1 }));
  lampH.position.set(cx, wallH - 0.15, cz);
  const plH = new THREE.PointLight(0xffe8c8, 6, 14, 1.5);
  plH.position.set(cx, wallH - 0.6, cz);
  g.add(wN, wW, wE, wS1, wS2, wTop, roof, floorH, signH, winH, lampH, plH);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
  // стены с дверью (юг — тайлы 21,22 / 8)
  for (let i = 19; i <= 23; i++) for (let j = 5; j <= 8; j++) {
    const edge = i === 19 || i === 23 || j === 5 || j === 8;
    if (edge && !(i === 21 && j === 8) && !(i === 22 && j === 8)) grid[idx(i, j)] = 2;
  }
}

// ---------- TVCable: серверная и вышка в Стеклянном ----------
const TVCABLE_POS = { x: 21.5 * TILE, z: 13.5 * TILE };   // серверная (тайлы 20-22 / 12-14)
const TVCABLE_TOWER = { x: 17.5 * TILE, z: 13.5 * TILE }; // вещательная вышка TVCable
let tvcLampM = null;

function buildTvcableServer() {
  const cx = TVCABLE_POS.x, cz = TVCABLE_POS.z;
  const g = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0x8a939e, roughness: 0.6, metalness: 0.2 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 11), wallM);
  body.position.set(cx, 2.5, cz);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.4, 11.6), new THREE.MeshStandardMaterial({ color: 0x565e68, roughness: 0.8 }));
  roof.position.set(cx, 5.2, cz);
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.15), new THREE.MeshStandardMaterial({ color: 0x223244, roughness: 0.4, metalness: 0.6 }));
  door.position.set(cx, 1.3, cz + 5.55);
  const dishM = new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.5 });
  for (const ds of [[-3.5, -2, 0.4], [2.5, 1.5, -0.7], [3.8, -3, 1.2]]) {
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.12, 0.5, 14), dishM);
    dish.position.set(cx + ds[0], 6.1, cz + ds[1]);
    dish.rotation.x = 1.1;
    dish.rotation.y = ds[2];
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.4, 6), dishM);
    leg.position.set(cx + ds[0], 5.6, cz + ds[1]);
    g.add(dish, leg);
  }
  const winM = new THREE.MeshStandardMaterial({ color: 0x0e1420, emissive: 0x66aaff, emissiveIntensity: 0.9, roughness: 0.2 });
  for (let k = 0; k < 3; k++) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(2, 0.7, 0.1), winM);
    w.position.set(cx - 3.5 + k * 3.5, 3.6, cz + 5.52);
    g.add(w);
  }
  const signS = makeSign('СЕРВЕРНАЯ TVCABLE', 0x0a2036, 0x7fd0ff);
  signS.scale.set(0.8, 0.8, 1);
  signS.position.set(cx, 6.4, cz + 5.7);
  g.add(body, roof, door, signS);
  // вышка связи TVCable
  const tx = TVCABLE_TOWER.x, tz = TVCABLE_TOWER.z;
  const mastM = new THREE.MeshStandardMaterial({ color: 0xb03535, roughness: 0.6, metalness: 0.5 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.7, 19, 8), mastM);
  mast.position.set(tx, 9.5, tz);
  g.add(mast);
  for (const hy of [5, 9, 13]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.16), mastM);
    bar.position.set(tx, hy, tz);
    const bar2 = bar.clone();
    bar2.rotation.y = Math.PI / 2;
    g.add(bar, bar2);
  }
  const antM = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.7 });
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 6), antM);
  ant.position.set(tx, 20.5, tz);
  const tvcDish = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 0.15, 0.6, 14), dishM);
  tvcDish.position.set(tx, 16.5, tz);
  tvcDish.rotation.z = Math.PI / 2.4;
  g.add(ant, tvcDish);
  tvcLampM = new THREE.MeshStandardMaterial({ color: 0x300808, emissive: 0xff2020, emissiveIntensity: 2 });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 8), tvcLampM);
  lamp.position.set(tx, 22.2, tz);
  g.add(lamp);
  const signT = makeSign('ВЫШКА TVCable', 0x0a2036, 0x7fd0ff);
  signT.scale.set(0.5, 0.5, 1);
  signT.position.set(tx, 4, tz);
  g.add(signT);
  const cable = new THREE.Mesh(new THREE.BoxGeometry(cx - tx + 1.2, 0.12, 0.12), new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 }));
  cable.position.set((tx + cx) / 2, 0.4, cz + 3.2);
  g.add(cable);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
  // стены серверной с дверью (юг — тайл 21,14), вышка — колонна
  for (let i = 20; i <= 22; i++) for (let j = 12; j <= 14; j++) {
    const edge = i === 20 || i === 22 || j === 12 || j === 14;
    if (edge && !(i === 21 && j === 14)) grid[idx(i, j)] = 2;
  }
  grid[idx(17, 13)] = 2;
}

let tvcNewsShown = false;
function tvcableNewsOnce() {
  if (tvcNewsShown) return;
  tvcNewsShown = true;
  setTimeout(() => tsmAlert('info', 'TSGES · TVCable', '📺 TVCable запущен', 'В Стеклянном запущены сервера TVCable и Smart TV. Доступно в Купино, Стеклянном и Филекарле. В Припольше — нет.', false), 5000);
}

// ULTRA TV — Smart TV модель
function buildTvUltra() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x0a0b0e, roughness: 0.25, metalness: 0.5 });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.45, 0.09), dark);
  panel.position.y = 1.55;
  const screen = tvScreenMesh(2.32, 1.3);
  screen.position.set(0, 1.56, -0.055);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.035, 0.02), new THREE.MeshBasicMaterial({ color: 0x37a6ff }));
  strip.position.set(0, 0.86, -0.05);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 0.22), dark);
  neck.position.y = 0.72;
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.07, 0.5), new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.4, metalness: 0.5 }));
  base.position.y = 0.35;
  const logo = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.012), new THREE.MeshBasicMaterial({ color: 0x9fd8ff }));
  logo.position.set(0, 0.9, -0.052);
  g.add(panel, screen, strip, neck, base, logo);
  g.userData.screen = screen;
  g.userData.screenW = 2.32;
  g.userData.screenH = 1.3;
  return g;
}

// ---------- Отель «Третьякова» и миссия «Напади на босса» ----------
const HOTEL_POS = { x: 27 * TILE, z: 16.5 * TILE };   // центр отеля
const BOSS_POS = { x: 25 * TILE, z: 15 * TILE };      // номер 1 (северо-западный угол отеля)
const KPP_POS = { x: 27 * TILE, z: 21 * TILE };       // КПП на улице перед отелем
// ---------- Миссия «Второй Босс»: дом №4 в Припольше ----------
const HOUSE4_POS = { x: 57 * TILE, z: 48 * TILE };    // центр дома №4 (Припольша)
// ---------- Стройка ТЦ «Северный» (Север-Купино) + воздушная бомба ----------
const SEVER_MALL = { x: 208, z: 208.5 };              // центр стройки ТЦ «Северный»
let severSlabs = [];                                   // плиты недостроенных этажей (сносит бомба)
const airBomb = { armed: false, phase: '', t: 0, mesh: null, debris: [], collapse: [] };
// ---------- ТРЦ «OfficeX» (на месте стройки) ----------
const OX_STAIRS = { x: 202.5, z: 213.8, h: 4.4, run: 5.6 };  // лестница с хитбоксом на офисный этаж
const OX_MEZ = { x0: 201.2, x1: 216.4, z0: 202.9, z1: 214.1, y: 4.4 }; // антресоль-офис (физический 2 этаж)
const OX_LIFT_LOBBY = { x: 210, z: 212.6 };
const OX_LIFT20 = { x: 210, z: 229.5 };
const OX_HR = { x: 214, z: 213 };
const OX_COUNTER = { x: 205.5, z: 225.5 };
const OX_PCS = [{ x: 207, z: 205.5 }, { x: 212, z: 205.5 }, { x: 214.5, z: 209.5 }, { x: 207, z: 211.5 }, { x: 206.5, z: 212.6 }];
const office = { hired: null, tasks: 0, taskCd: 0 };
let buffPowerT = 0, buffFireT = 0;
let fireBits = [];
const BOSS2_POS = { x: 230, z: 190 };                 // лежит на кровати внутри
function buildBoss2House() {
  // таблички-номера на существующих домах Припольши
  const houseNum = (rr, num) => {
    if (!rr) return;
    const c = tileCenter(rr.hi + Math.floor(rr.w / 2), rr.hj + rr.d - 1);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.8, 8), new THREE.MeshStandardMaterial({ color: 0x4a4a4a, metalness: 0.5, roughness: 0.5 }));
    pole.position.set(c.x + 2.2, 1.4, c.z + 2.6);
    const sgn = makeSign('ДОМ №' + num, 0x2a2a2a, 0xffe9b0);
    sgn.scale.set(0.4, 0.4, 1);
    sgn.position.set(c.x + 2.2, 2.9, c.z + 2.6);
    worldGroup.add(pole, sgn);
  };
  houseNum(houseRects.find(r => r.hi === 51 && r.hj === 46), 1);
  houseNum(houseRects.find(r => r.hi === 55 && r.hj === 54), 2);
  houseNum(houseRects.find(r => r.hi === 50 && r.hj === 55), 3);
  // дом №4 — большой дом второго босса (можно войти, дверь с юга)
  const hx = HOUSE4_POS.x, hz = HOUSE4_POS.z;
  const b2M = new THREE.MeshStandardMaterial({ color: 0xb8a06a, roughness: 0.85 });
  const b2H = 3.6;
  const bWall = (x, z, w, d, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, b2H, d), b2M);
    m.position.set(x, y === undefined ? b2H / 2 : y, z);
    m.castShadow = true; m.receiveShadow = true;
    worldGroup.add(m);
    return m;
  };
  bWall(hx, hz - 6, 16, 1.2);                        // север
  bWall(hx - 8, hz, 1.2, 16);                        // запад
  bWall(hx + 8, hz, 1.2, 16);                        // восток
  bWall(hx - 6, hz + 6, 4, 1.2);                     // юг слева (тайл 55)
  bWall(hx + 5, hz + 6, 6, 1.2);                     // юг справа (тайл 58)
  bWall(hx - 2, hz + 6, 4, 1.2, b2H - 1);            // перемычка над дверью
  const b2Roof = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.4, 16.6), new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 }));
  b2Roof.position.set(hx, b2H + 0.2, hz);
  b2Roof.castShadow = true;
  const b2Floor = new THREE.Mesh(new THREE.BoxGeometry(15, 0.1, 15), new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 0.7 }));
  b2Floor.position.set(hx, 0.05, hz);
  b2Floor.receiveShadow = true;
  const b2Lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.4), new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffd890, emissiveIntensity: 0.8 }));
  b2Lamp.position.set(hx, b2H - 0.4, hz + 4);
  worldGroup.add(b2Roof, b2Floor, b2Lamp);
  const sign4 = makeSign('ДОМ №4', 0x4a2a1a, 0xffd88a);
  sign4.position.set(hx - 2, 4.3, hz + 6.8);
  worldGroup.add(sign4);
  // роскошная кровать и бархатный ковёр
  const bedM = new THREE.MeshStandardMaterial({ color: 0x6a1a2a, roughness: 0.6 });
  const bed = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.6, 2.2), bedM);
  bed.position.set(BOSS2_POS.x, 0.4, BOSS2_POS.z);
  const mattress = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.3, 2), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 }));
  mattress.position.set(BOSS2_POS.x, 0.85, BOSS2_POS.z);
  const quilt = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.2, 2.05), new THREE.MeshStandardMaterial({ color: 0xd83a3a, roughness: 0.8 }));
  quilt.position.set(BOSS2_POS.x + 0.4, 1.02, BOSS2_POS.z);
  const rug = new THREE.Mesh(new THREE.BoxGeometry(6, 0.06, 4), new THREE.MeshStandardMaterial({ color: 0x3a1a5a, roughness: 0.9 }));
  rug.position.set(hx - 1, 0.1, hz + 3);
  const safe = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.7, roughness: 0.3 }));
  safe.position.set(hx - 3, 0.5, hz - 3);
  worldGroup.add(bed, mattress, quilt, rug, safe);
  // табличка над кроватью
  const signB2 = makeSign('БОСС №2', 0x2a2a2a, 0xff8a8a);
  signB2.scale.set(0.28, 0.28, 1);
  signB2.position.set(BOSS2_POS.x, 2.2, BOSS2_POS.z + 1.2);
  worldGroup.add(signB2);
}
// ---------- Миссия «Резня на 3 босса»: отель +12 этажей, лифт, 4 этаж ----------
const LIFT_LOBBY = { x: 108, z: 71 };                 // лифт в холле отеля
const LIFT_FLOOR4 = { x: 126, z: 66 };                // лифт на «4 этаже» (пристройка)
const STAIRS_BOTTOM = { x: 114, z: 80 };              // подножие лестницы (у дороги)
const STAIR_H = 13.44, STAIR_RUN = 10;                // высота и длина марша (только до 4 этажа)
function buildBoss3Floor() {
  // 12 новых этажей над отелем
  const twM = new THREE.MeshStandardMaterial({ color: 0x8a6444, roughness: 0.85 });
  const winM = new THREE.MeshStandardMaterial({ color: 0x1c2833, emissive: 0xffc866, emissiveIntensity: 0.5, roughness: 0.3 });
  for (let f = 0; f < 12; f++) {
    const fy = 4.6 + f * 3 + 1.5;
    const fl = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 8), twM);
    fl.position.set(108, fy, 66);
    fl.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.7, 8.2), winM);
    band.position.set(108, fy + 0.7, 66);
    worldGroup.add(fl, band);
  }
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4, 6), new THREE.MeshStandardMaterial({ color: 0x8a2020, metalness: 0.6, roughness: 0.4 }));
  ant.position.set(108, 4.6 + 36 + 2, 66);
  const antL = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.4 }));
  antL.position.set(108, 4.6 + 36 + 4.1, 66);
  const sign12 = makeSign('ОТЕЛЬ · 12 ЭТАЖЕЙ', 0x4a2a1a, 0xffd88a);
  sign12.position.set(108, 4.6 + 36 + 1.5, 71);
  worldGroup.add(ant, antL, sign12);
  // лифт в холле отеля (1 этаж)
  const padM = new THREE.MeshStandardMaterial({ color: 0x4a5058, metalness: 0.7, roughness: 0.3 });
  const pad1 = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.15, 2.4), padM);
  pad1.position.set(LIFT_LOBBY.x, 0.08, LIFT_LOBBY.z);
  const glow1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.05, 2.6), new THREE.MeshStandardMaterial({ color: 0x8aff8a, emissive: 0x4aff4a, emissiveIntensity: 0.9 }));
  glow1.position.set(LIFT_LOBBY.x, 0.03, LIFT_LOBBY.z);
  const sUp = makeSign('ЛИФТ ▲ [E]', 0x1a2a1a, 0x8aff8a);
  sUp.scale.set(0.4, 0.4, 1);
  sUp.position.set(LIFT_LOBBY.x, 2.6, LIFT_LOBBY.z + 1.4);
  worldGroup.add(pad1, glow1, sUp);
  // пристройка «4 этаж» (лифт привозит сюда), тайлы i30-34 / j14-18
  const ax = 130, az = 66;
  const f4M = new THREE.MeshStandardMaterial({ color: 0x9a7048, roughness: 0.85 });
  const f4H = 3.4;
  const f4Wall = (x, z, w, d, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, f4H, d), f4M);
    m.position.set(x, y === undefined ? f4H / 2 : y, z);
    m.castShadow = true; m.receiveShadow = true;
    worldGroup.add(m);
    return m;
  };
  f4Wall(ax, az - 8, 20, 0.5);                     // север (z=58)
  f4Wall(ax - 8, az, 0.5, 16);                     // запад (x=122)
  f4Wall(ax + 8, az, 0.5, 16);                     // восток (x=138)
  f4Wall(ax - 6, az + 8, 8, 0.5);                  // юг слева (x 120-128)
  f4Wall(ax + 6, az + 8, 8, 0.5);                  // юг справа (x 132-140)
  f4Wall(ax, az + 8, 4, 0.5, f4H - 1);             // перемычка над входом (x128-132)
  f4Wall(ax - 8, az + 4, 4, 0.5);                  // перегородка спальни слева (x120-124)
  f4Wall(ax + 4, az + 4, 12, 0.5);                 // перегородка спальни справа (x128-140)
  f4Wall(ax - 4, az + 4, 4, 0.5, f4H - 1);         // перемычка над дверью спальни
  const f4Roof = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.4, 16.6), new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 }));
  f4Roof.position.set(ax, f4H + 0.2, az);
  const f4Floor = new THREE.Mesh(new THREE.BoxGeometry(19, 0.1, 15), new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.7 }));
  f4Floor.position.set(ax, 0.05, az);
  const f4Lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.4), new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffd890, emissiveIntensity: 0.8 }));
  f4Lamp.position.set(ax, f4H - 0.4, az + 2);
  worldGroup.add(f4Roof, f4Floor, f4Lamp);
  const signF4 = makeSign('4 ЭТАЖ (ЛИФТ)', 0x4a2a1a, 0xffd88a);
  signF4.position.set(ax, 4.2, az + 8.6);
  worldGroup.add(signF4);
  // спальня 4 этажа: кровать третьего босса
  const bed3 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.6, 3.6), new THREE.MeshStandardMaterial({ color: 0x2a4a6a, roughness: 0.6 }));
  bed3.position.set(133.5, 0.4, 62);
  const mat3 = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 3.4), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 }));
  mat3.position.set(133.5, 0.85, 62);
  const quilt3 = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.2, 2.2), new THREE.MeshStandardMaterial({ color: 0x3a8a3a, roughness: 0.8 }));
  quilt3.position.set(133.5, 1.02, 62.4);
  worldGroup.add(bed3, mat3, quilt3);
  const signB3 = makeSign('БОСС №3', 0x2a2a2a, 0xff8a8a);
  signB3.scale.set(0.28, 0.28, 1);
  signB3.position.set(133.5, 2.3, 63.4);
  worldGroup.add(signB3);
  // лифт на 4 этаже (кнопка «вниз»)
  const pad4 = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.15, 2.4), padM);
  pad4.position.set(LIFT_FLOOR4.x, 0.08, LIFT_FLOOR4.z);
  const glow4 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.05, 2.6), new THREE.MeshStandardMaterial({ color: 0xff8a8a, emissive: 0xff4a4a, emissiveIntensity: 0.9 }));
  glow4.position.set(LIFT_FLOOR4.x, 0.03, LIFT_FLOOR4.z);
  const sDn = makeSign('ЛИФТ ▼ [E]', 0x2a1a1a, 0xff8a8a);
  sDn.scale.set(0.4, 0.4, 1);
  sDn.position.set(LIFT_FLOOR4.x, 2.6, LIFT_FLOOR4.z + 1.4);
  worldGroup.add(pad4, glow4, sDn);
  // ---- настоящая лестница вдоль отеля (пешком, только до 4 этажа) ----
  const stM = new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 0.5, roughness: 0.5 });
  const STAIR_N = 42;
  for (let i = 0; i < STAIR_N; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.32, 0.25), stM);
    step.position.set(STAIRS_BOTTOM.x, 0.16 + i * (STAIR_H / STAIR_N), STAIRS_BOTTOM.z - i * (STAIR_RUN / STAIR_N));
    step.castShadow = true;
    worldGroup.add(step);
  }
  const landing = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 2.4), stM);
  landing.position.set(STAIRS_BOTTOM.x, STAIR_H + 0.15, STAIRS_BOTTOM.z - STAIR_RUN + 1);
  landing.castShadow = true;
  const door4 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.2), new THREE.MeshStandardMaterial({ color: 0x2a231c, roughness: 1 }));
  door4.position.set(STAIRS_BOTTOM.x, STAIR_H + 1.3, STAIRS_BOTTOM.z - STAIR_RUN - 0.1);
  const doorGlow = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.15, 0.15), new THREE.MeshStandardMaterial({ color: 0x8aff8a, emissive: 0x4aff4a, emissiveIntensity: 1 }));
  doorGlow.position.set(STAIRS_BOTTOM.x, STAIR_H + 2.8, STAIRS_BOTTOM.z - STAIR_RUN - 0.1);
  worldGroup.add(landing, door4, doorGlow);
  // перила с двух сторон
  const railAng = Math.atan2(STAIR_H, STAIR_RUN);
  for (const rx of [STAIRS_BOTTOM.x - 1.05, STAIRS_BOTTOM.x + 1.05]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, Math.hypot(STAIR_H, STAIR_RUN) + 1), stM);
    rail.position.set(rx, STAIR_H / 2 + 1, STAIRS_BOTTOM.z - STAIR_RUN / 2);
    rail.rotation.x = railAng;
    worldGroup.add(rail);
  }
  const signSt = makeSign('ЛЕСТНИЦА ▲ ПЕШКОМ · ТОЛЬКО 4 ЭТАЖ', 0x1a2a1a, 0x8aff8a);
  signSt.scale.set(0.4, 0.4, 1);
  signSt.position.set(STAIRS_BOTTOM.x, 3, STAIRS_BOTTOM.z + 1.4);
  worldGroup.add(signSt);
}
// ---- хитбокс лестницы: реальная высота пола под игроком ----
function stairsGroundY(x, z, py) {
  if (S.map !== 'world') return 0;
  let h = 0;
  if (Math.abs(x - STAIRS_BOTTOM.x) <= 1.05) {
    const zTop = STAIRS_BOTTOM.z - STAIR_RUN, zBot = STAIRS_BOTTOM.z;
    if (z <= zTop + 1.25 && z >= zTop - 1.25) h = STAIR_H;            // площадка наверху
    else if (z <= zBot + 0.4 && z >= zTop) h = Math.max(0, Math.min(1, (zBot - z) / STAIR_RUN)) * STAIR_H;  // сам марш
  }
  // лестница OfficeX с хитбоксом — на офисный этаж
  if (Math.abs(x - OX_STAIRS.x) <= 1.05) {
    const zTop = OX_STAIRS.z - OX_STAIRS.run, zBot = OX_STAIRS.z;
    if (z <= zTop + 1.2 && z >= zTop - 1.2) h = Math.max(h, OX_STAIRS.h);
    else if (z <= zBot + 0.6 && z >= zTop) h = Math.max(h, Math.max(0, Math.min(1, (zBot - z) / OX_STAIRS.run)) * OX_STAIRS.h);
  }
  // физическая антресоль-офис (только если ты уже поднялся — под ней ходим по 1 этажу)
  if (py !== undefined && py > EYE_HEIGHT + 3 && x >= OX_MEZ.x0 && x <= OX_MEZ.x1 && z >= OX_MEZ.z0 && z <= OX_MEZ.z1) h = Math.max(h, OX_MEZ.y);
  return h;
}
function onOxStairFootprint(x, z) {
  if (Math.abs(x - OX_STAIRS.x) > 1.15) return false;
  return z <= OX_STAIRS.z + 0.6 && z >= OX_STAIRS.z - OX_STAIRS.run - 1.35;
}
function onStairFootprint(x, z) {
  if (Math.abs(x - STAIRS_BOTTOM.x) > 1.15) return false;
  return z <= STAIRS_BOTTOM.z + 0.6 && z >= STAIRS_BOTTOM.z - STAIR_RUN - 1.35;
}
function nearLiftPad() {
  if (!S.started || S.map !== 'world' || S.flying || S.driving || S.dead) return false;
  return Math.hypot(player.pos.x - LIFT_LOBBY.x, player.pos.z - LIFT_LOBBY.z) < 3.5
    || Math.hypot(player.pos.x - LIFT_FLOOR4.x, player.pos.z - LIFT_FLOOR4.z) < 3.5;
}
function useLift() {
  const inLobby = Math.hypot(player.pos.x - LIFT_LOBBY.x, player.pos.z - LIFT_LOBBY.z) < 2.6;
  playClick();
  if (inLobby) {
    player.pos.set(LIFT_FLOOR4.x, EYE_HEIGHT, LIFT_FLOOR4.z);
    showMsg('🛗 ЛИФТ: 4 ЭТАЖ. Третий босс где-то здесь…');
  } else {
    player.pos.set(LIFT_LOBBY.x, EYE_HEIGHT, LIFT_LOBBY.z);
    showMsg('🛗 ЛИФТ: 1 ЭТАЖ (холл отеля).');
  }
}
// ---------- Спавн в Север-Купино ----------
const SEVER_SPAWN = { i: 56, j: 50, x: 226, z: 202 };
function nearSpawnPad() {
  if (!S.started || S.map !== 'world' || S.flying || S.driving || S.dead) return false;
  return Math.hypot(player.pos.x - SEVER_SPAWN.x, player.pos.z - SEVER_SPAWN.z) < 3.2;
}
function useSpawnPad() {
  playClick();
  try { localStorage.setItem('tsg-spawn', JSON.stringify({ i: SEVER_SPAWN.i, j: SEVER_SPAWN.j })); } catch (e) {}
  activeSpawn = [SEVER_SPAWN.i, SEVER_SPAWN.j];
  showMsg('🚩 ТОЧКА СПАВНА: Север-Купино — теперь ты появляешься здесь (после смерти/ареста/захода в игру)');
  tsmAlert('info', 'ГОСПОРТАЛ TSG', '🚩 СПАВН ОБНОВЛЁН', 'Точка появления установлена: Север-Купино, у дома №4 и стройки ТЦ «Северный».', false);
}
try { Object.defineProperty(window, 'spawnsever', { get() { useSpawnPad(); player.pos.set(SEVER_SPAWN.x, EYE_HEIGHT, SEVER_SPAWN.z); return '🚩 телепорт + спавн: Север-Купино'; } }); } catch (e) { window.spawnsever = 1; }

// ---------- ТРЦ OfficeX: работа, лифт, «Рабочий Бургер» ----------
function nearOxLift() {
  if (!S.started || S.map !== 'world' || S.flying || S.driving || S.dead) return false;
  return Math.hypot(player.pos.x - OX_LIFT_LOBBY.x, player.pos.z - OX_LIFT_LOBBY.z) < 3.2
    || Math.hypot(player.pos.x - OX_LIFT20.x, player.pos.z - OX_LIFT20.z) < 3.2;
}
function useOxLift() {
  const inLobby = Math.hypot(player.pos.x - OX_LIFT_LOBBY.x, player.pos.z - OX_LIFT_LOBBY.z) < 2.6;
  playClick();
  if (inLobby) {
    player.pos.set(OX_LIFT20.x, EYE_HEIGHT, OX_LIFT20.z);
    showMsg('🛗 ЛИФТ OFFICEX: 20 ЭТАЖ · РАБОЧИЙ БУРГЕР 🍔');
  } else {
    player.pos.set(OX_LIFT_LOBBY.x, EYE_HEIGHT, OX_LIFT_LOBBY.z);
    showMsg('🛗 ЛИФТ OFFICEX: 1 ЭТАЖ (лобби, отдел кадров)');
  }
}
function nearHrDesk() {
  if (!S.started || S.map !== 'world' || S.dead) return false;
  return Math.hypot(player.pos.x - OX_HR.x, player.pos.z - OX_HR.z) < 2.8;
}
function useHrDesk() {
  playPop();
  if (!office.hired) {
    office.hired = 'clerk';
    showMsg('📋 ОТДЕЛ КАДРОВ OFFICEX: ты устроен — КЛЕРК! Печатай отчёты на компьютерах [E] — +60 монет за отчёт!');
    tsmAlert('info', 'ТРЦ OFFICEX · ОТДЕЛ КАДРОВ', '📋 ТРУДОУСТРОЙСТВО', 'Новый сотрудник: Клерк. Ставка 60 монет за отчёт. 8 отчётов — повышение до менеджера.', false);
  } else if (office.hired === 'clerk' && office.tasks >= 8) {
    office.hired = 'manager';
    flashScreen();
    showMsg('📈 ПОВЫШЕНИЕ! Теперь ты МЕНЕДЖЕР OFFICEX — +150 монет за отчёт!');
  } else if (office.hired === 'clerk') {
    showMsg('📋 Отдел кадров: Клерк, отчётов: ' + office.tasks + '/8. Печатай на компьютерах [E]!');
  } else {
    showMsg('📋 Отдел кадров: ты МЕНЕДЖЕР (' + office.tasks + ' отчётов). Ты легенда OfficeX!');
  }
}
function nearComputer() {
  if (!S.started || S.map !== 'world' || S.dead) return false;
  return OX_PCS.some(pc => Math.hypot(player.pos.x - pc.x, player.pos.z - pc.z) < 2.2);
}
function doReport() {
  if (!office.hired) { showMsg('🖨 Сначала устройся на работу — отдел кадров на 1 этаже [E]'); return; }
  if (office.taskCd > 0) { showMsg('🖨 Ты уже печатаешь отчёт...'); return; }
  office.taskCd = 8;
  showMsg('🖨 Печатаешь отчёт...');
  playClick();
  setTimeout(() => {
    const pay = office.hired === 'manager' ? 150 : 60;
    office.tasks++;
    addCoins(pay);
    playPop();
    showMsg('📄 Отчёт сдан! +' + pay + ' монет (' + (office.hired === 'manager' ? 'менеджер' : 'клерк') + ', всего ' + office.tasks + ')');
  }, 2500);
}
function nearBurgerCounter() {
  if (!S.started || S.map !== 'world' || S.dead || S.driving) return false;
  return Math.hypot(player.pos.x - OX_COUNTER.x, player.pos.z - OX_COUNTER.z) < 2.8;
}
const BURGERS = [
  { id: 'pelmen', name: 'Бургер «Пельменный»', price: 100, desc: 'пельмени · сытость +50' },
  { id: 'x', name: 'Бургер «Х»', price: 150, desc: 'сыр, колбаса, огурец, яйцо · СИЛА +30 (10 сек)' },
  { id: 'rabochy', name: 'Бургер «Рабочий»', price: 120, desc: 'двойная котлета, лук · скорость +10%' },
  { id: 'sever', name: 'Бургер «Северный»', price: 180, desc: 'бекон, сыр, барбекю · здоровье +30' },
  { id: 'skupino', name: 'Бургер «Сервер-Купино»', price: 200, desc: 'острое мясо, халапеньо · ОГНЕННОЕ ДЫХАНИЕ 3 сек' },
  { id: 'fish', name: 'Бургер «Рыбный»', price: 130, desc: 'котлета из Купинки · +10 к плаванию' },
  { id: 'fish2', name: 'Бургер «Двойная Рыба»', price: 180, desc: '+20 к здоровью... потом мутит 2 сек' },
  { id: 'monster', name: 'Бургер «Monster»', price: 250, desc: 'коллаб с ТЦ «Пётр» · скорость +30%, кома на 39-м!' },
  { id: 'petr', name: 'Бургер «Пётр»', price: 220, desc: 'коллаб с ТЦ «Пётр» · здоровье +20, удача +5' },
  { id: 'fries', name: 'Картошка фри', price: 60, desc: 'сытость +15' },
  { id: 'cola', name: 'Кола', price: 50, desc: 'скорость +15% (15 сек)' },
  { id: 'pelmeni', name: 'Пельмени', price: 299, desc: 'сытость МАКСИМУМ (+60 HP)' },
];
function renderBurger() {
  const list = document.getElementById('burger-list');
  if (!list) return;
  list.innerHTML = '';
  for (const item of BURGERS) {
    const row = document.createElement('div');
    row.className = 'bag-row';
    row.innerHTML = '<span>🍔</span><span>' + item.name + '<br><small style="color:#8a847a;font-size:10px;">' + item.desc + '</small></span>' +
      '<span class="cnt">🪙' + item.price + '</span><span class="add">КУПИТЬ</span>';
    row.querySelector('.add').addEventListener('click', (e) => { e.stopPropagation(); buyBurger(item); });
    list.appendChild(row);
  }
  const cb = document.getElementById('burger-coins');
  if (cb) cb.textContent = '🪙 ' + coins;
}
function buyBurger(item) {
  if (coins < item.price) { showMsg('🪙 Не хватает монет: нужно ' + item.price + ', у тебя ' + coins); return; }
  coins -= item.price;
  saveCoins();
  updateCoinsHud();
  playPop();
  applyBurger(item);
  renderBurger();
}
function applyBurger(item) {
  const hpUp = (v) => { S.hp = Math.min(100, S.hp + v); updateHpBar(); };
  if (item.id === 'pelmen') { hpUp(50); showMsg('🍔 Бургер «Пельменный»! Сытость +50. Пельмени внутри бургера — гениально.'); }
  if (item.id === 'x') { buffPowerT = 10; showMsg('🍔 Бургер «Х»! СИЛА +30 на 10 сек — урон ×1.5! Чувствуешь сырную мощь.'); }
  if (item.id === 'rabochy') { buffSpeedT = 20; buffSpeedMul = 1.1; showMsg('🍔 Бургер «Рабочий»! Скорость +10%. Двойная котлета — двойной темп.'); }
  if (item.id === 'sever') { hpUp(30); showMsg('🍔 Бургер «Северный»! Здоровье +30. Бекон с барбекю — как в Стеклянном.'); }
  if (item.id === 'skupino') { buffFireT = 3; S.shakeT = 0.3; showMsg('🔥 Бургер «Сервер-Купино»! ХАЛАПЕНЬО! ОГНЕННОЕ ДЫХАНИЕ 3 СЕК — жги всё перед собой!'); }
  if (item.id === 'fish') { showMsg('🐟 Бургер «Рыбный»! +10 к плаванию. Купинка всё равно мелкая, но ты готов.'); }
  if (item.id === 'fish2') { hpUp(20); slowT = 2; S.shakeT = 0.3; showMsg('🐟 «Двойная Рыба»: +20 HP... ой. Мутит (2 сек).'); }
  if (item.id === 'monster') {
    monsterCans++;
    saveMonster();
    buffSpeedT = 30; buffSpeedMul = 1.3;
    S.shakeT = 0.4;
    if (monsterCans >= 39) {
      monsterCans = 0;
      saveMonster();
      comaT = 6;
      showMsg('🫨 39 БУРГЕРОВ MONSTER... КОМА. ТРЦ «Пётр» предупреждал!');
      tsmAlert('crit', 'СКОРАЯ TSGES', '🫨 КОМА', 'Пациент съел 39-й бургер «Monster» в «Рабочем Бургере». Фиксируется кома.', false);
    } else {
      showMsg('⚡ Бургер «Monster»! Скорость +30% (30 сек). Съедено: ' + monsterCans + '/39' + (monsterCans >= 30 ? ' ⚠️ руки трясутся...' : ''));
    }
  }
  if (item.id === 'petr') { hpUp(20); showMsg('🍔 Бургер «Пётр»! Здоровье +20, удача +5 (ладно, удачу мерить нечем, но она есть).'); }
  if (item.id === 'fries') { hpUp(15); showMsg('🍟 Картошка фри! Сытость +15. Хруст был слышно на весь этаж.'); }
  if (item.id === 'cola') { buffSpeedT = 15; buffSpeedMul = 1.15; showMsg('🥤 Кола! Скорость +15% на 15 сек. Пузырики бегут.'); }
  if (item.id === 'pelmeni') { hpUp(60); showMsg('🥟 ПЕЛЬМЕНИ за 299₽! Сытость МАКСИМУМ. Мама одобрила.'); }
}
function openBurger() {
  if (!S.started) return;
  renderBurger();
  document.getElementById('burger-overlay').classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
}
function closeBurger() {
  document.getElementById('burger-overlay').classList.add('hidden');
  if (IS_TOUCH) { if (S.started) S.playing = true; }
  else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
}
document.getElementById('burger-close').addEventListener('click', (e) => { e.stopPropagation(); closeBurger(); });
document.getElementById('burger-overlay').addEventListener('click', (e) => { if (e.target.id === 'burger-overlay') closeBurger(); });

// ---------- Огненное дыхание (бургер «Сервер-Купино») ----------
let fireTick = 0, fireSpawnT = 0;
function updateFireBreath(dt) {
  if (S.map !== 'world') return;
  for (let i = fireBits.length - 1; i >= 0; i--) {
    const f = fireBits[i];
    f.t += dt;
    f.mesh.position.addScaledVector(f.vel, dt);
    f.vel.y += 2.5 * dt;
    f.mesh.scale.setScalar(0.3 + f.t * 2.2);
    f.mesh.material.opacity = Math.max(0, 0.85 - f.t * 1.7);
    if (f.t > 0.5) { worldGroup.remove(f.mesh); fireBits.splice(i, 1); }
  }
  if (buffFireT <= 0) return;
  buffFireT -= dt;
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  fireSpawnT -= dt;
  if (fireSpawnT <= 0) {
    fireSpawnT = 0.05;
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.25, 6, 6), new THREE.MeshStandardMaterial({ color: 0xff7a20, emissive: 0xff5a10, emissiveIntensity: 1.4, transparent: true, opacity: 0.85 }));
    fl.position.set(player.pos.x + fx * 1.2 + rand(-0.25, 0.25), player.pos.y - 0.3 + rand(-0.1, 0.1), player.pos.z + fz * 1.2 + rand(-0.25, 0.25));
    worldGroup.add(fl);
    fireBits.push({ mesh: fl, t: 0, vel: new THREE.Vector3(fx * 9 + rand(-1, 1), rand(0.5, 1.5), fz * 9 + rand(-1, 1)) });
  }
  fireTick -= dt;
  if (fireTick <= 0) {
    fireTick = 0.3;
    for (const n of [...npcs]) {
      if (n.type === 'god' || n.downT > 0) continue;
      const dx = n.mesh.position.x - player.pos.x, dz = n.mesh.position.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 6.5 && d > 0.1) {
        const dot = (dx / d) * fx + (dz / d) * fz;
        if (dot > 0.55) { hitNPC(n, 9); fleeFrom(n, player.pos.x, player.pos.z); }
      }
    }
  }
}

// ---------- Regional NPC spawn for the open world ----------
function spawnCivAt(x, z) {
  const mesh = buildHumanoid({
    shirt: [0x8a3a3a, 0x3a6a8a, 0x6a8a3a, 0x8a7a3a, 0x7a4a8a][randInt(5)],
    pants: [0x2c2c34, 0x3a3a2c, 0x25303a][randInt(3)],
    hair: [0x1a1410, 0x4a2c14, 0x8a6a2c, 0x2c2c2c, 0x9a9a90, 0x6a2c1a][randInt(6)],
  });
  mesh.position.set(x, 0, z);
  mesh.rotation.y = rand(0, Math.PI * 2);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'civ', state: 'wander', dir: mesh.rotation.y, t: rand(1, 4), animT: rand(0, 6), downT: 0 });
}
function spawnCivIn(i0, j0, i1, j1, dMin, dMax) {
  for (let tries = 0; tries < 80; tries++) {
    const i = i0 + randInt(i1 - i0 + 1), j = j0 + randInt(j1 - j0 + 1);
    if (isWall(i, j)) continue;
    const c = tileCenter(i, j);
    if (dMin !== undefined) {
      const d = Math.hypot(c.x - player.pos.x, c.z - player.pos.z);
      if (d < dMin || d > dMax) continue;
    }
    spawnCivAt(c.x, c.z);
    return true;
  }
  return false;
}
// ---------- ВОЙНА ПРИПОЛЬША <-> КУПИНО (v2.17.0-WAR) ----------
const WAR_FRONT_Z0 = 45 * TILE, WAR_FRONT_Z1 = 53 * TILE; // полоса фронта вдоль границы
const WAR_TRENCH_KX = 45.2 * TILE;  // окоп Купино (запад забора)
const WAR_TRENCH_PX = 50.8 * TILE;  // окоп Припольши (восток забора)
const WAR_WIN_SCORE = 20;
let war = { k: 0, p: 0, side: '', announced: false, newsT: 30, respawn: [] };
try { war = Object.assign(war, JSON.parse(localStorage.getItem('tsg-war') || '{}')); } catch (e) {}
war.occupied = 'pripolsha'; // война полностью закончилась — Купино победило, граница открыта навсегда
function warSave() { try { localStorage.setItem('tsg-war', JSON.stringify({ k: war.k, p: war.p, side: war.side, announced: war.announced, occupied: war.occupied })); } catch (e) {} }
const WAR_RECRUIT = {
  kupino: { x: WAR_TRENCH_KX - 3.3, z: 46 * TILE },
  pripolsha: { x: WAR_TRENCH_PX + 3.3, z: 46 * TILE }
};

function buildWarFront() {
  const sandbagM = new THREE.MeshStandardMaterial({ color: 0x9a8a66, roughness: 1 });
  const woodM = new THREE.MeshStandardMaterial({ color: 0x5a4328, roughness: 1 });
  const postM = new THREE.MeshStandardMaterial({ color: 0x4a3620, roughness: 1 });
  const g = new THREE.Group();
  for (let side = 0; side < 2; side++) {
    const west = side === 0;
    const tx = west ? WAR_TRENCH_KX : WAR_TRENCH_PX;
    // мешки с песком (со стороны забора)
    for (let r = 0; r < 2; r++) {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55 + r * 0.5, WAR_FRONT_Z1 - WAR_FRONT_Z0 - 2), sandbagM);
      bag.position.set(tx + (west ? 1.4 : -1.4), (0.55 + r * 0.5) / 2, (WAR_FRONT_Z0 + WAR_FRONT_Z1) / 2);
      g.add(bag);
    }
    // палатки
    for (let t = 0; t < 2; t++) {
      const tent = new THREE.Mesh(new THREE.ConeGeometry(2.2, 2.4, 4), woodM);
      tent.position.set(tx + (west ? -3.4 : 3.4), 1.2, WAR_FRONT_Z0 + 6 + t * 9);
      tent.rotation.y = Math.PI / 4;
      g.add(tent);
    }
    // флагшток с флагом
    const fp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 9, 6), postM);
    fp.position.set(tx + (west ? -2 : 2), 4.5, WAR_FRONT_Z1 - 2);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), new THREE.MeshStandardMaterial({ color: west ? 0x2a4a8a : 0xb02030, emissive: west ? 0x101c38 : 0x380a10, emissiveIntensity: 0.3, side: THREE.DoubleSide, roughness: 0.8 }));
    flag.position.set(fp.position.x + (west ? 1.4 : -1.4), 8.2, WAR_FRONT_Z1 - 2);
    g.add(fp, flag);
  }
  // вербовочные пункты
  const recK = makeSign('ВСТУПИТЬ В АРМИЮ КУПИНО [E]', 0x1a3a6a, 0xffe090);
  recK.scale.set(0.7, 0.7, 1);
  recK.position.set(WAR_RECRUIT.kupino.x, 2.1, WAR_RECRUIT.kupino.z);
  recK.rotation.y = -Math.PI / 2;
  const recP = makeSign('ВСТУПИТЬ В АРМИЮ ПРИПОЛЬШИ [E]', 0x6a1a1a, 0xffe090);
  recP.scale.set(0.7, 0.7, 1);
  recP.position.set(WAR_RECRUIT.pripolsha.x, 2.1, WAR_RECRUIT.pripolsha.z);
  recP.rotation.y = Math.PI / 2;
  for (const rx of [recK, recP]) {
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 6), postM);
    p1.position.set(rx.position.x, 1.1, rx.position.z - 1.2);
    const p2 = p1.clone(); p2.position.z = rx.position.z + 1.2;
    g.add(p1, p2, rx);
  }
  // знаки фронта у забора
  const fs1 = makeSign('ФРОНТ · КУПИНО <-> ПРИПОЛЬША', 0x2a2a2a, 0xffd050);
  fs1.scale.set(0.85, 0.85, 1);
  fs1.position.set(46.6 * TILE, 3, 49 * TILE);
  fs1.rotation.y = -Math.PI / 2;
  const fs2 = fs1.clone();
  fs2.position.set(49.4 * TILE, 3, 49 * TILE);
  fs2.rotation.y = Math.PI / 2;
  g.add(fs1, fs2);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
  war.respawn.length = 0;
  spawnWarNpcs();
}

function spawnWarNpcs() {
  for (let k = 0; k < 6; k++) spawnWarSoldier('ksold', k);
  for (let k = 0; k < 6; k++) spawnWarSoldier('psold', k);
}

function spawnWarSoldier(type, idx) {
  const west = type === 'ksold';
  const mesh = buildHumanoid(west
    ? { shirt: 0x2a4a6a, pants: 0x1c2c3c, cap: 0x22301e }
    : { shirt: 0x8a2020, pants: 0x4a1a1a, cap: 0x3a2a14 });
  const z = WAR_FRONT_Z0 + 2 + idx * ((WAR_FRONT_Z1 - WAR_FRONT_Z0 - 4) / 5);
  mesh.position.set(west ? WAR_TRENCH_KX : WAR_TRENCH_PX, 0, z);
  mesh.rotation.y = west ? Math.PI / 2 : -Math.PI / 2;
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type, warT: rand(1, 3), hp: 80, respawnIdx: idx, animT: rand(0, 6) });
}

function buildBorderCeremony() {
  if (!war.occupied) return;
  const g = new THREE.Group();
  const gateX = 48 * TILE, gateZ = 49 * TILE;
  const postM = new THREE.MeshStandardMaterial({ color: 0x4a3620, roughness: 1 });
  for (const dz of [-3, 3]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.3, 6), postM);
    p.position.set(gateX, 0.65, gateZ + dz);
    g.add(p);
  }
  const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 6), new THREE.MeshStandardMaterial({ color: 0xc02030, roughness: 0.6 }));
  ribbon.position.set(gateX, 1.05, gateZ);
  g.add(ribbon);
  const b1 = makeSign('ПРЯМОЙ ЭФИР TSGES · ОТКРЫТИЕ ГРАНИЦЫ', 0x1a3a6a, 0xffe090);
  b1.scale.set(0.75, 0.75, 1);
  b1.position.set(gateX - 2.2, 3.6, gateZ);
  b1.rotation.y = -Math.PI / 2;
  const b2 = b1.clone();
  b2.position.set(gateX + 2.2, 3.6, gateZ);
  b2.rotation.y = Math.PI / 2;
  g.add(b1, b2);
  const guardM = { shirt: 0x2a4a6a, pants: 0x1c2c3c, cap: 0x22301e };
  const suitM = { shirt: 0x1a1a1e, pants: 0x101014, hair: 0x222222 };
  for (let k = 0; k < 3; k++) {
    const s1 = shadowify(buildHumanoid(guardM));
    s1.position.set(gateX - 3.2, 0, gateZ - 2 + k * 2);
    s1.rotation.y = Math.PI / 2;
    g.add(s1);
  }
  for (let k = 0; k < 2; k++) {
    const o1 = shadowify(buildHumanoid(k === 0 ? suitM : { shirt: 0x3a3a44, pants: 0x101014, hair: 0x554433 }));
    o1.position.set(gateX + 3, 0, gateZ - 1.2 + k * 2.4);
    o1.rotation.y = -Math.PI / 2;
    g.add(o1);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
}

function spawnGarrison(type, cx, cz, count) {
  const west = type === 'ksold';
  for (let k = 0; k < count; k++) {
    const mesh = buildHumanoid(west
      ? { shirt: 0x2a4a6a, pants: 0x1c2c3c, cap: 0x22301e }
      : { shirt: 0x8a2020, pants: 0x4a1a1a, cap: 0x3a2a14 });
    mesh.position.set(cx + rand(-7, 7), 0, cz + rand(-7, 7));
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type, warT: rand(2, 5), hp: 80, respawnIdx: -1, patrol: true, dir: rand(0, Math.PI * 2), animT: rand(0, 6) });
  }
}

function buildOccupation() {
  if (!war.occupied) return;
  const g = new THREE.Group();
  if (war.occupied === 'pripolsha') {
    const s1 = makeSign('СЕВЕР-КУПИНО', 0x1a3a6a, 0xffe090);
    s1.scale.set(0.9, 0.9, 1);
    s1.position.set(53 * TILE, 3.2, 50.5 * TILE);
    s1.rotation.y = -Math.PI / 2;
    const s3 = makeSign('БЫВШАЯ ПРИПОЛЬША · ПЕРЕИМЕНОВАНА В СЕВЕР-КУПИНО', 0x1a3a6a, 0xffe090);
    s3.scale.set(0.55, 0.55, 1);
    s3.position.set(56.5 * TILE, 4.6, 47.5 * TILE);
    s3.rotation.y = -Math.PI / 2;
    g.add(s3);
    const s2 = makeSign('ВОЕННАЯ АДМИНИСТРАЦИЯ КУПИНО · ПЕЛЬМЕНИ КОНФИСКОВАНЫ', 0x2a2a2a, 0xffd050);
    s2.scale.set(0.5, 0.5, 1);
    s2.position.set(56 * TILE, 2.4, 48.5 * TILE);
    s2.rotation.y = Math.PI / 2;
    g.add(s1, s2);
    spawnGarrison('ksold', 54.5 * TILE, 51 * TILE, 4);
  } else {
    const s1 = makeSign('ТЕРРИТОРИЯ ПРИПОЛЬШИ', 0x6a1a1a, 0xffe090);
    s1.scale.set(0.9, 0.9, 1);
    s1.position.set(45.5 * TILE, 3.2, 28.5 * TILE);
    s1.rotation.y = -Math.PI / 2;
    const s2 = makeSign('ВОЕННАЯ АДМИНИСТРАЦИЯ ПРИПОЛЬШИ', 0x2a2a2a, 0xffd050);
    s2.scale.set(0.5, 0.5, 1);
    s2.position.set(46.5 * TILE, 2.4, 30.5 * TILE);
    s2.rotation.y = Math.PI / 2;
    g.add(s1, s2);
    spawnGarrison('psold', 46 * TILE, 30 * TILE, 4);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
}

function spawnWorldCivs() {
  let placed = 0;
  // Стеклянное: 2 рядом со спавном + 6 по селу
  for (let k = 0; k < 2; k++) if (spawnCivIn(2, 2, 58, 18, 10, 42)) placed++;
  for (let k = 0; k < 6; k++) if (spawnCivIn(2, 2, 58, 19, 42, 9999)) placed++;
  // Купино (центр города, улицы и площади)
  for (let k = 0; k < 14; k++) if (spawnCivIn(18, 22, 44, 39)) placed++;
  // покупатели внутри ТЦ "Пётр"
  for (let k = 0; k < 5; k++) if (spawnCivIn(8, 25, 11, 27)) placed++;
  // трасса Стеклянное - Купино и Купино - Филекарл
  for (let k = 0; k < 4; k++) if (spawnCivIn(2, 20, 58, 21)) placed++;
  for (let k = 0; k < 2; k++) if (spawnCivIn(2, 40, 58, 41)) placed++;
  // Филекарл (пустошь)
  for (let k = 0; k < 4; k++) if (spawnCivIn(2, 43, 58, 59)) placed++;
  console.log('[TSG] world NPCs placed:', placed, '+ 3 guards');
}

function spawnHotelNpcs() {
  // стражники КПП — пропускают, потому что ты работаешь с государством
  for (const [kx, kz] of [[KPP_POS.x - 4, KPP_POS.z], [KPP_POS.x + 4, KPP_POS.z]]) {
    const mesh = buildHumanoid({ shirt: 0x2a3a2a, pants: 0x1c241c, cap: 0x1a241a });
    const tag = makeSign('КПП', 0x1a2a1a, 0x8aff8a);
    tag.scale.set(0.0032, 0.0032, 1);
    tag.position.set(0, 2.2, 0);
    mesh.add(tag);
    mesh.position.set(kx, 0, kz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'prisoner', company: 'kpp', baseRy: Math.PI, animT: rand(0, 6) });
  }
  // босс в отпуске — номер 1
  if (portalLoad().bossDone) return;
  const mesh = buildHumanoid({ shirt: 0xf0e8d8, pants: 0xd8b878, hair: 0x2c2c2c });
  const tag = makeSign('БОСС (В ОТПУСКЕ)', 0x3a2a1a, 0xffd88a);
  tag.scale.set(0.0032, 0.0032, 1);
  tag.position.set(0, 2.25, 0);
  mesh.add(tag);
  mesh.position.set(BOSS_POS.x, 0, BOSS_POS.z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'boss', hp: 350, animT: rand(0, 6), downT: 0, talkCd: 0 });
}
function spawnBoss2Npcs() {
  const tagFor = (mesh, text, bg, fg) => {
    const tag = makeSign(text, bg, fg);
    tag.scale.set(0.0032, 0.0032, 1);
    tag.position.set(0, 2.2, 0);
    mesh.add(tag);
  };
  // сын босса — свалил в Стеклянное в 19 лет
  const sonMesh = buildHumanoid({ shirt: 0x3a6a8a, pants: 0x2c2c34, hair: 0x2c2c2c });
  tagFor(sonMesh, 'СЫН БОССА (19)', 0x1a2a3a, 0x8acaff);
  const sonC = tileCenter(16, 12);
  sonMesh.position.set(sonC.x, 0, sonC.z);
  scene.add(shadowify(sonMesh));
  npcs.push({ mesh: sonMesh, type: 'son', baseRy: Math.PI, animT: rand(0, 6), talkCd: 0 });
  // жена — внутри дома №4
  const wifeMesh = buildHumanoid({ shirt: 0xd86a8a, pants: 0x6a4a5a, hair: 0x8a5a2c });
  tagFor(wifeMesh, 'ЖЕНА БОССА', 0x3a1a2a, 0xffa8c8);
  wifeMesh.position.set(HOUSE4_POS.x - 2.5, 0, HOUSE4_POS.z + 3.5);
  scene.add(shadowify(wifeMesh));
  npcs.push({ mesh: wifeMesh, type: 'wife', baseRy: 0, animT: rand(0, 6), talkCd: 0 });
  // охрана — уже боится тебя (2 внутри, 1 у двери)
  for (const [gx, gz] of [[HOUSE4_POS.x, HOUSE4_POS.z + 2], [HOUSE4_POS.x + 3.5, HOUSE4_POS.z + 3], [HOUSE4_POS.x - 2, HOUSE4_POS.z + 8.5]]) {
    const mesh = buildHumanoid({ shirt: 0x2a2a3a, pants: 0x1c1c24, cap: 0x14141c });
    tagFor(mesh, 'ОХРАНА БОССА', 0x1a1a24, 0xd8d8ff);
    mesh.position.set(gx, 0, gz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'boss2guard', baseRy: Math.PI, animT: rand(0, 6), talkCd: 0 });
  }
  // второй босс — лежит на кровати (если ещё жив)
  if (portalLoad().boss2Done) return;
  const mesh = buildHumanoid({ shirt: 0xf0e8d8, pants: 0xd8b878, hair: 0x2c2c2c });
  mesh.position.set(BOSS2_POS.x, 1.05, BOSS2_POS.z);
  mesh.rotation.x = -Math.PI / 2;
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'boss2', hp: 500, animT: 0, downT: 0, talkCd: 0 });
}
function spawnBoss3Npcs() {
  if (portalLoad().boss3Done) return;
  const tagFor = (mesh, text, bg, fg) => {
    const tag = makeSign(text, bg, fg);
    tag.scale.set(0.0032, 0.0032, 1);
    tag.position.set(0, 2.2, 0);
    mesh.add(tag);
  };
  // охрана с оружием — стреляет, но не туда
  for (const [gx, gz, first] of [[126, 62, true], [131, 66, false]]) {
    const mesh = buildHumanoid({ shirt: 0x2a2a3a, pants: 0x1c1c24, cap: 0x14141c });
    tagFor(mesh, 'ОХРАНА БОССА №3', 0x1a1a24, 0xffd8d8);
    mesh.position.set(gx, 0, gz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'boss3guard', first, baseRy: Math.PI, animT: rand(0, 6), talkCd: 0, shootT: rand(1, 2), reloading: false, fled: false });
  }
  // жена третьего босса — у входа в спальню
  const wifeMesh = buildHumanoid({ shirt: 0xd8a83a, pants: 0x6a5a2a, hair: 0x1a1410 });
  tagFor(wifeMesh, 'ЖЕНА БОССА №3', 0x3a2a1a, 0xffd88a);
  wifeMesh.position.set(129, 0, 65);
  scene.add(shadowify(wifeMesh));
  npcs.push({ mesh: wifeMesh, type: 'boss3wife', baseRy: 0, animT: rand(0, 6), talkCd: 0, met: false, understood: false });
  // третий босс — спит на кровати
  const mesh = buildHumanoid({ shirt: 0xf0e8d8, pants: 0xd8b878, hair: 0x2c2c2c });
  mesh.position.set(133.5, 1.05, 62);
  mesh.rotation.x = -Math.PI / 2;
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'boss3', hp: 300, animT: 0, downT: 0, awake: false, scriptT: 0, talkCd: 0 });
}
function wakeBoss3(n) {
  if (n.awake) return;
  n.awake = true;
  n.mesh.rotation.x = 0;
  n.mesh.position.y = 0;
  n.scriptT = 0;
  n.mesh.rotation.y = Math.atan2(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
}
function updateBoss3Guard(n, dt) {
  n.animT += dt;
  n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
  const gd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
  if (n.fled) {
    // убегает домой (в Гировск)
    const hx = 10 * TILE, hz = 50 * TILE;
    n.dir = Math.atan2(hx - n.mesh.position.x, hz - n.mesh.position.z);
    npcWalk(n, dt, 4.4);
    return;
  }
  // смотрит на тебя и дрожит — стреляет, но не туда
  n.mesh.rotation.y = Math.atan2(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z) + Math.sin(n.animT * 13) * 0.14;
  if (gd < 14 && !n.reloading) {
    n.shootT -= dt;
    if (n.shootT <= 0) {
      n.shootT = rand(1.6, 2.8);
      playShot('pistol');
      const from = n.mesh.position.clone(); from.y = 1.5;
      const to = player.pos.clone(); to.x += rand(-4, 4); to.y += rand(-0.5, 2); to.z += rand(-4, 4);
      addTracer(from, to);
      if (Math.random() < 0.25) showMsg('😬 Охрана стреляет… и снова не туда!');
    }
  }
  if (n.first && !n.reloadDone && gd < 12) {
    n.reloadDone = true;
    n.reloading = true;
    showMsg('🔫 Охранник перезаряжает пистолет… щёлк-щёлк!');
    setTimeout(() => showMsg('🎯 Он беззащитен — стреляй в него в голову!'), 1200);
    setTimeout(() => { n.reloading = false; }, 4000);
  }
}
// ---------- Миссия «Босс 5»: село Октилаевск + здание казни ----------
const OKT_POS = { x: 156, z: 184 };   // центр дома 4 в Октилаевске
const OKT_GATE = { x: 154, z: 198 };  // ворота двора (юг)
const OKT_ARRIVE = { x: 156, z: 203 };// куда приезжает колонна
const EXEC_POS = { x: 78, z: 138 };   // центр здания казни (Купино)
const EXEC_DOOR = { x: 74, z: 138 };  // дверь здания казни
let boss5 = { car: null, cops: [], dancers: [], lights: [], yardDone: false, scriptT: 0, retT: 0, d: {}, disco: false };

function boss5Stage() { const p = portalLoad(); return p.boss5Stage || 0; }
function boss5SetStage(s) { const p = portalLoad(); p.boss5Stage = s; portalSave(p); }

function inOktYard() { const x = player.pos.x, z = player.pos.z; return x > 141 && x < 171 && z > 173 && z < 200; }
function inHouse5() { const x = player.pos.x, z = player.pos.z; return x > 151 && x < 161 && z > 179 && z < 189; }
function nearBoss5Shout() { return boss5Stage() === 4 && inHouse5(); }
function nearBoss5Exec() { return boss5Stage() === 6 && Math.hypot(player.pos.x - EXEC_DOOR.x, player.pos.z - EXEC_DOOR.z) < 5; }

function boss5Tag(mesh, text, bg, fg) {
  const t = makeSign(text, bg, fg);
  t.scale.setScalar(0.0032);
  t.position.set(0, 2.2, 0);
  mesh.add(t);
}

function spawnOktGuards() {
  const spots = [[146, 174], [166, 174], [146, 194], [166, 194]];
  for (const [gx, gz] of spots) {
    const m = buildHumanoid({ shirt: 0x1d2b23, pants: 0x14181c, hair: 0x222222, cap: true });
    m.position.set(gx, 0, gz);
    m.rotation.y = Math.PI;
    shadowify(m);
    worldGroup.add(m);
    boss5Tag(m, 'ОХРАНА ДОМА 4', '#3a1f1f', '#ffd0d0');
    npcs.push({ mesh: m, type: 'oktguard', animT: rand(0, 6) });
  }
}

function spawnBoss5Convoy() {
  if (S.map !== 'world' || S.dead) return;
  const px = player.pos.x, pz = player.pos.z;
  const car = buildCar('fedralil');
  car.position.set(px + 2, 0, pz + 2.6);
  car.rotation.y = Math.PI;
  worldGroup.add(car);
  const cobj = { mesh: car, vel: new THREE.Vector3(), tnt: false, type: 'car', id: 'car', boss5car: true };
  objects.push(cobj);
  boss5.car = cobj;
  const offs = [[-2.5, 1.5], [2.5, 1.5], [0, 5], [-5, 5]];
  boss5.cops = [];
  for (let k = 0; k < 4; k++) {
    const isPol = k === 3;
    const m = buildHumanoid({ shirt: isPol ? 0x2a3a6a : 0x22282e, pants: 0x14181c, hair: 0x101010, cap: true });
    m.position.set(px + offs[k][0], 0, pz + offs[k][1]);
    m.rotation.y = Math.PI;
    shadowify(m);
    worldGroup.add(m);
    boss5Tag(m, isPol ? 'ПОЛИЦИЯ' : 'СОБР', isPol ? '#1f2a55' : '#22282e', '#cfe0ff');
    npcs.push({ mesh: m, type: isPol ? 'pol5' : 'sobr', animT: rand(0, 6) });
    boss5.cops.push(npcs[npcs.length - 1]);
  }
  playPoof();
  boss5SetStage(1);
  showMsg('🚔 СОБР: Здорово! Госзаказ — босс №5 устроил дискотеку. Село Октилаевск, дом 4.');
  setTimeout(() => showMsg('🚔 Садись в нашу машину [E] (или кнопка 🚗) — поехали!'), 2600);
}

function boss5Arrive() {
  if (!npcs.some(n => n.type === 'oktguard')) spawnOktGuards();
  if (S.driving === boss5.car) exitCar();
  boss5.car.mesh.position.set(OKT_ARRIVE.x - 2, 0, OKT_ARRIVE.z);
  boss5.car.mesh.rotation.y = 0;
  player.pos.set(OKT_ARRIVE.x + 2, EYE_HEIGHT, OKT_ARRIVE.z - 2);
  player.yaw = Math.PI;
  const spots = [[148, 195], [152, 195], [160, 195], [164, 195]];
  boss5.cops.forEach((c, i) => { c.mesh.position.set(spots[i][0], 0, spots[i][1]); });
  boss5SetStage(2);
  showMsg('🚔 Приехали. Октилаевск. Ворота двора дома 4 — с юга.');
}

function kneelOktGuards() {
  boss5.yardDone = true;
  const guards = npcs.filter(n => n.type === 'oktguard');
  for (const g of guards) {
    try {
      const l = g.mesh.userData.limbs;
      if (l) { l.legL.rotation.x = -1.6; l.legR.rotation.x = -1.6; }
      g.mesh.position.y = -0.45;
    } catch (e) {}
  }
  showMsg('🙏 Охрана дома 4 встала на колени.');
  const arr = guards.slice();
  const arrest = (i) => {
    if (i >= arr.length) {
      showMsg('👮 Полиция арестовала всю охрану (' + arr.length + '). Чисто.');
      boss5SetStage(3);
      setTimeout(() => showMsg('🚪 Заходим в дом 4. Осторожно — там МУЗЫКА.'), 2400);
      return;
    }
    const g = arr[i];
    const cop = boss5.cops[3];
    if (cop) cop.mesh.position.set(g.mesh.position.x + 1, 0, g.mesh.position.z);
    playPoof();
    removeNPC(g);
    setTimeout(() => arrest(i + 1), 650);
  };
  setTimeout(() => arrest(0), 2000);
}

function startDisco() {
  boss5.disco = true;
  boss5SetStage(4);
  const spots = [[153, 181], [159, 181], [152, 186], [160, 186], [155, 187]];
  const colors = [0xff3aa0, 0x3affd0, 0xffe23a, 0x7a5cff, 0x3a9bff];
  boss5.dancers = [];
  for (let k = 0; k < spots.length; k++) {
    const m = buildHumanoid({ shirt: colors[k], pants: 0x2a2a3a, hair: 0x303030 });
    m.position.set(spots[k][0], 0, spots[k][1]);
    m.rotation.y = rand(0, Math.PI * 2);
    shadowify(m);
    worldGroup.add(m);
    boss5Tag(m, 'ТАНЦОР', '#2a1f3a', '#ffccff');
    npcs.push({ mesh: m, type: 'dancer5', animT: rand(0, 6) });
    boss5.dancers.push(npcs[npcs.length - 1]);
  }
  const bm = buildHumanoid({ shirt: 0x8a1fd0, pants: 0x1a0a2a, hair: 0x501050 });
  bm.position.set(OKT_POS.x, 0, OKT_POS.z);
  bm.rotation.y = Math.PI;
  shadowify(bm);
  boss5Tag(bm, 'БОСС №5', '#4a0a6a', '#ffccff');
  worldGroup.add(bm);
  npcs.push({ mesh: bm, type: 'boss5', hp: 300, animT: 0 });
  boss5.lights = [];
  for (let k = 0; k < 3; k++) {
    const L = new THREE.PointLight(0xff3aff, 2.2, 20);
    L.position.set(153 + k * 3, 2.6, 181 + k * 2);
    worldGroup.add(L);
    boss5.lights.push(L);
  }
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.7, 20, 20), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 1, roughness: 0.15 }));
  ball.position.set(156, 2.9, 184);
  worldGroup.add(ball);
  boss5.ball = ball;
  playPoof();
  showMsg('🎵 В доме 4 — ДИСКОТЕКА! Подойди к боссу и крикни [E]: «ЛОЖИТЕСЬ ВСЕ!»');
}

function boss5Shout() {
  playScream();
  vmKick = 1;
  for (const d of npcs.filter(n => n.type === 'dancer5')) {
    try {
      d.mesh.rotation.x = -Math.PI / 2;
      d.mesh.position.y = 0.35;
      d.down = true;
    } catch (e) {}
  }
  boss5SetStage(5);
  boss5.scriptT = 0;
  boss5.d = {};
  showMsg('🗣 ТЫ: «ЛОЖИТЕСЬ ВСЕ!»');
}

function boss5ExecEnter() {
  boss5SetStage(6);
  boss5ExecEnter2();
}
function boss5ExecEnter2() {
  boss5SetStage(7);
  boss5.scriptT = 0;
  const bossN = npcs.find(n => n.type === 'boss5');
  const sobrN = npcs.find(n => n.type === 'sobr');
  if (bossN) bossN.mesh.position.set(EXEC_POS.x, 0, EXEC_POS.z - 1.6);
  if (sobrN) sobrN.mesh.position.set(EXEC_POS.x - 1.6, 0, EXEC_POS.z + 1.2);
  player.pos.set(EXEC_POS.x, EYE_HEIGHT, EXEC_POS.z + 1.2);
  player.yaw = 0;
  showMsg('🔒 Босс №5 привязан к стулу…');
}

function updateBoss5(dt) {
  if (!S.started || S.map !== 'world' || S.dead) return;
  const st = boss5Stage();
  const p = portalLoad();
  if (st === 1) {
    if (S.driving === boss5.car) {
      boss5.driveT = (boss5.driveT || 0) + dt;
      if (boss5.driveT > 1.2) { boss5.driveT = 0; boss5Arrive(); }
    }
  } else if (st === 2) {
    if (inOktYard() && !boss5.yardDone) kneelOktGuards();
  } else if (st === 3) {
    if (inHouse5() && !boss5.disco) startDisco();
  } else if (st === 5) {
    boss5.scriptT += dt;
    if (!boss5.d.s1 && boss5.scriptT > 1.2) { boss5.d.s1 = 1; showMsg('😆 Босс №5: «Вы на дискотеку пришли?»'); }
    if (!boss5.d.s2 && boss5.scriptT > 3.8) { boss5.d.s2 = 1; showMsg('👮 Полиция: «Нам не до этого. Кстати, на ВАЗ заказывали казнь.»'); }
    if (!boss5.d.s3 && boss5.scriptT > 6.2) {
      boss5.d.s3 = 1;
      showMsg('🔒 Полиция надевает ручники…');
      const b = npcs.find(n => n.type === 'boss5');
      if (b) { b.captured = true; try { const l = b.mesh.userData.limbs; if (l) { l.armL.rotation.x = 2.6; l.armR.rotation.x = 2.6; } } catch (e) {} }
    }
    if (!boss5.d.s4 && boss5.scriptT > 8.2) { boss5.d.s4 = 1; showMsg('🚔 Босс №5 посажен в машину СОБР. Едем обратно в Купино…'); }
    if (boss5.scriptT > 10.2) {
      for (const L of boss5.lights) { try { worldGroup.remove(L); } catch (e) {} }
      boss5.lights = [];
      player.pos.set(66, EYE_HEIGHT, 150);
      player.yaw = 0;
      const b = npcs.find(n => n.type === 'boss5');
      if (b) b.mesh.position.set(66, 0, 147.5);
      const spots = [[60, 149], [72, 149], [63, 153], [69, 153]];
      boss5.cops.forEach((c, i) => { if (c.mesh.parent) c.mesh.position.set(spots[i][0], 0, spots[i][1]); });
      if (boss5.car) { boss5.car.mesh.position.set(74, 0, 154); boss5.car.mesh.rotation.y = 0; }
      boss5SetStage(6);
      boss5.retT = 0;
      showMsg('🚔 Ты в Купино, у участка полиции.');
    }
  } else if (st === 6) {
    boss5.retT = (boss5.retT || 0) + dt;
    if (!boss5.d.r1 && boss5.retT > 1.5) { boss5.d.r1 = 1; showMsg('😰 Босс №5: «За что? Почему? Я больше не буду!»'); }
    if (!boss5.d.r2 && boss5.retT > 4.2) { boss5.d.r2 = 1; showMsg('🗣 ТЫ: «Это твоё последнее „больше не буду"»'); }
    if (!boss5.d.r3 && boss5.retT > 7.0) { boss5.d.r3 = 1; showMsg('🚔 СОБР: Веди его в здание казни — рядом с участком полиции. [E] у двери.'); }
  } else if (st === 7) {
    boss5.scriptT += dt;
    if (boss5.scriptT > 2.8 && boss5.scriptT < 100) {
      boss5.scriptT = -999;
      playShot('rifle');
      vmKick = 1;
      S.shakeT = 0.4;
      flashScreen();
      const b = npcs.find(n => n.type === 'boss5');
      if (b) killNPC(b);
    }
  }
  // стробоскоп дискотеки
  if (boss5.lights.length) {
    const t = performance.now() / 1000;
    boss5.lights.forEach((L, i) => {
      L.color.setHSL((t * 0.6 + i * 0.33) % 1, 0.9, 0.55);
      L.intensity = 1.6 + Math.sin(t * 9 + i) * 0.9;
    });
    if (boss5.ball) boss5.ball.rotation.y += dt * 2.5;
  }
}

function restoreBoss5() {
  boss5 = { car: null, cops: [], dancers: [], lights: [], yardDone: false, scriptT: 0, retT: 0, d: {}, disco: false };
  const p = portalLoad();
  if (!p.boss5Mission || p.boss5Done) return;
  const st = boss5Stage();
  if (st <= 1) {
    setTimeout(() => { if (boss5Stage() === 0 || boss5Stage() === 1) { if (!boss5.car) spawnBoss5Convoy(); } }, 4000);
  } else if (st <= 5) {
    boss5SetStage(2);
    spawnOktGuards();
    showMsg('🎯 Миссия «Босс 5» продолжается: село Октилаевск, дом 4 (юго-восток Филекарля).');
  } else if (st < 8) {
    boss5SetStage(6);
    const bm = buildHumanoid({ shirt: 0x8a1fd0, pants: 0x1a0a2a, hair: 0x501050 });
    bm.position.set(66, 0, 147.5);
    shadowify(bm);
    boss5Tag(bm, 'БОСС №5 (ПОД КОНВОЕМ)', '#4a0a6a', '#ffccff');
    worldGroup.add(bm);
    npcs.push({ mesh: bm, type: 'boss5', hp: 300, captured: true, animT: 0 });
    showMsg('🚔 Босс №5 под конвоем у участка полиции. Веди его в здание казни [E] у двери.');
  }
}

function buildOktilaevsk() {
  if (worldGroup.getObjectByName('oktilaevsk')) return;
  const g = new THREE.Group();
  g.name = 'oktilaevsk';
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.9 });
  const wall = (x, z, sx, sz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 3, sz), wallMat);
    m.position.set(x, 1.5, z);
    m.castShadow = true;
    g.add(m);
  };
  // дом 4 (стены, дверной проём с юга)
  wall(156, 178, 16.4, 1);
  wall(150, 190, 4.4, 1);
  wall(160, 190, 8.4, 1);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1, 1), wallMat);
  lintel.position.set(154, 2.7, 190);
  g.add(lintel);
  wall(150, 184, 1, 16.4);
  wall(162, 184, 1, 16.4);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(17, 0.4, 17), new THREE.MeshStandardMaterial({ color: 0x7a4a2a, roughness: 0.9 }));
  roof.position.set(156, 3.4, 184);
  g.add(roof);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(15, 0.1, 15), new THREE.MeshStandardMaterial({ color: 0x9a8a6a }));
  floor.position.set(156, 0.05, 184);
  g.add(floor);
  const lamp = new THREE.PointLight(0xffcc66, 1.2, 18);
  lamp.position.set(156, 2.6, 184);
  g.add(lamp);
  // забор двора + ворота с юга
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x6a5a3a, roughness: 0.9 });
  const fence = (x, z, sx, sz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 1.6, sz), fenceMat);
    m.position.set(x, 0.8, z);
    m.castShadow = true;
    g.add(m);
  };
  fence(156, 174, 32.4, 0.5);
  fence(146, 198, 12.4, 0.5);
  fence(164, 198, 16.4, 0.5);
  fence(142, 186, 0.5, 28.4);
  fence(170, 186, 0.5, 28.4);
  // таблички
  const s1 = makeSign('СЕЛО ОКТИЛАЕВСК', '#2a3a2a', '#ccffcc');
  s1.scale.setScalar(0.0032);
  s1.position.set(156, 2.6, 205);
  s1.rotation.y = Math.PI;
  g.add(s1);
  const s2 = makeSign('ДОМ 4', '#3a2a1a', '#ffddaa');
  s2.scale.setScalar(0.0032);
  s2.position.set(154, 3.1, 192.4);
  s2.rotation.y = Math.PI;
  g.add(s2);
  // декоративные хаты
  for (const [hx, hz] of [[130, 178], [130, 190]]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 7), wallMat);
    h.position.set(hx, 1.3, hz);
    h.castShadow = true;
    g.add(h);
    const hr = new THREE.Mesh(new THREE.ConeGeometry(5.4, 2, 4), new THREE.MeshStandardMaterial({ color: 0x6a4a2a }));
    hr.position.set(hx, 3.6, hz);
    hr.rotation.y = Math.PI / 4;
    g.add(hr);
  }
  worldGroup.add(g);
}

function buildExecutionBuilding() {
  if (worldGroup.getObjectByName('execbld')) return;
  const g = new THREE.Group();
  g.name = 'execbld';
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x8a8a92, roughness: 0.9 });
  const wall = (x, z, sx, sz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 3.2, sz), wallMat);
    m.position.set(x, 1.6, z);
    m.castShadow = true;
    g.add(m);
  };
  wall(78, 134, 12.4, 1);
  wall(78, 142, 12.4, 1);
  wall(74, 134, 1, 4.4);
  wall(74, 142, 1, 4.4);
  wall(82, 138, 1, 12.4);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 4.4), wallMat);
  lintel.position.set(74, 2.6, 138);
  g.add(lintel);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(13, 0.4, 13), new THREE.MeshStandardMaterial({ color: 0x3a3a42 }));
  roof.position.set(78, 3.6, 138);
  g.add(roof);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.1, 10), new THREE.MeshStandardMaterial({ color: 0x2a2a30 }));
  floor.position.set(78, 0.05, 138);
  g.add(floor);
  const chair = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.3, 0.9), new THREE.MeshStandardMaterial({ color: 0x555558, metalness: 0.7, roughness: 0.4 }));
  chair.position.set(78, 0.7, 136.6);
  g.add(chair);
  const lamp = new THREE.PointLight(0xff2222, 1.4, 14);
  lamp.position.set(78, 2.8, 136.6);
  g.add(lamp);
  const s1 = makeSign('ЗДАНИЕ КАЗНИ', '#2a0a0a', '#ff9999');
  s1.scale.setScalar(0.0032);
  s1.position.set(71.4, 3.6, 138);
  s1.rotation.y = -Math.PI / 2;
  g.add(s1);
  const s2 = makeSign('ВХОД ПО ГОСЗАКАЗУ', '#2a0a0a', '#ffccaa');
  s2.scale.setScalar(0.0032);
  s2.position.set(71.4, 2.4, 138);
  s2.rotation.y = -Math.PI / 2;
  g.add(s2);
  worldGroup.add(g);
}
// ---------- Regional NPC spawn
// ---------- Final world: Стеклянное / Купино / Филекарл ----------
const LANDMARK_RECTS = [
  [5, 24, 14, 31],
  [5, 33, 12, 38],   // ТЦ Григорий (через дорогу от «Пётра»)    // ТЦ Пётр + фонтан
  [43, 23, 51, 28],   // здание Президента
  [13, 33, 20, 38],   // полицейский участок
  [33, 24, 39, 29],   // больница
  [22, 24, 26, 27],   // магазин
  [28, 48, 35, 53],   // церковь (Филекарл)
  [36, 33, 42, 38],   // школа №1 (Купино)
  [24, 14, 29, 18],   // отель «Третьякова» (ул. Третьякова)
  [30, 14, 34, 18],   // пристройка отеля — «4 этаж» (третий босс)
  [19, 11, 23, 15],   // серверная TVCable + вышка (Стеклянное)
  [16, 24, 20, 28],   // автосалон (Купино)
  [19, 4, 23, 9],     // твой дом (Стеклянное)
];

function makeSign(text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#' + bg.toString(16).padStart(6, '0');
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#101010';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 118);
  ctx.fillStyle = '#' + fg.toString(16).padStart(6, '0');
  ctx.font = '900 58px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(6, 1.5),
    new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.35, side: THREE.DoubleSide })
  );
}

function makeRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2e2e30';
  ctx.fillRect(0, 0, 64, 64);
  for (let k = 0; k < 260; k++) {
    ctx.fillStyle = Math.random() < 0.5 ? '#26262a' : '#38383c';
    ctx.fillRect(rand(0, 64), rand(0, 64), 2, 2);
  }
  ctx.fillStyle = '#c8b860';
  for (let y = 4; y < 64; y += 32) ctx.fillRect(30, y, 4, 18);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(1, 30);
  return t;
}

function buildWinterTrees(tiles, winter) {
  const n = tiles.length;
  if (!n) return;
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1.8, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 1 });
  const coneGeo = new THREE.ConeGeometry(1.15, 2.6, 7);
  const cone2Geo = new THREE.ConeGeometry(0.85, 2.0, 7);
  const greenMat = new THREE.MeshStandardMaterial({ color: 0x2d5a3a, roughness: 1 });
  const topMat = new THREE.MeshStandardMaterial({ color: winter ? 0xdde8ee : 0x356a42, roughness: 1 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
  const c1 = new THREE.InstancedMesh(coneGeo, greenMat, n);
  const c2 = new THREE.InstancedMesh(cone2Geo, topMat, n);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  tiles.forEach(([i, j], k) => {
    const c = tileCenter(i, j);
    const s = rand(0.85, 1.4);
    sc.set(s, s, s);
    p.set(c.x, 0.9 * s, c.z); m.compose(p, q, sc); trunks.setMatrixAt(k, m);
    p.set(c.x, 2.4 * s, c.z); m.compose(p, q, sc); c1.setMatrixAt(k, m);
    p.set(c.x, 3.9 * s, c.z); m.compose(p, q, sc); c2.setMatrixAt(k, m);
  });
  worldGroup.add(trunks, c1, c2);
}

function buildWasteRocks(tiles) {
  const n = tiles.length;
  if (!n) return;
  const rockGeo = new THREE.DodecahedronGeometry(0.9, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6a6458, roughness: 1 });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, n);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  tiles.forEach(([i, j], k) => {
    const c = tileCenter(i, j);
    const s = rand(0.5, 1.6);
    sc.set(s, s * rand(0.6, 1), s);
    q.setFromEuler(new THREE.Euler(rand(0, 3), rand(0, 3), rand(0, 3)));
    p.set(c.x + rand(-1, 1), 0.35 * s, c.z + rand(-1, 1));
    m.compose(p, q, sc);
    rocks.setMatrixAt(k, m);
  });
  worldGroup.add(rocks);
}

function buildRoadsAndWinter() {
  // снежный покров Стеклянного
  const snowGround = new THREE.Mesh(
    new THREE.PlaneGeometry(GW * TILE, 21 * TILE),
    new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.55 })
  );
  snowGround.rotation.x = -Math.PI / 2;
  snowGround.position.set(GW * TILE / 2, 0.02, 10.5 * TILE);
  snowGround.receiveShadow = true;
  worldGroup.add(snowGround);
  // пустошь Филекарла
  const wasteGround = new THREE.Mesh(
    new THREE.PlaneGeometry(GW * TILE, 19 * TILE),
    new THREE.MeshStandardMaterial({ color: 0x57503f, roughness: 1 })
  );
  wasteGround.rotation.x = -Math.PI / 2;
  wasteGround.position.set(GW * TILE / 2, 0.02, 50.5 * TILE);
  wasteGround.receiveShadow = true;
  worldGroup.add(wasteGround);

  // Кубитеево: отдельные покрытия двух климатических зон.
  const frozenGround = new THREE.Mesh(
    new THREE.PlaneGeometry(GW * TILE, 10 * TILE),
    new THREE.MeshStandardMaterial({ color: 0xcbd8df, roughness: 0.9 })
  );
  frozenGround.rotation.x = -Math.PI / 2;
  frozenGround.position.set(GW * TILE / 2, 0.025, 65.5 * TILE);
  frozenGround.receiveShadow = true;
  worldGroup.add(frozenGround);

  const hotGround = new THREE.Mesh(
    new THREE.PlaneGeometry(GW * TILE, 10 * TILE),
    new THREE.MeshStandardMaterial({ color: 0xb58a52, roughness: 1 })
  );
  hotGround.rotation.x = -Math.PI / 2;
  hotGround.position.set(GW * TILE / 2, 0.026, 75.5 * TILE);
  hotGround.receiveShadow = true;
  worldGroup.add(hotGround);
  // асфальт шоссе
  const roadMat = new THREE.MeshStandardMaterial({ map: makeRoadTexture(), roughness: 0.9 });
  for (const jRow of [20, 40]) {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(GW * TILE, 2 * TILE), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = Math.PI / 2;
    road.position.set(GW * TILE / 2, 0.04, (jRow + 1) * TILE);
    road.receiveShadow = true;
    worldGroup.add(road);
  }
  const roadV = new THREE.Mesh(new THREE.PlaneGeometry(2 * TILE, GH * TILE), roadMat);
  roadV.rotation.x = -Math.PI / 2;
  roadV.position.set(31 * TILE, 0.045, GH * TILE / 2);
  roadV.receiveShadow = true;
  worldGroup.add(roadV);

  // Дорожный указатель: въезд в Кубитеево и расстояние по маршруту.
  const signGroup = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x45413a, roughness: 1 });
  // Текст указателя рисуется на canvas, без внешних изображений и шрифтов.
  const signTexture = canvasTexture(512, (ctx, size) => {
    ctx.fillStyle = '#176b3a';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 12;
    ctx.strokeRect(12, 12, size - 24, size - 24);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 58px Arial';
    ctx.fillText('КУБИТЕЕВО', size / 2, size * 0.40);
    ctx.font = 'bold 42px Arial';
    ctx.fillText('100 КМ', size / 2, size * 0.68);
  });
  const signMat = new THREE.MeshStandardMaterial({ map: signTexture, roughness: 0.8 });
  const postGeo = new THREE.CylinderGeometry(0.09, 0.11, 3.2, 8);
  for (const x of [31 * TILE - 2.2, 31 * TILE + 2.2]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(x, 1.6, 61 * TILE + 1.8);
    signGroup.add(post);
  }
  const board = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.25, 0.18), signMat);
  board.position.set(31 * TILE, 2.65, 61 * TILE + 1.8);
  signGroup.add(board);
  worldGroup.add(signGroup);

  // Дом Разработчика — детали
  const r = houseRects.find(rr => rr.hi === 7 && rr.hj === 7);
  if (r) buildDevHouseDetails(r);
  buildTractorAt(13 * TILE, 14 * TILE);
}

function buildDevHouseDetails(r) {
  const W = r.w * TILE, D = r.d * TILE;
  const g = new THREE.Group();
  const deskM = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.8 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.7 });
  // стол разработчика + 2 монитора
  const desk = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 1.1), deskM);
  desk.position.set(0, 0.76, -D / 2 + 1.4);
  for (const lx of [-1.5, 1.5]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.76, 0.9), darkM);
    leg.position.set(lx, 0.38, -D / 2 + 1.4);
    g.add(leg);
  }
  g.add(desk);
  const scrC = document.createElement('canvas');
  scrC.width = 128; scrC.height = 80;
  const sctx = scrC.getContext('2d');
  sctx.fillStyle = '#0a140a';
  sctx.fillRect(0, 0, 128, 80);
  sctx.fillStyle = '#4aff4a';
  sctx.font = '900 10px Courier New';
  for (let ln = 0; ln < 6; ln++) sctx.fillText('// build(' + ln + ');', 6, 14 + ln * 12);
  const scrT = new THREE.CanvasTexture(scrC);
  scrT.colorSpace = THREE.SRGBColorSpace;
  for (const mx of [-0.8, 0.9]) {
    const mon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 0.08), darkM);
    mon.position.set(mx, 1.35, -D / 2 + 1.1);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.58), new THREE.MeshStandardMaterial({ map: scrT, emissive: 0xffffff, emissiveMap: scrT, emissiveIntensity: 0.7, roughness: 0.4 }));
    scr.position.set(0, 0, 0.05);
    mon.add(scr);
    g.add(mon);
  }
  // кот на клавиатуре
  const catM = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 1 });
  const cat = new THREE.Group();
  const catBody = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.3), catM);
  const catHead = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.22), catM);
  catHead.position.set(0.32, 0.1, 0);
  const earG = new THREE.ConeGeometry(0.05, 0.09, 4);
  const e1 = new THREE.Mesh(earG, catM); e1.position.set(0.3, 0.24, -0.06);
  const e2 = new THREE.Mesh(earG, catM); e2.position.set(0.3, 0.24, 0.06);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.5, 5), catM);
  tail.rotation.z = 1.2; tail.position.set(-0.4, 0.12, 0.12);
  cat.add(catBody, catHead, e1, e2, tail);
  cat.position.set(0, 0.92, -D / 2 + 1.5);
  g.add(cat);
  // серверная стойка с LED
  const rack = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.0, 0.6), new THREE.MeshStandardMaterial({ color: 0x22242a, roughness: 0.5, metalness: 0.5 }));
  rack.position.set(W / 2 - 1.6, 1.0, -D / 2 + 1.2);
  g.add(rack);
  for (let k = 0; k < 8; k++) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), new THREE.MeshStandardMaterial({ color: 0x44ff44, emissive: 0x44ff44, emissiveIntensity: 0.9 }));
    led.position.set(W / 2 - 1.6 + rand(-0.25, 0.25), 0.4 + k * 0.2, -D / 2 + 0.91);
    g.add(led);
  }
  // провода к столу и наружу
  const wireM = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.9 });
  const wpts = [new THREE.Vector3(W / 2 - 1.6, 1.9, -D / 2 + 1.2), new THREE.Vector3(1, 0.3, -D / 2 + 1.3), new THREE.Vector3(0, 0.05, -D / 2 + 1.8)];
  const wire = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wpts), 12, 0.03, 5), wireM);
  g.add(wire);
  const w2pts = [new THREE.Vector3(0, 2.9, -D / 2 + 0.2), new THREE.Vector3(0, 3.4, -D / 2 - 1.5), new THREE.Vector3(2.5, 3.6, -D / 2 - 5)];
  const wire2 = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(w2pts), 12, 0.04, 5), wireM);
  g.add(wire2);
  // антенна на крыше
  const antM = new THREE.MeshStandardMaterial({ color: 0x6a6e74, roughness: 0.5, metalness: 0.6 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 3.2, 6), antM);
  pole.position.set(-W / 2 + 2, 4.8, -D / 2 + 2);
  g.add(pole);
  for (const by of [5.6, 6.0, 6.4]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.6 - (by - 5.4) * 0.3, 0.05, 0.05), antM);
    bar.position.set(-W / 2 + 2, by, -D / 2 + 2);
    g.add(bar);
  }
  g.position.set((r.hi + r.w / 2) * TILE, 0, (r.hj + r.d / 2) * TILE);
  worldGroup.add(g);
}

function buildTractorAt(x, z) {
  const rust = new THREE.MeshStandardMaterial({ color: 0x8a4a20, roughness: 1, metalness: 0.2 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 1 });
  const g = new THREE.Group();
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 1.6), rust);
  hood.position.set(0, 0.75, 0.9);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.1, 1.2), rust);
  cab.position.set(0, 1.35, -0.4);
  const roofT = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.4), dark);
  roofT.position.set(0, 1.95, -0.4);
  const wheelGeoB = new THREE.CylinderGeometry(0.75, 0.75, 0.4, 10);
  const wheelGeoF = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 10);
  for (const sx of [-0.75, 0.75]) {
    const wb = new THREE.Mesh(wheelGeoB, dark);
    wb.rotation.z = Math.PI / 2;
    wb.position.set(sx, 0.75, -0.5);
    const wf = new THREE.Mesh(wheelGeoF, dark);
    wf.rotation.z = Math.PI / 2;
    wf.position.set(sx * 0.85, 0.45, 1.0);
    g.add(wb, wf);
  }
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 6), dark);
  pipe.position.set(0.4, 1.6, 0.6);
  g.add(hood, cab, roofT, pipe);
  g.position.set(x, 0, z);
  g.rotation.y = 0.7;
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
}

// ---------- Куры Стеклянного (бессмертные) ----------
const chickens = [];
function buildChicken(scale) {
  const s = scale || 1;
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf0ede4, roughness: 1 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.6), white);
  body.position.y = 0.45;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.24), white);
  head.position.set(0, 0.78, 0.24);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 5), new THREE.MeshStandardMaterial({ color: 0xe0982a, roughness: 1 }));
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 0.78, 0.42);
  const comb = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.16), new THREE.MeshStandardMaterial({ color: 0xc03028, roughness: 1 }));
  comb.position.set(0, 0.94, 0.24);
  const legM = new THREE.MeshStandardMaterial({ color: 0xd8a03a, roughness: 1 });
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.05), legM);
  legL.position.set(-0.1, 0.13, 0);
  const legR = legL.clone(); legR.position.x = 0.1;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.14), white);
  tail.position.set(0, 0.58, -0.34);
  tail.rotation.x = -0.5;
  g.add(body, head, beak, comb, legL, legR, tail);
  g.scale.setScalar(s);
  g.userData.legs = [legL, legR];
  g.userData.head = head;
  return g;
}
function spawnChickens() {
  clearChickens();
  for (let k = 0; k < 9; k++) {
    const i = 18 + randInt(12), j = 4 + randInt(12);
    if (isWall(i, j)) continue;
    const c = tileCenter(i, j);
    const m = buildChicken(rand(0.85, 1.2));
    m.position.set(c.x, 0, c.z);
    m.rotation.y = rand(0, Math.PI * 2);
    m.traverse(o => { if (o.isMesh) o.castShadow = true; });
    scene.add(m);
    chickens.push({ mesh: m, dir: rand(0, Math.PI * 2), t: rand(1, 3), peck: 0 });
  }
}
function clearChickens() {
  for (const c of chickens) scene.remove(c.mesh);
  chickens.length = 0;
}
function updateChickens(dt) {
  for (const c of chickens) {
    c.t -= dt;
    const dx = player.pos.x - c.mesh.position.x, dz = player.pos.z - c.mesh.position.z;
    const pd = Math.hypot(dx, dz);
    let speed = 1.1;
    if (pd < 4.5) {
      c.dir = Math.atan2(c.mesh.position.x - player.pos.x, c.mesh.position.z - player.pos.z);
      speed = 3.4;
      if (Math.random() < dt * 3) playCluck(true);
    } else if (c.t <= 0) {
      c.dir = rand(0, Math.PI * 2);
      c.t = rand(1.5, 4);
    }
    const step = speed * dt;
    const nx = c.mesh.position.x + Math.sin(c.dir) * step;
    const nz = c.mesh.position.z + Math.cos(c.dir) * step;
    if (!collides(nx, nz)) {
      c.mesh.position.x = nx;
      c.mesh.position.z = nz;
      c.mesh.rotation.y = c.dir;
    } else c.t = 0;
    c.peck += dt * (pd < 4.5 ? 16 : 6);
    const legs = c.mesh.userData.legs;
    if (legs) {
      const sw = Math.sin(c.peck) * (pd < 4.5 ? 0.7 : 0.25);
      legs[0].rotation.x = sw;
      legs[1].rotation.x = -sw;
    }
  }
}

// ============================================================
//  ХЛЕБНЫЙ МОНСТР 🍞 (v1.7.0-BREAD)
// ============================================================
function buildBreadMonster() {
  const g = new THREE.Group();
  const crustM = new THREE.MeshStandardMaterial({ color: 0xc9873c, roughness: 0.9 });
  const crumbM = new THREE.MeshStandardMaterial({ color: 0xe8c48a, roughness: 1 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), crustM);
  body.scale.set(1.55, 1.15, 1.05);
  body.position.y = 1.25;
  const flour = new THREE.Mesh(new THREE.SphereGeometry(0.98, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), crumbM);
  flour.scale.set(1.55, 1.15, 1.05);
  flour.position.y = 1.3;
  const eyeM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
  const pupM = new THREE.MeshStandardMaterial({ color: 0x181410, roughness: 0.35 });
  const cheekM = new THREE.MeshStandardMaterial({ color: 0xe89aa4, roughness: 1 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x3a2410, roughness: 1 });
  for (const ex of [-0.45, 0.45]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), eyeM);
    eye.position.set(ex, 1.78, 0.95);
    const pup = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), pupM);
    pup.position.set(ex, 1.78, 1.09);
    g.add(eye, pup);
  }
  for (const chx of [-0.82, 0.82]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), cheekM);
    cheek.scale.set(1, 0.8, 0.5);
    cheek.position.set(chx, 1.42, 0.92);
    g.add(cheek);
  }
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.07, 8, 20, Math.PI), darkM);
  smile.rotation.z = Math.PI;
  smile.position.set(0, 1.55, 1.0);
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.55, 0.3), crumbM);
  legL.position.set(-0.5, 0.27, 0);
  const legR = legL.clone();
  legR.position.x = 0.5;
  g.add(body, flour, smile, legL, legR);
  g.userData.legs = [legL, legR];
  return g;
}

function spawnBreadMonster() {
  if (npcs.some(n => n.type === 'bread')) { showMsg('🍞 Он уже где-то здесь...'); return; }
  let c = null;
  if (S.map === 'world') {
    for (let tries = 0; tries < 60 && !c; tries++) {
      const i = 13 + randInt(7), j = 22 + randInt(8);
      if (isWall(i, j)) continue;
      const t = tileCenter(i, j);
      if (Math.hypot(t.x - player.pos.x, t.z - player.pos.z) < 10) continue;
      c = t;
    }
  }
  if (!c) c = randomSpawnPoint(8);
  if (!c) return;
  const mesh = buildBreadMonster();
  mesh.position.set(c.x, 0, c.z);
  mesh.rotation.y = rand(0, Math.PI * 2);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'bread', state: 'wander', dir: mesh.rotation.y, t: rand(1, 3), animT: 0, downT: 0, tripT: 0, rage: 0, booCd: 0, pieces: null, phrase: '' });
  showMsg('🍞 ХЛЕБНЫЙ МОНСТР ВЫШЕЛ НА ПРОГУЛКУ ПО КУПИНО!');
}

function breadBreak(n, phrase) {
  if (n.downT > 0) return;
  n.downT = 5;
  n.phrase = phrase || 'Я дебил, но я сильный';
  n.mesh.visible = false;
  playPoof();
  S.shakeT = Math.max(S.shakeT || 0, 0.15);
  const crustM = new THREE.MeshStandardMaterial({ color: 0xc9873c, roughness: 1 });
  const crumbM = new THREE.MeshStandardMaterial({ color: 0xe8c48a, roughness: 1 });
  n.pieces = [];
  for (let k = 0; k < 7; k++) {
    const s = rand(0.25, 0.55);
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), k % 2 ? crustM : crumbM);
    m.position.copy(n.mesh.position);
    m.position.y = 1 + rand(0, 0.8);
    m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    m.castShadow = true;
    scene.add(m);
    n.pieces.push({ mesh: m, vel: new THREE.Vector3(rand(-4, 4), rand(3, 7), rand(-4, 4)) });
  }
}

function breadReassemble(n) {
  for (const p of n.pieces || []) {
    scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    p.mesh.material.dispose();
  }
  n.pieces = null;
  n.mesh.visible = true;
  n.mesh.rotation.x = 0;
  n.mesh.rotation.z = 0;
  n.mesh.position.y = 0;
  n.t = rand(1, 2);
  playPop();
  showMsg('🍞 ...монстр собрался обратно: «' + n.phrase + '»');
}

function breadBake(n) {
  removeNPC(n);
  foodBag.hrumki = (foodBag.hrumki || 0) + 3;
  saveFoodBag();
  playPoof();
  renderShop();
  showMsg('🔥🍞 ХЛЕБНЫЙ МОНСТР ЗАПЁКСЯ! Хрумки (×3) в рюкзаке — съешь или продай на Купи-Продай!');
  tsmAlert('info', 'КУПИ-ПРОДАЙ · КУПИНО', '🍞 Новый товар', 'Хлебный Монстр запёкся у огня. 3 пачки Хрумки уже в рюкзаке. Продавай на kupiprodai.tsg!', false);
}

function breadRage() {
  let n = npcs.find(nn => nn.type === 'bread');
  if (!n) { spawnBreadMonster(); n = npcs.find(nn => nn.type === 'bread'); }
  if (!n) return;
  if (n.downT > 0) return;
  n.rage = 12;
  n.tripT = 0;
  playBoo();
  playThunder();
  S.shakeT = Math.max(S.shakeT || 0, 0.4);
  showMsg('🍞 HAAAAAAAAAAOJCOP!!! Монстр услышал... ОН ПОШЁЛ');
  tsmAlert('crit', '🍞 ХЛЕБНЫЙ МОНСТР', '⚠️ КОД ПРИНЯТ', 'HAAAAAAAAAAOJCOP. Монстр потерял контроль. Держитесь подальше от стен и хлеба.', true);
}

function playBoo() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(130, t);
  o.frequency.exponentialRampToValueAtTime(55, t + 0.28);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.3, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.34);
}

function updateBreadMonster(n, dt) {
  n.booCd = Math.max(0, n.booCd - dt);
  if (n.downT > 0) {
    n.downT -= dt;
    for (const p of n.pieces || []) {
      p.vel.y -= 12 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += dt * 6;
      p.mesh.rotation.z += dt * 4;
      if (p.mesh.position.y < 0.2) {
        p.mesh.position.y = 0.2;
        p.vel.y *= -0.35;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
      }
    }
    if (n.downT <= 0) breadReassemble(n);
    return;
  }
  if (n.tripT > 0) {
    n.tripT -= dt;
    if (n.tripT <= 0) { n.mesh.rotation.z = 0; n.mesh.position.y = 0; }
    return;
  }
  if (flamePts.length) {
    for (const f of flamePts) {
      if (Math.hypot(f.x - n.mesh.position.x, f.z - n.mesh.position.z) < 2.6) { breadBake(n); return; }
    }
  }
  const pdx = player.pos.x - n.mesh.position.x, pdz = player.pos.z - n.mesh.position.z;
  const pd = Math.hypot(pdx, pdz);
  let speed = 3.2;
  if (n.rage > 0) {
    n.rage -= dt;
    n.dir += dt * 9;
    speed = 8.5;
    if (n.rage <= 0) { n.t = 1; showMsg('🍞 Монстр выдохся. Пока что.'); }
  } else if (pd < 9 && Math.random() < dt * 0.8) {
    n.dir = Math.atan2(pdx, pdz);
  } else {
    n.t -= dt;
    if (n.t <= 0) {
      n.dir = rand(0, Math.PI * 2);
      n.t = rand(1.5, 3);
      if (Math.random() < 0.3) {
        n.tripT = rand(0.9, 1.4);
        n.mesh.rotation.z = Math.PI / 2 * 0.85;
        n.mesh.position.y = 0.55;
        if (Math.random() < 0.4) showMsg('🍞 Хлеб споткнулся. Сам.');
        return;
      }
    }
  }
  const step = speed * dt;
  const nx = n.mesh.position.x + Math.sin(n.dir) * step;
  const nz = n.mesh.position.z + Math.cos(n.dir) * step;
  if (!collides(nx, nz)) {
    n.mesh.position.x = nx;
    n.mesh.position.z = nz;
  } else {
    if (n.rage > 0) { breadBreak(n, 'А? Что это было?'); return; }
    n.dir += rand(1.2, 2.4) * (Math.random() < 0.5 ? 1 : -1);
  }
  n.animT += dt * (5 + speed);
  n.mesh.position.y = Math.abs(Math.sin(n.animT * 1.4)) * 0.18;
  n.mesh.rotation.z = Math.sin(n.animT * 0.8) * 0.1;
  n.mesh.rotation.y = n.dir;
  const legs = n.mesh.userData.legs;
  if (legs) {
    legs[0].rotation.x = Math.sin(n.animT) * 0.7;
    legs[1].rotation.x = -Math.sin(n.animT) * 0.7;
  }
  if (pd < 1.9 && n.booCd <= 0 && !S.dead) {
    n.booCd = 1.6;
    playBoo();
    S.shakeT = Math.max(S.shakeT || 0, 0.25);
    if (!S.driving) {
      const px = player.pos.x + (pdx / (pd || 1)) * 2.2;
      const pz = player.pos.z + (pdz / (pd || 1)) * 2.2;
      if (!collides(px, pz)) { player.pos.x = px; player.pos.z = pz; }
    }
    if (Math.random() < 0.5) showMsg('🍞 «БУ!» (это было бодание)');
  }
}

// ============================================================
//  💀 АБСОЛЮТНЫЙ КЛАВИАТУРНЫЙ АПОКАЛИПСИС (v1.8.0)
// ============================================================
const kbRain = [];
const KB_LETTERS = 'ЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮQWERTYUIOPASDFGHJKLZXCVBNM';

function clearKbRain() {
  for (const k of kbRain) {
    scene.remove(k.mesh);
    k.mesh.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(mt => { if (mt.map) mt.map.dispose(); mt.dispose(); });
    });
  }
  kbRain.length = 0;
}

function kbTexture(ch) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1c1c22';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#3a3a44';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 56, 56);
  ctx.fillStyle = '#e8e8f0';
  ctx.font = '900 38px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch, 32, 36);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildKeycap(ch) {
  const tex = kbTexture(ch);
  const sideM = new THREE.MeshStandardMaterial({ color: 0x2a2a32, roughness: 0.6 });
  const topM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.24, 0.55), [sideM, sideM, topM, sideM, sideM, sideM]);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 6), sideM);
  stem.position.y = -0.2;
  const g = new THREE.Group();
  g.add(cap, stem);
  return g;
}

function playClack() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(rand(700, 1400), t);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.06);
}

function playApocalypseClacks() {
  if (!AC) return;
  const t0 = AC.currentTime;
  for (let k = 0; k < 24; k++) {
    const t = t0 + rand(0, 2.2);
    const o = AC.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(rand(600, 1600), t);
    const g = AC.createGain();
    g.gain.setValueAtTime(0.1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.06);
  }
}

let termPoopCount = 0;
try { termPoopCount = parseInt(localStorage.getItem('tsg-term-pooped')) || 0; } catch (e) {}
function saveTermPoop() { try { localStorage.setItem('tsg-term-pooped', String(termPoopCount)); } catch (e) {} }

function keyboardApocalypse() {
  if (!scene) return;
  termPoopCount++;
  saveTermPoop();
  const extra = Math.min(144, (termPoopCount - 1) * 14);
  playThunder();
  playApocalypseClacks();
  S.shakeT = Math.max(S.shakeT || 0, 0.6 + Math.min(0.6, termPoopCount * 0.1));
  flashScreen();
  showMsg('💀💀💀 ПРИВЕТ В АБСОЛЮТНЫЙ КЛАВИАТУРНЫЙ АПОКАЛИПСИС 💀💀💀 (насрано в терминал: ' + termPoopCount + ' раз)');
  tsmAlert('crit', 'КЛАВИАТУРА 120-ГЕНЕРАТОРА', '💀 АПОКАЛИПСИС ×' + termPoopCount, 'ПРИВЕТ В АБСОЛЮТНЫЙ КЛАВИАТУРНЫЙ АПОКАЛИПСИС 💀💀💀. В терминал насрано уже ' + termPoopCount + ' раз. Клавиатура выходит из-под контроля всё сильнее.', true);
  panicPos.copy(player.pos);
  panicT = 6;
  for (let k = 0; k < 56 + extra; k++) {
    const ch = KB_LETTERS[randInt(KB_LETTERS.length)];
    const m = buildKeycap(ch);
    const ang = rand(0, Math.PI * 2), r = rand(0, 11);
    m.position.set(player.pos.x + Math.cos(ang) * r, rand(9, 22), player.pos.z + Math.sin(ang) * r);
    m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    scene.add(m);
    kbRain.push({ mesh: m, vel: new THREE.Vector3(rand(-1.5, 1.5), rand(-2, 0), rand(-1.5, 1.5)), spin: rand(1, 5), life: rand(14, 22) });
  }
}

function updateKbRain(dt) {
  for (const k of [...kbRain]) {
    k.life -= dt;
    k.vel.y -= 9 * dt;
    k.mesh.position.addScaledVector(k.vel, dt);
    k.mesh.rotation.x += k.spin * dt;
    k.mesh.rotation.z += k.spin * 0.7 * dt;
    if (k.mesh.position.y < 0.14) {
      k.mesh.position.y = 0.14;
      if (Math.abs(k.vel.y) > 1.2 && Math.random() < 0.5) playClack();
      k.vel.y *= -0.3;
      k.vel.x *= 0.7;
      k.vel.z *= 0.7;
      k.spin *= 0.6;
    }
    if (k.life <= 0) {
      scene.remove(k.mesh);
      k.mesh.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(mt => { if (mt.map) mt.map.dispose(); mt.dispose(); });
      });
      kbRain.splice(kbRain.indexOf(k), 1);
    }
  }
}

function isKeyboardGibberish(s) {
  const w = s.trim();
  if (w.length < 9 || /\s/.test(w)) return false;
  if (/[0-9_<>./-]/.test(w)) return false;
  const vowels = (w.match(/[аеёиоуыэюяaeiouy]/gi) || []).length;
  const ratio = vowels / w.length;
  if (ratio < 0.15) return true;
  if (/(.)\1{2,}/.test(w)) return true;
  if (ratio < 0.5 && /[бвгджзклмнпрстфхцчшщbcdfghjklmnpqrstvwxz]{3,}/i.test(w)) return true;
  return false;
}

// ---------- TSGA: авиация и страна Припольша ----------
const TSGA_SPOTS = {
  kupino:    { x: 55 * TILE,    z: 33 * TILE, rotY: Math.PI, name: 'КУПИНО' },
  pripolsha: { x: 54.5 * TILE,  z: 51 * TILE, rotY: 0,       name: 'ПРИПОЛЬША' },
};
let tsgaPlanes = [];
let flightEngine = null;

function buildTSGAPlane() {
  const g = new THREE.Group();
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.35, metalness: 0.25 });
  const blueM = new THREE.MeshStandardMaterial({ color: 0x1a3a8a, roughness: 0.4, metalness: 0.3 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.8 });
  // фюзеляж: нос смотрит в -Z
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.15, 11, 12), whiteM);
  fus.rotation.x = Math.PI / 2;
  g.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10), whiteM);
  nose.position.z = -5.5; nose.scale.set(1, 1, 1.6);
  g.add(nose);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.7, 2.2), darkM);
  cab.position.set(0, 0.85, -4.2);
  g.add(cab);
  for (const s of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 8), darkM);
    win.position.set(s * 1.02, 0.35, 0.4);
    g.add(win);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(15, 0.22, 2.6), whiteM);
  wing.position.set(0, -0.25, 0.6);
  g.add(wing);
  const tailW = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.18, 1.6), whiteM);
  tailW.position.set(0, 0.4, 5.2);
  g.add(tailW);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.8, 2.0), blueM);
  fin.position.set(0, 1.7, 5.3);
  g.add(fin);
  for (const s of [-1, 1]) {
    const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.5, 2.0, 10), darkM);
    eng.rotation.x = Math.PI / 2;
    eng.position.set(s * 4.4, -0.65, -0.4);
    g.add(eng);
  }
  for (const s of [-1, 1]) {
    const lv = makeSign('TSGA', 0x1a3a8a, 0xffffff);
    lv.scale.set(0.28, 0.28, 1);
    lv.position.set(s * 1.06, 0.05, 0.4);
    lv.rotation.y = s === 1 ? Math.PI / 2 : -Math.PI / 2;
    g.add(lv);
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

function spawnTSGAPlane(spotKey) {
  const spot = TSGA_SPOTS[spotKey];
  const mesh = buildTSGAPlane();
  mesh.position.set(spot.x, 1.25, spot.z);
  mesh.rotation.y = spot.rotY;
  worldGroup.add(mesh);
  tsgaPlanes.push({ mesh, spot: spotKey });
}

function mountSign(text, bg, fg, x, z, rotY, h) {
  const g = new THREE.Group();
  const postM = new THREE.MeshStandardMaterial({ color: 0x4a4a50, roughness: 0.9 });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, h, 6), postM);
    post.position.set(s * 2.4, h / 2, 0);
    g.add(post);
  }
  const sg = makeSign(text, bg, fg);
  sg.position.set(0, h - 0.2, 0);
  g.add(sg);
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  worldGroup.add(g);
}

function buildTSGA() {
  tsgaPlanes = [];
  stopFlightEngine(flightEngine);
  flightEngine = null;
  S.flying = null;
  // ===== АЭРОПОРТ TSGA · КУПИНО =====
  const rw1 = new THREE.Mesh(new THREE.PlaneGeometry(3 * TILE, 14 * TILE), new THREE.MeshStandardMaterial({ color: 0x2c2c30, roughness: 1 }));
  rw1.rotation.x = -Math.PI / 2;
  rw1.position.set(55 * TILE, 0.03, 31.5 * TILE);
  worldGroup.add(rw1);
  const dashM = new THREE.MeshStandardMaterial({ color: 0xd8d8c8, roughness: 0.9 });
  for (let k = 0; k < 10; k++) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 2.2), dashM);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(55 * TILE, 0.04, (25.5 + k * 1.3) * TILE);
    worldGroup.add(dash);
  }
  // терминал (стены уже в гриде: i 51..54, j 22..24)
  const term = new THREE.Group();
  const bM = new THREE.MeshStandardMaterial({ color: 0xd8dce4, roughness: 0.8 });
  const tbody = new THREE.Mesh(new THREE.BoxGeometry(4 * TILE, 5, 3 * TILE), bM);
  tbody.position.y = 2.5;
  const glassM = new THREE.MeshStandardMaterial({ color: 0x8ac4e8, emissive: 0x3a6a8a, emissiveIntensity: 0.3, roughness: 0.2, metalness: 0.6 });
  const tglass = new THREE.Mesh(new THREE.BoxGeometry(4 * TILE + 0.1, 1.9, 3 * TILE - 1.6), glassM);
  tglass.position.y = 2.2;
  const troof = new THREE.Mesh(new THREE.BoxGeometry(4 * TILE + 0.6, 0.4, 3 * TILE + 0.6), new THREE.MeshStandardMaterial({ color: 0x2a2e38, roughness: 1 }));
  troof.position.y = 5.2;
  const tsign = makeSign('АЭРОПОРТ TSGA', 0x1a3a8a, 0xffffff);
  tsign.position.set(0, 6.2, 0);
  term.add(tbody, tglass, troof, tsign);
  term.position.set(53 * TILE, 0, 23.5 * TILE);
  worldGroup.add(term);
  // диспетчерская вышка (грид: 57,23)
  const twr = new THREE.Group();
  const tbase = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.7, 9, 10), bM);
  tbase.position.y = 4.5;
  const ttop = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.2, 1.6, 10), glassM);
  ttop.position.y = 9.8;
  const tcap = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 0.3, 10), new THREE.MeshStandardMaterial({ color: 0x2a2e38, roughness: 1 }));
  tcap.position.y = 10.7;
  twr.add(tbase, ttop, tcap);
  twr.position.set(57.5 * TILE, 0, 23.5 * TILE);
  worldGroup.add(twr);
  spawnTSGAPlane('kupino');
  // ===== ПРИПОЛЬША =====
  const meadow = new THREE.Mesh(new THREE.CircleGeometry(27, 24), new THREE.MeshStandardMaterial({ color: 0x4a7a3a, roughness: 1 }));
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.set(54.5 * TILE, 0.02, 51 * TILE);
  worldGroup.add(meadow);
  const rw2 = new THREE.Mesh(new THREE.PlaneGeometry(3 * TILE, 12 * TILE), new THREE.MeshStandardMaterial({ color: 0x2c2c30, roughness: 1 }));
  rw2.rotation.x = -Math.PI / 2;
  rw2.position.set(54.5 * TILE, 0.03, 53.5 * TILE);
  worldGroup.add(rw2);
  // флагшток с флагом Припольши
  const fp = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 12, 6), new THREE.MeshStandardMaterial({ color: 0xc8c8cc, roughness: 0.6, metalness: 0.5 }));
  fp.position.set(50.5 * TILE, 6, 50 * TILE);
  worldGroup.add(fp);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.1), new THREE.MeshStandardMaterial({ color: 0xb02030, emissive: 0x5a1018, emissiveIntensity: 0.25, side: THREE.DoubleSide, roughness: 0.8 }));
  flag.position.set(50.5 * TILE + 1.8, 10.8, 50 * TILE);
  worldGroup.add(flag);
  spawnTSGAPlane('pripolsha');
}

function nearestPlane() {
  if (S.flying) return null;
  let best = null, bestD = 5;
  for (const p of tsgaPlanes) {
    const d = Math.hypot(p.mesh.position.x - player.pos.x, p.mesh.position.z - player.pos.z);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

function startFlightEngine() {
  if (!AC) return null;
  const o1 = AC.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 52;
  const o2 = AC.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 79;
  const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
  const g = AC.createGain(); g.gain.value = 0;
  o1.connect(f); o2.connect(f); f.connect(g); g.connect(master || AC.destination);
  o1.start(); o2.start();
  g.gain.setTargetAtTime(0.12, AC.currentTime, 0.6);
  return { o1, o2, g };
}

function stopFlightEngine(e) {
  if (!e || !AC) return;
  e.g.gain.setTargetAtTime(0, AC.currentTime, 0.35);
  setTimeout(() => { try { e.o1.stop(); e.o2.stop(); } catch (_) {} }, 1500);
}

function enterPlane(p) {
  if (S.flying || S.driving) return;
  const from = TSGA_SPOTS[p.spot];
  const toKey = p.spot === 'kupino' ? 'pripolsha' : 'kupino';
  const to = TSGA_SPOTS[toKey];
  S.flying = { plane: p, t: 0, from, to, toKey, dir: null };
  flightEngine = startFlightEngine();
  playClick();
  showMsg('✈️ TSGA ' + from.name + ' → ' + to.name + ': взлёт через 3… 2… 1…');
}

const _fsm = (t) => t * t * (3 - 2 * t);

function updateFlight(dt) {
  const F = S.flying;
  if (!F) return;
  F.t += dt;
  const t = F.t;
  const dx = F.to.x - F.from.x, dz = F.to.z - F.from.z;
  const len = Math.hypot(dx, dz);
  const dxn = dx / len, dzn = dz / len;
  if (!F.dir) {
    F.dir = { x: dxn, z: dzn };
    F.yaw = Math.atan2(-dxn, -dzn);
    F.p0 = { x: F.from.x, z: F.from.z };
    F.p1 = { x: F.from.x + dxn * 14, z: F.from.z + dzn * 14 };
    F.p2 = { x: F.to.x - dxn * 14, z: F.to.z - dzn * 14 };
  }
  let x, z, y, roll = 0;
  if (t < 1.6) {              // разбег по ВПП
    const k = t / 1.6;
    x = F.p0.x + (F.p1.x - F.p0.x) * k;
    z = F.p0.z + (F.p1.z - F.p0.z) * k;
    y = EYE_HEIGHT + 1.25;
  } else if (t < 3.0) {       // набор высоты
    const k = (t - 1.6) / 1.4;
    x = F.p1.x + F.dir.x * (t - 1.6) * 9;
    z = F.p1.z + F.dir.z * (t - 1.6) * 9;
    y = EYE_HEIGHT + 1.25 + _fsm(k) * 24;
  } else if (t < 5.6) {       // крейсер
    const k = (t - 3.0) / 2.6;
    const ax = F.p1.x + F.dir.x * 12.6, az = F.p1.z + F.dir.z * 12.6;
    x = ax + (F.p2.x - ax) * k;
    z = az + (F.p2.z - az) * k;
    y = EYE_HEIGHT + 25.25;
    roll = Math.sin(t * 1.4) * 0.05;
  } else if (t < 7.2) {       // посадка
    const k = (t - 5.6) / 1.6;
    x = F.p2.x + (F.to.x - F.p2.x) * _fsm(k);
    z = F.p2.z + (F.to.z - F.p2.z) * _fsm(k);
    y = EYE_HEIGHT + 1.25 + (1 - _fsm(k)) * 24;
  } else {                    // прибытие
    const spot = F.to;
    F.plane.spot = F.toKey;
    F.plane.mesh.position.set(spot.x, 1.25, spot.z);
    F.plane.mesh.rotation.y = spot.rotY;
    player.pos.set(spot.x + 3.4, EYE_HEIGHT, spot.z);
    player.yaw = F.yaw + Math.PI / 2; // лицом к трапу самолёта
    player.pitch = 0;
    player.onGround = true; player.vy = 0;
    camera.position.set(player.pos.x, player.pos.y, player.pos.z);
    camera.rotation.set(0, player.yaw, 0);
    S.flying = null;
    stopFlightEngine(flightEngine);
    flightEngine = null;
    flashScreen();
    showMsg('🛬 Прибытие: ' + spot.name + '. Спасибо за выбор TSGA!');
    return;
  }
  player.pos.set(x, y, z);
  player.yaw = F.yaw;
  player.pitch = t > 3 && t < 5.6 ? -0.14 : -0.05;
  player.onGround = false; player.vy = 0;
  F.plane.mesh.position.set(x, y - 1.25, z);
  F.plane.mesh.rotation.y = F.yaw;
  if (flightEngine) {
    const climb = t < 1.6 ? 0 : (t < 3 ? (t - 1.6) / 1.4 : (t < 5.6 ? 1 : Math.max(0, 1 - (t - 5.6) / 1.6)));
    flightEngine.o1.frequency.value = 52 + climb * 46;
    flightEngine.o2.frequency.value = 79 + climb * 58;
  }
  camera.position.set(x, y, z);
  camera.rotation.set(player.pitch, player.yaw, roll);
}

// ---------- Снег в Стеклянном ----------
let snowPts = null;
function removeSnow() {
  if (!snowPts) return;
  scene.remove(snowPts);
  snowPts.geometry.dispose();
  snowPts.material.dispose();
  snowPts = null;
}
function initSnow() {
  removeSnow();
  const n = { high: 1000, med: 600, low: 300, calc: 140 }[SET.gfx] || 600;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = rand(-45, 45);
    pos[i * 3 + 1] = rand(0, 26);
    pos[i * 3 + 2] = rand(-45, 45);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  snowPts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.22, transparent: true, opacity: 0.9 }));
  snowPts.frustumCulled = false;
  snowPts.visible = false;
  scene.add(snowPts);
}
function updateSnow(dt) {
  if (!snowPts) return;
  const north = S.map === 'world' && player.pos.z < 21 * TILE + 34;
  snowPts.visible = north;
  if (!north) return;
  snowPts.position.set(camera.position.x, 0, camera.position.z);
  const arr = snowPts.geometry.attributes.position.array;
  const now = performance.now() * 0.0006;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i + 1] -= dt * (1.6 + (i % 7) * 0.14);
    arr[i] += Math.sin(now + i) * dt * 0.5;
    if (arr[i + 1] < 0) {
      arr[i + 1] = 26;
      arr[i] = rand(-45, 45);
      arr[i + 2] = rand(-45, 45);
    }
  }
  snowPts.geometry.attributes.position.needsUpdate = true;
}

// ---------- Купино: достопримечательности ----------
function spawnCopAt(x, z) {
  const mesh = buildHumanoid({ shirt: 0x1c2c5a, pants: 0x14203c, cap: 0x101830 });
  mesh.position.set(x, 0, z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'cop', dir: 0, t: 0, animT: 0, downT: 0, guard: true, homeX: x, homeZ: z });
}
// ---------- ШКОЛА №1 (Купино) ----------
const SCHOOL_RECT = [36, 33, 42, 38]; // тайлы i0,j0,i1,j1 (та же система, что LANDMARK_RECTS)
const SCHOOL_POS = new THREE.Vector3((39 + 0.5) * TILE, 0, (35.5 + 0.5) * TILE);

function buildSchool() {
  const g = new THREE.Group();
  const cx = SCHOOL_POS.x, cz = SCHOOL_POS.z;
  const wallM = new THREE.MeshStandardMaterial({ color: 0xc9b48a, roughness: 0.7 });
  const roofM = new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: 0.8 });
  // корпус: 3 этажа, 24 м x 14 м
  const body = new THREE.Mesh(new THREE.BoxGeometry(24, 11, 14), wallM);
  body.position.set(cx, 5.5, cz);
  g.add(body);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(25, 0.6, 15), roofM);
  roof.position.set(cx, 11.3, cz);
  g.add(roof);
  // окна (3 ряда, светятся ночью от applyAtmosphere не зависят — просто тёплый свет)
  const winM = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x8fc8f0, emissiveIntensity: 0.45, roughness: 0.15, metalness: 0.5 });
  for (let fl = 0; fl < 3; fl++) {
    for (let wi = 0; wi < 7; wi++) {
      const wx = cx - 9.6 + wi * 3.2;
      const w1 = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.8, 0.2), winM);
      w1.position.set(wx, 2.4 + fl * 3.3, cz + 7.05);
      const w2 = w1.clone(); w2.position.z = cz - 7.05;
      g.add(w1, w2);
    }
  }
  // вход: крыльцо + дверь
  const porch = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 3), new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.6 }));
  porch.position.set(cx, 0.2, cz + 8.5);
  const doorM = new THREE.MeshStandardMaterial({ color: 0x27405e, roughness: 0.4, metalness: 0.3 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(3, 2.6, 0.3), doorM);
  door.position.set(cx, 1.5, cz + 7.05);
  g.add(porch, door);
  // табличка «ШКОЛА №1» на фасаде
  const sgn = makeSign('ШКОЛА №1', 0x1a3a6a, 0xffe8a0);
  sgn.scale.set(0.045, 0.045, 1);
  sgn.position.set(cx, 9.8, cz + 7.25);
  g.add(sgn);
  // флагшток во дворе
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 8, 8), new THREE.MeshStandardMaterial({ color: 0xbbbbbb, metalness: 0.7, roughness: 0.3 }));
  pole.position.set(cx - 14, 4, cz + 10);
  const flag = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.3, 0.05), new THREE.MeshStandardMaterial({ color: 0xd83a3a, roughness: 0.7 }));
  flag.position.set(cx - 12.8, 7.2, cz + 10);
  g.add(pole, flag);
  // забор школьного двора (вход с юга)
  const fenceM = new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.8, metalness: 0.3 });
  const i0 = SCHOOL_RECT[0] - 1, j0 = SCHOOL_RECT[1] - 1, i1 = SCHOOL_RECT[2] + 1, j1 = SCHOOL_RECT[3] + 1;
  const seg = (x, z, w, d) => {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), fenceM);
    f.position.set(x, 0.7, z);
    g.add(f);
  };
  seg(cx - 12, (j0 + 0.5) * TILE, 26, 0.25); // север
  seg(cx - 12, (j1 + 0.5) * TILE, 26, 0.25); // юг (западнее входа)
  seg((i0 + 0.5) * TILE, cz, 0.25, 16);      // запад
  seg((i1 + 0.5) * TILE, cz, 0.25, 16);      // восток
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g);
}

// ---------- Уроки (реальное время) ----------
const LESSONS = [
  { s: 8 * 60 + 30,  e: 9 * 60 + 15,  subj: 'Математика' },
  { s: 9 * 60 + 25,  e: 10 * 60 + 10, subj: 'Русский язык' },
  { s: 10 * 60 + 25, e: 11 * 60 + 10, subj: 'Физкультура' },
  { s: 11 * 60 + 20, e: 12 * 60 + 5,  subj: 'Физика' },
  { s: 12 * 60 + 35, e: 13 * 60 + 20, subj: 'Информатика' },
  { s: 13 * 60 + 30, e: 14 * 60 + 15, subj: 'История Припольша' },
];
function lessonNowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function lessonIndexAt(mins) { for (let i = 0; i < LESSONS.length; i++) if (mins >= LESSONS[i].s && mins < LESSONS[i].e) return i; return -1; }
function diaryDayKey() { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function diaryLoad() {
  let m = {};
  try { m = JSON.parse(localStorage.getItem('tsg-diary') || '{}'); } catch (e) {}
  if (m.day !== diaryDayKey()) m = { day: diaryDayKey(), marks: {}, graded: {} };
  if (!m.marks) m.marks = {};
  if (!m.graded) m.graded = {};
  return m;
}
function diarySave(m) { try { localStorage.setItem('tsg-diary', JSON.stringify(m)); } catch (e) {} }
function playSchoolBell() {
  if (!AC) return;
  for (let k = 0; k < 3; k++) {
    const t = AC.currentTime + k * 0.45;
    const o = AC.createOscillator();
    o.type = 'sine'; o.frequency.value = 880;
    const g = AC.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.42);
  }
}
const SCHOOL_MSGS_SKIPOK = [
  'Директор тебя видел 👀',
  'Учитель физры уже бежит за тобой 🏃',
  'Классная ругается в TSM 📱',
  'За стеной слышно как идёт урок…',
];
let schoolBellIdx = -2; // -2 = не звонил ещё
let schoolT = 0;
function updateSchool(dt) {
  if (!S.started || S.map !== 'world' || S.flying) return;
  schoolT = (schoolT || 0) + dt;
  if (schoolT < 1) return;
  schoolT = 0;
  const mins = lessonNowMin();
  const li = lessonIndexAt(mins);
  // звонок на урок
  if (li !== schoolBellIdx) {
    schoolBellIdx = li;
    if (li >= 0) { playSchoolBell(); showMsg('🔔 Звонок! Урок: ' + LESSONS[li].subj + ' (Школа №1, Купино)'); }
  }
  if (li < 0) return;
  const m = diaryLoad();
  const dist = Math.hypot(player.pos.x - SCHOOL_POS.x, player.pos.z - SCHOOL_POS.z);
  let mark = m.marks[li];
  if (dist < 9) mark = 'ok';
  else if (dist < 40) { if (mark !== 'ok') mark = 'sm'; if (Math.random() < 0.12) showMsg('🏫 ' + SCHOOL_MSGS_SKIPOK[Math.floor(Math.random() * SCHOOL_MSGS_SKIPOK.length)]); }
  else { if (mark !== 'ok' && mark !== 'sm') mark = 'n'; }
  if (mark !== m.marks[li]) {
    if (mark === 'n' && !m.marks[li]) tsmAlert('warn', 'ШКОЛА №1', 'Прогул', 'Урок «' + LESSONS[li].subj + '»: в дневнике «Н». Куда ты смотрел?!', true);
    if (mark === 'sm' && !m.marks[li]) showMsg('📓 Дневник НСО: пометка «СМ» (смотрено) за «' + LESSONS[li].subj + '»');
    m.marks[li] = mark;
    diarySave(m);
  }
  // оценка в конце урока, если был
  if (mins >= LESSONS[li].e - 1 && !m.graded[li] && m.marks[li] === 'ok') {
    m.graded[li] = 3 + Math.floor(Math.random() * 3); // 3..5
    diarySave(m);
    tsmAlert('ok', 'ШКОЛА №1', 'Оценка!', LESSONS[li].subj + ': ' + m.graded[li] + '. Молодец, но домашку всё равно надо 📚', false);
  }
}

// ---------- ТЦ «ГРИГОРИЙ» — сестра ТЦ «Пётр», через дорогу ----------
function buildGrigoriyMall() {
  const cx = 9 * TILE, cz = 36 * TILE; // (36, 144)
  const gm = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0xc4a884, roughness: 0.7 });
  const halfD = 2.5 * TILE;
  // северная стена с входом (вход смотрит на ТЦ «Пётр»)
  const gN1 = new THREE.Mesh(new THREE.BoxGeometry(2 * TILE, 8, 0.5), wallM);
  gN1.position.set(cx - 2 * TILE, 4, cz - halfD + 0.25);
  const gN2 = gN1.clone(); gN2.position.x = cx + 2 * TILE;
  const gNHead = new THREE.Mesh(new THREE.BoxGeometry(2 * TILE + 0.5, 5, 0.5), wallM);
  gNHead.position.set(cx, 5.25, cz - halfD + 0.25);
  // юг, запад, восток
  const gS = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE, 8, 0.5), wallM);
  gS.position.set(cx, 4, cz + halfD - 0.25);
  const gE = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8, 5 * TILE), wallM);
  gE.position.set(cx + halfD - 0.25, 4, cz);
  const gW = gE.clone(); gW.position.x = cx - halfD + 0.25;
  // крыша + световой фонарь
  const gRoof = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE, 0.4, 5 * TILE), new THREE.MeshStandardMaterial({ color: 0x8a5040, roughness: 0.8 }));
  gRoof.position.set(cx, 8.2, cz);
  const gSky = new THREE.Mesh(new THREE.BoxGeometry(5, 0.2, 5), new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffd090, emissiveIntensity: 0.6, roughness: 0.2 }));
  gSky.position.set(cx, 8.0, cz);
  // пол
  const gFloor = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE - 1, 0.1, 5 * TILE - 1), new THREE.MeshStandardMaterial({ color: 0xb89a6a, roughness: 0.4 }));
  gFloor.position.set(cx, 0.05, cz);
  gFloor.receiveShadow = true;
  // стеклянный пояс
  const gBand = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE + 0.15, 1.4, 0.3), new THREE.MeshStandardMaterial({ color: 0x2a4030, roughness: 0.15, metalness: 0.7, emissive: 0x3a5a42, emissiveIntensity: 0.35 }));
  gBand.position.set(cx, 6.4, cz - halfD + 0.05);
  gm.add(gN1, gN2, gNHead, gS, gE, gW, gRoof, gSky, gFloor, gBand);
  // магазины-прилавки
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.85 });
  const mkStall = (x, z, rotY, col) => {
    const st = new THREE.Group();
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 0.5), woodM);
    shelf.position.y = 1.2;
    const top = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 1.2), new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 }));
    top.position.set(0, 2.5, -0.3);
    st.add(shelf, top);
    st.position.set(x, 0, z);
    st.rotation.y = rotY;
    return st;
  };
  gm.add(mkStall(cx - 6, cz - 6, 0, 0xd8b040));       // ЭЛЕКТРОНИКА
  gm.add(mkStall(cx + 6, cz - 6, 0, 0xd85a8a));       // ОБУВЬ
  gm.add(mkStall(cx, cz + 6, Math.PI, 0x5ad8a0));     // КАЗИНО «ВАЗ 2114»
  // скамейки и растения
  for (const [bx, bz] of [[cx - 6, cz], [cx + 6, cz]]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 0.8), woodM);
    bench.position.set(bx, 0.25, bz);
    gm.add(bench);
  }
  for (const [px2, pz2] of [[cx - 8, cz + 7], [cx + 8, cz + 7]]) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 0.6, 8), new THREE.MeshStandardMaterial({ color: 0x8a5a3a }));
    pot.position.set(px2, 0.3, pz2);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), new THREE.MeshStandardMaterial({ color: 0x2a6a3a }));
    bush.position.set(px2, 0.9, pz2);
    gm.add(pot, bush);
  }
  // касса
  const cash = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.0, 0.7), new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.4, metalness: 0.5 }));
  cash.position.set(cx, 0.5, cz - halfD + 2);
  gm.add(cash);
  // лампы
  for (const lx of [cx - 6, cx, cx + 6]) {
    const pl = new THREE.PointLight(0xffe8c0, 0.7, 18);
    pl.position.set(lx, 7, cz);
    gm.add(pl);
  }
  gm.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const signGrig = makeSign('ТЦ ГРИГОРИЙ', 0x5a3a1a, 0xffe2a0);
  signGrig.position.set(cx, 9.4, cz - halfD - 0.1);
  worldGroup.add(gm, signGrig);
}

function buildSeverMall() {
  const bx = SEVER_MALL.x, bz = SEVER_MALL.z;
  const g = new THREE.Group();
  const BW = 17, BD = 12; // пятно застройки: x 199.5..216.5, z 202.5..214.5
  const concM = new THREE.MeshStandardMaterial({ color: 0x8a8a84, roughness: 0.9 });
  // рабочая плита 1 этажа
  const floor = new THREE.Mesh(new THREE.BoxGeometry(BW, 0.3, BD), new THREE.MeshStandardMaterial({ color: 0xb0a890, roughness: 0.5 }));
  floor.position.set(bx, 0.15, bz);
  floor.receiveShadow = true;
  g.add(floor);
  // стены 1 этажа — ГОТОВЫЕ, вход с севера (к воротам)
  const finM = new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.6 });
  const n1 = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.5), finM); n1.position.set(bx - 6.5, 2, bz - BD / 2 + 0.25);
  const n2 = n1.clone(); n2.position.x = bx + 6.5;
  const nHead = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.2, 0.5), finM); nHead.position.set(bx, 3.4, bz - BD / 2 + 0.25);
  const sWall = new THREE.Mesh(new THREE.BoxGeometry(BW, 4, 0.5), finM); sWall.position.set(bx, 2, bz + BD / 2 - 0.25);
  const wWall = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4, BD), finM); wWall.position.set(bx - BW / 2 + 0.25, 2, bz);
  const eWall = wWall.clone(); eWall.position.x = bx + BW / 2 - 0.25;
  // витринные стёкла по бокам от входа
  const glassM = new THREE.MeshStandardMaterial({ color: 0x28404e, roughness: 0.1, metalness: 0.6, emissive: 0x3a5866, emissiveIntensity: 0.45 });
  const gl1 = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 0.25), glassM); gl1.position.set(bx - 6.5, 1.6, bz - BD / 2 + 0.05);
  const gl2 = gl1.clone(); gl2.position.x = bx + 6.5;
  g.add(n1, n2, nHead, sWall, wWall, eWall, gl1, gl2);
  // перекрытие 1 этажа
  const roof1 = new THREE.Mesh(new THREE.BoxGeometry(BW, 0.5, BD), concM); roof1.position.set(bx, 4.4, bz);
  g.add(roof1);
  // интерьер: прилавки, касса, скамейки, свет
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.85 });
  const mkStall = (x, z, rotY, col) => {
    const st = new THREE.Group();
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 0.5), woodM);
    shelf.position.y = 1.2;
    const top = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 1.2), new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 }));
    top.position.set(0, 2.5, -0.3);
    st.add(shelf, top);
    st.position.set(x, 0.3, z);
    st.rotation.y = rotY;
    return st;
  };
  // лобби ТРЦ: стойка отдела кадров + дежурный компьютер
  const hrDesk = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.1, 0.8), woodM);
  hrDesk.position.set(OX_HR.x, 0.55, OX_HR.z);
  const hrTop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 1.0), new THREE.MeshStandardMaterial({ color: 0xd85a5a, roughness: 0.5 }));
  hrTop.position.set(OX_HR.x, 1.15, OX_HR.z);
  const hrPc = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.08), new THREE.MeshStandardMaterial({ color: 0x1a1a1e, emissive: 0x3a8a5a, emissiveIntensity: 0.5 }));
  hrPc.position.set(OX_HR.x, 1.45, OX_HR.z - 0.2);
  g.add(hrDesk, hrTop, hrPc);
  const lobbyPc = mkDesk(bx - 3.5, bz - 4, 0);
  g.add(lobbyPc);
  for (const [bxx, bzz] of [[bx - 2.5, bz + 1], [bx + 2, bz - 3]]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 0.8), woodM);
    bench.position.set(bxx, 0.55, bzz);
    g.add(bench);
  }
  for (const [lx, lz] of [[bx - 5, bz], [bx + 2, bz + 1]]) {
    const pl = new THREE.PointLight(0xffe8c0, 0.8, 16);
    pl.position.set(lx, 3.4, lz);
    g.add(pl);
  }
  // ---- башня 20 этажей ----
  const towM = new THREE.MeshStandardMaterial({ color: 0x39434e, roughness: 0.55, metalness: 0.3 });
  const tN = new THREE.Mesh(new THREE.BoxGeometry(BW, 58, 0.6), towM); tN.position.set(bx, 4.4 + 29, bz - BD / 2 + 0.3);
  const tS = tN.clone(); tS.position.z = bz + BD / 2 - 0.3;
  const tW = new THREE.Mesh(new THREE.BoxGeometry(0.6, 58, BD), towM); tW.position.set(bx - BW / 2 + 0.3, 4.4 + 29, bz);
  const tE = tW.clone(); tE.position.x = bx + BW / 2 - 0.3;
  g.add(tN, tS, tW, tE);
  const winM = new THREE.MeshStandardMaterial({ color: 0x6a90b8, emissive: 0x5a80a8, emissiveIntensity: 0.55, roughness: 0.2, metalness: 0.4 });
  for (let f = 1; f <= 20; f++) {
    const ring = new THREE.Mesh(new THREE.BoxGeometry(BW + 0.4, 1.5, BD + 0.4), winM);
    ring.position.set(bx, 4.4 + f * 2.85, bz);
    g.add(ring);
  }
  const tRoof = new THREE.Mesh(new THREE.BoxGeometry(BW + 0.6, 0.5, BD + 0.6), concM); tRoof.position.set(bx, 4.4 + 20 * 2.85 + 0.25, bz);
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4, 6), new THREE.MeshStandardMaterial({ color: 0x333336 }));
  ant.position.set(bx, 4.4 + 20 * 2.85 + 2.2, bz);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 8), new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.2 }));
  beacon.position.set(bx, 4.4 + 20 * 2.85 + 4.4, bz);
  g.add(tRoof, ant, beacon);
  // ---- физический офисный этаж (антресоль) + лестница с хитбоксом ----
  const mezM = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7 });
  const mezA = new THREE.Mesh(new THREE.BoxGeometry(OX_MEZ.x1 - 204.2, 0.3, OX_MEZ.z1 - OX_MEZ.z0), mezM);
  mezA.position.set((OX_MEZ.x1 + 204.2) / 2, OX_MEZ.y, (OX_MEZ.z0 + OX_MEZ.z1) / 2);
  const mezB = new THREE.Mesh(new THREE.BoxGeometry(204 - OX_MEZ.x0, 0.3, 208.2 - OX_MEZ.z0), mezM);
  mezB.position.set((204 + OX_MEZ.x0) / 2, OX_MEZ.y, (208.2 + OX_MEZ.z0) / 2);
  g.add(mezA, mezB);
  const stM2 = new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 0.5, roughness: 0.5 });
  const STAIR_N2 = 24;
  for (let i = 0; i < STAIR_N2; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.26), stM2);
    step.position.set(OX_STAIRS.x, 0.09 + i * (OX_STAIRS.h / STAIR_N2), OX_STAIRS.z - i * (OX_STAIRS.run / STAIR_N2));
    step.castShadow = true;
    g.add(step);
  }
  const railAng2 = Math.atan2(OX_STAIRS.h, OX_STAIRS.run);
  for (const rx of [OX_STAIRS.x - 1.05, OX_STAIRS.x + 1.05]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, Math.hypot(OX_STAIRS.h, OX_STAIRS.run) + 1), stM2);
    rail.position.set(rx, OX_STAIRS.h / 2 + 1, OX_STAIRS.z - OX_STAIRS.run / 2);
    rail.rotation.x = railAng2;
    g.add(rail);
  }
  // офисные места на антресоли
  for (const pc of OX_PCS.slice(0, 4)) g.add(mkDesk(pc.x, pc.z, pc.x < 210 ? 0 : Math.PI));
  const oxLights2 = new THREE.PointLight(0xd8e8ff, 0.7, 14); oxLights2.position.set(bx, 6.6, bz);
  g.add(oxLights2);
  // лифт на 20 этаж (холл)
  const padL = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 18), new THREE.MeshStandardMaterial({ color: 0x1a3a6a, roughness: 0.4 }));
  padL.position.set(OX_LIFT_LOBBY.x, 0.07, OX_LIFT_LOBBY.z);
  const glowL = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.05, 18), new THREE.MeshStandardMaterial({ color: 0x4a8aff, emissive: 0x4a8aff, emissiveIntensity: 0.9, transparent: true, opacity: 0.55 }));
  glowL.position.set(OX_LIFT_LOBBY.x, 0.16, OX_LIFT_LOBBY.z);
  g.add(padL, glowL);
  // стройбыт: вагончик, бетономешалка, песок
  const wagon = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 2.2), new THREE.MeshStandardMaterial({ color: 0x2a5a9a, roughness: 0.7 }));
  wagon.position.set(219.5, 1.3, 203);
  const win = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.8, 0.1), new THREE.MeshStandardMaterial({ color: 0xbfe0ff, emissive: 0x6a90b8, emissiveIntensity: 0.3 }));
  win.position.set(219.5, 1.8, 201.85);
  const mixerBody = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.8, 2.2, 10), new THREE.MeshStandardMaterial({ color: 0x4a7a4a, roughness: 0.6 }));
  mixerBody.rotation.z = Math.PI / 2.4;
  mixerBody.position.set(220.5, 1.6, 211);
  const sand = new THREE.Mesh(new THREE.ConeGeometry(2, 1.6, 10), new THREE.MeshStandardMaterial({ color: 0xc8a85a, roughness: 1 }));
  sand.position.set(221.5, 0.8, 214.5);
  g.add(wagon, win, mixerBody, sand);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const signSever = makeSign('ТРЦ OFFICEX · РАБОЧИЙ БУРГЕР (20 ЭТАЖ)', 0x0a1a2a, 0x6ad0ff);
  signSever.position.set(bx, 5.7, bz - BD / 2 - 0.2);
  const signTop = makeSign('OFFICEX', 0x0a1a2a, 0x6ad0ff);
  signTop.position.set(bx, 4.4 + 20 * 2.85 + 3.4, bz - BD / 2 - 0.3);
  const signSt2 = makeSign('ЛЕСТНИЦА ▲ · ОФИСНЫЙ ЭТАЖ (ХИТБОКС)', 0x1a2a1a, 0x8aff8a);
  signSt2.scale.set(0.4, 0.4, 1);
  signSt2.position.set(OX_STAIRS.x + 1.9, 2.2, OX_STAIRS.z - 1);
  const signLift = makeSign('ЛИФТ ▲ 20 ЭТАЖ [E]', 0x2a1a1a, 0xff8a8a);
  signLift.scale.set(0.4, 0.4, 1);
  signLift.position.set(OX_LIFT_LOBBY.x, 2.6, OX_LIFT_LOBBY.z + 1.4);
  const signHr = makeSign('ОТДЕЛ КАДРОВ [E]', 0x1a2a3a, 0x8ac8ff);
  signHr.scale.set(0.4, 0.4, 1);
  signHr.position.set(OX_HR.x, 2.4, OX_HR.z + 0.9);
  // светящаяся точка спавна Север-Купино (юго-восток от дома №4)
  const padSp = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.12, 20), new THREE.MeshStandardMaterial({ color: 0x1a3a6a, roughness: 0.4 }));
  padSp.position.set(SEVER_SPAWN.x, 0.07, SEVER_SPAWN.z);
  const glowSp = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.05, 20), new THREE.MeshStandardMaterial({ color: 0x4a8aff, emissive: 0x4a8aff, emissiveIntensity: 0.9, transparent: true, opacity: 0.55 }));
  glowSp.position.set(SEVER_SPAWN.x, 0.16, SEVER_SPAWN.z);
  const signSp = makeSign('СПАВН · СЕВЕР-КУПИНО [E]', 0x1a3a6a, 0x8ac8ff);
  signSp.position.set(SEVER_SPAWN.x, 2.6, SEVER_SPAWN.z - 2);
  worldGroup.add(g, signSever, signTop, signSt2, signLift, signHr, padSp, glowSp, signSp);
}

function mkDesk(x, z, rotY) {
  const d = new THREE.Group();
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.9), new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.8 }));
  table.position.y = 0.75;
  const legA = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.75, 0.7), new THREE.MeshStandardMaterial({ color: 0x3a3a3e }));
  legA.position.set(-0.75, 0.37, 0);
  const legB = legA.clone(); legB.position.x = 0.75;
  const mon = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.07), new THREE.MeshStandardMaterial({ color: 0x1a1a1e, emissive: 0x3a8a5a, emissiveIntensity: 0.55 }));
  mon.position.set(0, 1.08, -0.25);
  const keyb = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.25), new THREE.MeshStandardMaterial({ color: 0x2a2a2e }));
  keyb.position.set(0, 0.83, 0.1);
  d.add(table, legA, legB, mon, keyb);
  d.position.set(x, 0, z);
  d.rotation.y = rotY;
  return d;
}

function buildOx20() {
  // «20 этаж» ТРЦ OfficeX — фастфуд «Рабочий Бургер» (аннекс у стройки)
  const x0 = 200, x1 = 216, z0 = 220, z1 = 236, cx = 208, cz = 228;
  const g = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.6 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.25, z1 - z0), new THREE.MeshStandardMaterial({ color: 0xb0a890, roughness: 0.5 }));
  floor.position.set(cx, 0.125, cz);
  const wN1 = new THREE.Mesh(new THREE.BoxGeometry(4.8, 4.2, 0.5), wallM); wN1.position.set(x0 + 2.4, 2.1, z0 + 0.25);
  const wN2 = new THREE.Mesh(new THREE.BoxGeometry(8.8, 4.2, 0.5), wallM); wN2.position.set(207.2 + 4.4, 2.1, z0 + 0.25);
  const wS = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 4.2, 0.5), wallM); wS.position.set(cx, 2.1, z1 - 0.25);
  const wW = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.2, z1 - z0), wallM); wW.position.set(x0 + 0.25, 2.1, cz);
  const wE = wW.clone(); wE.position.x = x1 - 0.25;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.6, 0.4, z1 - z0 + 0.6), new THREE.MeshStandardMaterial({ color: 0x8a5040, roughness: 0.8 }));
  roof.position.set(cx, 4.4, cz);
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(6, 0.15, 4), new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffd090, emissiveIntensity: 0.7 }));
  ceil.position.set(cx, 4.1, cz);
  g.add(floor, wN1, wN2, wS, wW, wE, roof, ceil);
  // стойка + касса + кухня
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.85 });
  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 7), woodM);
  counter.position.set(OX_COUNTER.x - 0.45, 0.55, OX_COUNTER.z + 1);
  const cTop = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 7.4), new THREE.MeshStandardMaterial({ color: 0xd8b040, roughness: 0.4 }));
  cTop.position.set(OX_COUNTER.x - 0.45, 1.15, OX_COUNTER.z + 1);
  const kassa = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.5), new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.4, metalness: 0.5 }));
  kassa.position.set(OX_COUNTER.x, 1.5, OX_COUNTER.z);
  const grill = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 1.4), new THREE.MeshStandardMaterial({ color: 0x6a6a70, roughness: 0.5, metalness: 0.4 }));
  grill.position.set(x0 + 1.6, 0.5, z1 - 2);
  g.add(counter, cTop, kassa, grill);
  // меню на стене
  const menu1 = makeSign('МЕНЮ · РАБОЧИЙ БУРГЕР', 0x1a1a1e, 0xffd870);
  menu1.position.set(cx, 3.2, z0 + 0.6);
  const menu2 = makeSign('БУРГЕРЫ 100-250₽ · ФРИ 60₽ · КОЛА 50₽', 0x1a1a1e, 0x8ac8ff);
  menu2.position.set(cx, 2.4, z0 + 0.6);
  const sign20 = makeSign('20 ЭТАЖ · РАБОЧИЙ БУРГЕР', 0x0a1a2a, 0x6ad0ff);
  sign20.position.set(cx, 5.2, z0 - 0.3);
  g.add(menu1, menu2);
  // столики
  const tabM = new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.5 });
  for (const [tx, tz] of [[212, 224], [212, 229], [212, 233]]) {
    const tab = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.1, 10), tabM);
    tab.position.set(tx, 0.78, tz);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.78, 8), tabM);
    leg.position.set(tx, 0.39, tz);
    g.add(tab, leg);
    for (let s = 0; s < 3; s++) {
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 8), woodM);
      const ang = s * Math.PI * 2 / 3;
      st.position.set(tx + Math.sin(ang) * 1.3, 0.25, tz + Math.cos(ang) * 1.3);
      g.add(st);
    }
  }
  for (const [lx, lz] of [[cx - 3, cz], [cx + 3, cz]]) {
    const pl = new THREE.PointLight(0xffe8c0, 0.8, 16);
    pl.position.set(lx, 3.6, lz);
    g.add(pl);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(g, sign20);
  // лифт вниз (в аннексе 20 этажа)
  const padD = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 18), new THREE.MeshStandardMaterial({ color: 0x1a3a6a, roughness: 0.4 }));
  padD.position.set(OX_LIFT20.x, 0.07, OX_LIFT20.z);
  const glowD = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.05, 18), new THREE.MeshStandardMaterial({ color: 0xff8a8a, emissive: 0xff4a4a, emissiveIntensity: 0.9, transparent: true, opacity: 0.55 }));
  glowD.position.set(OX_LIFT20.x, 0.16, OX_LIFT20.z);
  const sDn2 = makeSign('ЛИФТ ▼ 1 ЭТАЖ [E]', 0x2a1a1a, 0xff8a8a);
  sDn2.scale.set(0.4, 0.4, 1);
  sDn2.position.set(OX_LIFT20.x, 2.6, OX_LIFT20.z + 1.4);
  worldGroup.add(padD, glowD, sDn2);
}

function spawnSeverMallNpcs() {
  // строители в жёлтых касках — ходят по стройке
  for (const [sx, sz] of [[206, 212], [217, 205], [222, 213]]) {
    const mesh = buildHumanoid({ shirt: 0xd8a020, pants: 0x3a3a3a, cap: 0xffd020, hair: 0x2c2c2c });
    const tag = makeSign('СТРОИТЕЛЬ', 0x6a4a10, 0xffe8a0);
    tag.scale.set(0.0032, 0.0032, 1);
    tag.position.set(0, 2.2, 0);
    mesh.add(tag);
    mesh.position.set(sx, 0, sz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'civ', animT: rand(0, 6) });
  }
  // персонал «Рабочего Бургера» на 20 этаже
  const staff = [['ПОВАР', 0xf0f0f0, 204.5, 226.5], ['ОФИЦИАНТ', 0x2a5a9a, 211, 226], ['ОФИЦИАНТ', 0x2a5a9a, 211, 231]];
  for (const [tagTxt, shirt, px, pz] of staff) {
    const mesh = buildHumanoid({ shirt, pants: 0x2a2a2e, cap: 0xf0f0f0, hair: 0x2c2c2c });
    const tag = makeSign(tagTxt, 0x1a1a1e, 0xffd870);
    tag.scale.set(0.0032, 0.0032, 1);
    tag.position.set(0, 2.2, 0);
    mesh.add(tag);
    mesh.position.set(px, 0, pz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'civ', animT: rand(0, 6) });
  }
}

// ---------- ПОГОНЯ: директор сбежал (море Оста → FenceCorp) ----------
const OST_SEA = { x: 22, z: 74 };   // море Оста (лес, рядом с Обь)
const FENCECORP = { x: 164, z: 96 }; // офис FenceCorp (Купино, у больницы)
const TENT_POS = { x: 10, z: 63 };   // палатка беглеца в лесу (директор прячется здесь)
let chaseState = 'idle'; // idle → hunt → tomorrow → arrest → done
let chaseSession = 0;

function spawnDirector(x, z) {
  const mesh = buildHumanoid({ shirt: 0x3a2a4a, pants: 0x1a1a26, hair: 0x2a2a2a });
  const tag = makeSign('ДИРЕКТОР (БЕГЛЕЦ)', 0x2a1a3a, 0xff9a4a);
  tag.scale.set(0.0032, 0.0032, 1);
  tag.position.set(0, 2.2, 0);
  mesh.add(tag);
  mesh.position.set(x, 0, z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'director', animT: rand(0, 6), phase: rand(0, 6), fleeT: -1, arrested: false, arrestT: 0, gone: false });
}

function spawnChaseAgent(label, bg, fg, x, z) {
  const mesh = buildHumanoid({ shirt: 0x2a2a34, pants: 0x1a1a22, cap: 0x1a1a22 });
  const tag = makeSign(label, bg, fg);
  tag.scale.set(0.0032, 0.0032, 1);
  tag.position.set(0, 2.2, 0);
  mesh.add(tag);
  mesh.position.set(x, 0, z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'chasecop', animT: rand(0, 6) });
}

function spawnChase() {
  chaseState = 'hunt';
  const ses = ++chaseSession;
  spawnDirector(TENT_POS.x + 1, TENT_POS.z + 2); // прячется в палатке в лесу
  setTimeout(() => {
    if (chaseState !== 'hunt' || ses !== chaseSession) return;
    tsmAlert('crit', 'TSGES · СРОЧНО', '🏃 ДИРЕКТОР СБЕЖАЛ', 'Директор СЖЁГ СВОЙ ПАСПОРТ TSG и сбежал! СОБР и МОПР собирают данные о его местоположении. Последняя локация: 4662N°555°N54N — лес у моря Оста (рядом с Обь). Он прячется в ПАЛАТКЕ в лесу. Завтра он будет в FenceCorp. Международная Розыскная Служба Безопасности (МРСБ) подключилась к погоне. УЛИКА: он устроил ВООРУЖЁННОЕ НАПАДЕНИЕ на людей в ТЦ «Пётр» — запись камер от 20.12.2026, 12:56:09. 💀', true);
    try { NEWS_ITEMS.unshift('ДИРЕКТОР СЖЁГ ПАСПОРТ TSG И СБЕЖАЛ! ЛОКАЦИЯ: 4662N°555°N54N — ЛЕС У МОРЯ ОСТА (ПАЛАТКА). ЗАВТРА — FENCECORP. УЛИКА: КАМЕРЫ ТЦ «ПЁТР», 20.12.2026 12:56:09 — ВООРУЖЁННОЕ НАПАДЕНИЕ НА ЛЮДЕЙ. 💀💀💀'); } catch (e) {}
  }, 8000);
  setTimeout(() => { if (ses === chaseSession && chaseState === 'hunt') startChaseTomorrow(); }, 180000);
}

function startChaseTomorrow() {
  if (chaseState === 'done' || chaseState === 'arrest') return;
  chaseState = 'arrest';
  const ses = chaseSession;
  playSiren();
  showMsg('📅 НАСТУПИЛО ЗАВТРА! Директор — в FenceCorp. СОБР, Полиция, МОПР и МРСБ едут!');
  tsmAlert('crit', 'TSGES · СРОЧНО', '🏢 ДИРЕКТОР — В FENCECORP', 'Наступило завтра. Директор замечен в офисе компании FenceCorp (Купино). СОБР, Полиция, МОПР и МРСБ выехали на задержание.', true);
  try { NEWS_ITEMS.unshift('ЗАВТРА НАСТУПИЛО: ДИРЕКТОР ЗАМЕЧЕН В FENCECORP. ЧЕТЫРЕ СЛУЖБЫ ВЫЕХАЛИ.'); } catch (e) {}
  spawnDirector(FENCECORP.x, FENCECORP.z);
  spawnChaseAgent('СОБР', 0x1a2e1a, 0x8aff8a, FENCECORP.x - 2.5, FENCECORP.z - 1.5);
  spawnChaseAgent('ПОЛИЦИЯ', 0x10203a, 0x8ab8ff, FENCECORP.x + 2.5, FENCECORP.z - 1.5);
  spawnChaseAgent('МОПР', 0x3a1a1a, 0xffaaaa, FENCECORP.x - 2.5, FENCECORP.z + 2.5);
  spawnChaseAgent('МРСБ', 0x1a2a3a, 0x8affff, FENCECORP.x + 2.5, FENCECORP.z + 2.5);
  setTimeout(() => {
    if (ses !== chaseSession) return;
    const dn = npcs.find(nn => nn && nn.type === 'director' && !nn.dead);
    if (!dn || dn.arrested) return;
    dn.arrested = true; dn.arrestT = 0;
    playSiren(); setTimeout(playSiren, 700);
    flashScreen();
    showMsg('🚨 СОБР: «ДИРЕКТОР, СТОЯТЬ! НАРУЧНИКИ!»');
  }, 7000);
}

function spawnKazn() {
  if (!S.started || S.map !== 'world') { showMsg('⚠️ Казнь директора — только в большом мире (Купино).'); return; }
  const old = npcs.find(n => n && n.type === 'director' && !n.dead && !n.gone);
  if (old) removeNPC(old);
  spawnDirector(EXEC_POS.x, EXEC_POS.z - 1.4);
  const dn = npcs[npcs.length - 1];
  dn.execT = 0;
  chaseState = 'done';
  chaseSession++;
  player.pos.set(EXEC_POS.x, EYE_HEIGHT, EXEC_POS.z + 1.8);
  player.yaw = 0;
  showMsg('🔒 Директор привязан к стулу в здании казни…');
  tsmAlert('crit', 'TSGES · СРОЧНО', '⛓ КАЗНЬ ДИРЕКТОРА НАЧАЛАСЬ', 'Здание казни, Купино. Приговор: сожжённый паспорт TSG. Присутствуют: СОБР, Полиция, МОПР и МРСБ.', true);
}

function spawnWorker12(x, z) {
  const mesh = buildHumanoid({ shirt: 0xff8a20, pants: 0x2a2a30, cap: 0xff8a20 });
  const tag = makeSign('12-Й РАБОТНИК', 0xd8d0c0, 0x1a1a1a);
  tag.scale.set(0.0032, 0.0032, 1);
  tag.position.set(0, 2.2, 0);
  mesh.add(tag);
  mesh.position.set(x, 0, z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'worker12', animT: rand(0, 6) });
}

function callSobr() {
  if (!S.started || S.map !== 'world') { showMsg('📞 СОБР: «Вызов принят… но это работает только в большом мире».'); return; }
  if (chaseState !== 'hunt') { showMsg('📞 СОБР: «Беглец? Какой беглец? Пишите заявление в МОПР».'); return; }
  closePhone();
  chaseState = 'arrest';
  const ses = ++chaseSession;
  playSiren(); setTimeout(playSiren, 700);
  showMsg('📞 СОБР: «Принято. Беглец в палатке? Выезжаем. Ждите на месте.»');
  tsmAlert('crit', 'TSGES · СОБР', '🚔 ВЫЗОВ СОБР', 'Звонок: беглец в палатке в лесу у моря Оста (4662N°555°N54N). Группа СОБР выехала. Также обнаружен: 12-й работник.', true);
  // 3 бойца СОБР приезжают к игроку
  spawnChaseAgent('СОБР', 0x1a2e1a, 0x8aff8a, player.pos.x + 2, player.pos.z + 4);
  spawnChaseAgent('СОБР', 0x1a2e1a, 0x8aff8a, player.pos.x - 2, player.pos.z + 5);
  spawnChaseAgent('СОБР', 0x1a2e1a, 0x8aff8a, player.pos.x, player.pos.z + 6);
  const dn = npcs.find(n => n && n.type === 'director' && !n.dead && !n.gone);
  if (dn) dn.sobrHold = true;
  // прибытие
  setTimeout(() => {
    if (chaseSession !== ses) return;
    let k = 0;
    for (const n of npcs) if (n && n.type === 'chasecop' && !n.dead) { n.mesh.position.set(TENT_POS.x + (k - 1) * 2.5, 0, TENT_POS.z + 4); k++; }
    showMsg('🚔 СОБР на месте. Окружаем палатку!');
  }, 6000);
  // находят в палатке + оружие
  setTimeout(() => {
    if (chaseSession !== ses) return;
    showMsg('⛺ В палатке — ОН! Спальник, тушёнка и… ОРУЖИЕ! 💀');
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 0.2), new THREE.MeshStandardMaterial({ color: 0x18181e, metalness: 0.6, roughness: 0.4 }));
    gun.position.set(TENT_POS.x + 1.4, 0.1, TENT_POS.z + 1);
    gun.rotation.y = 0.7;
    gun.name = 'sobr-gun';
    scene.add(gun);
    setTimeout(() => { scene.remove(gun); }, 2600);
  }, 9000);
  // арест в палатке
  setTimeout(() => {
    if (chaseSession !== ses) return;
    showMsg('⛓ СОБР: «Лежи! Руки за спину!» Директор АРЕСТОВАН в палатке. Оружие изъято.');
    const d2 = npcs.find(n => n && n.type === 'director' && !n.dead && !n.gone);
    if (d2) { const l = d2.mesh.userData.limbs; if (l) { l.armL.rotation.x = -2.6; l.armR.rotation.x = -2.6; } }
    spawnWorker12(TENT_POS.x + 2, TENT_POS.z + 1.5);
  }, 11000);
  // 12-й работник держит директора
  setTimeout(() => {
    if (chaseSession !== ses) return;
    showMsg('🧑‍🔧 12-й работник держит директора… тот держится. Пока.');
    const d3 = npcs.find(n => n && n.type === 'director' && !n.dead && !n.gone);
    if (d3) d3.mesh.rotation.z = 0.18;
  }, 14000);
  // не выдерживает, начинает материться
  setTimeout(() => {
    if (chaseSession !== ses) return;
    showMsg('🤬 ДИРЕКТОР: «#@!%&* КАРАКУРТА!! ДА ЧТОБ ВАС!! НЕТ ПЕЛЬМЕНЕЙ ДОМА!! ААААА!!!»');
    const d4 = npcs.find(n => n && n.type === 'director' && !n.dead && !n.gone);
    if (d4) d4.mesh.rotation.z = -0.22;
  }, 18000);
  // его и игрока тащат в лес
  setTimeout(() => {
    if (chaseSession !== ses) return;
    showMsg('🥊 СОБР тащит матерящегося директора в лес… И ИГРОКА ТОЖЕ БЕРУТ! («свидетель тоже нужен»)');
    player.pos.set(TENT_POS.x - 6, EYE_HEIGHT, TENT_POS.z - 5);
    player.yaw = 2.6;
  }, 21000);
  // избиение в лесу
  setTimeout(() => {
    if (chaseSession !== ses) return;
    flashScreen(); playBoom();
    S.shakeT = Math.max(S.shakeT || 0, 0.5);
    showMsg('💥 В лесу громкие звуки. Директору не нравится лес. Директору вообще мало что нравится сейчас.');
  }, 24000);
  // финал: домой отправляют, игрока отпускают
  setTimeout(() => {
    if (chaseSession !== ses) return;
    for (let i = npcs.length - 1; i >= 0; i--) {
      const n = npcs[i];
      if (n && !n.dead && (n.type === 'director' || n.type === 'chasecop' || n.type === 'worker12')) removeNPC(n);
    }
    chaseState = 'done';
    chaseSession++;
    player.pos.set(SEVER_SPAWN.x, EYE_HEIGHT, SEVER_SPAWN.z);
    player.yaw = 0;
    addCoins(2000);
    showMsg('🚔 СОБР: «Домой его! …а этого вот домой отпустите». Тебя отвезли в Север-Купино. +2000 монет');
    tsmAlert('crit', 'TSGES · СОБР', '⛓ ДИРЕКТОР АРЕСТОВАН В ПАЛАТКЕ', 'Вызов СОБР: арест в палатке в лесу у моря Оста. Изъято ОРУЖИЕ. 12-й работник удерживал беглеца (в отчёте: «превысил полномочия на 4 секунды»). Директор отправлен домой — под конвой. Свидетель (игрок) доставлен в Север-Купино. Содействие: +2000 монет.', true);
    try { NEWS_ITEMS.unshift('СОБР АРЕСТОВАЛ ДИРЕКТОРА В ПАЛАТКЕ ПО ЗВОНКУ. НАЙДЕНО ОРУЖИЕ. 12-Й РАБОТНИК ДЕРЖАЛ, ПОТОМ НЕ ВЫДЕРЖАЛ.'); } catch (e) {}
  }, 28000);
}

function lecspavn() {
  if (!S.started || S.map !== 'world') { showMsg('⚠️ lecspavn — только в большом мире (лес у моря Оста).'); return; }
  player.pos.set(TENT_POS.x + 3, EYE_HEIGHT, TENT_POS.z + 6);
  player.yaw = 0.5;
  showMsg('🌲 lecspavn: спавн в лесу у моря Оста. Палатка беглеца где-то рядом…');
}

function trainTeleport() {
  if (!S.started || S.map !== 'world') { showMsg('⚠️ train — только в большом мире.'); return; }
  player.pos.set(RAIL_X + 5, EYE_HEIGHT, clamp(player.pos.z, 30, GH * TILE - 30));
  player.yaw = -Math.PI / 2;
  showMsg('🚆 ЖЕЛЕЗНАЯ ДОРОГА TSG: ПОЕЗДСАМ (600 км/ч) · РЖМ 667 (грузовой) · НИЖНИЙ РЯД (пассажирский). ПРОБЕЛ у поезда — на крышу, E у «Нижнего Ряда» — внутрь. Отпустишь руки на скорости — УЛЕТИШЬ!');
}

// ⚰️ ripdir — КАТСЦЕНА: похороны директора на кладбище Купино (canvas-анимация)
function playRipdirCutscene() {
  if (document.getElementById('ripdir-overlay')) return;
  const ov = document.createElement('div');
  ov.id = 'ripdir-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:99998;background:#000;display:flex;align-items:center;justify-content:center;';
  const cv = document.createElement('canvas');
  cv.width = 960; cv.height = 540;
  cv.style.cssText = 'width:min(100vw,177.7vh);height:min(100vh,56.25vw);';
  ov.appendChild(cv);
  const cap = document.createElement('div');
  cap.textContent = '⚰️ КАТСЦЕНА · ПОХОРОНЫ ДИРЕКТОРА · 23.12.2026 — Esc / клик: закрыть';
  cap.style.cssText = 'position:absolute;top:14px;left:50%;transform:translateX(-50%);color:#c8b8a0;font:700 13px monospace;background:rgba(0,0,0,.7);padding:6px 12px;border:1px solid #7a6a50;border-radius:4px;letter-spacing:1px;white-space:nowrap;z-index:2;';
  ov.appendChild(cap);
  document.body.appendChild(ov);
  const ctx = cv.getContext('2d');
  const W = 960, H = 540, GY = 470;
  let raf = 0, closed = false, lastToll = -9;
  const t0 = performance.now();
  function toll() { try { if (typeof AC === 'undefined' || !AC) return; const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine'; o.frequency.value = 196; g.gain.setValueAtTime(0.22, AC.currentTime); g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 1.8); o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + 1.9); } catch (e) {} }
  function closeIt() { if (closed) return; closed = true; if (raf) cancelAnimationFrame(raf); ov.remove(); window.removeEventListener('keydown', escH, true); try { showMsg('⚰️ Директор похоронен на кладбище Купино. В гроб положили 3 банки тушёнки — больше не влезло.'); } catch (e) {} }
  const escH = (e) => { if (e.code === 'Escape' || e.code === 'KeyE') { e.stopPropagation(); closeIt(); } };
  window.addEventListener('keydown', escH, true);
  ov.addEventListener('click', closeIt);
  function fig(x, y, sc, body, head, cry, helmet) {
    const tt = (performance.now() - t0) / 1000;
    ctx.save(); ctx.translate(x, y); ctx.scale(sc || 1, sc || 1);
    ctx.fillStyle = body; ctx.fillRect(-9, -18, 18, 26);
    ctx.fillStyle = head; ctx.fillRect(-6, -34, 12, 14);
    if (helmet) { ctx.fillStyle = '#141a2a'; ctx.fillRect(-8, -38, 16, 7); }
    ctx.fillStyle = body; ctx.fillRect(-14, -16, 6, 20); ctx.fillRect(8, -16, 6, 20);
    ctx.fillRect(-7, 8, 6, 16); ctx.fillRect(1, 8, 6, 16);
    if (cry) { ctx.fillStyle = '#8ac8ff'; ctx.fillRect(-4 + Math.sin(tt * 6) * 1.5, -26, 2, 5); }
    ctx.restore();
  }
  function coffin(x, y, sc) {
    ctx.save(); ctx.translate(x, y); ctx.scale(sc || 1, sc || 1);
    ctx.fillStyle = '#6a4420'; ctx.fillRect(-55, -18, 110, 36);
    ctx.fillStyle = '#553717'; ctx.fillRect(-55, -18, 110, 6);
    ctx.strokeStyle = '#3a2610'; ctx.lineWidth = 2; ctx.strokeRect(-55, -18, 110, 36);
    ctx.fillStyle = '#e8d8a0'; ctx.fillRect(-6, -28, 12, 9); ctx.fillRect(-2.5, -37, 5, 10);
    ctx.restore();
  }
  function can(x, y, rot) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0);
    ctx.fillStyle = '#c8a43c'; ctx.fillRect(-6, -9, 12, 18);
    ctx.fillStyle = '#8a6f22'; ctx.fillRect(-6, -3, 12, 6);
    ctx.restore();
  }
  function drawScene(T) {
    // небо + дождь
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#7d868f'); sky.addColorStop(1, '#a3abb2');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(180,200,220,0.35)'; ctx.lineWidth = 1;
    for (let i = 0; i < 70; i++) {
      const rx = (i * 137 + T * 260 + i * i * 13) % W, ry = (i * 89 + T * 540) % H;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 3, ry + 12); ctx.stroke();
    }
    // земля кладбища
    ctx.fillStyle = '#4a5238'; ctx.fillRect(0, GY, W, H - GY);
    ctx.fillStyle = '#3f462f'; ctx.fillRect(0, GY, W, 6);
    // дальние могилы с крестами
    ctx.fillStyle = '#43492f';
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.ellipse(60 + i * 190, GY + 34, 34, 9, 0, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#5a4a30';
    for (let i = 0; i < 5; i++) { ctx.fillRect(58 + i * 190, GY - 6, 4, 22); ctx.fillRect(51 + i * 190, GY + 0, 18, 4); }
    // могила (яма)
    ctx.fillStyle = '#2a2418';
    ctx.beginPath(); ctx.ellipse(770, GY + 10, 78, 16, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#1c1810';
    ctx.beginPath(); ctx.ellipse(770, GY + 10, 64, 11, 0, 0, 7); ctx.fill();
  }
  function crowd(T) {
    fig(140, 452, 1.15, '#1c2a4a', '#d8a878', false, true);   // СОБР
    fig(185, 456, 1.05, '#1c2a4a', '#c89a68', false, true);   // СОБР 2
    fig(240, 454, 1.15, '#c86a8a', '#d8a878', true);          // мама 😳
    fig(295, 456, 1.1, '#c8b030', '#c89a68', false);          // 12-й работник (жилет)
    fig(348, 455, 1.05, '#e8e8e8', '#c89a68', false);         // клерк OfficeX
    // поп (с книжкой)
    fig(410, 454, 1.15, '#141414', '#d8b890', false);
    ctx.fillStyle = '#8a6a20'; ctx.fillRect(416, 436, 12, 9);
  }
  function frame() {
    const T = (performance.now() - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'left';
    if (T < 3) { // ТИТР
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#c8b8a0'; ctx.font = '900 34px monospace'; ctx.textAlign = 'center';
      ctx.fillText('⚰️ ПОХОРОНЫ ДИРЕКТОРА', W / 2, 210);
      ctx.fillStyle = '#888078'; ctx.font = '700 19px monospace';
      ctx.fillText('КЛАДБИЩЕ Г. КУПИНО · 23.12.2026 · 14:00', W / 2, 258);
      ctx.fillStyle = '#666660'; ctx.font = 'italic 16px monospace';
      ctx.fillText('присутствуют: СОБР, мама, 12-й работник, клерк OfficeX', W / 2, 330);
      ctx.fillText('тушёнку в гроб не поместилась целиком', W / 2, 356);
    } else {
      drawScene(T);
      crowd(T);
      ctx.fillStyle = 'rgba(20,20,24,0.55)'; ctx.fillRect(0, 505, W, 35);
      ctx.fillStyle = '#d8d0c0'; ctx.font = '700 16px monospace'; ctx.textAlign = 'center';
      if (T < 8) { // НЕСУТ ГРОБ
        const p = Math.min(1, (T - 3) / 5);
        const cx = 1150 - p * 380;
        const bob = Math.sin(T * 7) * 2;
        coffin(cx, 442 + bob, 0.9);
        fig(cx - 70, 452 + Math.sin(T * 7) * 2, 1.05, '#1c2a4a', '#c89a68', false, true);
        fig(cx + 70, 452 + Math.cos(T * 7) * 2, 1.05, '#1c2a4a', '#c89a68', false, true);
        ctx.fillText('гроб несли два СОБРа — бесплатно, по протоколу', W / 2, 527);
      } else if (T < 13) { // ОПУСКАЮТ
        const p = Math.min(1, (T - 8) / 5);
        coffin(770, 442 + p * 62, 0.9);
        const st = Math.floor(T);
        if (st % 2 === 0 && lastToll < st) { lastToll = st; toll(); }
        ctx.fillText('🔊 колокол. мама плачет. СОБР отдал честь', W / 2, 527);
      } else if (T < 17) { // ЗЕМЛЯ
        coffin(770, 504, 0.9);
        // лопаты земли
        for (let i = 0; i < 10; i++) {
          const pt = ((T * 1.4 + i * 0.1) % 1);
          const dx = 350 + (770 - 350) * pt, dy = 320 + pt * pt * 165 + Math.sin(i * 2) * 10;
          ctx.fillStyle = '#4a3a22';
          ctx.beginPath(); ctx.arc(dx, dy, 3.5, 0, 7); ctx.fill();
        }
        ctx.fillStyle = '#4a3a22';
        ctx.beginPath(); ctx.ellipse(770, GY + 8, 80, 8 + (T - 13) * 3, 0, Math.PI, 0); ctx.fill();
        ctx.fillText('земля. сверху — три банки тушёнки (все, что влезли)', W / 2, 527);
      } else { // ПАМЯТНИК
        const p = Math.min(1, (T - 17) / 2.5);
        const sy = GY + 46 - p * 86;
        ctx.fillStyle = '#5a5a5e';
        ctx.fillRect(720, sy, 100, GY + 8 - sy);
        ctx.fillRect(708, GY + 2, 124, 8);
        ctx.fillStyle = '#e8e0d0'; ctx.font = '900 17px monospace'; ctx.textAlign = 'center';
        ctx.fillText('ДИРЕКТОР', 770, sy + 26);
        ctx.font = '700 13px monospace';
        ctx.fillText('20.12.2026', 770, sy + 46);
        ctx.fillStyle = '#ffb0a0'; ctx.font = '700 11px monospace';
        ctx.fillText('ТУШЁНКА НЕ ПОМОГЛА', 770, sy + 62);
        // венки
        ctx.strokeStyle = '#3a5a2a'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.ellipse(640, 452, 24, 30, 0, 0, 7); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(900, 452, 24, 30, 0, 0, 7); ctx.stroke();
        ctx.fillStyle = '#c82020'; ctx.font = '700 11px monospace';
        ctx.fillText('СОБР', 640, 456);
        ctx.fillText('ТУШЁНКА', 900, 456);
        // банки на могиле
        can(748, 470, 0.1); can(770, 474, -0.2); can(792, 470, 0.15);
        if (T > 20) {
          const al = Math.min(1, (T - 20) / 2);
          ctx.fillStyle = 'rgba(0,0,0,' + (al * 0.45) + ')'; ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = 'rgba(232,224,208,' + al + ')'; ctx.font = '900 36px monospace'; ctx.textAlign = 'center';
          ctx.fillText('ПРОЩАЙ, ДИРЕКТОР', W / 2, 240);
          ctx.fillStyle = 'rgba(150,140,130,' + al + ')'; ctx.font = 'italic 17px monospace';
          ctx.fillText('он был тупой, но наш', W / 2, 286);
        } else ctx.fillText('памятник. венки. тушёнка как вечный огонь', W / 2, 527);
      }
    }
    if (!closed) raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
}

// 💀 dirded — КАТСЦЕНА: падение директора с 12 этажа ТЦ «Пётр» (canvas-анимация)
function playDirdedCutscene() {
  if (document.getElementById('dirded-overlay')) return;
  const ov = document.createElement('div');
  ov.id = 'dirded-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:99998;background:#000;display:flex;align-items:center;justify-content:center;';
  const cv = document.createElement('canvas');
  cv.width = 960; cv.height = 540;
  cv.style.cssText = 'width:min(100vw,177.7vh);height:min(100vh,56.25vw);';
  ov.appendChild(cv);
  const cap = document.createElement('div');
  cap.textContent = '💀 КАТСЦЕНА · ПАДЕНИЕ ДИРЕКТОРА · 20.12.2026 13:33:41 — Esc / клик: закрыть';
  cap.style.cssText = 'position:absolute;top:14px;left:50%;transform:translateX(-50%);color:#ff5050;font:700 13px monospace;background:rgba(0,0,0,.7);padding:6px 12px;border:1px solid #ff5050;border-radius:4px;letter-spacing:1px;white-space:nowrap;z-index:2;';
  ov.appendChild(cap);
  document.body.appendChild(ov);
  // 🔊 звук боди-камеры (запись с Диска): удар в файле на 5.9с, в катсцене на T=8.2 → старт на T=2.3, конец звука ~T=14.4
  const au = document.createElement('audio');
  au.src = 'videos/dirded-fall.m4a?v=150';
  au.preload = 'auto';
  ov.appendChild(au);
  let soundStarted = false;
  const ctx = cv.getContext('2d');
  const W = 960, H = 540, GY = 480;
  let raf = 0, closed = false;
  const t0 = performance.now();
  // банки тушёнки: физика
  const cans = [];
  for (let i = 0; i < 14; i++) cans.push({ dx: (Math.random() - 0.5) * 60, dy: (Math.random() - 0.5) * 40, x: 0, y: 0, vx: (Math.random() - 0.5) * 320, vy: -60 - Math.random() * 160, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12, free: false, ground: false, bounces: 0 });
  const dust = [];
  let poolW = 0, impactT = -1, lastTs = 0;
  function closeIt() { if (closed) return; closed = true; if (raf) cancelAnimationFrame(raf); try { au.pause(); } catch (e) {} ov.remove(); window.removeEventListener('keydown', escH, true); try { showMsg('💀 запись завершена. тушёнка не помогла. вот тупой.'); } catch (e) {} }
  const escH = (e) => { if (e.code === 'Escape' || e.code === 'KeyE') { e.stopPropagation(); closeIt(); } };
  window.addEventListener('keydown', escH, true);
  ov.addEventListener('click', closeIt);
  function drawDir(x, y, ang, holding, sc, noHead) {
    sc = sc || 1;
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.scale(sc, sc);
    ctx.fillStyle = '#1c2340'; ctx.fillRect(-16, -6, 32, 44); // пиджак
    if (!noHead) {
      ctx.fillStyle = '#d8a878'; ctx.fillRect(-11, -34, 22, 24); // голова
      ctx.fillStyle = '#2a2018'; ctx.fillRect(-13, -42, 26, 10); // волосы
    }
    ctx.fillStyle = '#161c34'; ctx.fillRect(-24, 36, 12, 36); ctx.fillRect(12, 36, 12, 36); // ноги
    ctx.fillStyle = '#1c2340'; ctx.fillRect(-28, -2, 11, 32); ctx.fillRect(17, -2, 11, 32); // руки
    if (holding) { ctx.fillStyle = '#c8a43c'; ctx.fillRect(22, 28, 13, 15); }
    ctx.restore();
  }
  function drawCan(x, y, rot) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = '#c8a43c'; ctx.fillRect(-7, -10, 14, 20);
    ctx.fillStyle = '#8a6f22'; ctx.fillRect(-7, -3, 14, 6);
    ctx.restore();
  }
  function facade(x, w, topY, winShift) {
    ctx.fillStyle = '#9aa2ac'; ctx.fillRect(x, topY, w, GY - topY);
    ctx.fillStyle = '#7d848d'; ctx.fillRect(x, topY, 8, GY - topY); ctx.fillRect(x + w - 8, topY, 8, GY - topY);
    for (let f = 0; f < 12; f++) {
      const wy = 74 + f * 32 + (winShift || 0);
      if (wy < topY - 20 || wy > GY - 10) continue;
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = (f === 11) ? '#f2d060' : '#3a4a58'; // 12 этаж светится
        ctx.fillRect(x + 22 + k * ((w - 44) / 4) + 6, wy, (w - 44) / 4 - 14, 20);
      }
    }
    ctx.fillStyle = '#1a3a6a'; ctx.fillRect(x + 10, 30, w - 20, 26);
    ctx.fillStyle = '#ffd870'; ctx.font = '900 20px monospace'; ctx.textAlign = 'center';
    ctx.fillText('ТЦ ПЁТР', x + w / 2, 49);
  }
  function tsText(T) {
    const secs = 13 * 3600 + 33 * 60 + 41 + Math.max(0, T - 2) * 2.2;
    const hh = Math.floor(secs / 3600), mm = Math.floor(secs / 60) % 60, ss = Math.floor(secs) % 60;
    return '20.12.2026  ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }
  function frame() {
    const T = (performance.now() - t0) / 1000;
    lastTs = T;
    if (!soundStarted && T >= 2.3) { soundStarted = true; try { au.currentTime = 0; } catch (e) {} const pp = au.play(); if (pp && pp.catch) pp.catch(() => { au.muted = true; au.play().catch(() => {}); }); }
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'left';
    if (T < 2.2) { // ТИТР
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ff5050'; ctx.font = '900 30px monospace'; ctx.textAlign = 'center';
      ctx.fillText('📹 КАМЕРА №12 · ТЦ «ПЁТР» · 12 ЭТАЖ', W / 2, 200);
      ctx.fillStyle = '#cccccc'; ctx.font = '700 20px monospace';
      ctx.fillText('20.12.2026  13:33:41', W / 2, 245);
      ctx.fillStyle = '#888888'; ctx.font = 'italic 17px monospace';
      ctx.fillText('он собрал 42 банки тушёнки и решил выйти через окно', W / 2, 320);
    } else if (T < 4.2) { // ОКНО 12 ЭТАЖА
      ctx.fillStyle = '#9aa2ac'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#7d848d'; ctx.fillRect(0, 0, 40, H); ctx.fillRect(W - 40, 0, 40, H);
      ctx.fillStyle = '#2a2e33'; ctx.fillRect(320, 110, 320, 330); // рама
      ctx.fillStyle = '#5f7d94'; ctx.fillRect(336, 126, 288, 298); // стекло
      ctx.fillStyle = '#3a3e44'; ctx.fillRect(336, 400, 288, 24); // подоконник изнутри
      // банки стопкой у окна
      for (let i = 0; i < 8; i++) drawCan(360 + (i % 4) * 22, 396 - Math.floor(i / 4) * 22, 0);
      drawDir(480, 330, 0, true, 1.15);
      ctx.fillStyle = '#ff5050'; ctx.font = '700 20px monospace'; ctx.textAlign = 'left';
      ctx.fillText(tsText(T), 56, 50);
      ctx.fillStyle = '#ffd870'; ctx.font = '700 16px monospace'; ctx.textAlign = 'center';
      ctx.fillText('13:33:52 — он открыл окно. в протоколе: «вышел через окно»', W / 2, 505);
    } else if (T < 8.2) { // ПАДЕНИЕ
      const p = Math.min(1, (T - 4.2) / 4);
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#aebfca'); sky.addColorStop(1, '#cdd6dc');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
      facade(90, 260, 40, 0);
      ctx.fillStyle = '#55585d'; ctx.fillRect(0, GY, W, H - GY); // земля
      const py = 120 + p * p * 300;
      drawDir(600, py, p * 9, false, 1.15);
      // банки летят вокруг
      for (const c of cans) {
        if (!c.free) { c.free = true; c.x = 600 + c.dx; c.y = py + c.dy; }
        if (!c.ground) {
          c.vy += 900 * 0.016; c.x += c.vx * 0.016; c.y += c.vy * 0.016; c.rot += c.vr * 0.016;
          if (c.y >= GY - 8) { c.y = GY - 8; if (c.bounces < 1) { c.vy = -c.vy * 0.35; c.vx *= 0.5; c.bounces++; } else { c.ground = true; c.rot = 0; } }
        }
        drawCan(c.x, c.y, c.rot);
      }
      const fl = 12 - Math.floor(p * 12.9);
      ctx.fillStyle = '#c0272d'; ctx.font = '900 44px monospace'; ctx.textAlign = 'center';
      ctx.fillText(fl > 0 ? 'ЭТАЖ ' + fl : 'ЗЕМЛЯ!', 780, 120);
      ctx.fillStyle = '#ff5050'; ctx.font = '700 20px monospace'; ctx.textAlign = 'left';
      ctx.fillText(tsText(T), 56, 50);
    } else if (T < 12.6) { // УДАР + ГОЛОВА
      if (impactT < 0) impactT = T;
      const it = T - impactT;
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#aebfca'); sky.addColorStop(1, '#cdd6dc');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
      facade(90, 260, 40, 0);
      ctx.fillStyle = '#55585d'; ctx.fillRect(0, GY, W, H - GY);
      // вспышка
      if (it < 0.2) { ctx.fillStyle = 'rgba(255,255,255,' + (0.85 - it * 4) + ')'; ctx.fillRect(0, 0, W, H); }
      // пыль
      if (dust.length === 0) for (let i = 0; i < 16; i++) dust.push({ x: 600 + (Math.random() - 0.5) * 160, r: 6 + Math.random() * 14, vx: (Math.random() - 0.5) * 120, a: 0.55 });
      ctx.fillStyle = '#8a8d90';
      for (const d of dust) { d.x += d.vx * 0.016; d.r += 26 * 0.016; d.a = Math.max(0, d.a - 0.012); ctx.globalAlpha = d.a; ctx.beginPath(); ctx.arc(d.x, GY - d.r * 0.4, d.r, 0, 7); ctx.fill(); }
      ctx.globalAlpha = 1;
      // лужа
      poolW = Math.min(150, it * 90);
      ctx.fillStyle = '#6a0e12'; ctx.beginPath(); ctx.ellipse(610, GY + 12, poolW, 14, 0, 0, 7); ctx.fill();
      drawDir(600, GY - 16, 1.35, false, 1.15, T >= 10.0);
      // 💀 второй глухой удар (в звуке на 7.7с → T=10.0): ГОЛОВА ОТОЛЕЛА
      if (T >= 10.0) {
        if (T < 10.15) { ctx.fillStyle = 'rgba(255,255,255,' + Math.max(0, 0.5 - (T - 10) * 3.3) + ')'; ctx.fillRect(0, 0, W, H); }
        const hf = Math.min(1, (T - 10.0) / 1.3);
        const hx = 620 + 150 * hf, hy = GY - 12 - 170 * hf * (1 - hf) * 2, hr = hf * 9;
        ctx.fillStyle = '#7a1014'; ctx.fillRect(612, GY + 6, Math.max(2, hx - 612), 3); // кровавый след
        ctx.save(); ctx.translate(hx, hy); ctx.rotate(hr);
        ctx.fillStyle = '#d8a878'; ctx.fillRect(-9, -11, 18, 20);
        ctx.fillStyle = '#2a2018'; ctx.fillRect(-11, -17, 22, 8);
        ctx.restore();
        ctx.fillStyle = '#ff2020'; ctx.font = '900 26px monospace'; ctx.textAlign = 'center';
        ctx.fillText('ВТОРОЙ ГЛУХОЙ УДАР: ГОЛОВА ОТОЛЕЛА', W / 2, 150);
      }
      for (const c of cans) if (c.ground) drawCan(c.x, c.y, c.rot);
      ctx.fillStyle = '#ff5050'; ctx.font = '700 20px monospace'; ctx.textAlign = 'left';
      ctx.fillText('20.12.2026  13:34:00', 56, 50);
      if (it > 0.5) {
        ctx.fillStyle = (Math.floor(it * 3) % 2) ? '#ff2020' : '#701010'; ctx.font = '900 34px monospace'; ctx.textAlign = 'center';
        ctx.fillText('СИГНАЛ ПОТЕРЯН', W / 2, 100);
      }
    } else { // ФИНАЛЬНАЯ КАРТОЧКА
      if (impactT < 0) impactT = 8.2;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff2020'; ctx.font = '900 46px monospace';
      ctx.fillText('ТУШЁНКА НЕ ПОМОГЛА', W / 2, 220);
      ctx.fillStyle = '#ffffff'; ctx.font = '900 26px monospace';
      ctx.fillText('ДИРЕКТОР УМЕР НА МЕСТЕ', W / 2, 285);
      ctx.fillStyle = '#ff5050'; ctx.font = '900 20px monospace';
      ctx.fillText('второй глухой удар: ГОЛОВА ОТОЛЕЛА', W / 2, 322);
      ctx.fillStyle = '#888888'; ctx.font = 'italic 18px monospace';
      ctx.fillText('официальный комментарий: вот тупой.', W / 2, 350);
      ctx.fillStyle = '#444444'; ctx.font = '700 14px monospace';
      ctx.fillText('конец катсцены. конец директора.', W / 2, 420);
      if (Math.floor(T * 2) % 2) { ctx.fillStyle = '#ff2020'; ctx.beginPath(); ctx.arc(60, 60, 9, 0, 7); ctx.fill(); ctx.font = '900 16px monospace'; ctx.textAlign = 'left'; ctx.fillText('REC', 78, 66); }
    }
    if (T >= 15.5) { closeIt(); return; }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
}

function updateDirector(n, dt) {
  const ses2 = chaseSession;
  n.animT += dt;
  const m = n.mesh;
  const l = m.userData.limbs;
  if (n.execT !== undefined && n.execT >= 0) {
    n.execT += dt;
    m.position.set(EXEC_POS.x, n.gone2 ? 0.6 : 0, EXEC_POS.z - 1.4);
    if (l && !n.gone2) { l.armL.rotation.x = 2.6; l.armR.rotation.x = 2.6; } // привязан, руки за стулом
    if (!n.e1 && n.execT > 1.2) { n.e1 = 1; showMsg('👮 Полицейский: «Вас убьют за 2.29 Терсвенный Выговор и 4.55 Терсевнный выговор. Ваши последние слова?»'); }
    if (!n.e2 && n.execT > 4.2) { n.e2 = 1; showMsg('😱 ДИРЕКТОР: «Я все заплач-»'); }
    if (!n.e3 && n.execT > 5.2) { n.e3 = 1; playShot('pistol'); showMsg('🔫 Полицейский стреляет в РУКУ!'); m.rotation.z = 0.25; }
    if (!n.e4 && n.execT > 6.6) { n.e4 = 1; showMsg('😫 ДИРЕКТОР: «Не надо!»'); }
    if (!n.e5 && n.execT > 8.4) {
      n.e5 = 1;
      playShot('pistol'); flashScreen(); playBoom();
      m.rotation.x = -Math.PI / 2;
      n.gone2 = true;
      showMsg('🔫 Полицейский стреляет в ГОЛОВУ. Директор погиб.');
    }
    if (n.execT > 9.6 && !n.gone) {
      n.gone = true;
      // тело директора остаётся лежать в здании казни (не удаляем NPC)
      addCoins(2500);
      showMsg('💀 Казнь директора. Государство благодарит (+2500)');
      tsmAlert('crit', 'TSGES · СРОЧНО', '💀 ДИРЕКТОР ПОГИБ', 'Казнь в здании казни (Купино). Полицейский: «Вас убьют за 2.29 Терсвенный Выговор и 4.55 Терсевнный выговор». Последние слова: «Я все заплач-». Выстрел в руку, выстрел в голову. Присутствовали: СОБР, Полиция, МОПР, МРСБ. Улики: камера ТЦ «Пётр» (20.12.2026, 12:56:09) — директор напал с ОРУЖИЕМ на людей. Содействие: +2500 монет.', true);
      try { NEWS_ITEMS.unshift('ДИРЕКТОР ПОГИБ: ВЫГОРОВЫ НА 2.29 И 4.55 ТЕРСВЕННЫХ. ПОСЛЕДНИЕ СЛОВА: «Я ВСЕ ЗАПЛАЧ-». КАМЕРЫ ТЦ «ПЁТР» (20.12.2026 12:56:09) ПОДТВЕРДИЛИ: ВООРУЖЁННОЕ НАПАДЕНИЕ НА ЛЮДЕЙ. 💀'); } catch (e) {}
    }
    return;
  }
  if (n.arrested) {
    n.arrestT += dt;
    if (l) { l.armL.rotation.x = -2.6; l.armR.rotation.x = -2.6; } // руки за спину — наручники
    m.rotation.y += dt * 0.8;
    if (n.arrestT > 3.5 && !n.gone) {
      n.gone = true;
      const pd = player.pos.distanceTo(m.position);
      removeNPC(n);
      for (let i = npcs.length - 1; i >= 0; i--) if (npcs[i] && npcs[i].type === 'chasecop' && !npcs[i].dead) removeNPC(npcs[i]);
      chaseState = 'done';
      if (S.started && S.map === 'world' && pd < 30) { addCoins(1000); showMsg('🏅 Содействие погоне: +1000 монет'); }
      tsmAlert('crit', 'TSGES · СРОЧНО', '⛓ ДИРЕКТОР АРЕСТОВАН В FENCECORP', 'Операцию провели СОБР, Полиция, МОПР и Международная Розыскная Служба Безопасности (МРСБ). Директор передан следствию. Сожжённый паспорт TSG изъят у моря Оста. Журнал прогулов спасён.', true);
      showMsg('💬 Терминал: напиши spawnkazn — казнь директора в здании казни');
      try { NEWS_ITEMS.unshift('ДИРЕКТОР АРЕСТОВАН В FENCECORP. ОПЕРАЦИЮ ПРОВЕЛИ СОБР, ПОЛИЦИЯ, МОПР И МРСБ.'); } catch (e) {}
    }
    return;
  }
  if (n.fleeT >= 0) {
    // бежит от игрока
    n.fleeT += dt;
    const dx = m.position.x - player.pos.x, dz = m.position.z - player.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    m.rotation.y = Math.atan2(dx, dz);
    if (l) { const sw = Math.sin(n.animT * 12) * 0.8; l.armL.rotation.x = -sw; l.armR.rotation.x = sw; l.legL.rotation.x = sw; l.legR.rotation.x = -sw; }
    m.position.x += dx / d * 3.4 * dt;
    m.position.z += dz / d * 3.4 * dt;
    if (n.fleeT > 4 && !n.gone) {
      n.gone = true;
      removeNPC(n);
      chaseState = 'tomorrow';
      showMsg('🏃 Директор снова сбежал! Но теперь мы знаем: завтра он будет в FenceCorp.');
      tsmAlert('warn', 'TSGES · СРОЧНО', '🏃 ДИРЕКТОР УШЁЛ ОТ ПОГОНИ', 'Локация 4662N°555°N54N у моря Оста пуста. Перехват: «Завтра — FenceCorp». СОБР, Полиция, МОПР и МРСБ переносят операцию.', false);
      try { NEWS_ITEMS.unshift('ДИРЕКТОР УШЁЛ ОТ ПОГОНИ У МОРЯ ОСТА. ЗАВТРА ОН БУДЕТ В FENCECORP (КУПИНО).'); } catch (e) {}
      setTimeout(() => { if (chaseSession === ses2 && chaseState === 'tomorrow') startChaseTomorrow(); }, 90000);
    }
    return;
  }
  // бродит у моря Оста
  const dp = Math.hypot(player.pos.x - m.position.x, player.pos.z - m.position.z);
  if (dp < 7 && !n.sobrHold) {
    n.fleeT = 0;
    showMsg('😨 ДИРЕКТОР: «Вы?! Камера в ТЦ «Пётр»?! Это было 20.12.2026, в 12:56:09... Я НИ В ЧЁМ НЕ ВИНОВАТ! ...ладно, ВИНОВАТ. Я сжёг паспорт — меня нет в системе! БЕГУ!»');
    return;
  }
  n.phase += dt;
  const tx = TENT_POS.x + 1 + Math.sin(n.phase * 0.35) * 2.5, tz = TENT_POS.z + 2 + Math.cos(n.phase * 0.28) * 2; // бродит у палатки
  const dx = tx - m.position.x, dz = tz - m.position.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.3) {
    m.rotation.y = Math.atan2(dx, dz);
    m.position.x += dx / d * 1.1 * dt;
    m.position.z += dz / d * 1.1 * dt;
  }
  if (l) { const sw = Math.sin(n.animT * 6) * 0.4; l.armL.rotation.x = sw; l.armR.rotation.x = -sw; l.legL.rotation.x = -sw * 0.7; l.legR.rotation.x = sw * 0.7; }
}

function buildChaseLandmarks() {
  // МОРЕ ОСТА — вода + таблички + сожжённый паспорт TSG
  const sea = new THREE.Mesh(new THREE.BoxGeometry(20, 0.16, 16), new THREE.MeshStandardMaterial({ color: 0x2a6a9a, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 }));
  sea.position.set(OST_SEA.x, 0.08, OST_SEA.z);
  const seaSign = makeSign('МОРЕ ОСТА · РЯДОМ С ОБЬ', 0x0a2a4a, 0x8ad8ff);
  seaSign.scale.set(0.5, 0.5, 1);
  seaSign.position.set(OST_SEA.x + 8, 2.6, OST_SEA.z - 6);
  const coordSign = makeSign('4662N°555°N54N', 0x1a1a2a, 0xffe08a);
  coordSign.scale.set(0.4, 0.4, 1);
  coordSign.position.set(OST_SEA.x - 8, 2.2, OST_SEA.z + 6);
  const passport = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.5), new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 1, emissive: 0x7a2a08, emissiveIntensity: 0.35 }));
  passport.position.set(OST_SEA.x + 3, 0.13, OST_SEA.z - 4);
  passport.rotation.y = 0.7;
  const passSign = makeSign('ПАСПОРТ TSG · СЖЖЁН 🔥', 0x2a1a0a, 0xffa84a);
  passSign.scale.set(0.35, 0.35, 1);
  passSign.position.set(OST_SEA.x + 3, 1.4, OST_SEA.z - 4);
  const burn = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, 0.1, 10), new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 1 }));
  burn.position.set(OST_SEA.x + 3, 0.06, OST_SEA.z - 4);
  // улика: камера ТЦ «Пётр» с записью 20.12.2026 12:56:09 (директор — террорист)
  const camBody = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.9), new THREE.MeshStandardMaterial({ color: 0x2a2a34, roughness: 0.5, metalness: 0.6 }));
  camBody.position.set(OST_SEA.x + 5.4, 2.5, OST_SEA.z - 4);
  camBody.rotation.y = -0.5;
  const camPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.5, 0.08), new THREE.MeshStandardMaterial({ color: 0x44444e, roughness: 0.6, metalness: 0.5 }));
  camPost.position.set(OST_SEA.x + 5.4, 1.25, OST_SEA.z - 4);
  const camLed = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff2020, emissiveIntensity: 2 }));
  camLed.position.set(OST_SEA.x + 5.4, 2.68, OST_SEA.z - 4.45);
  const camSign = makeSign('КАМЕРЫ ТЦ «ПЁТР» · 20.12.2026 12:56:09 · ВООРУЖЁННОЕ НАПАДЕНИЕ: ДИРЕКТОР 💀', 0x1a0a0a, 0xff6a6a);
  camSign.scale.set(0.34, 0.34, 1);
  camSign.position.set(OST_SEA.x + 5.4, 3.3, OST_SEA.z - 4);
  // ПРОКЛЯТАЯ КАССЕТА — лежит у камер ТЦ «Пётр», запись 20.12.2026 12:56:09
  const ccursed = buildCursedCassette();
  ccursed.position.set(OST_SEA.x + 4.2, 0, OST_SEA.z - 2.6);
  ccursed.rotation.y = 0.9;
  worldGroup.add(ccursed);
  worldGroup.add(sea, seaSign, coordSign, passport, passSign, burn, camBody, camPost, camLed, camSign);
  // ПАЛАТКА БЕГЛЕЦА — здесь директор прячется в лесу
  const txp = TENT_POS.x, tzp = TENT_POS.z;
  const tent = new THREE.Mesh(new THREE.ConeGeometry(2.3, 2.6, 4), new THREE.MeshStandardMaterial({ color: 0xb85c20, roughness: 0.85 }));
  tent.position.set(txp, 1.3, tzp);
  tent.rotation.y = Math.PI / 4;
  const tentEntr = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.6), new THREE.MeshStandardMaterial({ color: 0x14100c, side: THREE.DoubleSide }));
  tentEntr.position.set(txp, 0.8, tzp + 1.62);
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.22, 1.8), new THREE.MeshStandardMaterial({ color: 0x4a6a3a, roughness: 0.9 }));
  bag.position.set(txp, 0.12, tzp - 0.2);
  const tin = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.14, 8), new THREE.MeshStandardMaterial({ color: 0x8a8a90, metalness: 0.6, roughness: 0.4 }));
  tin.position.set(txp + 0.6, 0.08, tzp - 0.9); // банка тушёнки
  const tentSign = makeSign('ПАЛАТКА БЕГЛЕЦА · 4662N°555°N54N', 0x2a1a0a, 0xffc86a);
  tentSign.scale.set(0.34, 0.34, 1);
  tentSign.position.set(txp, 3.4, tzp);
  // костёр рядом
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 6), new THREE.MeshStandardMaterial({ color: 0xff8a20, emissive: 0xff6a10, emissiveIntensity: 2 }));
  flame.position.set(txp + 2.4, 0.45, tzp + 2.6);
  const flame2 = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 6), new THREE.MeshStandardMaterial({ color: 0xffd860, emissive: 0xffc830, emissiveIntensity: 3 }));
  flame2.position.set(txp + 2.4, 0.6, tzp + 2.6);
  const stoneM = new THREE.MeshStandardMaterial({ color: 0x5a5a60, roughness: 1 });
  const st1 = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), stoneM); st1.position.set(txp + 2.1, 0.12, tzp + 2.3);
  const st2 = st1.clone(); st2.position.set(txp + 2.7, 0.12, tzp + 2.5);
  const st3 = st1.clone(); st3.position.set(txp + 2.4, 0.12, tzp + 2.9);
  const fireLight = new THREE.PointLight(0xff8a30, 6, 9, 1.8);
  fireLight.position.set(txp + 2.4, 0.9, tzp + 2.6);
  worldGroup.add(tent, tentEntr, bag, tin, tentSign, flame, flame2, st1, st2, st3, fireLight);
  // FENCECORP — офис + фирменная ограда + образцы заборов у входа
  const fx = FENCECORP.x, fz = FENCECORP.z;
  const g = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.7 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.2, 9.5), new THREE.MeshStandardMaterial({ color: 0x9a9284, roughness: 0.6 }));
  floor.position.set(fx, 0.1, fz);
  const wN = new THREE.Mesh(new THREE.BoxGeometry(8.6, 3.4, 0.5), wallM); wN.position.set(fx, 1.7, fz - 4.25);
  const wW = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 8.6), wallM); wW.position.set(fx - 4.25, 1.7, fz);
  const wE = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 8.6), wallM); wE.position.set(fx + 4.25, 1.7, fz);
  const wS1 = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3.4, 0.5), wallM); wS1.position.set(fx - 2.9, 1.7, fz + 4.25);
  const wS2 = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3.4, 0.5), wallM); wS2.position.set(fx + 2.9, 1.7, fz + 4.25);
  const wS3 = new THREE.Mesh(new THREE.BoxGeometry(3, 1, 0.5), wallM); wS3.position.set(fx, 2.9, fz + 4.25); // перемычка над входом
  const roof = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.4, 10.2), new THREE.MeshStandardMaterial({ color: 0x5a6a7a, roughness: 0.8 }));
  roof.position.set(fx, 3.6, fz);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.4), new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffd890, emissiveIntensity: 0.7 }));
  lamp.position.set(fx, 3.3, fz);
  const signFc = makeSign('FENCECORP · ЗАБОРЫ ПОД КЛЮЧ', 0x1a2a1a, 0x9aff9a);
  signFc.scale.set(0.5, 0.5, 1);
  signFc.position.set(fx, 4.4, fz + 5);
  g.add(floor, wN, wW, wE, wS1, wS2, wS3, roof, lamp);
  // фирменная ограда по периметру участка, ворота с юга
  const fenceM = new THREE.MeshStandardMaterial({ color: 0x8a9aa8, metalness: 0.5, roughness: 0.5 });
  const fenceRun = (px, pz, len, along) => {
    const f = new THREE.Mesh(new THREE.BoxGeometry(along ? len : 0.15, 1.8, along ? 0.15 : len), fenceM);
    f.position.set(px, 0.9, pz);
    g.add(f);
  };
  fenceRun(fx, fz - 8, 16, true); fenceRun(fx - 8, fz, 16, false); fenceRun(fx + 8, fz, 16, false);
  fenceRun(fx - 6, fz + 8, 4, true); fenceRun(fx + 6, fz + 8, 4, true);
  // образцы заборов у ворот (не заборы, а товар!)
  const sample1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 0.12), new THREE.MeshStandardMaterial({ color: 0xd88020, roughness: 0.7 }));
  sample1.position.set(fx - 4.5, 0.75, fz + 10.5); sample1.rotation.z = 0.08;
  const sample2 = sample1.clone(); sample2.position.x = fx - 6.8; sample2.rotation.z = -0.06;
  const sample3 = sample1.clone(); sample3.material = new THREE.MeshStandardMaterial({ color: 0x8a9aa8, metalness: 0.5, roughness: 0.5 });
  sample3.position.x = fx - 9.1; sample3.rotation.z = 0.05;
  g.add(sample1, sample2, sample3);
  worldGroup.add(g, signFc);
}

// ---------- ПРОТЕСТ В КУПИНО + мебель в жилых домах Купино ----------
const PROTEST_SLOGANS = ['ДАЙ ПЕЛЬМЕНЕЙ!', 'ВЕРНИ 120-Й ГЕНЕРАТОР!', 'МЫ ПРОТИВ БОМБ!', 'ХЛЕБ ПОДОРОЖАЛ!', 'ВЕРНИ БОССА В ОТПУСК!', 'КУПИНО = СИЛА!'];
let protestChantT = 6;
let protestAlerted = false;

function spawnProtestNpcs() {
  // протестующие на дороге у здания Президента
  const spots = [[182, 122], [186, 124], [190, 122], [194, 124], [184, 127], [188, 128], [192, 127], [196, 121]];
  const cols = [0xd8b040, 0xd85a5a, 0x5a7ad8, 0x5ad8a0];
  let k = 0;
  for (const [px, pz] of spots) {
    const mesh = buildHumanoid({ shirt: cols[k % 4], pants: 0x2a2a2e, hair: 0x2c2c2c });
    const tag = makeSign(PROTEST_SLOGANS[k % PROTEST_SLOGANS.length], 0xf0f0f0, 0x1a1a1a);
    tag.scale.set(0.0026, 0.0026, 1);
    tag.position.set(0, 2.3, 0);
    mesh.add(tag);
    mesh.position.set(px, 0, pz);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'protester', phase: rand(0, 6), animT: rand(0, 6) });
    k++;
  }
  // большие баннеры на площади
  const poleM = new THREE.MeshStandardMaterial({ color: 0x8a8a84, roughness: 0.8 });
  const mkBanner = (text, x, z) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 6), poleM);
    pole.position.set(x, 1.5, z);
    const s = makeSign(text, 0xd85a5a, 0xffffff);
    s.position.set(x, 3.1, z);
    worldGroup.add(pole, s);
  };
  mkBanner('КУПИНО ХОЧЕТ ПЕЛЬМЕНЕЙ', 183, 125);
  mkBanner('СТАБИЛЬНОСТЬ = ПЕЛЬМЕНИ', 193, 126);
}

function updateProtester(n, dt) {
  n.animT += dt;
  n.mesh.rotation.y = Math.PI + Math.sin(n.animT * 2 + n.phase) * 0.5;
  n.mesh.position.y = Math.abs(Math.sin(n.animT * 4 + n.phase)) * 0.12; // подпрыгивают
  const d = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
  if (!protestAlerted && d < 45) {
    protestAlerted = true;
    tsmAlert('warn', 'TSGES · КУПИНО', '📢 ПРОТЕСТ В КУПИНО', 'Толпа собралась у здания Президента: требуют пельмени, стабильность и возвращение 120-го генератора. Дорога перекрыта. Полиция наблюдает.', false);
  }
  protestChantT -= dt;
  if (protestChantT <= 0 && d < 60) {
    protestChantT = 9 + rand(0, 7);
    showMsg('🗣 Протестующие: «' + PROTEST_SLOGANS[Math.floor(Math.random() * PROTEST_SLOGANS.length)] + '»');
    playWhistle();
  }
}

function buildKupinoHomeStuff() {
  // мебель внутри трёх новых жилых домов Купино
  const homes = [[23, 34, 4, 3], [39, 30, 4, 3], [46, 30, 4, 3]];
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.85 });
  for (const [hi, hj, w, d] of homes) {
    const g = new THREE.Group();
    const bed = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.4, 2.6), woodM); base.position.y = 0.2;
    const pil = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.25, 0.7), new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.9 })); pil.position.set(0, 0.5, -0.85);
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.18, 1.5), new THREE.MeshStandardMaterial({ color: 0x5a7ad8, roughness: 0.8 })); blanket.position.set(0, 0.42, 0.4);
    bed.add(base, pil, blanket);
    const bc = tileCenter(hi + 1, hj + 1);
    bed.position.set(bc.x, 0, bc.z);
    const tC = tileCenter(hi + w - 2, hj + d - 2);
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.0), woodM);
    table.position.set(tC.x, 0.75, tC.z);
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.75, 0.12), woodM);
    leg1.position.set(tC.x - 0.55, 0.37, tC.z - 0.35);
    const leg2 = leg1.clone(); leg2.position.x = tC.x + 0.55; leg2.position.z = tC.z + 0.35;
    const tv = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.1), new THREE.MeshStandardMaterial({ color: 0x1a1a1e, emissive: 0x3a5a8a, emissiveIntensity: 0.4 }));
    tv.position.set(tC.x, 1.05, tC.z);
    g.add(bed, table, leg1, leg2, tv);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    worldGroup.add(g);
  }
}

// 💀 ПАСХАЛКА: тело директора возле ТЦ «Пётр» — упал с 12 этажа, тушёнка не помогла
// 🥟 v3.2.1-PELMEN: магазин «ПЕЛЬМЕНЬ-МЕБЕЛЬ» — мебель из пельменей, наследие смертных пельменей
function buildPelmeniFurniture() {
  const bx = 168, bz = 272;
  const g = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0xcfc4a8, roughness: 0.9 });
  const pelM = new THREE.MeshStandardMaterial({ color: 0xf0e6cf, roughness: 0.75 });
  const doughM = new THREE.MeshStandardMaterial({ color: 0xe8dcbf, roughness: 0.85 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(12, 0.18, 9), new THREE.MeshStandardMaterial({ color: 0x9a8868 }));
  floor.position.set(0, 0.09, 0); g.add(floor);
  const back = new THREE.Mesh(new THREE.BoxGeometry(12, 3.4, 0.35), wallM);
  back.position.set(0, 1.7, -4.4); g.add(back);
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.4, 8.6), wallM);
  left.position.set(-5.85, 1.7, 0); g.add(left);
  const right = left.clone(); right.position.x = 5.85; g.add(right);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.4, 9.8), new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.9 }));
  roof.position.set(0, 3.55, 0); g.add(roof);
  // витрина спереди
  const glass = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.0, 0.12), new THREE.MeshStandardMaterial({ color: 0x253d50, metalness: 0.35, roughness: 0.25, emissive: 0x142535, emissiveIntensity: 0.25 }));
  glass.position.set(-3.4, 1.55, 4.4); g.add(glass);
  const frontR = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.4, 0.35), wallM);
  frontR.position.set(4.4, 1.7, 4.4); g.add(frontR);
  const frontL = new THREE.Mesh(new THREE.BoxGeometry(1.2, 3.4, 0.35), wallM);
  frontL.position.set(-5.2, 1.7, 4.4); g.add(frontL);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.8, 0.35), wallM);
  lintel.position.set(2.9, 3.0, 4.4); g.add(lintel);
  const sign = makeSign('ПЕЛЬМЕНЬ-МЕБЕЛЬ', 0x8a2a1a, 0xffe8b0);
  sign.scale.set(0.75, 0.75, 1);
  sign.position.set(0, 4.35, 4.65); g.add(sign);
  // 🛋️ ДИВАН «ПЕЛЬМЕНЬ» — гигантский пельмень с завитком
  const sofa = new THREE.Group();
  const sofaBody = new THREE.Mesh(new THREE.SphereGeometry(1.5, 14, 10), pelM);
  sofaBody.scale.set(1.5, 0.55, 1.0); sofa.add(sofaBody);
  for (let k = 0; k < 5; k++) { // завитки по краю
    const crimp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), doughM);
    crimp.position.set(-2.0 + k * 1.0, 0.28, 1.05); crimp.scale.set(1, 0.7, 0.5); sofa.add(crimp);
  }
  sofa.position.set(-3.2, 0.6, -2.2);
  const sofaTag = makeSign('ДИВАН «ПЕЛЬМЕНЬ» · 3 БАНКИ ТУШЁНКИ', 0x8a2a1a, 0xffe8b0);
  sofaTag.scale.set(0.0032, 0.0032, 1);
  sofaTag.position.set(0, 1.4, 0);
  sofa.add(sofaTag);
  g.add(sofa);
  // 🪑 КРЕСЛО «ПЕЛЬМЕНЬ»
  const chair = new THREE.Group();
  const chairBody = new THREE.Mesh(new THREE.SphereGeometry(1.0, 12, 9), pelM);
  chairBody.scale.set(1.0, 0.6, 1.0); chair.add(chairBody);
  for (let k = 0; k < 4; k++) {
    const crimp = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), doughM);
    const a = k * Math.PI / 2;
    crimp.position.set(Math.cos(a) * 0.85, 0.15, Math.sin(a) * 0.85); chair.add(crimp);
  }
  chair.position.set(1.2, 0.45, -3.0);
  g.add(chair);
  // стол-скалка и табурет-вареник
  const table = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 1.1), doughM);
  table.position.set(3.6, 0.95, -0.6);
  const legA = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.9, 0.16), doughM);
  legA.position.set(2.6, 0.45, -0.6);
  const legB = legA.clone(); legB.position.x = 4.6; g.add(legA, legB, table);
  const stool = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 9), doughM);
  stool.scale.set(1.2, 0.45, 0.8); stool.position.set(3.6, 0.3, 1.6); g.add(stool); // табурет «вареник»
  // лампа-пельмень на столе
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshStandardMaterial({ color: 0xf0e6cf, emissive: 0xffd890, emissiveIntensity: 0.7 }));
  lamp.position.set(3.2, 1.3, -0.6); g.add(lamp);
  // вывеска-ценник у входа
  const priceSign = makeSign('РАСПРОДАЖА: ВАРЕНЬЕ В ПОДАРОК К КАЖДОМУ ДИВАНУ', 0x2a4a2a, 0xd8ffd8);
  priceSign.scale.set(0.45, 0.45, 1);
  priceSign.position.set(-3.4, 3.9, 4.65); g.add(priceSign);
  const glow = new THREE.PointLight(0xffd890, 1.1, 12, 1.8);
  glow.position.set(0, 2.8, 0);
  g.add(glow);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.position.set(bx, 0, bz);
  g.rotation.y = -0.15;
  worldGroup.add(g);
}
// 😃 v3.1.9-ALIVE: директор ВОСКРЕС — ходит снова, трупа больше нет
let dirLiveSaid = 0, dirLivePaid = false;
function spawnDirectorLive(x, z) {
  const mesh = buildHumanoid({ shirt: 0x2a3358, pants: 0x161c34 });
  const tag = makeSign('ДИРЕКТОР (ЖИВОЙ?!)', 0x1c2340, 0x8aff8a);
  tag.scale.set(0.0032, 0.0032, 1);
  tag.position.set(0, 2.2, 0);
  mesh.add(tag);
  mesh.position.set(x, 0, z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'dirlive', animT: rand(0, 6) });
}
let directorCorpseLooted = false;
function buildDirectorCorpse() {
  const cx = 10 * TILE, cz = 26.5 * TILE, halfD = 2.5 * TILE;
  // 😃 v3.1.9-ALIVE: директор воскрес — труп исчез, он стоит на том же месте как ни в чём не бывало
  spawnDirectorLive(cx - 5.5, cz + halfD + 3.2);
  return;
  const g = new THREE.Group();
  const suitM = new THREE.MeshStandardMaterial({ color: 0x2a3358, roughness: 0.85 }); // тёмно-синий пиджак
  const skinM = new THREE.MeshStandardMaterial({ color: 0xd8a878, roughness: 0.8 });
  const hairM = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.9 });
  const bloodM = new THREE.MeshStandardMaterial({ color: 0x6a0e12, roughness: 1.0 });
  // лежит на спине, головой к ТЦ (на север, к фасаду)
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 0.03, 14), bloodM);
  pool.position.set(0.1, 0.02, 0.35); pool.scale.z = 0.75;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.9), suitM); torso.position.set(0, 0.12, 0.15);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.36), skinM); head.position.set(0, 0.13, -0.55);
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.38), hairM); hair.position.set(0, 0.26, -0.55);
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.8), suitM); armL.position.set(-0.42, 0.1, 0.2);
  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.8), suitM); armR.position.set(0.5, 0.1, 0.55); // рука откинута
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.0), suitM); legL.position.set(-0.16, 0.1, 1.1);
  const legR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.0), suitM); legR.position.set(0.16, 0.1, 1.25);
  // разбитый боди-камер на груди (запись 12.0 изъята как УЛИКА №15)
  const bcam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.08), new THREE.MeshStandardMaterial({ color: 0x101014, roughness: 0.4, emissive: 0x330000, emissiveIntensity: 0.6 }));
  bcam.position.set(-0.14, 0.26, -0.05); bcam.rotation.z = 0.5;
  // 📱 телефон директора — разбился в хлам при падении с 12 этажа (v3.1.5-PHONE)
  const phBodyM = new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.35 });
  const phA = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.1), phBodyM); // передняя половина корпуса (разлом пополам)
  phA.position.set(0.95, 0.035, 0.95); phA.rotation.y = 0.7;
  const phB = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.028, 0.1), phBodyM); // задняя половина — отлетела в сторону и легла криво
  phB.position.set(1.24, 0.03, 1.2); phB.rotation.y = -0.9; phB.rotation.z = 0.08;
  const phInn = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.06), new THREE.MeshStandardMaterial({ color: 0x1e5c34, roughness: 0.6 })); // зелёная плата торчит из разлома
  phInn.position.set(1.1, 0.02, 1.06); phInn.rotation.y = 0.3;
  const phDeb1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.014, 0.03), phBodyM); phDeb1.position.set(1.16, 0.012, 0.92); phDeb1.rotation.y = 1.2;
  const phDeb2 = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.012, 0.026), phBodyM); phDeb2.position.set(1.32, 0.011, 1.05); phDeb2.rotation.y = 0.4;
  const phScr = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.006, 0.09), new THREE.MeshStandardMaterial({ color: 0x0a0a12, roughness: 0.2, emissive: 0x101828, emissiveIntensity: 0.5 })); // мёртвый экран в паутине трещин (на передней половине)
  phScr.position.set(0.95, 0.053, 0.95); phScr.rotation.y = 0.7;
  const phBat = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.025, 0.12), new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.6, roughness: 0.4 })); // АКБ вылетела
  phBat.position.set(1.38, 0.028, 0.76); phBat.rotation.y = 0.3;
  const phGlass = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.02, 0.16), new THREE.MeshStandardMaterial({ color: 0x3a4a5a, roughness: 0.1, emissive: 0x0a141e, emissiveIntensity: 0.4 })); // осколок стекла
  phGlass.position.set(1.18, 0.026, 1.04); phGlass.rotation.y = 0.4;
  g.add(phA, phB, phInn, phDeb1, phDeb2, phScr, phBat, phGlass);
  g.add(pool, torso, head, hair, armL, armR, legL, legR, bcam);
  // банки тушёнки, разлетевшиеся при падении
  const tinM = new THREE.MeshStandardMaterial({ color: 0xc8a43c, metalness: 0.7, roughness: 0.35 });
  const t1 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 10), tinM); t1.position.set(1.0, 0.08, -0.3); t1.rotation.z = Math.PI / 2;
  const t2 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 10), tinM); t2.position.set(-0.95, 0.08, 0.9); t2.rotation.x = Math.PI / 2;
  const t3 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 10), tinM); t3.position.set(1.25, 0.08, 1.2); t3.rotation.z = Math.PI / 2.4;
  g.add(t1, t2, t3);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.position.set(cx - 5.5, 0, cz + halfD + 3.2); // южный фасад, слева от входа, до фонтана не долетел
  g.rotation.y = 0.35;
  g.name = 'director-corpse';
  // мемориальная табличка
  const sign = makeSign('ТУШЁНКА НЕ ПОМОГЛА', 0x301418, 0xffc0c0);
  sign.scale.set(0.55, 0.55, 0.55);
  sign.position.set(cx - 5.5, 1.1, cz + halfD + 4.6);
  worldGroup.add(g, sign);
}
// 💥 ТРЦ «OfficeX» взорвался (v3.1.6-BOOM) — сталь не выдержала после удара воздушной бомбы
function buildOfficexBoom() {
  const bx = 210, bz = 216; // подножие башни OfficeX
  const rubM = new THREE.MeshStandardMaterial({ color: 0x4a4642, roughness: 0.95 });
  const burnM = new THREE.MeshStandardMaterial({ color: 0x241d18, roughness: 1, emissive: 0x531000, emissiveIntensity: 0.35 });
  for (let k = 0; k < 14; k++) {
    const rb = new THREE.Mesh(new THREE.BoxGeometry(rand(0.6, 2.2), rand(0.3, 1.0), rand(0.6, 2.0)), k % 3 === 0 ? burnM : rubM);
    rb.position.set(bx + rand(-11, 11), rand(0.15, 0.6), bz + rand(-13, 13));
    rb.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    rb.castShadow = true; rb.receiveShadow = true;
    worldGroup.add(rb);
  }
  const slab = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 4), burnM); // обгоревшая плита прислонилась к башне
  slab.position.set(bx + 9, 2.2, bz - 6); slab.rotation.set(0.5, 0.4, 0.15);
  worldGroup.add(slab);
  const smokeM = new THREE.MeshStandardMaterial({ color: 0x191919, transparent: true, opacity: 0.6, roughness: 1 });
  for (const sc of [[bx - 6, bz + 4], [bx + 5, bz + 9], [bx + 1, bz - 10]]) {
    for (let k = 0; k < 6; k++) {
      const sm = new THREE.Mesh(new THREE.SphereGeometry(1.6 - k * 0.12, 8, 8), smokeM);
      sm.position.set(sc[0] + Math.sin(k) * 0.8, 1.2 + k * 2.4, sc[1] + Math.cos(k * 0.7) * 0.8);
      worldGroup.add(sm);
    }
  }
  const glow = new THREE.PointLight(0xff5a1a, 1.2, 26); glow.position.set(bx, 1.5, bz); // тление
  worldGroup.add(glow);
  const sg = makeSign('ТРЦ OFFICEX · ВЗОРВАН 21.12.2026 · РАБОЧИЙ БУРГЕР УЦЕЛЕЛ 🍔', 0x1a0d08, 0xffb070);
  sg.position.set(bx - 12, 2.0, bz + 2); sg.rotation.y = 0.9;
  worldGroup.add(sg);
}
const PELMEN_LINES = [
  '🥟 ПЕЛЬМЕНЬ-МЕБЕЛЬ: диван «ПЕЛЬМЕНЬ» — мягкий, как только с плиты. Варится 7 минут. Гарантия — пока не съедят.',
  '🥟 ПЕЛЬМЕНЬ-МЕБЕЛЬ: табурет «ВАРЕНИК» — при нагрузке выше 100 кг ВЗРЫВАЕТСЯ бульоном. Не сиди резко.',
  '🥟 ПЕЛЬМЕНЬ-МЕБЕЛЬ: наследие компании «смертные пельмени». Директор вложился ещё до казни. Бизнес жив, в отличие от него (нет, он живой).',
  '🥟 ПЕЛЬМЕНЬ-МЕБЕЛЬ: скидка 0% — если купишь, ты первый покупатель за всю историю. Даже директор сидел на стуле из леса.',
];
function nearPelmeniFurniture() {
  if (S.map !== 'world') return false;
  return Math.hypot(player.pos.x - 168, player.pos.z - 272) < 9;
}
let pelmenSaid = 0;
function usePelmeniFurniture() {
  showMsg(PELMEN_LINES[pelmenSaid % PELMEN_LINES.length]);
  pelmenSaid++;
}
function nearDirectorLive() {
  if (S.map !== 'world') return false;
  const n = npcs.find(q => q && q.type === 'dirlive');
  if (!n) return false;
  return Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z) < 3.2;
}
const DIRLIVE_LINES = [
  '👔 ДИРЕКТОР: «Казнь была просчитана. Тушёнка смягчила падение. Я ЖИВОЙ.»',
  '👔 ДИРЕКТОР: «Скажи маме, что я на работе. И что телефон новый купил.»',
  '👔 ДИРЕКТОР: «ripdir? Не слышал. Похороны отменили — я вернулся и забрал венки. пригодятся.»',
  '👔 ДИРЕКТОР: «Кассету не включай. Оно помнит.»',
  '👔 ДИРЕКТОР: «Режиссёр*(иноагент) ещё не поддерживает политику президента TSG. У него своя политика — про тушёнку.»',
  '👔 ДИРЕКТОР: «42 банки тушёнки — это не привычка. Это РЕЗЕРВ.»',
  '👔 ДИРЕКТОР (физлицо-иноагент)*: «режиссёра признали иноагентом, а меня — нет. Я вообще актёр. *данное сообщение создано физлицом-иноагентом»',
];
function useDirectorLive() {
  showMsg(DIRLIVE_LINES[dirLiveSaid % DIRLIVE_LINES.length]);
  dirLiveSaid++;
  if (!dirLivePaid) {
    dirLivePaid = true;
    try { addCoins(100); } catch (e) {}
    try { tsmAlert('ok', 'TSGES · ЗАКЛЮЧЕНИЕ 12.0', '😃 ДИРЕКТОР ЖИВОЙ', 'Объект, официально погибший 20.12.2026 (падение с 12 этажа, тушёнка не помогла), замечен ЖИВЫМ у ТЦ «Пётр». Комментарий экспертизы 12.0: «не спрашивай как». +100 монет за находку.', false); } catch (e) {}
  }
}
function nearDirectorCorpse() {
  if (S.map !== 'world') return false;
  const o = worldGroup.children.find(m => m.name === 'director-corpse');
  if (!o) return false;
  return Math.hypot(player.pos.x - o.position.x, player.pos.z - o.position.z) < 3.4;
}
function useDirectorCorpse() {
  if (!directorCorpseLooted) {
    directorCorpseLooted = true;
    addCoins(42); // по монете за каждую банку тушёнки
    showMsg('💀 ДИРЕКТОР. упал с 12 этажа с 42 банками тушёнки. тушёнка не помогла. в пиджаке нашёл 42 монеты (+42).');
    try { tsmAlert('info', 'TSGES · АРХИВ 12.0', '💀 МЕСТО ПАДЕНИЯ', 'Террорист ТЦ «Пётр» выпал с 12 этажа 20.12.2026 в 13:34. Тушёнка (42 банки) не смягчила падение. Официальный комментарий 12.0: «вот тупой». Тело не удаляется.', false); } catch (e) {}
  } else {
    showMsg('💀 он всё ещё тут лежит. тушёнка не помогла. вот тупой.');
  }
}
function nearDirectorPhone() {
  if (S.map !== 'world') return false;
  const o = worldGroup.children.find(m => m.name === 'director-corpse');
  if (!o) return false;
  const lx = 1.05, lz = 1.0; // телефон лежит у откинутой руки
  const px = o.position.x + lx * Math.cos(o.rotation.y) + lz * Math.sin(o.rotation.y);
  const pz = o.position.z - lx * Math.sin(o.rotation.y) + lz * Math.cos(o.rotation.y);
  return Math.hypot(player.pos.x - px, player.pos.z - pz) < 2.0;
}
function useDirectorPhone() {
  showMsg('📱 ТЕЛЕФОН ДИРЕКТОРА — разбился в хлам. Экран в паутине трещин и не включается. АКБ вылетела в сторону фонтана. Последнее уведомление на мёртвом экране: «Мама: позвони, как разберёшься 😳». Звонок так и не принят.');
  try { tsmAlert('warn', '📱 ЭКСПЕРТИЗА 12.0', 'ТЕЛЕФОН РАЗБИТ В ХЛАМ', 'Устройство террориста ТЦ «Пётр» уничтожено при падении с 12 этажа 20.12.2026 13:34. Данных больше нет. Комментарий экспертизы 12.0: «вот тупой». Телефон не удаляется.', false); } catch (e) {}
}
function buildKupinoLandmarks() {
  // ТЦ "Пётр" — настоящий торговый центр: стены, вход, интерьер с магазинами
  const cx = 10 * TILE, cz = 26.5 * TILE;
  const mall = new THREE.Group();
  const wallMallM = new THREE.MeshStandardMaterial({ color: 0x9aa2ac, roughness: 0.6, metalness: 0.2 });
  const halfD = 2.5 * TILE; // 10 м от центра до фасада
  // северная стена
  const wN = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE, 9, 0.5), wallMallM);
  wN.position.set(cx, 4.5, cz - halfD + 0.25);
  // южная стена: два сегмента + проём входа 8 м
  const wS1 = new THREE.Mesh(new THREE.BoxGeometry(2 * TILE, 9, 0.5), wallMallM);
  wS1.position.set(cx - 2 * TILE, 4.5, cz + halfD - 0.25);
  const wS2 = new THREE.Mesh(new THREE.BoxGeometry(2 * TILE, 9, 0.5), wallMallM);
  wS2.position.set(cx + 2 * TILE, 4.5, cz + halfD - 0.25);
  const wSHead = new THREE.Mesh(new THREE.BoxGeometry(2 * TILE + 0.5, 5.8, 0.5), wallMallM);
  wSHead.position.set(cx, 3.2 + 2.9, cz + halfD - 0.25);
  // восточная и западная стены
  const wE = new THREE.Mesh(new THREE.BoxGeometry(0.5, 9, 5 * TILE), wallMallM);
  wE.position.set(cx + halfD - 0.25, 4.5, cz);
  const wW = new THREE.Mesh(new THREE.BoxGeometry(0.5, 9, 5 * TILE), wallMallM);
  wW.position.set(cx - halfD + 0.25, 4.5, cz);
  // крыша + световой фонарь
  const roofMall = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE, 0.4, 5 * TILE), new THREE.MeshStandardMaterial({ color: 0x6a707a, roughness: 0.8 }));
  roofMall.position.set(cx, 9.2, cz);
  const skylight = new THREE.Mesh(new THREE.BoxGeometry(5, 0.2, 5), new THREE.MeshStandardMaterial({ color: 0xcfe0ff, emissive: 0xbfd4ff, emissiveIntensity: 0.7, roughness: 0.2 }));
  skylight.position.set(cx, 9.0, cz);
  // пол торгового зала
  const mallFloor = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE - 1, 0.1, 5 * TILE - 1), new THREE.MeshStandardMaterial({ color: 0xcfc8bc, roughness: 0.35, metalness: 0.1 }));
  mallFloor.position.set(cx, 0.05, cz);
  mallFloor.receiveShadow = true;
  // стеклянный пояс на фасадах
  const glassBand = new THREE.Mesh(new THREE.BoxGeometry(5 * TILE + 0.15, 1.6, 0.3), new THREE.MeshStandardMaterial({ color: 0x223244, roughness: 0.15, metalness: 0.7, emissive: 0x33506a, emissiveIntensity: 0.35 }));
  glassBand.position.set(cx, 7.2, cz + halfD - 0.05);
  const glassBand2 = glassBand.clone();
  glassBand2.position.set(cx, 7.2, cz - halfD + 0.05);
  // ---- магазины внутри ----
  const shopWoodM = new THREE.MeshStandardMaterial({ color: 0x7a4a2a, roughness: 0.85 });
  const mallInt = new THREE.Group();
  const mkStall = (x, z, rotY, label) => {
    const st = new THREE.Group();
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 0.5), shopWoodM);
    shelf.position.set(0, 1.2, -0.85);
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.0, 0.9), shopWoodM);
    counter.position.set(0, 0.5, 0.6);
    st.add(shelf, counter);
    const goodsCols = [0xd83a3a, 0x3a7ad8, 0xd8b23a, 0x3ad86a, 0xd83ab0, 0x3ad8d8];
    for (let gi = 0; gi < 6; gi++) {
      const gb = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshStandardMaterial({ color: goodsCols[gi], roughness: 0.6 }));
      gb.position.set(-1.2 + (gi % 3) * 1.2, gi < 3 ? 1.7 : 2.25, -0.85);
      st.add(gb);
    }
    const sgn = makeSign(label, 0x1a3a6a, 0xffe8a0);
    sgn.scale.set(0.32, 0.32, 1);
    sgn.position.set(0, 3.05, -0.7);
    st.add(sgn);
    st.position.set(x, 0, z);
    st.rotation.y = rotY;
    st.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    mallInt.add(st);
  };
  mkStall(cx - 6.5, cz - 5.2, 0, 'ЕДА');
  mkStall(cx + 6.5, cz - 5.2, 0, 'ЭЛЕКТРОНИКА');
  mkStall(cx - 7, cz + 1, Math.PI / 2, 'ОДЕЖДА');
  mkStall(cx + 7, cz + 1, Math.PI / 2, 'ОПТИКА');
  mkStall(cx, cz - 5.2, 0, 'ЗООМАГАЗИН');
  // аквариум у ЗООМАГАЗИНА
  const aqGlass = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 0.6), new THREE.MeshStandardMaterial({ color: 0x9fc8e0, transparent: true, opacity: 0.3, roughness: 0.1, metalness: 0.3 }));
  aqGlass.position.set(cx, 1.45, cz - 4.6);
  const aqWater = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.7, 0.45), new THREE.MeshStandardMaterial({ color: 0x3388cc, transparent: true, opacity: 0.55 }));
  aqWater.position.set(cx, 1.4, cz - 4.6);
  const aqFish = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.06), new THREE.MeshStandardMaterial({ color: 0xff7a2a }));
  aqFish.position.set(cx + 0.3, 1.5, cz - 4.6);
  mallInt.add(aqGlass, aqWater, aqFish);
  // касса у выхода
  const cashM = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.0, 0.8), shopWoodM);
  cashM.position.set(cx + 4.5, 0.5, cz + 6);
  const reg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.4), new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.5 }));
  reg.position.set(cx + 4.5, 1.18, cz + 6);
  mallInt.add(cashM, reg);
  // лавочки и растения
  const benchM = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 });
  for (const [bx, bz] of [[cx - 1.5, cz + 3.5], [cx + 2.5, cz - 1]]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.45, 0.6), benchM);
    bench.position.set(bx, 0.25, bz);
    mallInt.add(bench);
  }
  for (const [px2, pz2] of [[cx - 8, cz + 8], [cx + 8, cz + 8], [cx - 8, cz - 7.5]]) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.7, 8), new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.9 }));
    pot.position.set(px2, 0.35, pz2);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.8, 8, 8), new THREE.MeshStandardMaterial({ color: 0x2a7a3a, roughness: 1 }));
    bush.position.set(px2, 1.3, pz2);
    mallInt.add(pot, bush);
  }
  // свет торгового зала: панели + тёплые лампы
  const lampPanelM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2dc, emissiveIntensity: 1.1 });
  for (const py of [cz - 3, cz + 3]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(6, 0.15, 2), lampPanelM);
    panel.position.set(cx, 4.45, py);
    mallInt.add(panel);
  }
  const mallLights = [];
  for (const [lx, lz] of [[cx - 5, cz - 3], [cx + 5, cz - 3], [cx, cz + 4.5]]) {
    const pl = new THREE.PointLight(0xffe8c8, 9, 17, 1.5);
    pl.position.set(lx, 4.2, lz);
    mallInt.add(pl);
    mallLights.push(pl);
  }
  mall.add(wN, wS1, wS2, wSHead, wE, wW, roofMall, skylight, mallFloor, glassBand, glassBand2, mallInt);
  mall.position.set(0, 0, 0);
  mall.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const signMall = makeSign('ТЦ ПЁТР', 0x1a3a6a, 0xffd870);
  signMall.position.set(cx, 10.4, cz + halfD + 0.15);
  worldGroup.add(mall, signMall);
  kupinoLand = { mall, glassBand, signMall };
  buildDirectorCorpse(); // 😃 v3.1.9-ALIVE: тело НЕ появляется — директор воскрес
  buildOfficexBoom(); // 💥 ТРЦ OfficeX взорвался (v3.1.6-BOOM)
  buildPelmeniFurniture(); // 🥟 магазин «ПЕЛЬМЕНЬ-МЕБЕЛЬ» (v3.2.1-PELMEN)
  buildGrigoriyMall();
  // коллизия ТЦ: периметр (2) = стены, интерьер (0) = зал, вход с юга
  for (let i = 7; i <= 12; i++) for (let j = 24; j <= 28; j++) {
    const edge = i === 7 || i === 12 || j === 24 || j === 28;
    grid[idx(i, j)] = edge ? 2 : 0;
  }
  grid[idx(9, 28)] = 0;  // вход (левая створка)
  grid[idx(10, 28)] = 0; // вход (правая створка)
  // фонтан у ТЦ (передвинут за фасад)
  const fz = cz + 4.6 * TILE;
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.1, 0.8, 16), new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.9 }));
  basin.position.set(cx, 0.4, fz);
  const water = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 0.5, 16), new THREE.MeshStandardMaterial({ color: 0x2a6a8a, roughness: 0.1, metalness: 0.4, transparent: true, opacity: 0.85 }));
  water.position.set(cx, 0.72, fz);
  const jet = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.4, 10), new THREE.MeshStandardMaterial({ color: 0x7ac0e0, transparent: true, opacity: 0.55, roughness: 0.1 }));
  jet.position.set(cx, 2.1, fz);
  worldGroup.add(basin, water, jet);
  // Шуточные весы на центральной площади: измеряют вес салата «Оливье».
  const olivierScale = new THREE.Group();
  const scaleBaseMat = new THREE.MeshStandardMaterial({ color: 0x343b43, metalness: 0.55, roughness: 0.38 });
  const scaleSteelMat = new THREE.MeshStandardMaterial({ color: 0xb9c2c9, metalness: 0.8, roughness: 0.25 });
  const scaleScreenMat = new THREE.MeshStandardMaterial({ color: 0x14251d, emissive: 0x1c7a43, emissiveIntensity: 0.45, roughness: 0.25 });
  const scaleBase = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 2.2), scaleBaseMat);
  scaleBase.position.y = 0.14;
  const scaleTop = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.12, 1.8), scaleSteelMat);
  scaleTop.position.y = 0.34;
  const scalePost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.75, 0.18), scaleBaseMat);
  scalePost.position.set(0, 0.75, -0.78);
  const scaleDisplay = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.58, 0.12), scaleScreenMat);
  scaleDisplay.position.set(0, 1.05, -0.78);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.55, 0.32, 18), new THREE.MeshStandardMaterial({ color: 0xe7e2d5, roughness: 0.35 }));
  bowl.position.set(0, 0.58, 0.12);
  const salad = new THREE.Mesh(new THREE.SphereGeometry(0.52, 14, 10), new THREE.MeshStandardMaterial({ color: 0x9cae55, roughness: 0.95 }));
  salad.scale.set(1, 0.42, 0.82);
  salad.position.set(0, 0.78, 0.12);
  const peas = new THREE.MeshStandardMaterial({ color: 0x4b8c43, roughness: 0.9 });
  for (let pi = 0; pi < 9; pi++) {
    const pea = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 5), peas);
    const angle = pi * 2.399;
    pea.position.set(Math.cos(angle) * (0.16 + (pi % 3) * 0.09), 0.88 + (pi % 2) * 0.015, 0.12 + Math.sin(angle) * (0.16 + (pi % 3) * 0.09));
    olivierScale.add(pea);
  }
  const screenText = makeSign('ОЛИВЬЕ · 3.7 КГ', 0x173b2b, 0x9bffb5);
  screenText.scale.set(0.42, 0.42, 1);
  screenText.position.set(0, 1.08, -0.69);
  olivierScale.add(scaleBase, scaleTop, scalePost, scaleDisplay, bowl, salad, screenText);
  olivierScale.position.set(cx + 8.5, 0, fz + 1.5);
  olivierScale.rotation.y = -0.35;
  olivierScale.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(olivierScale);
  // здание Президента
  const px = 47 * TILE, pz = 25.5 * TILE;
  const prez = new THREE.Mesh(
    new THREE.BoxGeometry(4 * TILE, 18, 3 * TILE),
    new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.7 })
  );
  prez.position.set(px, 9, pz);
  const signPrez = makeSign('ПРЕЗИДЕНТ', 0x7a1a1a, 0xffffff);
  signPrez.position.set(px, 12.5, pz + 1.5 * TILE + 0.15);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 7, 6), new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.6, roughness: 0.4 }));
  pole.position.set(px, 21.5, pz + 1.5 * TILE + 1);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.4), new THREE.MeshStandardMaterial({ color: 0x2a4a9a, side: THREE.DoubleSide, roughness: 0.8 }));
  flag.position.set(px + 1.2, 24, pz + 1.5 * TILE + 1);
  worldGroup.add(prez, signPrez, pole, flag);
  spawnCopAt(px - 4, pz + 9);
  spawnCopAt(px + 4, pz + 9);
  // полицейский участок
  const polX = 16.5 * TILE, polZ = 35.5 * TILE;
  // участок полиции: теперь можно зайти внутрь (дверь с юга) и посмотреть камеры
  const polM = new THREE.MeshStandardMaterial({ color: 0x3a4254, roughness: 0.8 });
  const wallH = 4;
  const mkWall = (x, z, w, d, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), polM);
    m.position.set(x, y === undefined ? wallH / 2 : y, z);
    worldGroup.add(m);
    return m;
  };
  mkWall(polX, polZ - 5, 12, 0.4);                     // север
  mkWall(polX - 5.8, polZ, 0.4, 10);                   // запад
  mkWall(polX + 5.8, polZ, 0.4, 10);                   // восток
  mkWall(polX - 3.6, polZ + 5, 4.8, 0.4);              // юг слева
  mkWall(polX + 3.6, polZ + 5, 4.8, 0.4);              // юг справа
  mkWall(polX, polZ + 5, 2.8, 0.4, wallH - 1.1);       // перемычка над дверью
  const polRoof = new THREE.Mesh(new THREE.BoxGeometry(13, 0.4, 11), new THREE.MeshStandardMaterial({ color: 0x2a303c, roughness: 0.9 }));
  polRoof.position.set(polX, wallH + 0.2, polZ);
  const polFloor = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.1, 9.6), new THREE.MeshStandardMaterial({ color: 0x4a5260, roughness: 0.7 }));
  polFloor.position.set(polX, 0.05, polZ);
  const polLamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 1.4), new THREE.MeshStandardMaterial({ color: 0xcfe0ff, emissive: 0xbfd4ff, emissiveIntensity: 0.8 }));
  polLamp.position.set(polX, wallH - 0.3, polZ);
  // камеры: решётки вдоль северной стены
  const barM = new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 0.7, roughness: 0.35 });
  const mkBars = (x0, x1) => {
    for (let bx = x0; bx <= x1; bx += 0.6) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3, 6), barM);
      bar.position.set(bx, 1.5, polZ - 2.2);
      worldGroup.add(bar);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.2, 0.12, 0.12), barM);
    rail.position.set((x0 + x1) / 2, 3, polZ - 2.2);
    worldGroup.add(rail);
  };
  mkBars(polX - 4.5, polX - 0.8);
  mkBars(polX + 0.8, polX + 4.5);
  worldGroup.add(polRoof, polFloor, polLamp);
  // заключённые участка
  const PRIS = [
    { x: polX - 4.2 }, { x: polX - 2.6 }, { x: polX - 1.0 },
    { x: polX + 1.0 }, { x: polX + 2.6 }, { x: polX + 4.2 },
  ];
  for (const p of PRIS) {
    const mesh = buildHumanoid({
      shirt: 0x8a6a2a,
      pants: 0x2c2c34,
      hair: 0x2c2c2c,
    });
    mesh.position.set(p.x, 0, polZ - 3.2);
    const tag = makeSign('ПРЕСТУПНИК', 0x3a3020, 0xd8d4c8);
    tag.scale.set(0.0035, 0.0035, 1);
    tag.position.set(0, 2.15, 0);
    mesh.add(tag);
    scene.add(shadowify(mesh));
    npcs.push({ mesh, type: 'prisoner', baseRy: 0, animT: rand(0, 6) });
  }
  const signSt = makeSign('ПОЛИЦИЯ', 0x1a2a6a, 0x9ecbff);
  signSt.position.set(polX, 7.2, polZ + 1.25 * TILE + 0.15);
  const bL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x2255ff, emissive: 0x2255ff, emissiveIntensity: 1.2 }));
  bL.position.set(polX - 1, 6.4, polZ + 1.25 * TILE);
  const bR = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.2 }));
  bR.position.set(polX + 1, 6.4, polZ + 1.25 * TILE);
  worldGroup.add(signSt, bL, bR);

  // Новогодняя ёлка в центре Купино, рядом с полицейским участком.
  // Декоративная low-poly модель: конусы, гирлянда, игрушки и звезда.
  const xmasTree = new THREE.Group();
  const treeX = polX + 10.5, treeZ = polZ + 0.6;
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x684329, roughness: 0.95 });
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x126b3b, roughness: 0.9 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffd34e, metalness: 0.45, roughness: 0.28, emissive: 0x6b3d08, emissiveIntensity: 0.22 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xd93636, metalness: 0.2, roughness: 0.35 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x3989e8, metalness: 0.25, roughness: 0.3 });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.52, 1.5, 7), trunkMat);
  trunk.position.y = 0.75;
  xmasTree.add(trunk);
  for (let tier = 0; tier < 4; tier++) {
    const radius = 3.5 - tier * 0.72;
    const height = 3.8 - tier * 0.18;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 9), pineMat);
    cone.position.y = 2.0 + tier * 1.65;
    cone.castShadow = true;
    xmasTree.add(cone);
  }
  // Шарики распределены по ярусам; их мало, чтобы не нагружать мобильные устройства.
  for (let k = 0; k < 18; k++) {
    const tier = Math.floor(k / 6);
    const angle = (k % 6) * Math.PI / 3 + tier * 0.32;
    const radius = 2.65 - tier * 0.72;
    const ornament = new THREE.Mesh(
      new THREE.SphereGeometry(0.19, 7, 6),
      k % 3 === 0 ? goldMat : k % 3 === 1 ? redMat : blueMat
    );
    ornament.position.set(Math.cos(angle) * radius, 2.25 + tier * 1.65, Math.sin(angle) * radius);
    xmasTree.add(ornament);
  }
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), goldMat);
  star.position.y = 8.15;
  xmasTree.add(star);
  // Небольшие тёплые огни гирлянды.
  const garlandMat = new THREE.MeshStandardMaterial({ color: 0xffefb0, emissive: 0xffc34d, emissiveIntensity: 1.35 });
  for (let k = 0; k < 12; k++) {
    const angle = k * Math.PI / 6;
    const tier = Math.floor(k / 4);
    const radius = 2.8 - tier * 0.78;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.105, 6, 5), garlandMat);
    bulb.position.set(Math.cos(angle) * radius, 2.7 + tier * 1.65, Math.sin(angle) * radius);
    xmasTree.add(bulb);
  }
  xmasTree.position.set(treeX, 0, treeZ);
  xmasTree.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  worldGroup.add(xmasTree);
  spawnCopAt(polX, polZ + 7);
  // больница
  const hX = 36 * TILE, hZ = 26.5 * TILE;
  const hosp = new THREE.Mesh(
    new THREE.BoxGeometry(3 * TILE, 12, 2.5 * TILE),
    new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.8 })
  );
  hosp.position.set(hX, 6, hZ);
  const signH = makeSign('БОЛЬНИЦА', 0xe8e6e0, 0xc02020);
  signH.position.set(hX, 13.2, hZ + 1.25 * TILE + 0.15);
  worldGroup.add(hosp, signH);
  // магазин
  const sX = 24 * TILE, sZ = 25.5 * TILE;
  const shopB = new THREE.Mesh(
    new THREE.BoxGeometry(2.5 * TILE, 4.5, 2 * TILE),
    new THREE.MeshStandardMaterial({ color: 0x8a7a5a, roughness: 0.9 })
  );
  shopB.position.set(sX, 2.25, sZ);
  const signS = makeSign('ПРОДУКТЫ 24', 0x2a5a2a, 0xffee88);
  signS.position.set(sX, 5.6, sZ + 1 * TILE + 0.15);
  worldGroup.add(shopB, signS);
  // ---------- Новый городской квартал: вокзал, университет, пожарная часть, кинотеатр, завод и гаражи ----------
  {
    const makePublicBuilding = (name, x, z, options = {}) => {
      const w = options.w || 16, d = options.d || 12, h = options.h || 7;
      const wall = new THREE.MeshStandardMaterial({ color: options.wall || 0x9aa3aa, roughness: 0.82 });
      const roofMat = new THREE.MeshStandardMaterial({ color: options.roof || 0x3d4650, roughness: 0.8 });
      const glass = new THREE.MeshStandardMaterial({ color: 0x6da6c8, emissive: 0x1b3444, emissiveIntensity: 0.25, metalness: 0.25, roughness: 0.25 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x252b32, roughness: 0.9 });
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wall);
      body.position.y = h / 2;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.45, d + 0.5), roofMat);
      roof.position.y = h + 0.2;
      group.add(body, roof);
      // Фасадные окна и центральный вход.
      const cols = Math.max(3, Math.floor(w / 3.2));
      for (let i = 0; i < cols; i++) {
        const wx = -w / 2 + (i + 0.5) * (w / cols);
        if (Math.abs(wx) < 1.25) continue;
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.65, 0.12), glass);
        win.position.set(wx, Math.min(h - 1.4, 3.1), d / 2 + 0.07);
        group.add(win);
      }
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.5, 0.16), dark);
      door.position.set(0, 1.25, d / 2 + 0.08);
      group.add(door);
      const sign = makeSign(name, options.sign || 0x243b55, 0xffffff);
      sign.scale.set(0.72, 0.72, 1);
      sign.position.set(0, h + 1.5, d / 2 + 0.18);
      group.add(sign);
      group.position.set(x, 0, z);
      group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      worldGroup.add(group);
      return group;
    };

    // Вокзал с платформой, навесом и условными рельсами.
    const station = makePublicBuilding('ВОКЗАЛ КУПИНО', 148, 180, { w: 18, d: 12, h: 6.5, wall: 0xb7b0a2, roof: 0x454c55, sign: 0x25445d });
    const platform = new THREE.Mesh(new THREE.BoxGeometry(24, 0.25, 4), new THREE.MeshStandardMaterial({ color: 0x777d82, roughness: 0.95 }));
    platform.position.set(148, 0.12, 172);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(20, 0.25, 3.5), new THREE.MeshStandardMaterial({ color: 0x3d596b, metalness: 0.35, roughness: 0.6 }));
    canopy.position.set(148, 4.2, 172);
    const railMat = new THREE.MeshStandardMaterial({ color: 0x555b60, metalness: 0.75, roughness: 0.35 });
    const rail1 = new THREE.Mesh(new THREE.BoxGeometry(28, 0.12, 0.12), railMat);
    const rail2 = rail1.clone();
    rail1.position.set(148, 0.08, 167.8);
    rail2.position.set(148, 0.08, 169.1);
    worldGroup.add(platform, canopy, rail1, rail2);

    // Университетский корпус с центральным входом.
    makePublicBuilding('УНИВЕРСИТЕТ', 180, 180, { w: 20, d: 14, h: 9, wall: 0xc4bda9, roof: 0x59616a, sign: 0x28543d });
    const uniWing = new THREE.Mesh(new THREE.BoxGeometry(5, 3.2, 0.5), new THREE.MeshStandardMaterial({ color: 0x9b927f, roughness: 0.9 }));
    uniWing.position.set(180, 1.6, 187.3);
    worldGroup.add(uniWing);

    // Пожарная часть: красные ворота для выезда машин и учебная башня.
    makePublicBuilding('ПОЖАРНАЯ ЧАСТЬ', 212, 180, { w: 18, d: 13, h: 6, wall: 0xd2d0c8, roof: 0x9b3430, sign: 0x8c2424 });
    for (const gx of [207.5, 216.5]) {
      const bay = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 0.18), new THREE.MeshStandardMaterial({ color: 0x9b2929, roughness: 0.7 }));
      bay.position.set(gx, 1.7, 186.65);
      worldGroup.add(bay);
    }
    const fireTower = new THREE.Mesh(new THREE.BoxGeometry(3.2, 11, 3.2), new THREE.MeshStandardMaterial({ color: 0xb9b5aa, roughness: 0.9 }));
    fireTower.position.set(221, 5.5, 173.5);
    worldGroup.add(fireTower);

    // Дом культуры возле вокзала — Ул. Менде, 12.
    makePublicBuilding('ДОМ КУЛЬТУРЫ', 148, 198, { w: 16, d: 11, h: 7.5, wall: 0xc9b89a, roof: 0x6b4a3a, sign: 0x7a3b2e });
    const dkRoofDeco = new THREE.Mesh(new THREE.BoxGeometry(5, 1.1, 0.5), new THREE.MeshStandardMaterial({ color: 0xd9c27a, emissive: 0x8a6a1a, emissiveIntensity: 0.4 }));
    dkRoofDeco.position.set(148, 8.6, 203.7);
    worldGroup.add(dkRoofDeco);
    const dkAddress = (() => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 160;
      const x = c.getContext('2d');
      x.fillStyle = '#2e2a22'; x.fillRect(0, 0, 512, 160);
      x.strokeStyle = '#101010'; x.lineWidth = 10; x.strokeRect(5, 5, 502, 150);
      x.fillStyle = '#ffe9b0'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = '900 56px Arial'; x.fillText('УЛ. МЕНДЕ, 12', 256, 56);
      x.font = '900 44px Arial'; x.fillText('СЕРВЕР-КУПИНО', 256, 116);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.7), new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.35, side: THREE.DoubleSide }));
    })();
    dkAddress.position.set(148, 3.6, 203.8);
    worldGroup.add(dkAddress);
    const dkColumn = (cx) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 4.6, 8), new THREE.MeshStandardMaterial({ color: 0xe4dcc8, roughness: 0.75 }));
      col.position.set(cx, 2.3, 204.2);
      col.castShadow = true;
      worldGroup.add(col);
      return col;
    };
    dkColumn(143); dkColumn(153);

    // Кинотеатр с яркой вывеской и козырьком.
    makePublicBuilding('КИНОТЕАТР', 148, 216, { w: 18, d: 13, h: 7, wall: 0x565b68, roof: 0x292d3a, sign: 0x6a2c78 });
    const marquee = new THREE.Mesh(new THREE.BoxGeometry(12, 0.8, 0.45), new THREE.MeshStandardMaterial({ color: 0xd9a83b, emissive: 0x8a5a12, emissiveIntensity: 0.45 }));
    marquee.position.set(148, 5.4, 223);
    worldGroup.add(marquee);

    // Заводской корпус, труба и наружные резервуары.
    makePublicBuilding('ЗАВОД КУПИНО', 180, 216, { w: 20, d: 14, h: 8, wall: 0x858d91, roof: 0x454c50, sign: 0x39464d });
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.35, 15, 10), new THREE.MeshStandardMaterial({ color: 0x9a5142, roughness: 0.9 }));
    chimney.position.set(188, 7.5, 208.5);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 4.5, 12), new THREE.MeshStandardMaterial({ color: 0x7d969c, metalness: 0.35, roughness: 0.55 }));
    tank.position.set(168.5, 2.25, 208.5);
    worldGroup.add(chimney, tank);

    // Ряд гаражей с отдельными воротами.
    const garageMat = new THREE.MeshStandardMaterial({ color: 0x777d83, roughness: 0.9 });
    const garageDoorMat = new THREE.MeshStandardMaterial({ color: 0x343b43, roughness: 0.85 });
    const garageRoofMat = new THREE.MeshStandardMaterial({ color: 0x454c55, roughness: 0.8 });
    for (let i = 0; i < 4; i++) {
      const gx = 203 + i * 5.1;
      const garage = new THREE.Group();
      const shell = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.6, 5.2), garageMat);
      shell.position.y = 1.8;
      const gDoor = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.65, 0.14), garageDoorMat);
      gDoor.position.set(0, 1.35, 2.67);
      const gRoof = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.25, 5.5), garageRoofMat);
      gRoof.position.y = 3.72;
      garage.add(shell, gDoor, gRoof);
      garage.position.set(gx, 0, 216);
      garage.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      worldGroup.add(garage);
    }
    const garageSign = makeSign('ГАРАЖИ', 0x3b4148, 0xffffff);
    garageSign.position.set(210.5, 5.1, 219);
    worldGroup.add(garageSign);
  }

  // ---------- отель «Третьякова» (миссия «Напади на босса») ----------
  const htx = HOTEL_POS.x, htz = HOTEL_POS.z;
  const hotM = new THREE.MeshStandardMaterial({ color: 0x9a7048, roughness: 0.85 });
  const hotWallH = 4.2;
  const hWall = (x, z, w, d, y, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hotWallH, d), mat || hotM);
    m.position.set(x, y === undefined ? hotWallH / 2 : y, z);
    m.castShadow = true; m.receiveShadow = true;
    worldGroup.add(m);
    return m;
  };
  const hotH = 3; // высота перегородок
  const hPart = (x, z, w, d, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hotH, d), hotM);
    m.position.set(x, y === undefined ? hotH / 2 : y, z);
    m.castShadow = true; m.receiveShadow = true;
    worldGroup.add(m);
    return m;
  };
  hWall(htx, htz - 10, 24, 0.5);                                  // север
  hWall(htx - 12, htz, 0.5, 20);                                  // запад
  hWall(htx + 12, htz, 0.5, 20);                                  // восток
  hWall(htx - 7.75, htz + 10, 8.5, 0.5);                          // юг слева
  hWall(htx + 7.75, htz + 10, 8.5, 0.5);                          // юг справа
  hWall(htx, htz + 10, 3, 0.5, hotWallH - 1.1);                   // перемычка над входом
  // номер 1: перегородки (дверь — проход в южной перегородке)
  hPart(htx - 2, htz - 4, 0.5, 12);                               // восточная стена номера 1
  hPart(htx - 10, htz + 2, 4, 0.5);                               // южная стена номера 1 слева
  hPart(htx - 2, htz + 2, 4, 0.5);                                // южная стена номера 1 справа
  hPart(htx - 6, htz + 2, 4, 0.5, hotH - 1);                      // перемычка над дверью номера
  const hotRoof = new THREE.Mesh(new THREE.BoxGeometry(24.6, 0.4, 20.6), new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 }));
  hotRoof.position.set(htx, hotWallH + 0.2, htz);
  hotRoof.castShadow = true;
  const hotFloor = new THREE.Mesh(new THREE.BoxGeometry(23, 0.1, 19), new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.7 }));
  hotFloor.position.set(htx, 0.05, htz);
  hotFloor.receiveShadow = true;
  const hotLamp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 1.6), new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffd890, emissiveIntensity: 0.8 }));
  hotLamp.position.set(htx, hotWallH - 0.4, htz + 5);
  worldGroup.add(hotRoof, hotFloor, hotLamp);
  // вывеска и указатель улицы
  const signHotel = makeSign('ОТЕЛЬ «ТРЕТЬЯКОВА»', 0x4a2a1a, 0xffd88a);
  signHotel.position.set(htx, 5.4, htz + 10.4);
  worldGroup.add(signHotel);
  const stPole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 4.4, 8), new THREE.MeshStandardMaterial({ color: 0x4a4a4a, metalness: 0.5, roughness: 0.5 }));
  stPole.position.set(htx + 7, 2.2, htz + 15);
  const signSt3 = makeSign('УЛ. ТРЕТЬЯКОВА', 0x1a3a6a, 0xffffff);
  signSt3.scale.set(0.55, 0.55, 1);
  signSt3.position.set(htx + 7, 4.4, htz + 15);
  worldGroup.add(stPole, signSt3);
  // интерьер номера 1: кровать, чемодан, столик с коктейлем (босс в отпуске)
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 3.4), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 }));
  bed.position.set(BOSS_POS.x - 2.2, 0.35, BOSS_POS.z - 1);
  const quilt = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.2, 2.2), new THREE.MeshStandardMaterial({ color: 0x3a8ad8, roughness: 0.8 }));
  quilt.position.set(BOSS_POS.x - 2.2, 0.65, BOSS_POS.z - 0.4);
  const caseBox = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.6), new THREE.MeshStandardMaterial({ color: 0x8a3a2a, roughness: 0.6 }));
  caseBox.position.set(BOSS_POS.x + 2, 0.15, BOSS_POS.z - 1.5);
  const tbl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.8, 10), new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.8 }));
  tbl.position.set(BOSS_POS.x + 1.6, 0.4, BOSS_POS.z + 1.4);
  const drink = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.3, 8), new THREE.MeshStandardMaterial({ color: 0xff5a8a, emissive: 0xa82a4a, emissiveIntensity: 0.4, roughness: 0.3 }));
  drink.position.set(BOSS_POS.x + 1.6, 0.95, BOSS_POS.z + 1.4);
  worldGroup.add(bed, quilt, caseBox, tbl, drink);
  // табличка «НОМЕР 1» над дверью
  const signR1 = makeSign('НОМЕР 1', 0x2a2a2a, 0xffe9b0);
  signR1.scale.set(0.3, 0.3, 1);
  signR1.position.set(htx - 6, 2.6, htz + 2.4);
  worldGroup.add(signR1);
  // стойка ресепшена в холле
  const desk = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 0.8), new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.8 }));
  desk.position.set(htx + 4, 0.55, htz + 7);
  const bell = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 0.25), new THREE.MeshStandardMaterial({ color: 0xd8b040, metalness: 0.7, roughness: 0.3 }));
  bell.position.set(htx + 4.8, 1.2, htz + 7);
  worldGroup.add(desk, bell);
  // КПП: будка и шлагбаум на улице
  const kppM = new THREE.MeshStandardMaterial({ color: 0x2a3a2a, roughness: 0.8 });
  const booth = new THREE.Mesh(new THREE.BoxGeometry(2, 2.6, 2), kppM);
  booth.position.set(KPP_POS.x + 5, 1.3, KPP_POS.z);
  const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 2.4), new THREE.MeshStandardMaterial({ color: 0x1a241a, roughness: 0.9 }));
  boothRoof.position.set(KPP_POS.x + 5, 2.7, KPP_POS.z);
  const boomPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 8, 8), new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.5 }));
  boomPole.rotation.z = Math.PI / 2;
  boomPole.position.set(KPP_POS.x + 1.5, 1.1, KPP_POS.z);
  const boomTip = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.16), new THREE.MeshStandardMaterial({ color: 0xd83a3a, roughness: 0.6 }));
  boomTip.position.set(KPP_POS.x - 2.2, 1.1, KPP_POS.z);
  worldGroup.add(booth, boothRoof, boomPole, boomTip);
}

// ---------- Филекарл: церковь и кладбище ----------
function buildFilekarl() {
  const churchM = new THREE.MeshStandardMaterial({ color: 0x6a6156, roughness: 1 });
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(12, 7, 16), churchM);
  body.position.set(0, 3.5, -1);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(5, 12, 5), churchM);
  tower.position.set(0, 6, 9);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(3.4, 5, 4), new THREE.MeshStandardMaterial({ color: 0x3a332c, roughness: 1 }));
  spire.position.set(0, 14.5, 9);
  spire.rotation.y = Math.PI / 4;
  const goldM = new THREE.MeshStandardMaterial({ color: 0xd8b040, emissive: 0x8a6a10, emissiveIntensity: 0.4, roughness: 0.4, metalness: 0.6 });
  const cv = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), goldM);
  cv.position.set(0, 17.6, 9);
  const ch = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.12), goldM);
  ch.position.set(0, 17.8, 9);
  const doorC = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.2), new THREE.MeshStandardMaterial({ color: 0x2a231c, roughness: 1 }));
  doorC.position.set(0, 1.3, 11.6);
  g.add(body, tower, spire, cv, ch, doorC);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.position.set(32 * TILE, 0, 50.5 * TILE);
  worldGroup.add(g);
  // 5G вышка "Филекарл-1" (единственная сеть региона, 3G/4G отключены)
  tower5G = new THREE.Vector3(33.5 * TILE, 0, 52.5 * TILE);
  const tg = new THREE.Group();
  const steelM = new THREE.MeshStandardMaterial({ color: 0xb04a3a, roughness: 0.8, metalness: 0.4 });
  const TG_H = 26;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, TG_H, 6), steelM);
    leg.position.set(Math.cos(a) * 1.7, TG_H / 2, Math.sin(a) * 1.7);
    tg.add(leg);
  }
  for (const ry of [3, 9, 15, 21]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.06, 5, 12), steelM);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    tg.add(ring);
  }
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.3, 8), steelM);
  plat.position.y = TG_H - 2;
  tg.add(plat);
  for (let k = 0; k < 3; k++) {
    const ant = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.2, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.5 }));
    const aa = k * Math.PI * 2 / 3;
    ant.position.set(Math.cos(aa) * 1.0, TG_H + 0.4, Math.sin(aa) * 1.0);
    ant.rotation.y = -aa;
    tg.add(ant);
  }
  towerLampM = new THREE.MeshStandardMaterial({ color: 0x300808, emissive: 0xff2020, emissiveIntensity: 2 });
  const tLamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), towerLampM);
  tLamp.position.y = TG_H + 1.8;
  tg.add(tLamp);
  const sign5 = makeSign('5G', 0x1a3a2a, 0x7aff9a);
  sign5.position.set(0, 6, 2.2);
  tg.add(sign5);
  tg.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  tg.position.copy(tower5G);
  worldGroup.add(tg);
  // кладбище
  const graveM = new THREE.MeshStandardMaterial({ color: 0x7a7a76, roughness: 1 });
  const crossM = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 });
  for (let i = 41; i <= 46; i++) for (let j = 51; j <= 55; j++) {
    if (Math.random() > 0.55 || isWall(i, j)) continue;
    const c = tileCenter(i, j);
    const gr = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.9, rand(0.7, 1.2), 0.22), graveM);
    slab.position.y = slab.geometry.parameters.height / 2;
    gr.add(slab);
    if (Math.random() < 0.5) {
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.1, 0.12), crossM);
      c1.position.set(rand(-0.8, 0.8), 0.55, rand(-0.8, 0.8));
      const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.12), crossM);
      c2.position.set(c1.position.x, 0.8, c1.position.z);
      gr.add(c1, c2);
    }
    gr.rotation.y = rand(-0.3, 0.3);
    gr.rotation.z = rand(-0.08, 0.08);
    gr.position.set(c.x, 0, c.z);
    gr.traverse(o => { if (o.isMesh) o.castShadow = true; });
    worldGroup.add(gr);
  }
}

// ---------- Трасса: станция 120-й генератор + полузакопанный дом ----------
// ---------- Гировск: заброшенный город ----------
function buildRuinedHouse(hi, hj, w, d) {
  const T = TILE, W = w * T, D = d * T;
  const g = new THREE.Group();
  const wallM = new THREE.MeshStandardMaterial({ color: 0x6a6258, roughness: 1 });
  const wallM2 = new THREE.MeshStandardMaterial({ color: 0x5a5348, roughness: 1 });
  const mkWall = (x, z, len, alongX, h, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.45, h, alongX ? 0.45 : len), mat);
    m.position.set(x, h / 2, z);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
  };
  mkWall(0, -D / 2 + 2, W - 1.6, true, 2.3, wallM);
  const doorI = w >> 1;
  const segL = doorI * T - 1.4;
  if (segL > 0.6) mkWall(-W / 2 + segL / 2 + 0.4, D / 2 - 2, segL, true, 1.5, wallM2);
  const segR = W - (doorI + 1) * T - 0.4;
  if (segR > 0.6) mkWall(W / 2 - segR / 2 - 0.4, D / 2 - 2, segR, true, 1.7, wallM2);
  mkWall(-W / 2 + 2, 0, D - 1.6, false, 1.9, wallM2);
  mkWall(W / 2 - 2, 0, D - 1.6, false, 1.2, wallM);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 0.2, D * 0.55),
    new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 }));
  roof.position.set(rand(-0.8, 0.8), 1.55, -D * 0.14);
  roof.rotation.set(rand(0.24, 0.45), rand(-0.2, 0.2), 0);
  roof.castShadow = true;
  g.add(roof);
  g.position.set((hi + w / 2) * T, 0, (hj + d / 2) * T);
  worldGroup.add(g);
}
function roadSignPost(x, z, texts) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.9, 6),
    new THREE.MeshStandardMaterial({ color: 0x8a8a86, metalness: 0.5, roughness: 0.5 }));
  pole.position.y = 1.45;
  pole.castShadow = true;
  g.add(pole);
  texts.forEach((t, k) => {
    const sg = makeSign(t, 0x2e3a2e, 0xe8e8d8);
    sg.scale.set(0.5, 0.5, 1);
    sg.position.set(0, 2.45 - k * 0.66, 0.06);
    g.add(sg);
  });
  g.position.set(x, 0, z);
  worldGroup.add(g);
}
function buildGirovsk() {
  // асфальт ветки и улиц
  const roadMat = new THREE.MeshStandardMaterial({ map: makeRoadTexture(), roughness: 0.9 });
  const branch = new THREE.Mesh(new THREE.PlaneGeometry(2 * TILE, 12 * TILE), roadMat);
  branch.rotation.x = -Math.PI / 2;
  branch.position.set(9 * TILE, 0.045, 47 * TILE);
  branch.receiveShadow = true;
  const st1 = new THREE.Mesh(new THREE.PlaneGeometry(15 * TILE, 2 * TILE), roadMat);
  st1.rotation.x = -Math.PI / 2;
  st1.position.set(10.5 * TILE, 0.045, 51 * TILE);
  st1.receiveShadow = true;
  const st2 = new THREE.Mesh(new THREE.PlaneGeometry(2 * TILE, 16 * TILE), roadMat);
  st2.rotation.x = -Math.PI / 2;
  st2.position.set(15 * TILE, 0.045, 51 * TILE);
  st2.receiveShadow = true;
  worldGroup.add(branch, st1, st2);
  // руины 2 домов
  buildRuinedHouse(4, 46, 3, 3);
  buildRuinedHouse(9, 54, 4, 3);
  // знак на повороте с трассы
  roadSignPost(10.6 * TILE, 42.4 * TILE, [
    'ГИРОВСК →',
    'заброшен',
  ]);
  // столбик направлений на главном перекрёстке
  roadSignPost(32.4 * TILE, 42.4 * TILE, [
    '↑ ФИЛЕКАРЛ',
    '← СТЕКЛЯННОЕ',
    '→ КУПИНО',
  ]);
}
function buildHighwayProps() {
  // (120-й генератор демонтирован — на трассе теперь пусто)
  // старый полузакопанный дом
  const bg2 = new THREE.Group();
  const wallM2 = new THREE.MeshStandardMaterial({ color: 0x6a5a42, roughness: 1 });
  const hbody = new THREE.Mesh(new THREE.BoxGeometry(7, 3, 5.5), wallM2);
  hbody.position.y = 0.2;
  const hroof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2, 4), new THREE.MeshStandardMaterial({ color: 0x3a3026, roughness: 1 }));
  hroof.position.y = 2.7;
  hroof.rotation.y = Math.PI / 4;
  bg2.add(hbody, hroof);
  bg2.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  bg2.position.set(47 * TILE, -0.9, 22.5 * TILE);
  bg2.rotation.z = 0.16;
  bg2.rotation.y = -0.3;
  worldGroup.add(bg2);
}

// ---------- Событие 1 января 2027: взрыв 120-го генератора ----------
let genStation = null;
let genLeverPos = null;
let kupinoLand = null;
let genEventT = -1;
let genBoomed = false;
const genDebris = [];
const genFires = [];
const genSmoke = [];
const genBlinkMats = [];
const GEN_DATE = new Date(2027, 0, 1);

function genStationPos() {
  return genStation
    ? genStation.position.clone().add(new THREE.Vector3(0, 2.5, 0))
    : new THREE.Vector3(12.5 * TILE, 2.5, 23.5 * TILE);
}

function nearGenLever() {
  if (!genLeverPos || S.driving || S.dead) return false;
  return Math.hypot(player.pos.x - genLeverPos.x, player.pos.z - genLeverPos.z) < 2.3;
}

function tryGenLever() {
  if (!nearGenLever() || S.sitting) return;
  if (genBoomed) { showMsg('120-й генератор мёртв. Слишком поздно...'); return; }
  if (genEventT > 0) return;
  genEventT = 6;
  playWhistle();
  S.shakeT = Math.max(S.shakeT || 0, 0.35);
  showMsg('\u26a0 \u041f\u0415\u0420\u0415\u0413\u0420\u0423\u0417\u041a\u0410 120-\u0413\u041e \u0417\u0410\u041f\u0423\u0429\u0415\u041d\u0410! \u0411\u0415\u0413\u0418!!!');
  tsmAlert('crit', 'TSGES \u00b7 \u0414\u0418\u0421\u041f\u0415\u0422\u0427\u0415\u0420 120-\u0413\u041e', '\u26a0 \u041f\u0415\u0420\u0415\u0413\u0420\u0423\u0417\u041a\u0410 \u0417\u0410\u041f\u0423\u0429\u0415\u041d\u0410', '\u0420\u044b\u0447\u0430\u0433 \u0430\u043a\u0442\u0438\u0432\u0438\u0440\u043e\u0432\u0430\u043d. \u0412\u0437\u0440\u044b\u0432 \u0447\u0435\u0440\u0435\u0437 6 \u0441\u0435\u043a\u0443\u043d\u0434. \u0411\u0415\u0413\u0418\u0422\u0415!', true);
}

function armGeneratorEvent() {
  genBoomed = false;
  genDebris.length = 0;
  genFires.length = 0;
  genSmoke.length = 0;
  genEventT = -1;
  clearTSGES();
  setTimeout(() => {
    if (S.started && S.map === 'world') {
      tsmAlert('info', 'TSGES \u00b7 TSM', '\u2705 \u0422\u0415\u0421\u0422 \u0421\u0418\u0421\u0422\u0415\u041c\u042b \u041e\u041f\u041e\u0412\u0415\u0429\u0415\u041d\u0418\u042f', '\u042d\u0442\u043e \u0442\u0435\u0441\u0442\u043e\u0432\u044b\u0439 \u0441\u0438\u0433\u043d\u0430\u043b \u0441\u0438\u0441\u0442\u0435\u043c\u044b TSM. \u0420\u0435\u0430\u0433\u0438\u0440\u043e\u0432\u0430\u0442\u044c \u043d\u0435 \u043d\u0443\u0436\u043d\u043e. \u0422\u0435\u043b\u0435\u0444\u043e\u043d: P \u0438\u043b\u0438 \U0001f4f1.', false);
    }
  }, 6000);
  hackUnits.length = 0;
  hackT = Date.now() >= TSGES_HACK_DATE.getTime() ? rand(20, 40) : -1;
  cityFiresStarted = false;
  flameIM = null;
  flamePts.length = 0;
  citySmoke.length = 0;
  burnLights.length = 0;
  fallTasks.length = 0;
  // (120-й генератор снесён — перегрузка больше не срабатывает)
}

function doGeneratorBoom() {
  if (genBoomed || !genStation || !worldGroup) return;
  genBoomed = true;
  const p = genStationPos();
  playBoom();
  playThunder();
  S.shakeT = Math.max(S.shakeT || 0, 1.1);
  flashScreen();
  const flash = new THREE.PointLight(0xffa040, 520, 130, 1.5);
  flash.position.copy(p).setY(4);
  worldGroup.add(flash);
  setTimeout(() => { if (worldGroup) worldGroup.remove(flash); }, 200);
  // огненный шар
  const fb = new THREE.Mesh(
    new THREE.SphereGeometry(1, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.95 })
  );
  fb.position.copy(p).setY(3);
  worldGroup.add(fb);
  let fbs = 1;
  const grow = () => {
    fbs += 0.55;
    fb.scale.setScalar(fbs);
    fb.material.opacity = Math.max(0, 0.95 - fbs * 0.09);
    if (fb.material.opacity > 0) requestAnimationFrame(grow);
    else if (worldGroup) worldGroup.remove(fb);
  };
  grow();
  // обломки разлетаются
  const debM = new THREE.MeshStandardMaterial({ color: 0x2a2a26, roughness: 1 });
  for (let k = 0; k < 8; k++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(rand(0.3, 0.9), rand(0.3, 0.9), rand(0.3, 0.9)), debM);
    d.position.copy(p).add(new THREE.Vector3(rand(-1, 1), rand(0, 1.5), rand(-1, 1)));
    d.castShadow = true;
    worldGroup.add(d);
    genDebris.push({ mesh: d, vel: new THREE.Vector3(rand(-9, 9), rand(6, 13), rand(-9, 9)), av: rand(-6, 6) });
  }
  // пожары (мерцающий свет)
  for (let k = 0; k < 3; k++) {
    const fl = new THREE.PointLight(0xff6020, 0, 16, 1.6);
    fl.position.copy(p).add(new THREE.Vector3(rand(-3, 3), 0.8, rand(-3, 3)));
    worldGroup.add(fl);
    genFires.push(fl);
  }
  // дым
  for (let k = 0; k < 5; k++) {
    const sm = new THREE.Mesh(
      new THREE.SphereGeometry(rand(1, 1.8), 8, 8),
      new THREE.MeshStandardMaterial({ color: 0x55555a, transparent: true, opacity: 0.5, roughness: 1 })
    );
    sm.position.copy(p).setY(rand(1, 4));
    worldGroup.add(sm);
    genSmoke.push({ mesh: sm, t: rand(0, 4) });
  }
  // станция разрушается: заваливается и чернеет
  genStation.rotation.z = 0.38;
  genStation.traverse(o => {
    if (o.isMesh) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mt of mats) {
        if (!mt) continue;
        if (mt.color) mt.color.multiplyScalar(0.25);
        if (mt.emissive) mt.emissive.setHex(0x000000);
      }
    }
  });
  // урон игроку, если стоял близко
  const pd = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
  if (pd < 22) damagePlayer(Math.max(10, Math.round(90 - pd * 3.5)), 'boom');
  panicPos.copy(p);
  panicT = 6;
  showMsg('\u2622 120-\u0419 \u0413\u0415\u041d\u0415\u0420\u0410\u0422\u041e\u0420 \u0412\u0417\u041e\u0420\u0412\u0410\u041b\u0421\u042f!!! 1 \u042f\u041d\u0412\u0410\u0420\u042f 2027');
  tsmAlert('crit', 'TSGES \u00b7 \u042d\u041a\u0421\u0422\u0420\u0415\u041d\u041d\u041e\u0415 \u041e\u041f\u041e\u0412\u0415\u0429\u0415\u041d\u0418\u0415', '\u2622 \u0412\u0417\u0420\u042b\u0412 120-\u0413\u041e \u0413\u0415\u041d\u0415\u0420\u0410\u0422\u041e\u0420\u0410', '\u042d\u0432\u0430\u043a\u0443\u0430\u0446\u0438\u044f \u0438\u0437 \u041a\u0443\u043f\u0438\u043d\u043e. \u0423\u043a\u0440\u043e\u0439\u0442\u0435\u0441\u044c \u0432 \u0437\u0434\u0430\u043d\u0438\u044f\u0445. \u041d\u0435 \u043f\u043e\u0434\u0445\u043e\u0434\u0438\u0442\u0435 \u043a \u0442\u0440\u0430\u0441\u0441\u0435!', true);
  setTimeout(() => tsmAlert('info', '112 \u00b7 \u0417\u0412\u041e\u041d\u041a\u0418 \u0413\u0420\u0410\u0416\u0414\u0410\u041d', '\U0001f4de \u0421\u041e\u041e\u0411\u0429\u0415\u041d\u0418\u042f \u0416\u0418\u0422\u0415\u041b\u0415\u0419', '"\u0423 \u043c\u0435\u043d\u044f \u0432\u0435\u0441\u044c \u0434\u043e\u043c \u0442\u0440\u044f\u0441\u0441\u044f! \u0410\u0433\u0430!", "\u0410 \u043a\u0443\u0440\u044b \u0432\u043e\u043e\u0431\u0449\u0435 \u043d\u0435 \u043c\u043e\u043b\u0435\u043a\u0430\u044e\u0442!"', false), 12000);
  // жертвы на месте: NPC рядом с генератором погибают
  let victims = 0;
  for (const n of [...npcs]) {
    if (n.dead || n.type === 'god') continue;
    if (Math.hypot(n.mesh.position.x - p.x, n.mesh.position.z - p.z) < 14) { killNPC(n); victims++; }
  }
  setTimeout(showMemorial, 9000);
  // TSGES \u0432\u044b\u0435\u0437\u0436\u0430\u0435\u0442 \u043d\u0430 \u043c\u0435\u0441\u0442\u043e \u0430\u0432\u0430\u0440\u0438\u0438
  setTimeout(dispatchTSGES, 14000);
  // огонь перекидывается на Купино
  setTimeout(startCityFires, 18000);
}

// ---------- ВОЗДУШНАЯ БОМБА по стройке ТЦ «Северный» ----------
function updateAirBomb(dt) {
  if (S.map !== 'world') return;
  if (!airBomb.armed) {
    if (Math.hypot(player.pos.x - SEVER_MALL.x, player.pos.z - SEVER_MALL.z) < 85) {
      airBomb.armed = true; airBomb.phase = 'siren'; airBomb.t = 3.2;
      playWhistle();
      showMsg('🚨 ВОЗДУШНАЯ ТРЕВОГА! Кто-то запустил воздушную бомбу по стройке ТЦ «Северный»!');
      tsmAlert('crit', 'TSGES · ПВО СЕВЕР-КУПИНО', '🚨 ВОЗДУШНАЯ ТРЕВОГА', 'Неопознанная воздушная бомба в небе над Север-Купино. Цель — стройка ТЦ «Северный». Отойди подальше!', true);
      const m = new THREE.Group();
      const bodyM = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.5, metalness: 0.6 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 3, 8), bodyM);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 8), bodyM);
      nose.position.y = -2.05; nose.rotation.x = Math.PI;
      for (let f = 0; f < 4; f++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.7), bodyM);
        fin.position.y = 1.3;
        fin.rotation.y = f * Math.PI / 2;
        fin.position.x = Math.sin(f * Math.PI / 2) * 0.5;
        fin.position.z = Math.cos(f * Math.PI / 2) * 0.5;
        m.add(fin);
      }
      m.add(body, nose);
      m.position.set(SEVER_MALL.x + 6, 120, SEVER_MALL.z + 4);
      worldGroup.add(m);
      airBomb.mesh = m;
    }
    return;
  }
  if (airBomb.phase === 'siren') {
    airBomb.t -= dt;
    if (airBomb.t <= 0) { airBomb.phase = 'fall'; airBomb.t = 3.0; playWhistle(); showMsg('💣 БОМБА ПАДАЕТ НА СТРОЙКУ! БЕГИ!'); }
    return;
  }
  if (airBomb.phase === 'fall') {
    airBomb.t -= dt;
    const m = airBomb.mesh;
    const k = 1 - Math.max(0, airBomb.t) / 3.0;
    if (m) { m.position.y = 120 * (1 - k * k); m.rotation.y += dt * 2; }
    S.shakeT = Math.max(S.shakeT || 0, 0.05 + k * 0.22);
    if (airBomb.t <= 0) severBombBoom();
    return;
  }
  for (const s of airBomb.debris) {
    if (!s.mesh.parent) continue;
    s.t += dt;
    s.mesh.position.y += s.vy * dt;
    s.vy = Math.max(0.2, s.vy - dt * 0.5);
    s.mesh.scale.setScalar(s.s0 + s.t * 0.35);
    s.mesh.material.opacity = Math.max(0, 0.55 - s.t * 0.09);
    if (s.t > 7) worldGroup.remove(s.mesh);
  }
  // падение обрушенных плит стройки
  for (const c of airBomb.collapse) {
    if (!c.mesh.parent || c.done) continue;
    if (c.delay > 0) { c.delay -= dt; continue; }
    c.vy -= 22 * dt;
    c.mesh.position.y += c.vy * dt;
    c.mesh.rotation.z += c.vr * dt * Math.min(1, -c.vy / 6);
    if (c.mesh.position.y <= c.rest) { c.mesh.position.y = c.rest; c.done = true; }
  }
}

function severBombBoom() {
  const p = new THREE.Vector3(SEVER_MALL.x + 5, 0.4, SEVER_MALL.z + 0.5);
  if (airBomb.mesh) { worldGroup.remove(airBomb.mesh); airBomb.mesh = null; }
  airBomb.phase = 'boom';
  playBoom(); playThunder(); flashScreen();
  S.shakeT = 0.55;
  panicPos.copy(p); panicT = 6;
  const pdist = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
  if (pdist < 22) damagePlayer(Math.round(8 + 30 * (1 - pdist / 22)), 'boom');
  for (const n of [...npcs]) {
    if (n.type === 'god' || n.downT > 0) continue;
    if (Math.hypot(n.mesh.position.x - p.x, n.mesh.position.z - p.z) < 18) knockNPC(n, 4);
  }
  const crater = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.5, 0.12, 18), new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 1 }));
  crater.position.set(p.x, 0.32, p.z);
  worldGroup.add(crater);
  const fire = new THREE.PointLight(0xffa040, 9, 40, 1.5);
  fire.position.set(p.x, 2.5, p.z);
  worldGroup.add(fire);
  setTimeout(() => { if (worldGroup) worldGroup.remove(fire); }, 600);
  for (let k = 0; k < 7; k++) {
    const sm = new THREE.Mesh(new THREE.SphereGeometry(rand(1.2, 2.4), 8, 8), new THREE.MeshStandardMaterial({ color: 0x55504a, transparent: true, opacity: 0.55, roughness: 1 }));
    sm.position.set(p.x + rand(-3, 3), rand(1, 3), p.z + rand(-3, 3));
    worldGroup.add(sm);
    airBomb.debris.push({ mesh: sm, t: 0, vy: rand(1.2, 2.6), s0: sm.scale.x });
  }
  // ОБРУШЕНИЕ: все недостроенные плиты падают вниз (сверху вниз, с задержкой)
  airBomb.collapse = severSlabs.map((sl, idx) => ({ mesh: sl, delay: (severSlabs.length - idx) * 0.14, vy: rand(-1, 0), vr: rand(0.5, 1.4) * (Math.random() < 0.5 ? -1 : 1), rest: rand(0.3, 1.6) }));
  severSlabs = [];
  // пыль у основания
  for (let k = 0; k < 5; k++) {
    const du = new THREE.Mesh(new THREE.SphereGeometry(rand(1, 2), 8, 8), new THREE.MeshStandardMaterial({ color: 0x6a6258, transparent: true, opacity: 0.5, roughness: 1 }));
    du.position.set(p.x + rand(-5, 5), rand(0.5, 1.5), p.z + rand(-5, 5));
    worldGroup.add(du);
    airBomb.debris.push({ mesh: du, t: 0, vy: rand(1, 2), s0: du.scale.x });
  }
  const rubM = new THREE.MeshStandardMaterial({ color: 0x8a8a84, roughness: 0.9 });
  for (let k = 0; k < 8; k++) {
    const rb = new THREE.Mesh(new THREE.BoxGeometry(rand(0.5, 1.6), rand(0.3, 0.8), rand(0.5, 1.4)), rubM);
    rb.position.set(p.x + rand(-6, 6), rand(0.2, 0.5), p.z + rand(-6, 6));
    rb.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    worldGroup.add(rb);
  }
  showMsg('💥 ВОЗДУШНАЯ БОМБА ударила по ТРЦ «OfficeX»! Башня выдержала — сталь 20 этажей!');
  tsmAlert('warn', 'TSGES · СЕВЕР-КУПИНО', '💥 УДАР ВОЗДУШНОЙ БОМБЫ', 'Кто-то запустил воздушную бомбу по ТРЦ «OfficeX». Башня выдержала, фасад обгорел. Рабочий Бургер работает.', false);
  try { NEWS_ITEMS.unshift('ВОЗДУШНАЯ БОМБА УДАРИЛА ПО ТРЦ «OFFICEX». БАШНЯ ВЫДЕРЖАЛА. «РАБОЧИЙ БУРГЕР» НЕ ЗАКРЫВАЛСЯ.'); } catch (e) {}
}
try { Object.defineProperty(window, 'airbomb', { get() { airBomb.armed = false; airBomb.phase = ''; return '💣 бомба перезаряжена — подойди к стройке ТЦ «Северный»'; } }); } catch (e) { window.airbomb = 1; }

function explodeGeneratorNow() {
  if (genBoomed) return;
  doGeneratorBoom();
  mpBroadcast({ t: 'genboom' });
}
window.genboom = explodeGeneratorNow;
// Консоль: достаточно написать generator_boom (без скобок) или generator_boom()
try {
  Object.defineProperty(window, 'generator_boom', {
    get() { explodeGeneratorNow(); return '\u2622 120-Й ГЕНЕРАТОР ВЗОРВАЛСЯ!'; }
  });
} catch (e) { window.generator_boom = explodeGeneratorNow; }

function updateGeneratorEvent(dt) {
  if (S.map !== 'world') return;
  if (hackT > 0) {
    hackT -= dt;
    if (hackT <= 0) { hackT = -1; hackTSGESLocal(); }
  }
  if (!genStation) return;
  if (genBlinkMats.length) {
    const bl = genBoomed ? 0.06 : 1.5 + Math.sin(performance.now() * 0.006) * 1.1;
    for (const bm of genBlinkMats) bm.emissiveIntensity = Math.max(0.06, bl);
  }
  if (genEventT > 0 && !genBoomed) {
    const before = genEventT;
    genEventT -= dt;
    if (before > 5 && genEventT <= 5) {
      showMsg('\u26a0 120-\u0419 \u0413\u0415\u041d\u0415\u0420\u0410\u0422\u041e\u0420 \u041f\u0415\u0420\u0415\u0413\u0420\u0415\u0412\u0410\u0415\u0422\u0421\u042f!');
      tsmAlert('crit', 'TSGES \u00b7 \u0414\u0418\u0421\u041f\u0415\u0422\u0427\u0415\u0420 120-\u0413\u041e', '\u26a0 \u0410\u0412\u0410\u0420\u0418\u0419\u041d\u0410\u042f \u0421\u0418\u0422\u0423\u0410\u0426\u0418\u042f', '120-\u0439 \u0433\u0435\u043d\u0435\u0440\u0430\u0442\u043e\u0440 \u043f\u0435\u0440\u0435\u0433\u0440\u0435\u0432\u0430\u0435\u0442\u0441\u044f. \u041f\u043e\u043a\u0438\u043d\u044c\u0442\u0435 \u0440\u0430\u0439\u043e\u043d \u0442\u0440\u0430\u0441\u0441\u044b!', true);
      playWhistle(); S.shakeT = Math.max(S.shakeT || 0, 0.15);
    }
    else if (before > 2 && genEventT <= 2) { playWhistle(); S.shakeT = Math.max(S.shakeT || 0, 0.22); }
    if (genEventT <= 0) explodeGeneratorNow();
  }
  for (const d of genDebris) {
    if (d.mesh.position.y <= 0.02 && Math.abs(d.vel.y) < 0.1) continue;
    d.vel.y -= 18 * dt;
    d.mesh.position.addScaledVector(d.vel, dt);
    d.mesh.rotation.x += d.av * dt;
    d.mesh.rotation.z += d.av * 0.7 * dt;
    if (d.mesh.position.y < 0.15) {
      d.mesh.position.y = 0.15;
      d.vel.y *= -0.35;
      d.vel.x *= 0.8;
      d.vel.z *= 0.8;
    }
  }
  for (const fl of genFires) {
    fl.intensity = 6 + Math.sin(performance.now() * 0.02 + fl.position.x) * 3 + rand(-0.6, 0.6);
  }
  for (const sm of genSmoke) {
    sm.t += dt;
    sm.mesh.position.y += dt * 1.6;
    sm.mesh.position.x += Math.sin(sm.t) * dt * 0.4;
    sm.mesh.material.opacity = Math.max(0, 0.5 - sm.mesh.position.y * 0.012);
    if (sm.mesh.position.y > 40 || sm.mesh.material.opacity <= 0) {
      sm.mesh.position.set(genStation.position.x + rand(-2, 2), rand(1, 4), genStation.position.z + rand(-2, 2));
      sm.t = 0;
    }
  }
}

// ---------- TSM: The Sandbox Messages — телефон у каждого, система оповещения TSGES ----------
const phoneOverlay = document.getElementById('phone-overlay');
const phoneFeedEl = document.getElementById('phone-feed');
const phoneTimeEl = document.getElementById('phone-time');
const phoneUnreadEl = document.getElementById('phone-unread');
const tsmBannerEl = document.getElementById('tsm-banner');
const tsmBannerText = document.getElementById('tsm-banner-text');
let tsmOpenFlag = false;
let tsmUnread = 0;
let tsmBannerT = null;
const tsmFeedList = [];

function buildPhoneMesh() {
  const gp = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 0.015),
    new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.4 }));
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.13),
    new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffc050, emissiveIntensity: 1.6 }));
  scr.position.z = 0.009;
  gp.add(body, scr);
  return gp;
}

function tsmFmtTime(d) {
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function playTsmSignal() {
  if (!AC) return;
  const t = AC.currentTime;
  [[880, 0], [1245, 0.22], [880, 0.44]].forEach(([f, dt]) => {
    const o = AC.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    const gn = AC.createGain();
    gn.gain.setValueAtTime(0.001, t + dt);
    gn.gain.linearRampToValueAtTime(0.09, t + dt + 0.03);
    gn.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.2);
    o.connect(gn); gn.connect(AC.destination);
    o.start(t + dt); o.stop(t + dt + 0.22);
  });
}

// у NPC тоже есть телефоны — они достают их при тревоге
function tsmPhonesNearby() {
  for (const n of npcs) {
    if (n.dead || n.type === 'god') continue;
    if (Math.hypot(n.mesh.position.x - player.pos.x, n.mesh.position.z - player.pos.z) > 30) continue;
    if (Math.random() > 0.65) continue;
    const ph = buildPhoneMesh();
    ph.position.set(0.24, 1.18, 0.22);
    ph.rotation.x = -0.5;
    n.mesh.add(ph);
    setTimeout(() => { if (ph.parent) ph.parent.remove(ph); }, rand(5000, 9000));
  }
}

function tsmAlert(lvl, sender, title, text, crit) {
  tsmFeedList.push({ lvl, sender, title, text, time: new Date(), crit: !!crit });
  if (!tsmOpenFlag) tsmUnread++;
  updatePhoneBadge();
  if (tsmOpenFlag) tsmRender();
  if (crit) {
    playTsmSignal();
    if (navigator.vibrate) { try { navigator.vibrate([180, 90, 180]); } catch (e) {} }
    tsmBannerText.textContent = title + ' — ' + text;
    tsmBannerEl.classList.remove('hidden');
    requestAnimationFrame(() => tsmBannerEl.classList.add('show'));
    clearTimeout(tsmBannerT);
    tsmBannerT = setTimeout(() => {
      tsmBannerEl.classList.remove('show');
      setTimeout(() => tsmBannerEl.classList.add('hidden'), 500);
    }, 6500);
    tsmPhonesNearby();
  }
}

function tsmRender() {
  phoneFeedEl.innerHTML = '';
  for (let i = tsmFeedList.length - 1; i >= 0; i--) {
    const a = tsmFeedList[i];
    const d = document.createElement('div');
    d.className = 'tsm-a ' + a.lvl;
    const sEl = document.createElement('div');
    sEl.className = 'tsm-sender';
    sEl.textContent = a.sender;
    const hEl = document.createElement('h4');
    hEl.textContent = a.title;
    const pEl = document.createElement('p');
    pEl.textContent = a.text;
    const tEl = document.createElement('div');
    tEl.className = 'tsm-time';
    tEl.textContent = tsmFmtTime(a.time) + (a.crit ? ' · ⚠ ЭКСТРЕННО' : '');
    d.append(sEl, hEl, pEl, tEl);
    phoneFeedEl.appendChild(d);
  }
}

function updatePhoneBadge() {
  phoneUnreadEl.textContent = tsmUnread ? '(' + tsmUnread + ')' : '';
  const hu = document.getElementById('home-unread');
  if (hu) hu.textContent = tsmUnread ? tsmUnread + ' нов.' : '';
  const pb = document.getElementById('phone-btn');
  if (pb) pb.textContent = tsmUnread ? '📱 ' + tsmUnread : '📱 Телефон';
}

function openPhone() {
  if (!S.started || tsmOpenFlag) return;
  tsmOpenFlag = true;
  tsmUnread = 0;
  updatePhoneBadge();
  tsmRender();
  phoneOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
  phoneTimeEl.textContent = tsmFmtTime(new Date());
  phoneShow('home');
}

function closePhone() {
  if (!tsmOpenFlag) return;
  tsmOpenFlag = false;
  phoneOverlay.classList.add('hidden');
  if (S.started) {
    if (IS_TOUCH) S.playing = true;
    else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  }
}

document.getElementById('phone-btn').addEventListener('click', (e) => { e.stopPropagation(); playClick(); openPhone(); });
const btnPhone = document.getElementById('btn-phone');
btnPhone.addEventListener('touchstart', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (tsmOpenFlag) closePhone(); else openPhone();
}, { passive: false });

// ---------- Приложения телефона: браузер, камера, сеть 5G, Live TV ----------
let tower5G = null;
let towerLampM = null;
let phoneView = 'home';
let camStream = null;
let phoneTvCtx = null;
let tvScrollX = 0;
let brPage = 'home';
let phoneNetEl = document.getElementById('phone-net');

function net5GDist() {
  if (!tower5G) return 9999;
  return Math.hypot(player.pos.x - tower5G.x, player.pos.z - tower5G.z);
}

function netRegion() {
  if (S.map !== 'world') return 'city';
  if (player.pos.z < 22 * TILE) return 'glass';   // Стеклянное
  if (player.pos.z < 42 * TILE) return 'kupino';  // Купино
  if (player.pos.x > 48 * TILE) return 'pripolsha'; // Припольша (за закрытой границей)
  return 'filekarl';                               // Филекарл
}

function net5GStrength() {
  const d = net5GDist();
  let s = 0;
  if (d < 50) s = 4;
  else if (d < 90) s = 3;
  else if (d < 130) s = 2;
  else if (d < 180) s = 1;
  const r = netRegion();
  if (r === 'glass') return 3;                // 4G в Стеклянном до сих пор работает
  if (r === 'kupino') return Math.max(s, 3);  // городской 4G + 5G от вышки
  return s;                                    // Филекарл — только 5G
}

function netName() {
  const r = netRegion();
  const s = net5GStrength();
  if (!s) return 'НЕТ СЕТИ';
  if (r === 'glass') return 'TSG 4G';
  if (r === 'kupino') return s > 3 ? 'TSG 5G' : 'TSG 4G+5G';
  if (r === 'pripolsha') return war.occupied === 'pripolsha' ? 'SEVER-KUPINO 5G (Купино)' : 'PPH ROAMING';
  return 'TSG 5G';
}

function phoneShow(view) {
  phoneView = view;
  document.querySelectorAll('.phview').forEach(v => v.classList.add('hidden'));
  document.getElementById('phone-home').classList.toggle('hidden', view !== 'home');
  document.getElementById('phone-backrow').classList.toggle('hidden', view === 'home');
  const el = document.getElementById('view-' + view);
  if (el) el.classList.remove('hidden');
  if (view === 'tsm') { tsmUnread = 0; updatePhoneBadge(); tsmRender(); }
  if (view === 'net') renderNet();
  if (view === 'browser') renderBrowser();
  if (view === 'bank') renderBank();
  if (view === 'diary') renderDiary();
  if (view === 'vpn') renderVpn();
  if (view === 'gpt') renderGpt();
  if (view === 'dikdat') renderDikDat();
  if (view === 'kengeamm') renderKengeamm();
  if (view === 'wifi') renderWifi();
  if (view === 'portal') renderPortal();
  if (view === 'calls') renderCalls();
  if (view === 'trains') renderTrains();
  if (view === 'dikdat') dikBeatStart(); else dikBeatStop();
  if (view === 'cam') startCam(); else stopCam();
}
const _bossCloseBtn = document.getElementById('boss-frame-close');
if (_bossCloseBtn) _bossCloseBtn.addEventListener('click', closeBossArena);

// ----- статус сети -----
function renderNet() {
  const nb = document.getElementById('net-body');
  if (!nb) return;
  const r = netRegion();
  const s = net5GStrength();
  const d = Math.round(net5GDist());
  const bars = '▮'.repeat(s) + '▯'.repeat(4 - s);
  nb.innerHTML = '';
  const add = (html) => {
    const div = document.createElement('div');
    div.innerHTML = html;
    nb.appendChild(div);
  };
  add('<b>ОПЕРАТОР:</b> TSG');
  if (r === 'glass') {
    add('<b>РЕГИОН:</b> Стеклянное (север)');
    add('<b>СЕТЬ:</b> ' + bars + ' 4G (до сих пор работает!)');
    add('<b>5G:</b> нет — вышка только в Филекарле');
    add('<span class="n-off">3G — отключён (2021)</span>');
    add('4G — провайдер в Стеклянное не доехал, так и работает');
    add('<b>PING:</b> ' + (30 + Math.floor(rand(4, 50))) + ' ms');
  } else if (r === 'kupino') {
    add('<b>РЕГИОН:</b> Купино (столица)');
    add('<b>СЕТЬ:</b> ' + bars + (s > 3 ? ' 5G' : ' 4G + слабый 5G'));
    add('<b>ВЫШКА 5G:</b> Филекарл-1 (' + d + ' м)');
    add('4G городской — стабильно');
    add('<b>PING:</b> ' + (8 + Math.floor(rand(2, 20))) + ' ms');
  } else {
    add('<b>РЕГИОН:</b> Филекарл (пустошь)');
    add('<b>СЕТЬ:</b> ' + bars + (s ? ' 5G' : ' НЕТ СИГНАЛА'));
    add('<b>ВЫШКА:</b> Филекарл-1 (' + d + ' м)');
    add('<b>СТАНДАРТЫ:</b>');
    add('<span class="n-off">3G — отключён (2021)</span>');
    add('<span class="n-off">4G — отключён (2024)</span>');
    add('5G — единственная сеть региона');
    add('<b>PING:</b> ' + (s ? (5 + Math.floor(rand(2, 26))) + ' ms' : '—'));
  }
}

// ----- дневник НСО -----
const HOMEWORK = [
  { id: 'hw1', subj: 'Математика', text: 'Задачи 120–125 (про куриц Стеклянного)' },
  { id: 'hw2', subj: 'История Припольша', text: 'Доклад: почему граница закрыта' },
  { id: 'hw3', subj: 'Физика', text: 'Рассчитать мощность 120-го генератора' },
  { id: 'hw4', subj: 'Русский язык', text: 'Сочинение «Мой хлебный монстр»' },
  { id: 'hw5', subj: 'Информатика', text: 'Написать игру в TSG Code (минимум 1 строчка)' },
];
function hwLoad() { try { return JSON.parse(localStorage.getItem('tsg-diary-hw') || '{}'); } catch (e) { return {}; } }
function gradesLoad() { try { return JSON.parse(localStorage.getItem('tsg-diary-grades') || '{}'); } catch (e) { return {}; } }
function gradesSave(g) { try { localStorage.setItem('tsg-diary-grades', JSON.stringify(g)); } catch (e) {} }
function renderDiary() {
  const b = document.getElementById('diary-body');
  if (!b) return;
  const m = diaryLoad();
  const mins = lessonNowMin();
  const cur = lessonIndexAt(mins);
  const grades = gradesLoad();
  const hw = hwLoad();
  const markTxt = (v) => v === 'ok' ? '✅' : v === 'sm' ? 'СМ' : v === 'n' ? 'Н' : '—';
  let html = '<div class="diary-h">📓 ДНЕВНИК НСО · ' + diaryDayKey() + '</div>';
  html += '<div class="diary-sec">РАСПИСАНИЕ</div>';
  for (let i = 0; i < LESSONS.length; i++) {
    const L = LESSONS[i];
    const cls = i === cur ? ' di-now' : '';
    const t = (x) => tsmFmtTime(new Date(2000, 0, 1, Math.floor(x / 60), x % 60));
    html += '<div class="di-row' + cls + '"><span class="di-time">' + t(L.s) + '–' + t(L.e) + '</span><span class="di-subj">' + L.subj + '</span><b class="di-mark">' + markTxt(m.marks[i]) + '</b></div>';
  }
  html += '<div class="diary-sec">ОЦЕНКИ</div>';
  let anyG = false, sum = 0, cnt = 0;
  for (let i = 0; i < LESSONS.length; i++) {
    const gr = m.graded[i];
    if (gr) { anyG = true; sum += gr; cnt++; html += '<div class="di-row"><span class="di-subj">' + LESSONS[i].subj + '</span><b class="di-mark di-gr">' + gr + '</b></div>'; }
  }
  html += anyG
    ? '<div class="di-note">Средний балл: <b>' + (Math.round(sum / cnt * 100) / 100) + '</b></div>'
    : '<div class="di-note">Оценок пока нет. Приходи на уроки — поставят 3–5 👍</div>';
  html += '<div class="diary-sec">ДОМАШКА</div>';
  for (const h of HOMEWORK) {
    html += '<div class="di-row di-hw"><span>' + (hw[h.id] ? '✔ ' : '☐ ') + h.subj + ': ' + h.text + '</span><button class="di-btn" data-hw="' + h.id + '">' + (hw[h.id] ? 'вернуть' : 'сделано') + '</button></div>';
  }
  html += '<div class="di-note">Прогулы: ' + Object.values(m.marks).filter(v => v === 'n').length + ' · СМ: ' + Object.values(m.marks).filter(v => v === 'sm').length + '</div>';
  html += '<div class="di-note">Школа №1 — Купино, восточнее больницы. Уроки идут по реальным часам!</div>';
  b.innerHTML = html;
}
// клики по домашке (делегирование)
document.getElementById('phone-app').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-hw]');
  if (!btn) return;
  e.stopPropagation();
  const hw = hwLoad();
  hw[btn.dataset.hw] = !hw[btn.dataset.hw];
  try { localStorage.setItem('tsg-diary-hw', JSON.stringify(hw)); } catch (err) {}
  playClick();
  renderDiary();
});

// ----- VPN Fg -----
function vpnOn() { return localStorage.getItem('tsg-vpnfg') === '1'; }
function renderVpn() {
  const b = document.getElementById('vpn-body');
  if (!b) return;
  const on = vpnOn();
  b.innerHTML =
    '<div class="diary-h">🛡 VPN Fg</div>' +
    '<div class="vpn-status">СТАТУС: <b>' + (on ? 'ПОДКЛЮЧЕНО 🟢' : 'ОТКЛЮЧЕНО 🔴') + '</b></div>' +
    '<div class="di-note">Fg-сервер: fg-kupino-1.tsg · Пинг: ' + (on ? '13 ms' : '—') + '</div>' +
    '<div class="di-note">VPN нужен для доступа к ChatGPT (в регионе его заблокировали вместе с 3G и 4G)</div>' +
    '<button id="vpn-toggle">' + (on ? 'ОТКЛЮЧИТЬ' : 'ПОДКЛЮЧИТЬСЯ') + '</button>' +
    '<div id="vpn-log"></div>';
  const t = document.getElementById('vpn-toggle');
  if (t) t.addEventListener('click', toggleVpnFg);
}
function toggleVpnFg() {
  playClick();
  const log = document.getElementById('vpn-log');
  if (vpnOn()) {
    localStorage.removeItem('tsg-vpnfg');
    tsmAlert('warn', 'VPN Fg', 'VPN отключён', 'ChatGPT снова недоступен в регионе НСО', false);
    renderVpn();
    return;
  }
  const steps = ['Поиск Fg-сервера…', 'Подключение к fg-kupino-1.tsg…', 'Туннель установлен ✅', 'Обход блокировки ChatGPT… готово!'];
  let i = 0;
  const next = () => {
    if (log && i < steps.length) {
      const d = document.createElement('div');
      d.textContent = '› ' + steps[i++];
      log.appendChild(d);
      setTimeout(next, 420);
    } else {
      localStorage.setItem('tsg-vpnfg', '1');
      playPop();
      tsmAlert('ok', 'VPN Fg', 'VPN подключён 🟢', 'ChatGPT теперь доступен в приложениях', false);
      renderVpn();
    }
  };
  next();
}

// ----- ChatGPT (работает только с VPN Fg) · РЕАЛЬНЫЙ API: RunicAI -----
// API клиента игрока (runicai_api.py): OpenAI-совместимый chat/completions
const RUNICAI = {
  url: 'https://api.runicai.dev/v1/chat/completions',
  key: 'run-sk-demo-runicai',
  model: 'runic-1',
};
const GPT_FALLBACK = [
  'Я всего лишь GPT из Купино, но звучу увереннее 🤖',
  'Ошибка 120: генератор знаний не запущен. Спроси иначе.',
  'Мой обучающий датасет закончился на «если насрать в терминал».',
  'Думаю… думаю… всё, устал. Спроси что-нибудь попроще.',
  'Ответ есть, но он в Припольше, а граница закрыта.',
];
let gptFallbackIdx = 0;
function gptReply(q) {
  const s = q.toLowerCase();
  if (/привет|здоров|hi|hello|хай/.test(s)) return 'Привет! Я ChatGPT (Купино-регион). Через VPN Fg работаю без лагов 🟢';
  if (/как дела|как ты/.test(s)) return 'Отлично! Работаю на 5G из Филекарла, пинг 12 ms. А у тебя как?';
  if (/хлеб|монстр/.test(s)) return 'Хлебный Монстр — легенда Стеклянного. Не приноси хлеб в печку 🔥🍞';
  if (/припольш/.test(s)) return 'Припольша — страна на юго-востоке. Граница закрыта, но TSGA летает ✈️';
  if (/школ|урок|дневник/.test(s)) return 'Школа №1 в Купино. Прогуляешь — получишь «Н» в Дневнике НСО. Проверено 📓';
  if (/погод|дожд|гроз/.test(s)) return 'Прогноз: дождь, гроза, туман. Классика региона. Зонт не выдаю, у меня VPN 🛡';
  if (/vpn/.test(s)) return 'VPN Fg — лучший VPN региона. Даже без интернета работает (магия Fg).';
  if (/кто ты|ты кто|chatgpt|гпт/.test(s)) return 'Я ChatGPT, региональная сборка. Обучен на сайтах home.tsg и курицах Стеклянного.';
  if (/игр|sandbox/.test(s)) return 'The Sandbox Game v2.2.0 — лучшая игра региона. Факт подтверждён мной 🤖';
  if (/\d[\d+\-*/().\s]*\d|[\d+\-*/]\s*\d/.test(s) && /^[\d+\-*/().\s]+$/.test(q)) {
    try { const r = Function('"use strict";return (' + q + ')')(); return q + ' = ' + r + ' 🧮'; } catch (e) { return 'Ошибка вычисления. Я GPT, а не калькулятор… хотя нет, я и то и то.'; }
  }
  if (/кур/.test(s)) return 'Курицы Стеклянного требуют 5G-роутер. Это их официальная позиция.';
  return GPT_FALLBACK[(gptFallbackIdx++) % GPT_FALLBACK.length];
}
function renderGpt() {
  const b = document.getElementById('gpt-body');
  if (!b) return;
  if (!vpnOn()) {
    b.innerHTML = '<div class="gpt-blocked">🚫 ChatGPT недоступен<br><span>В регионе НСО заблокирован. Включи <b>VPN Fg</b>, чтобы открыть доступ.</span></div><button id="gpt-to-vpn">🛡 Открыть VPN Fg</button>';
    const t = document.getElementById('gpt-to-vpn');
    if (t) t.addEventListener('click', () => { playClick(); phoneShow('vpn'); });
    return;
  }
  b.innerHTML =
    '<div id="gpt-chat"><div class="gpt-msg gpt-bot">ChatGPT (Купино-регион) онлайн 🟢 · API: RunicAI (runic-1) · Задай вопрос:</div></div>' +
    '<div id="gpt-inputrow"><input id="gpt-input" placeholder="Спроси ChatGPT…"><button id="gpt-send">➤</button></div>';
  const inp = document.getElementById('gpt-input');
  document.getElementById('gpt-send').addEventListener('click', gptSend);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') gptSend(); });
}
function gptSend() {
  const inp = document.getElementById('gpt-input');
  const chat = document.getElementById('gpt-chat');
  if (!inp || !chat) return;
  const q = inp.value.trim();
  if (!q) return;
  inp.value = '';
  const add = (cls, text) => {
    const d = document.createElement('div');
    d.className = 'gpt-msg ' + cls;
    d.textContent = text;
    chat.appendChild(d);
    chat.scrollTop = chat.scrollHeight;
  };
  add('gpt-user', q);
  const typing = document.createElement('div');
  typing.className = 'gpt-msg gpt-bot';
  typing.textContent = '… RunicAI (runic-1) думает';
  chat.appendChild(typing);
  chat.scrollTop = chat.scrollHeight;
  playClick();
  // --- реальный запрос к API RunicAI (клиент игрока) ---
  const finish = (text, offline) => {
    typing.remove();
    add('gpt-bot', offline ? text + '\n\n📡 (RunicAI недоступен — офлайн-режим VPN Fg)' : text);
    playPop();
  };
  let done = false;
  const to = setTimeout(() => { if (!done) { done = true; finish(gptReply(q), true); } }, 25000);
  fetch(RUNICAI.url, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + RUNICAI.key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: RUNICAI.model, messages: [{ role: 'user', content: q }] }),
  }).then(r => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(j => {
    if (done) return;
    done = true;
    clearTimeout(to);
    let txt = '';
    try { txt = j.choices[0].message.content; } catch (e) {}
    finish((txt && String(txt).trim()) || '(RunicAI вернул пустой ответ)', false);
  }).catch(() => {
    if (done) return;
    done = true;
    clearTimeout(to);
    finish(gptReply(q), true);
  });
}

// ----- выдача паспорта у здания Президента -----
const PRES_POS = { x: 47 * TILE, z: 28.5 * TILE }; // вход со стороны флага
let presT = 0;
let bossHintT = 0;
function updatePortalPickup(dt) {
  if (!S.started || S.map !== 'world' || S.flying) return;
  presT = (presT || 0) + dt;
  if (presT < 1) return;
  presT = 0;
  const p = portalLoad();
  // ---- подсказки миссии «Напади на босса» (работают всегда) ----
  if (p.bossMission && !p.bossDone) {
    bossHintT += 1;
    const dk = Math.hypot(player.pos.x - KPP_POS.x, player.pos.z - KPP_POS.z);
    const dh = Math.hypot(player.pos.x - HOTEL_POS.x, player.pos.z - HOTEL_POS.z);
    if (dk < 12 && !p.bossKpp) {
      p.bossKpp = true;
      portalSave(p);
      bossHintT = 0;
      showMsg('👮 КПП: «Проходи. Ты же работаешь с государством… Ладно.»');
    } else if (dh < 14 && bossHintT > 4) {
      bossHintT = 0;
      showMsg('🏨 ОТЕЛЬ «ТРЕТЬЯКОВА». Босс ждёт в номере 1 — внутри и налево.');
    }
  }

  if (p.boss3Mission && !p.boss3Done) {
    bossHintT += 1;
    const dH = Math.hypot(player.pos.x - 108, player.pos.z - 82);
    if (dH < 18 && bossHintT > 4) {
      bossHintT = 0;
      showMsg('🏗 Отель стал на 12 этажей выше! Лифт в холле — [E] рядом с ним. Третий босс на 4 этаже.');
    }
  }
  // ---- Миссия «Босс 5»: подсказки (работают всегда) ----
  if (p.boss5Mission && !p.boss5Done) {
    const st5 = p.boss5Stage || 0;
    if (st5 === 4 && inHouse5()) {
      bossHintT = 1.2;
      showMsg('🗣 [E] — крикнуть «ЛОЖИТЕСЬ ВСЕ!»');
    } else if (st5 === 6 && Math.hypot(player.pos.x - EXEC_DOOR.x, player.pos.z - EXEC_DOOR.z) < 18) {
      bossHintT = 1.2;
      showMsg('🏛 ЗДАНИЕ КАЗНИ рядом — подведи босса и жми [E] у двери.');
    } else if (st5 <= 1) {
      bossHintT = 1.2;
      showMsg('🚔 СОБР приехал! Садись в их машину [E] — поехали в Октилаевск.');
    } else if (st5 >= 2 && st5 <= 5) {
      bossHintT = 1.2;
      showMsg('🎯 Дом 4 — село Октилаевск (юго-восток Филекарля, за церковью).');
    }
  }
  // ---- подсказка у лифта и лестницы (работает всегда) ----
  bossHintT += 1;
  const dLift1 = Math.hypot(player.pos.x - LIFT_LOBBY.x, player.pos.z - LIFT_LOBBY.z);
  const dLift4 = Math.hypot(player.pos.x - LIFT_FLOOR4.x, player.pos.z - LIFT_FLOOR4.z);
  const dStair = Math.hypot(player.pos.x - STAIRS_BOTTOM.x, player.pos.z - STAIRS_BOTTOM.z);
  const dHr = Math.hypot(player.pos.x - OX_HR.x, player.pos.z - OX_HR.z);
  const dOxL = Math.hypot(player.pos.x - OX_LIFT_LOBBY.x, player.pos.z - OX_LIFT_LOBBY.z);
  const dBur = Math.hypot(player.pos.x - OX_COUNTER.x, player.pos.z - OX_COUNTER.z);
  if (dBur < 5 && bossHintT > 5) {
    bossHintT = 0;
    showMsg('🍔 РАБОЧИЙ БУРГЕР (20 этаж) — жми [E] у стойки, чтобы открыть меню');
  } else if (dHr < 6 && bossHintT > 5) {
    bossHintT = 0;
    showMsg(office.hired ? '🏢 ОТДЕЛ КАДРОВ: ' + (office.hired === 'clerk' && office.tasks >= 8 ? 'жми [E] — ПОВЫШЕНИЕ до менеджера!' : 'жми [E] — стаж ' + office.tasks + '/8 отчётов') : '🏢 ТРЦ OFFICEX: жми [E] у отдела кадров — устройся на работу!');
  } else if (dOxL < 5 && bossHintT > 5) {
    bossHintT = 0;
    showMsg('🛗 ЛИФТ OFFICEX рядом — жми [E], на 20 этаж (Рабочий Бургер)');
  } else if (dStair < 7 && bossHintT > 5) {
    bossHintT = 0;
    showMsg('🪜 ЛЕСТНИЦА рядом — просто иди по ней вверх на 4 этаж (пешком, выше нельзя)');
  } else if (dLift1 < 5 && bossHintT > 5) {
    bossHintT = 0;
    showMsg('🛗 ЛИФТ рядом — жми [E], чтобы подняться на 4 этаж');
  } else if (dLift4 < 5 && bossHintT > 5) {
    bossHintT = 0;
    showMsg('🛗 ЛИФТ рядом — жми [E], чтобы спуститься на 1 этаж');
  }
  if (p.passport !== 'ready' || p.passportTaken) return;
  const d = Math.hypot(player.pos.x - PRES_POS.x, player.pos.z - PRES_POS.z);
  if (d < 14) {
    p.passportTaken = true;
    portalSave(p);
    playPop();
    flashScreen();
    showMsg('🪪 ПАСПОРТ ПОЛУЧЕН! Ты теперь официальный гражданин TSG');
    tsmAlert('ok', 'ГОСПОРТАЛ TSG', '🪪 Паспорт выдан', 'Здание Президента, окно №1. Проверь данные: гражданин ' + (p.name || 'неизвестен') + '. Паспорт настоящей кожи (хлебной).', false);
  }
}

// ----- Dik Dat (аналог тиктока) -----
const DIK_VIDEOS = [
  { id: 'dk1', author: '@kuponich_official', cap: 'Директор ловит за прогулом 😱 #школа #НСО', dance: '🕺🏫', grad: 'linear-gradient(160deg,#1a3a6a,#7a1a3a)', song: 'Dik Dat · «Звонок на урок (remix)»', likes: 15200 },
  { id: 'dk2', author: '@hlebushek_glass', cap: 'Хлебный Монстр вышел на арену 🍞🔥 #стеклянное', dance: '🍞🔥', grad: 'linear-gradient(160deg,#6a3a1a,#d8b23a)', song: 'Dik Dat · «Хлебный бас»', likes: 98400 },
  { id: 'dk3', author: '@kuritsa_5g', cap: 'Курицы требуют 5G-роутер 🐔📶 #стеклянное', dance: '🐔📶', grad: 'linear-gradient(160deg,#1a5a2a,#3ad86a)', song: 'Dik Dat · «Кудах 128 bpm»', likes: 44100 },
  { id: 'dk4', author: '@tsga_pilot', cap: 'Полёт в Припольшу за 7 секунд ✈️ #tsga', dance: '✈️☁️', grad: 'linear-gradient(160deg,#1a2a5a,#7ab8ff)', song: 'Dik Dat · «Двигатели TSGA»', likes: 233000 },
  { id: 'dk5', author: '@generat0r_120', cap: '120-й генератор снова не запустился ⚡😭 #филекарл', dance: '⚡😭', grad: 'linear-gradient(160deg,#2a2e34,#8a6a1a)', song: 'Dik Dat · «Гул генератора»', likes: 7600 },
  { id: 'dk6', author: '@pripolsha_life', cap: 'Вайб Припольши, граница закрыта 🚧 #припольша', dance: '🚧😎', grad: 'linear-gradient(160deg,#3a1a6a,#d83ab0)', song: 'Dik Dat · «PPH ROAMING beat»', likes: 58300 },
];
let dikIdx = 0;
const DIK_VID_VER = 2; // для кэша видео
function dikData() { try { return JSON.parse(localStorage.getItem('tsg-dikdat') || '{}'); } catch (e) { return {}; } }
function dikSave(d) { try { localStorage.setItem('tsg-dikdat', JSON.stringify(d)); } catch (e) {} }
function fmtViews(n) { return n >= 1000 ? (Math.round(n / 100) / 10) + 'K' : '' + n; }
function renderDikDat() {
  const feed = document.getElementById('dik-feed');
  if (!feed) return;
  const v = DIK_VIDEOS[dikIdx % DIK_VIDEOS.length];
  const d = dikData();
  const liked = !!(d.liked && d.liked[v.id]);
  const likes = v.likes + (liked ? 1 : 0);
  feed.innerHTML =
    '<div class="dik-video" style="background:' + v.grad + '">' +
      '<video class="dik-video-el" src="videos/' + v.id + '.mp4?v=' + DIK_VID_VER + '" autoplay muted loop playsinline></video>' +
      '<div class="dik-views">👀 ' + fmtViews(v.likes * 37) + ' · ' + ((dikIdx % DIK_VIDEOS.length) + 1) + '/' + DIK_VIDEOS.length + '</div>' +
      '<div class="dik-eq"><i></i><i></i><i></i><i></i><i></i></div>' +
      '<div class="dik-cap">' + v.cap + '</div>' +
      '<div class="dik-song">🎵 ' + v.song + '</div>' +
    '</div>';
  const likeBtn = document.getElementById('dik-like');
  likeBtn.classList.toggle('liked', liked);
  likeBtn.innerHTML = (liked ? '❤️ ' : '🤍 ') + '<span id="dik-likes">' + fmtViews(likes) + '</span>';
}
function dikLike() {
  const v = DIK_VIDEOS[dikIdx % DIK_VIDEOS.length];
  const d = dikData();
  if (!d.liked) d.liked = {};
  d.liked[v.id] = !d.liked[v.id];
  dikSave(d);
  playPop();
  if (d.liked[v.id]) {
    const feed = document.getElementById('dik-feed');
    for (let k = 0; k < 5; k++) {
      const h = document.createElement('span');
      h.className = 'dik-heart';
      h.textContent = '❤️';
      h.style.left = (20 + Math.random() * 60) + '%';
      h.style.top = (30 + Math.random() * 30) + '%';
      h.style.animationDelay = (k * 0.08) + 's';
      feed.appendChild(h);
      setTimeout(() => h.remove(), 1200);
    }
  }
  renderDikDat();
}
function dikNext(d) { dikIdx = (dikIdx + (d || 1) + DIK_VIDEOS.length) % DIK_VIDEOS.length; playClick(); renderDikDat(); }
document.getElementById('dik-prev').addEventListener('click', () => dikNext(-1));
document.getElementById('dik-next').addEventListener('click', () => dikNext(1));
document.getElementById('dik-like').addEventListener('click', dikLike);
document.getElementById('dik-feed').addEventListener('dblclick', dikLike);
// свайп вверх/вниз по ленте
let dikTouchY = null;
document.getElementById('dik-feed').addEventListener('touchstart', (e) => { dikTouchY = e.touches[0].clientY; }, { passive: true });
document.getElementById('dik-feed').addEventListener('touchend', (e) => {
  if (dikTouchY === null) return;
  const dy = dikTouchY - e.changedTouches[0].clientY;
  if (Math.abs(dy) > 30) dikNext(dy > 0 ? 1 : -1);
  dikTouchY = null;
}, { passive: true });
// бит, пока открыт Dik Dat
let dikBeatT = null;
function dikBeatStart() {
  if (dikBeatT || !AC) return;
  let step = 0;
  dikBeatT = setInterval(() => {
    if (!AC) return;
    const t = AC.currentTime;
    if (step % 2 === 0) {
      const o = AC.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
      const g = AC.createGain();
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + 0.15);
    } else {
      const b = AC.createBufferSource();
      const buf = AC.createBuffer(1, 600, AC.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < 600; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / 600) * 0.35;
      b.buffer = buf;
      const g = AC.createGain();
      g.gain.value = 0.5;
      b.connect(g); g.connect(master);
      b.start(t);
    }
    step++;
  }, 250);
}
function dikBeatStop() { if (dikBeatT) { clearInterval(dikBeatT); dikBeatT = null; } }

// ----- Kengeamm (аналог Инстаграма, работает только с VPN Fg) -----
const KG_SERVERS = [
  { id: 'kupino', name: 'Fg-kupino', ping: 8, note: 'столица' },
  { id: 'pripolsha', name: 'fg-Pripolsha', ping: 134, note: 'roaming PPH' },
  { id: 'selo', name: 'fg-Selo', ping: 42, note: '4G Стеклянное' },
];
const KG_POSTS = {
  kupino: [
    { id: 'kgk1', ava: '🏙', author: '@kuponich_official', loc: 'Купино, центр', bg: 'linear-gradient(150deg,#1a3a6a,#3a7ad8)', pic: '🏙', cap: 'Наш город лучше всех. Факт.', likes: 15200, cmt: 'купинский патриотизм на максимуме' },
    { id: 'kgk2', ava: '🏥', author: '@bolnica_kupino', loc: 'Купино, больница', bg: 'linear-gradient(150deg,#2a5a3a,#7ad8a0)', pic: '💉', cap: 'График прививок от хлебной аллергии 🍞❌', likes: 8421, cmt: 'а от СМ прививки есть?' },
    { id: 'kgk3', ava: '🏫', author: '@shkola_1_kupino', loc: 'Школа №1', bg: 'linear-gradient(150deg,#6a5a1a,#d8b23a)', pic: '📓', cap: 'Напоминаем: за прогул — Н. Мы всё видим.', likes: 23100, cmt: 'директор опять в треде' },
  ],
  pripolsha: [
    { id: 'kgp1', ava: '🌅', author: '@pripolsha_life', loc: 'Припольша, море', bg: 'linear-gradient(150deg,#3a1a6a,#d83ab0)', pic: '🌅', cap: 'Закат, который вы никогда не увидите (граница закрыта)', likes: 58300, cmt: 'а я увидел, я на самолёте TSGA' },
    { id: 'kgp2', ava: '✈️', author: '@tsga_pilot', loc: 'ВПП Купино', bg: 'linear-gradient(150deg,#1a2a5a,#7ab8ff)', pic: '✈️', cap: '7.2 секунды — и ты в другой стране', likes: 233000, cmt: 'рекорд региона' },
    { id: 'kgp3', ava: '🚧', author: '@pph_border', loc: 'Граница', bg: 'linear-gradient(150deg,#5a2a1a,#d87a3a)', pic: '🚧', cap: 'ГРАНИЦА ЗАКРЫТА. Спасибо за понимание.', likes: 9840, cmt: 'уже двойным забором' },
  ],
  selo: [
    { id: 'kgs1', ava: '🐔', author: '@kuritsa_5g', loc: 'Стеклянное, двор', bg: 'linear-gradient(150deg,#1a5a2a,#3ad86a)', pic: '🐔', cap: '5G так и не дали. Публикуем через VPN Fg.', likes: 44100, cmt: 'курицы знают про VPN' },
    { id: 'kgs2', ava: '🍞', author: '@hlebushek_glass', loc: 'Стеклянное, печка', bg: 'linear-gradient(150deg,#6a3a1a,#d8b23a)', pic: '🍞', cap: 'Не приносите хлеб к печке. Пожалуйста.', likes: 98400, cmt: 'слишком поздно' },
    { id: 'kgs3', ava: '❄️', author: '@steklyannoe_4g', loc: 'Стеклянное', bg: 'linear-gradient(150deg,#2a3a5a,#a0c8f0)', pic: '❄️', cap: '4G до сих пор работает. Провайдер, мы вас ждём с 2021.', likes: 7600, cmt: 'он не доедет' },
  ],
};
function kgServer() {
  let id = localStorage.getItem('tsg-kg-server');
  if (!KG_SERVERS.find(s => s.id === id)) id = 'kupino';
  return KG_SERVERS.find(s => s.id === id);
}
function kgData() { try { return JSON.parse(localStorage.getItem('tsg-kengeamm') || '{}'); } catch (e) { return {}; } }
function kgSave(d) { try { localStorage.setItem('tsg-kengeamm', JSON.stringify(d)); } catch (e) {} }
function renderKengeamm() {
  const b = document.getElementById('kg-body');
  if (!b) return;
  if (!vpnOn()) {
    b.innerHTML = '<div class="kg-blocked">🚫 Kengeamm недоступен<br><span>Соцсеть региона заблокирована. Включи <b>VPN Fg</b> и выбери один из 3 серверов Fg.</span></div><button id="kg-to-vpn">🛡 Открыть VPN Fg</button><div class="kg-legal">Kengeamm — аналог Instagram*</div>';
    const t = document.getElementById('kg-to-vpn');
    if (t) t.addEventListener('click', () => { playClick(); phoneShow('vpn'); });
    return;
  }
  const srv = kgServer();
  const d = kgData();
  if (!d.liked) d.liked = {};
  let html = '<div class="kg-head"><div class="kg-title">📸 Kengeamm</div><div class="kg-servers">';
  for (const s of KG_SERVERS) {
    html += '<div class="kg-srv' + (s.id === srv.id ? ' on' : '') + '" data-kg-srv="' + s.id + '">' + s.name + '<span class="kg-ping">' + s.ping + ' ms</span></div>';
  }
  html += '</div></div>';
  html += '<div class="kg-stories">';
  for (const st of [{ e: '🍞', n: 'hleb' }, { e: '🐔', n: 'kuritsa' }, { e: '✈️', n: 'tsga' }, { e: '📓', n: 'shkola1' }, { e: '🌅', n: 'pph' }]) {
    html += '<div class="kg-story" data-kg-story="' + st.n + '"><div class="kg-ring">' + st.e + '</div>' + st.n + '</div>';
  }
  html += '</div>';
  for (const p of KG_POSTS[srv.id]) {
    const liked = !!d.liked[p.id];
    html += '<div class="kg-post">' +
      '<div class="kg-posthead"><div class="kg-ava">' + p.ava + '</div><div>' + p.author + '<span class="kg-loc">📍 ' + p.loc + ' · ' + srv.name + '</span></div></div>' +
      '<div class="kg-photo" style="background:' + p.bg + '">' + p.pic + '</div>' +
      '<div class="kg-actions"><span class="kg-act" data-kg-like="' + p.id + '">' + (liked ? '❤️' : '🤍') + '</span><span>💬</span><span>✈️</span></div>' +
      '<div class="kg-likes">' + fmtViews(p.likes + (liked ? 1 : 0)) + ' отметок «Нравится»</div>' +
      '<div class="kg-cap"><b>' + p.author + '</b> ' + p.cap + '</div>' +
      '<div class="kg-cmt">💬 ' + p.cmt + '</div>' +
    '</div>';
  }
  html += '<div class="kg-cmt" style="padding:8px 12px 2px">Kengeamm · сервер: ' + srv.name + ' (' + srv.note + ') · VPN Fg активен 🟢</div>';
  html += '<div class="kg-legal">Kengeamm — аналог Instagram*</div>';
  b.innerHTML = html;
  b.querySelectorAll('[data-kg-srv]').forEach(el => el.addEventListener('click', () => {
    localStorage.setItem('tsg-kg-server', el.dataset.kgSrv);
    playClick();
    showMsg('📸 Kengeamm: подключено к ' + el.dataset.kgSrv);
    renderKengeamm();
  }));
  b.querySelectorAll('[data-kg-story]').forEach(el => el.addEventListener('click', () => {
    playPop();
    showMsg('📸 История @' + el.dataset.kgStory + ' просмотрена 👀');
  }));
  b.querySelectorAll('[data-kg-like]').forEach(el => el.addEventListener('click', () => {
    const dd = kgData();
    if (!dd.liked) dd.liked = {};
    dd.liked[el.dataset.kgLike] = !dd.liked[el.dataset.kgLike];
    kgSave(dd);
    if (dd.liked[el.dataset.kgLike]) playPop(); else playClick();
    renderKengeamm();
  }));
}

// ----- Wi-Fi сети региона -----
const WIFI_NETS = [
  { id: 'bolnica', ssid: 'bolnica_internet', pass: null, pos: { x: 146, z: 122 }, note: 'открытая сеть больницы Купино' },
  { id: 'police', ssid: 'tsg_router_669687', pass: 'hyuy', pos: { x: 68, z: 158 }, note: 'отдел полиции Купино ⚠' },
  { id: 'school', ssid: 'kupino_school', pass: 'ggg11g', pos: { x: 158, z: 162 }, note: 'Школа №1 · нужна регистрация в Госпортале TSG' },
  { id: 'tpete', ssid: 'tpete', pass: 'router_g_11', pos: { x: 40, z: 132 }, note: 'ТЦ «Пётр», бесплатный для покупателей' },
  { id: 'tgrig', ssid: 'tgrig', pass: 'greg2024', pos: { x: 36, z: 133 }, note: 'ТЦ «Григорий», бесплатный для покупателей' },
  { id: 'tsever', ssid: 'tsever_free', pass: null, pos: { x: 210, z: 200 }, note: 'ТЦ «Северный» (стройка), Wi-Fi от стройплощадки' },
];
function wifiConnectedId() { return localStorage.getItem('tsg-wifi') || null; }
function wifiDist(n) { return Math.hypot(player.pos.x - n.pos.x, player.pos.z - n.pos.z); }
function wifiSignal(n) { const d = wifiDist(n); return d < 12 ? 4 : d < 22 ? 3 : d < 32 ? 2 : d < 45 ? 1 : 0; }
let wfErr = '';
let wfOpen = null;
function renderWifi() {
  const b = document.getElementById('wifi-body');
  if (!b) return;
  const cur = wifiConnectedId();
  const nets = [...WIFI_NETS].sort((a, c) => wifiDist(a) - wifiDist(c));
  let html = '<div class="wf-h">📶 WI-FI РЕГИОНА</div>';
  if (cur) {
    const cn = WIFI_NETS.find(n => n.id === cur);
    html += '<div class="wf-net on"><div class="wf-row"><span class="wf-name">✅ ' + cn.ssid + '</span><span class="wf-sig">подключено</span></div><div class="wf-note">ты рядом с точкой доступа — интернет льётся рекой</div>';
    if (cn.id === 'police') html += '<div class="wf-note">…и не спрашивай как, но полиция уже идёт</div>';
    html += '</div>';
  }
  for (const n of nets) {
    const sig = wifiSignal(n);
    const bars = '▮'.repeat(sig) + '▯'.repeat(4 - sig);
    html += '<div class="wf-net' + (cur === n.id ? ' on' : '') + '"><div class="wf-row" data-wifi="' + n.id + '"><span class="wf-name">' + (n.pass ? '🔒' : '🔓') + ' ' + n.ssid + '</span><span class="wf-sig">' + bars + ' ' + Math.round(wifiDist(n)) + ' м</span></div><div class="wf-note">' + n.note + '</div>';
    if (wfErr && wfErr.startsWith(n.id)) html += '<div class="wf-err">' + wfErr.slice(n.id.length + 1) + '</div>';
    if (wfOpen === n.id) {
      html += '<div class="wf-passrow"><input id="wf-pass" placeholder="пароль сети" autocomplete="off"><button data-wifi-go="' + n.id + '">OK</button></div>';
    }
    html += '</div>';
  }
  html += '<div class="wf-note">Пароль от kupino_school можно получить в 🏛 Госпортале TSG после регистрации</div>';
  b.innerHTML = html;
  b.querySelectorAll('[data-wifi]').forEach(el => el.addEventListener('click', () => {
    const n = WIFI_NETS.find(x => x.id === el.dataset.wifi);
    wfErr = '';
    if (!n.pass) { wifiConnect(n.id); return; }
    wfOpen = (wfOpen === n.id) ? null : n.id;
    playClick();
    renderWifi();
  }));
  b.querySelectorAll('[data-wifi-go]').forEach(el => el.addEventListener('click', () => {
    const n = WIFI_NETS.find(x => x.id === el.dataset.wifiGo);
    const inp = document.getElementById('wf-pass');
    const p = inp ? inp.value.trim() : '';
    if (n.id === 'school' && !(portalLoad().schoolWifi)) {
      wfErr = n.id + '|Требуется регистрация в 🏛 Госпортале TSG (заявка на Wi-Fi)';
      wfOpen = null; playClick(); renderWifi(); return;
    }
    if (p !== n.pass) {
      wfErr = n.id + '|Неверный пароль. Попробуй ещё.';
      playClick(); renderWifi(); return;
    }
    wifiConnect(n.id);
  }));
  const pi = document.getElementById('wf-pass');
  if (pi) pi.addEventListener('keydown', (e) => { if (e.key === 'Enter') b.querySelector('[data-wifi-go]')?.click(); });
}
function wifiConnect(id) {
  const n = WIFI_NETS.find(x => x.id === id);
  localStorage.setItem('tsg-wifi', id);
  wfErr = ''; wfOpen = null;
  playPop();
  showMsg('📶 Wi-Fi: подключено к ' + n.ssid);
  if (id === 'police') {
    tsmAlert('crit', 'ПОЛИЦИЯ КУПИНО', '🚨 ВЗЛОМ', 'Ты подключился к роутеру полиции. IP записан. Жди.', true);
    setTimeout(() => { if (S.started && !S.dead) arrest(); }, 1600);
  }
  renderWifi();
}

// ----- Госпортал TSG -----
function portalLoad() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem('tsg-portal') || '{}'); } catch (e) {}
  if (!p.vacc) p.vacc = [];
  return p;
}
function portalSave(p) { try { localStorage.setItem('tsg-portal', JSON.stringify(p)); } catch (e) {} }
const PORTAL_VACC = ['От хлебной аллергии 🍞', 'От укуса сороконожки 🐛', 'От 3G-излучения 📡', 'От прогулов (плацебо) 📓'];
function closeBossArena() {
  const w = document.getElementById('boss-frame-wrap');
  const f = document.getElementById('boss-frame');
  if (!w || !f) return;
  w.classList.remove('open');
  setTimeout(() => { f.src = 'about:blank'; }, 200);
}
function renderTrains() {
  const b = document.getElementById('trains-body');
  if (!b) return;
  if (S.map !== 'world') {
    b.innerHTML = '<div class="pt-card">🚆 Поезда ходят только в большом мире.<br>Открой карту мира — там железная дорога TSG.</div>';
    return;
  }
  let html = '<div style="text-align:center;font-weight:800;font-size:12px;color:#8aff9a;margin:4px 0">🚆 ПОЕЗДА TSG · РЖД КУПИНО</div>';
  for (const t of trains) {
    let st;
    if (t.forceStop > 0) st = '<span style="color:#ff6a5a">ТОРМОЗИМ (телефон)</span>';
    else if (t.dwell > 0) st = '<span style="color:#7cff7c">СТОИТ · ' + Math.ceil(t.dwell) + 'с</span>';
    else st = Math.round(Math.abs(t.speed) * KMH) + ' км/ч';
    const dist = Math.round(Math.hypot(RAIL_X - player.pos.x, t.g.position.z - player.pos.z));
    html += '<div class="pt-card"><b>' + t.name + '</b><br>Статус: ' + st + ' · ' + dist + 'м от тебя</div>';
  }
  html += '<button class="pt-btn" id="train-stop-btn" style="width:100%">🛑 ОСТАНОВИТЬ БЛИЖАЙШИЙ ПОЕЗД</button>';
  html += '<div style="font-size:10px;color:#8a96a4;margin-top:6px">Пока поезд стоит — можно зайти внутрь или держаться за крышу сколько угодно.</div>';
  b.innerHTML = html;
  const btn = document.getElementById('train-stop-btn');
  if (btn) btn.addEventListener('click', () => { playClick(); requestTrainStop(); });
}
function requestTrainStop() {
  if (S.map !== 'world' || !trains.length) { showMsg('🚆 Поездов нет — они ходят только в большом мире.'); return; }
  let best = null, bd = Infinity;
  for (const t of trains) {
    const d = Math.abs(t.g.position.z - player.pos.z);
    if (d < bd) { bd = d; best = t; }
  }
  best.forceStop = 8;
  renderTrains();
  showMsg('🚆 Машинист «' + best.name + '»: «Принял, тормозим!» · ' + Math.round(bd) + 'м до тебя — успей взяться за крышу!');
}
function renderCalls() {
  const b = document.getElementById('calls-body');
  if (!b) return;
  let html = '<div style="text-align:center;font-weight:800;font-size:12px;color:#8aff9a;margin:4px 0">📞 ЗВОНКИ</div>';
  html += '<div style="text-align:center;font-size:10px;color:#8a96a4;margin-bottom:6px">Контакты · сеть TSG 5G</div>';
  const contacts = [
    ['СОБР 🚔', 'спецназ · арест беглеца в палатке', 'sobr'],
    ['Полиция 112 👮', 'обычная полиция Купино', 'police'],
    ['Скорая 103 🚑', 'TSGES медицинская', 'amb'],
    ['TSGES 120 🔥', 'пожарные + генератор 120-й', 'fire'],
    ['МОПР 🕵️', 'международный отдел розыска', 'mopr'],
  ];
  for (const [nm, desc, id] of contacts) {
    html += '<div class="pt-card" style="padding:6px 8px"><b>' + nm + '</b><br><span style="font-size:10px;color:#8a96a4">' + desc + '</span><button class="pt-btn" data-call="' + id + '" style="display:block;width:100%;margin-top:4px">📞 Позвонить</button></div>';
  }
  b.innerHTML = html;
  b.querySelectorAll('[data-call]').forEach(el => el.addEventListener('click', () => {
    playClick();
    const id = el.getAttribute('data-call');
    if (id === 'sobr') callSobr();
    else if (id === 'police') { closePhone(); showMsg('📞 Полиция: «Алло? Если это по пельменям — они уже в пути».'); }
    else if (id === 'amb') { closePhone(); showMsg('📞 Скорая: «Купите гречку. Отпадёт желание жаловаться».'); }
    else if (id === 'fire') { closePhone(); showMsg('📞 TSGES: «120-й генератор опять? Поняли, приняли, едим».'); }
    else if (id === 'mopr') { closePhone(); showMsg('📞 МОПР: «Данные собираются. Спасибо за сотрудничество».'); }
  }));
}

function renderPortal() {
  const b = document.getElementById('portal-body');
  if (!b) return;
  const p = portalLoad();
  let html = '<div class="wf-h">🏛 ГОСУДАРСТВЕННЫЙ ПОРТАЛ TSG</div>';
  if (!p.name) {
    html += '<div class="pt-card pt-reg"><b>РЕГИСТРАЦИЯ</b><br>Гражданин региона, зарегистрируйся для доступа к госуслугам:<input id="pt-name" placeholder="ФИО (например, Иван Купинов)"><button class="pt-btn" id="pt-reg-btn">Зарегистрироваться</button></div>';
    html += '<div class="pt-card gray">🔒 Остальные услуги доступны после регистрации</div>';
  } else {
    html += '<div class="pt-card"><b>ГРАЖДАНИН:</b> ' + p.name + ' <span class="pt-ok">✅</span><br><span class="wf-note">личное дело №' + (1000 + (p.name.length * 731) % 9000) + '-TSG</span></div>';
    // Wi-Fi школы
    html += '<div class="pt-card"><b>📶 ЗАЯВКА НА Wi-Fi ШКОЛЫ</b><br>';
    if (p.schoolWifi) html += 'Заявка одобрена ✅<br>Сеть: kupino_school<br>Пароль: <b>ggg11g</b>';
    else html += 'Статус: не подана<button class="pt-btn" id="pt-wifi-btn">Подать заявку</button>';
    html += '</div>';
    // Паспорт
    html += '<div class="pt-card"><b>🪪 ПАСПОРТ ГРАЖДАНИНА TSG</b><br>';
    if (p.passportTaken) html += '<span class="pt-ok">Получен ✅</span> Ты официальный гражданин TSG!<br>Серия: ' + (66 + (p.name.length % 3)) + ' №' + (100000 + (p.name.length * 977) % 899999);
    else if (p.passport === 'ready') html += '<span class="pt-ok">Готов! ✅</span> Забери лично в здании Президента (Купино, северо-восток, у флага).<br>Серия: ' + (66 + (p.name.length % 3)) + ' №' + (100000 + (p.name.length * 977) % 899999);
    else if (p.passport && Date.now() > p.passport) { p.passport = 'ready'; portalSave(p); html += '<span class="pt-ok">Готов! ✅</span> Забери лично в здании Президента (северо-восток Купино).'; }
    else if (p.passport) html += 'Оформляется… ⏳ (обычно 5 секунд, это рекорд региона)';
    else html += 'Статус: не заказан<button class="pt-btn" id="pt-pass-btn">Заказать паспорт</button>';
    html += '</div>';
    // Прививки
    html += '<div class="pt-card"><b>💉 ПРИВИВКИ</b><br>';
    for (const v of PORTAL_VACC) {
      if (p.vacc.includes(v)) html += '✅ ' + v + '<br>';
      else html += '☐ ' + v + ' <button class="pt-btn gray" data-vacc="' + v + '">Записаться</button><br>';
    }
    html += '</div>';
    // Справка о прогулах
    try {
      const m = JSON.parse(localStorage.getItem('tsg-diary') || '{}');
      const nk = Object.values(m.marks || {}).filter(v => v === 'n').length;
      html += '<div class="pt-card"><b>📄 СПРАВКА О ПРОГУЛАХ</b><br>Пропущено уроков (Н): <b>' + nk + '</b>' + (nk > 2 ? ' — рекомендация: приходить в Школу №1' : ' — поведение удовлетворительное') + '</div>';
    } catch (e) {}
    html += '<div class="wf-note">Госпортал TSG · работает на 120-м генераторе (почти всегда)</div>';
  }
  b.innerHTML = html;
  const rb = document.getElementById('pt-reg-btn');
  if (rb) rb.addEventListener('click', () => {
    const nm = (document.getElementById('pt-name')?.value || '').trim();
    if (!nm) { showMsg('🏛 Введи ФИО для регистрации'); return; }
    const pp = portalLoad(); pp.name = nm; portalSave(pp);
    playPop();
    tsmAlert('ok', 'ГОСПОРТАЛ TSG', 'Регистрация завершена ✅', 'Добро пожаловать, ' + nm + '! Доступны все госуслуги.', false);
    renderPortal();
  });
  const wb = document.getElementById('pt-wifi-btn');
  if (wb) wb.addEventListener('click', () => {
    const pp = portalLoad(); pp.schoolWifi = true; portalSave(pp);
    playPop(); showMsg('🏛 Заявка на Wi-Fi школы одобрена! Пароль в Госпортале');
    renderPortal();
  });
  const pb = document.getElementById('pt-pass-btn');
  if (pb) pb.addEventListener('click', () => {
    const pp = portalLoad(); pp.passport = Date.now() + 5000; portalSave(pp);
    playPop(); showMsg('🏛 Паспорт заказан. Готовность: 5 секунд');
    renderPortal();
  });
  b.querySelectorAll('[data-vacc]').forEach(el => el.addEventListener('click', () => {
    const pp = portalLoad(); pp.vacc.push(el.dataset.vacc); portalSave(pp);
    playPop(); showMsg('💉 Запись на прививку: ' + el.dataset.vacc);
    renderPortal();
  }));
}

// ----- браузер -----
const BR_PAGES = {
  'home.tsg': { title: 'TSG-ПОИСК', text: 'Всё интернет-пространство региона — 4 сайта:', links: ['news.kupino.tsg', 'avto.filekarl.tsg', '5g.tsg', 'kupiprodai.tsg'] },
  'kupiprodai.tsg': { title: 'КУПИ-ПРОДАЙ · КУПИНО', text: 'Продавай всё, что нашёл. Монеты сразу на карту TSG. (подсказка: 🔥 + 🍞 = 💰)' },
  'news.kupino.tsg': { title: 'НОВОСТИ КУПИНО 12.0', text: '120-й генератор снова не запустился. ТЦ «Пётр» объявил распродажу обгоревших товаров. Куры Стеклянного потребовали 5G-роутер.' },
  'avto.filekarl.tsg': { title: 'АВТОРЫНОК ФИЛЕКАРЛ', text: 'Доставка по региону за 5 секунд — машина приедет на парковку рядом с тобой. Оплата монетами.' },
  '5g.tsg': { title: 'ПОКРЫТИЕ 5G', text: 'Единственная вышка региона: Филекарл-1. 3G отключён в 2021. 4G отключён в 2024 (но в Стеклянном до сих пор ловит — провайдер туда не доехал). Кто не успел — тот опоздал.' },
};

const AVTO_CARS = [
  { id: 'car-fedralil', name: 'Fedralil', price: 200 },
  { id: 'car-lariri', name: 'Lariri', price: 350 },
  { id: 'car-titro', name: 'Титро пикап (после наводнения)', price: 90 },
  { id: 'car-pitbike', name: 'Питбайк (быстрый)', price: 150 },
  { id: 'car-moto', name: 'Мотоцикл', price: 0 },
];
function buyAvtoCar(car) {
  if (car.price <= 0) {
    showMsg('🏍 Сосед не продаёт мотоцикл. Он и сам им не пользуется.');
    return;
  }
  if (coins < car.price) {
    showMsg('💳 Недостаточно монет: нужно ' + car.price + ', у тебя ' + coins);
    return;
  }
  const def = CATALOG.find(d => d.id === car.id);
  if (!def) return;
  const dir = forwardFlat();
  const x = player.pos.x + dir.x * 3.5, z = player.pos.z + dir.z * 3.5;
  const o = addSpawned(def, x, 0, z, player.yaw + Math.PI);
  coins -= car.price;
  saveCoins();
  updateCoinsHud();
  playPop();
  mpBroadcast({ t: 'spawn', id: car.id, x, y: 0, z, ry: o.mesh.rotation.y, uid: o.uid });
  showMsg('🚗 ' + car.name + ' куплен! Он на парковке рядом с тобой. −' + car.price + ' 💳');
  renderBrowser();
}
function sellKupiItem(id) {
  const item = SHOP.find(s => s.id === id);
  if (!item || !foodBag[id]) return;
  foodBag[id]--;
  if (foodBag[id] <= 0) delete foodBag[id];
  saveFoodBag();
  const price = Math.max(5, Math.ceil(item.price * 1.6));
  addCoins(price);
  playPop();
  showMsg('🛒 Продано: ' + item.name + ' (+' + price + ' 🪙)');
  renderShop();
  renderBrowser();
}
function renderBrowser() {
  const bc = document.getElementById('br-content');
  const bu = document.getElementById('br-url');
  if (!bc) return;
  const pg = BR_PAGES[brPage] || BR_PAGES['home.tsg'];
  bu.textContent = brPage;
  bc.innerHTML = '';
  const t = document.createElement('b');
  t.textContent = pg.title;
  bc.appendChild(t);
  if (pg.text) {
    const p = document.createElement('p');
    p.textContent = pg.text;
    bc.appendChild(p);
  }
  for (const lk of pg.links || []) {
    const aEl = document.createElement('span');
    aEl.className = 'br-link';
    aEl.textContent = '→ ' + lk;
    aEl.addEventListener('click', (e) => { e.stopPropagation(); brPage = lk; renderBrowser(); });
    bc.appendChild(aEl);
  }
  if (brPage === 'avto.filekarl.tsg') {
    const bal = document.createElement('p');
    bal.textContent = 'На счету: 💳 ' + coins;
    bc.appendChild(bal);
    for (const car of AVTO_CARS) {
      const row = document.createElement('p');
      row.textContent = '🚗 ' + car.name + (car.price > 0 ? ' — ' + car.price + ' 💳 ' : ' — не продаётся (у соседа) ');
      const btn = document.createElement('span');
      btn.className = 'br-link';
      btn.textContent = '🛒 КУПИТЬ';
      btn.addEventListener('click', (e) => { e.stopPropagation(); buyAvtoCar(car); });
      row.appendChild(btn);
      bc.appendChild(row);
    }
  }
  if (brPage === 'kupiprodai.tsg') {
    const bal = document.createElement('p');
    bal.textContent = 'На счету: 💳 ' + coins;
    bc.appendChild(bal);
    const foods = Object.keys(foodBag).filter(id => foodBag[id] > 0 && SHOP.some(s => s.id === id));
    if (!foods.length) {
      const p = document.createElement('p');
      p.textContent = 'Лотов нет — рюкзак пуст. Иди добывай товар.';
      bc.appendChild(p);
    }
    for (const id of foods) {
      const item = SHOP.find(s => s.id === id);
      const price = Math.max(5, Math.ceil(item.price * 1.6));
      const row = document.createElement('p');
      row.textContent = item.name + ' ×' + foodBag[id] + ' — продажа по ' + price + ' 🪙 ';
      const btn = document.createElement('span');
      btn.className = 'br-link';
      btn.textContent = '💰 ПРОДАТЬ';
      btn.addEventListener('click', (e) => { e.stopPropagation(); sellKupiItem(id); });
      row.appendChild(btn);
      bc.appendChild(row);
    }
  }
  if (brPage !== 'home.tsg') {
    const home = document.createElement('span');
    home.className = 'br-link';
    home.textContent = '← на главную';
    home.addEventListener('click', (e) => { e.stopPropagation(); brPage = 'home.tsg'; renderBrowser(); });
    bc.appendChild(home);
  }
}

// ----- TSGBank (v1.5.0-beta) -----
let bank = { debt: 0, dep: 0, last: Date.now() };
try { bank = Object.assign(bank, JSON.parse(localStorage.getItem('tsg-bank') || '{}')); } catch (e) {}
function saveBank() {
  bank.last = Date.now();
  try { localStorage.setItem('tsg-bank', JSON.stringify(bank)); } catch (e) {}
}
function bankInterest() {
  const mins = Math.floor((Date.now() - (bank.last || Date.now())) / 60000);
  if (mins > 0) {
    if (bank.dep > 0) bank.dep = Math.round(bank.dep * (1 + 0.01 * Math.min(mins, 120)));
    if (bank.debt > 0) bank.debt = Math.round(bank.debt * (1 + 0.005 * Math.min(mins, 120)));
    saveBank();
  }
}
function renderBank() {
  const bb = document.getElementById('bank-body');
  if (!bb) return;
  bankInterest();
  bb.innerHTML = '';
  const add = (html) => {
    const div = document.createElement('p');
    div.innerHTML = html;
    bb.appendChild(div);
    return div;
  };
  const btn = (parent, text, fn) => {
    const b = document.createElement('span');
    b.className = 'bank-btn';
    b.textContent = text;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    parent.appendChild(b);
  };
  add('<b>🏦 TSGBANK</b> · отделение: ТЦ «Пётр», Купино');
  const p1 = add('💳 Карта TSG · баланс: ' + coins + ' монет');
  const p2 = add('💸 Кредит: ' + bank.debt + ' (лимит 1500) · ставка 0.5%/мин');
  if (bank.debt >= 1500) p2.appendChild(document.createTextNode(' лимит исчерпан'));
  else btn(p2, 'ВЗЯТЬ 500', () => {
    if (bank.debt + 500 > 1500) { showMsg('🏦 TSGBank: кредитный лимит исчерпан!'); return; }
    coins += 500; bank.debt += 500;
    saveCoins(); updateCoinsHud(); saveBank(); renderBank(); playPop();
    showMsg('🏦 Кредит 500 выдан! На счету: ' + coins + '. Не забудь: долг ' + bank.debt + '.');
  });
  if (bank.debt > 0) btn(p2, 'ПОГАСИТЬ', () => {
    const pay = Math.min(coins, bank.debt);
    if (pay <= 0) { showMsg('🏦 TSGBank: нет монет на погашение!'); return; }
    coins -= pay; bank.debt -= pay;
    saveCoins(); updateCoinsHud(); saveBank(); renderBank(); playPop();
    showMsg('🏦 Погашено ' + pay + '. Остаток долга: ' + bank.debt + '.');
  });
  const p3 = add('💰 Вклад: ' + bank.dep + ' · ставка +1%/мин');
  btn(p3, 'ПОЛОЖИТЬ 100', () => {
    if (coins < 100) { showMsg('🏦 TSGBank: нужно 100 монет, у тебя ' + coins); return; }
    coins -= 100; bank.dep += 100;
    saveCoins(); updateCoinsHud(); saveBank(); renderBank(); playPop();
  });
  if (bank.dep > 0) btn(p3, 'СНЯТЬ ВСЁ', () => {
    coins += bank.dep;
    showMsg('🏦 Снято ' + bank.dep + ' монет со вклада.');
    bank.dep = 0;
    saveCoins(); updateCoinsHud(); saveBank(); renderBank(); playPop();
  });
  add('<small style="color:#8a847a">Проценты капают, пока игра запущена. TSGBank не несёт ответственности за ваши долги.</small>');
}

// ----- камера -----
async function startCam() {
  const v = document.getElementById('cam-video');
  const st = document.getElementById('cam-status');
  if (!v || camStream) return;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    v.srcObject = camStream;
    st.textContent = '📸 камера TSG-фон активна';
  } catch (e) {
    st.textContent = '📸 камера недоступна: ' + (e && e.name === 'NotAllowedError' ? 'доступ запрещён' : 'нет устройства');
  }
}

function stopCam() {
  if (camStream) {
    for (const tr of camStream.getTracks()) tr.stop();
    camStream = null;
  }
  const v = document.getElementById('cam-video');
  if (v) v.srcObject = null;
}

// ----- Live TV -----
function drawPhoneTV() {
  const cv = document.getElementById('phone-tv');
  if (!cv) return;
  if (!phoneTvCtx) phoneTvCtx = cv.getContext('2d');
  const c = phoneTvCtx;
  const W = 256, H = 192;
  const s = net5GStrength();
  c.fillStyle = '#000';
  c.fillRect(0, 0, W, H);
  if (!s) {
    for (let y = 0; y < H; y += 3) {
      for (let x = 0; x < W; x += 3) {
        const v2 = Math.floor(Math.random() * 255);
        c.fillStyle = 'rgb(' + v2 + ',' + v2 + ',' + v2 + ')';
        c.fillRect(x, y, 3, 3);
      }
    }
    c.fillStyle = '#fff';
    c.font = 'bold 14px monospace';
    c.textAlign = 'center';
    c.fillText('НЕТ СИГНАЛА 5G', W / 2, H / 2);
    c.font = '10px monospace';
    c.fillText('подойдите к вышке (Филекарл)', W / 2, H / 2 + 18);
    c.textAlign = 'left';
    return;
  }
  c.fillStyle = '#aa0000';
  c.fillRect(4, 4, 46, 16);
  c.fillStyle = '#fff';
  c.font = 'bold 11px monospace';
  c.fillText('● LIVE', 8, 16);
  c.fillStyle = '#00cc44';
  c.fillText('12.0 НОВОСТИ', 60, 16);
  const t = NEWS_ITEMS[Math.floor(performance.now() / 6000) % NEWS_ITEMS.length];
  c.fillStyle = '#ffd870';
  c.font = 'bold 11px monospace';
  const words = t.split(' ');
  let line = '', ly = 44;
  for (const w of words) {
    if ((line + ' ' + w).length > 34) { c.fillText(line, 6, ly); line = w; ly += 15; if (ly > H - 40) break; }
    else line = line ? line + ' ' + w : w;
  }
  if (ly <= H - 40) c.fillText(line, 6, ly);
  tvScrollX -= 1.4;
  c.fillStyle = 'rgba(0,0,0,0.85)';
  c.fillRect(0, H - 20, W, 20);
  c.fillStyle = '#ffd870';
  c.font = '11px monospace';
  const marq = NEWS_ITEMS.join('   ●   ');
  const mw = c.measureText(marq).width;
  let mx = tvScrollX % mw;
  if (mx > 0) mx -= mw;
  c.fillText(marq, mx, H - 6);
  c.fillText(marq, mx + mw, H - 6);
}

// ----- навигация -----
document.querySelectorAll('.ph-app').forEach(el => {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    playClick();
    phoneShow(el.dataset.app);
  });
});
document.getElementById('phone-back').addEventListener('click', (e) => {
  e.stopPropagation();
  phoneShow('home');
});
const _phoneCloseBtn = document.getElementById('phone-close');
if (_phoneCloseBtn) _phoneCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); playClick(); closePhone(); });

// ---------- TSGES: The Sandbox Game Emergency Services ----------
const tsgesUnits = [];
const tsgesFoam = [];

function buildAmbulanceMesh() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.45 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd82020, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c2830, roughness: 0.3, metalness: 0.4 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.4, 4.4), white);
  body.position.y = 1.15;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.36, 4.42), red);
  stripe.position.y = 0.85;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.65, 1.2), dark);
  cab.position.set(0, 2.0, 1.35);
  // крест на боку
  const cv = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 0.22), red);
  cv.position.set(1.02, 1.35, -0.6);
  const ch = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 0.62), red);
  ch.position.set(1.02, 1.35, -0.6);
  const cv2 = cv.clone(); cv2.position.x = -1.02;
  const ch2 = ch.clone(); ch2.position.x = -1.02;
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x1020c0, emissive: 0x2a50ff, emissiveIntensity: 2 }));
  lightBar.position.set(0, 2.42, 1.35);
  g.add(body, stripe, cab, cv, ch, cv2, ch2, lightBar);
  const wg = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 12);
  const wm = new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.9 });
  for (const [wx, wz] of [[-1.02, 1.5], [1.02, 1.5], [-1.02, -1.5], [1.02, -1.5]]) {
    const w = new THREE.Mesh(wg, wm);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, 0.42, wz);
    g.add(w);
  }
  g.userData.light = lightBar;
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

function buildFireTruckMesh() {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: 0xc02010, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c2830, roughness: 0.3, metalness: 0.4 });
  const grey = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.6 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.7, 5.2), red);
  body.position.y = 1.3;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.75, 1.3), dark);
  cab.position.set(0, 2.2, 1.75);
  const ladder = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 5.6), grey);
  ladder.position.set(0, 2.35, -0.4);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.9, 10), grey);
  tank.rotation.x = Math.PI / 2;
  tank.position.set(0, 2.35, -2.0);
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.44),
    new THREE.MeshStandardMaterial({ color: 0xc01010, emissive: 0xff3020, emissiveIntensity: 2 }));
  lightBar.position.set(0, 2.66, 1.75);
  g.add(body, cab, ladder, tank, lightBar);
  const wg = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 12);
  const wm = new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.9 });
  for (const [wx, wz] of [[-1.12, 1.8], [1.12, 1.8], [-1.12, -1.7], [1.12, -1.7]]) {
    const w = new THREE.Mesh(wg, wm);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, 0.46, wz);
    g.add(w);
  }
  g.userData.light = lightBar;
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

function tsgesCrew(kind, count) {
  const crew = [];
  for (let k = 0; k < count; k++) {
    const h = kind === 'amb'
      ? buildHumanoid({ shirt: 0xf0f0f0, pants: 0x2a4a8a, cap: 0xd82020 })
      : buildHumanoid({ shirt: 0xc86818, pants: 0x28282c, cap: 0xf2d020 });
    h.visible = false;
    crew.push({ mesh: h, phase: 'wait' });
  }
  return crew;
}

function tsgesMoveTo(mesh, tx, tz, speed, dt) {
  const dx = tx - mesh.position.x, dz = tz - mesh.position.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.3) return true;
  const step = Math.min(speed * dt, d);
  mesh.position.x += dx / d * step;
  mesh.position.z += dz / d * step;
  mesh.rotation.y = Math.atan2(dx, dz);
  mesh.position.y = Math.abs(Math.sin(performance.now() * 0.012)) * 0.06;
  return false;
}

function tsgesSpawnFoam(pos) {
  const f = new THREE.Mesh(
    new THREE.SphereGeometry(rand(0.4, 0.7), 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xf4f8ff, transparent: true, opacity: 0.85, roughness: 0.6 })
  );
  f.position.copy(pos).setY(0.5);
  worldGroup.add(f);
  tsgesFoam.push({ mesh: f, t: 0 });
}

function dispatchTSGES() {
  if (S.map !== 'world' || !worldGroup) return;
  if (tsgesUnits.length) return;
  const stX = genStation ? genStation.position.x : 12.5 * TILE;
  const stZ = genStation ? genStation.position.z : 23.5 * TILE;
  const lane1 = 20.5 * TILE, lane2 = 21.5 * TILE, workZ = 88.4;
  playSiren(); setTimeout(playSiren, 750); setTimeout(playSiren, 1500);
  showMsg('\ud83d\udea8 TSGES \u0412\u042b\u0415\u0425\u0410\u041b\u0418 \u041d\u0410 \u041c\u0415\u0421\u0422\u041e \u0410\u0412\u0410\u0420\u0418\u0418!');
  tsmAlert('info', 'TSGES \u00b7 \u0421\u041b\u0423\u0416\u0411\u042b', '\U0001f691 \u042d\u041a\u0418\u041f\u0410\u0416\u0418 \u0412\u042b\u0415\u0425\u0410\u041b\u0418', '\u0421\u043a\u043e\u0440\u0430\u044f \u0438 \u043f\u043e\u0436\u0430\u0440\u043d\u044b\u0435 \u0441\u043b\u0435\u0434\u0443\u044e\u0442 \u043d\u0430 \u043c\u0435\u0441\u0442\u043e \u0430\u0432\u0430\u0440\u0438\u0438.', false);
  // скорая
  {
    const mesh = buildAmbulanceMesh();
    mesh.position.set(stX - 55, 0, lane1);
    worldGroup.add(mesh);
    const crew = tsgesCrew('amb', 2);
    for (const c of crew) worldGroup.add(c.mesh);
    tsgesUnits.push({
      kind: 'amb', mesh, crew, phase: 'go', wi: 0, wli: 0, workT: 0, extDone: true,
      wps: [{ x: stX - 4, z: lane1 }, { x: stX - 4, z: workZ }],
      wpsLeave: [{ x: stX - 4, z: lane1 }, { x: stX - 75, z: lane1 }],
      workPos: k => [stX - 2.5 + k * 1.5, 89.0],
      doorPos: () => [stX - 4 + 1.3, workZ - 1.6]
    });
  }
  // пожарная
  {
    const mesh = buildFireTruckMesh();
    mesh.position.set(stX - 63, 0, lane2);
    worldGroup.add(mesh);
    const crew = tsgesCrew('fire', 3);
    for (const c of crew) worldGroup.add(c.mesh);
    tsgesUnits.push({
      kind: 'fire', mesh, crew, phase: 'go', wi: 0, wli: 0, workT: 0, extDone: false, extT: 0,
      wps: [{ x: stX + 4, z: lane2 }, { x: stX + 4, z: workZ }],
      wpsLeave: [{ x: stX + 4, z: lane2 }, { x: stX - 83, z: lane2 }],
      workPos: k => [stX + 0.5 + k * 1.5, 89.0],
      doorPos: () => [stX + 4 - 1.4, workZ - 1.6]
    });
  }
}

function clearTSGES() {
  for (const u of tsgesUnits) {
    if (u.mesh.parent) u.mesh.parent.remove(u.mesh);
    for (const c of u.crew) if (c.mesh.parent) c.mesh.parent.remove(c.mesh);
  }
  tsgesUnits.length = 0;
  for (const f of tsgesFoam) if (f.mesh.parent) f.mesh.parent.remove(f.mesh);
  tsgesFoam.length = 0;
}

function updateTSGES(dt) {
  if (!worldGroup) { tsgesUnits.length = 0; return; }
  // пена
  for (let fi = tsgesFoam.length - 1; fi >= 0; fi--) {
    const f = tsgesFoam[fi];
    f.t += dt;
    f.mesh.scale.setScalar(1 + f.t * 1.6);
    f.mesh.material.opacity = Math.max(0, 0.85 - f.t * 0.55);
    if (f.mesh.material.opacity <= 0) { worldGroup.remove(f.mesh); tsgesFoam.splice(fi, 1); }
  }
  const blink = Math.sin(performance.now() * 0.011) > 0 ? 2.4 : 0.2;
  for (let ui = tsgesUnits.length - 1; ui >= 0; ui--) {
    const u = tsgesUnits[ui];
    if (u.mesh.userData.light) u.mesh.userData.light.material.emissiveIntensity = blink;
    if (u.phase === 'go') {
      const wp = u.wps[u.wi];
      if (tsgesMoveTo(u.mesh, wp.x, wp.z, 12, dt)) {
        u.wi++;
        if (u.wi >= u.wps.length) {
          u.phase = 'work';
          u.workT = 13;
          u.crew.forEach((c, k) => {
            c.phase = 'out';
            c.mesh.visible = true;
            const dp = u.doorPos();
            c.mesh.position.set(dp[0] + rand(-0.4, 0.4), 0, dp[1] + rand(-0.3, 0.3));
            c.mesh.rotation.y = Math.PI;
          });
        }
      }
    } else if (u.phase === 'work' || u.phase === 'recall') {
      // ликвидация пожара
      if (u.kind === 'fire' && !u.extDone && u.phase === 'work') {
        u.extT += dt;
        if (u.extT > 1.2) {
          for (let fi = genFires.length - 1; fi >= 0; fi--) {
            const fl = genFires[fi];
            fl.intensity -= 9 * dt;
            if (fl.intensity < 3 && Math.random() < dt * 3) tsgesSpawnFoam(fl.position);
            if (fl.intensity <= 0) { worldGroup.remove(fl); genFires.splice(fi, 1); }
          }
          for (let si = genSmoke.length - 1; si >= 0; si--) {
            const sm = genSmoke[si];
            sm.mesh.material.opacity -= 0.12 * dt;
            if (sm.mesh.material.opacity <= 0) { worldGroup.remove(sm.mesh); genSmoke.splice(si, 1); }
          }
          if (!genFires.length && !genSmoke.length) {
            u.extDone = true;
            showMsg('\ud83d\udea8 TSGES: \u041f\u041e\u0416\u0410\u0420 \u041f\u041e\u0422\u0423\u0428\u0415\u041d. 120-\u0419 \u0413\u0415\u041d\u0415\u0420\u0410\u0422\u041e\u0420 \u041b\u0418\u041a\u0412\u0418\u0414\u0418\u0420\u041e\u0412\u0410\u041d.');
          }
        }
      }
      // экипаж
      for (let k = 0; k < u.crew.length; k++) {
        const c = u.crew[k];
        if (c.phase === 'wait') continue;
        const wp2 = u.workPos(k);
        if (c.phase === 'out') {
          if (tsgesMoveTo(c.mesh, wp2[0], wp2[1], 2.6, dt)) c.phase = 'work';
        } else if (c.phase === 'work') {
          c.mesh.position.y = Math.abs(Math.sin(performance.now() * 0.006 + k)) * 0.05;
          c.mesh.rotation.y = Math.PI + Math.sin(performance.now() * 0.002 + k) * 0.4;
        } else if (c.phase === 'back') {
          const dp = u.doorPos();
          if (tsgesMoveTo(c.mesh, dp[0], dp[1], 2.6, dt)) { c.phase = 'wait'; c.mesh.visible = false; }
        }
      }
      if (u.phase === 'work') {
        u.workT -= dt;
        if (u.workT <= 0) {
          u.phase = 'recall';
          for (const c of u.crew) if (c.phase !== 'wait') c.phase = 'back';
        }
      } else if (u.phase === 'recall') {
        if (u.crew.every(c => c.phase === 'wait')) u.phase = 'leave';
      }
    } else if (u.phase === 'leave') {
      const wp = u.wpsLeave[u.wli];
      if (tsgesMoveTo(u.mesh, wp.x, wp.z, 12, dt)) {
        u.wli++;
        if (u.wli >= u.wpsLeave.length) {
          worldGroup.remove(u.mesh);
          tsgesUnits.splice(ui, 1);
          continue;
        }
      }
    }
  }
}

// ---------- Пожар в Купино после взрыва (половина города сгорела) ----------
let cityFiresStarted = false;
let flameIM = null;
const flamePts = [];
const citySmoke = [];
const burnLights = [];
const fallTasks = [];

function startCityFires() {
  if (cityFiresStarted || !worldGroup) return;
  cityFiresStarted = true;
  const mm = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const charC = new THREE.Color(0.16, 0.12, 0.1);
  let lights = 0;
  for (const mesh of [...worldGroup.children]) {
    if (!mesh.isInstancedMesh || !mesh.userData.h) continue;
    const h = mesh.userData.h;
    if (!mesh.instanceColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 3).fill(1), 3);
      const mats2 = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mt of mats2) mt.needsUpdate = true;
    }
    for (let n = 0; n < mesh.count; n++) {
      mesh.getMatrixAt(n, mm);
      pos.setFromMatrixPosition(mm);
      if (pos.z < 92 || pos.z > 170) continue; // только зона Купино
      if (Math.random() >= 0.5) continue; // горит половина города
      mesh.setColorAt(n, charC);
      mesh.instanceColor.needsUpdate = true;
      flamePts.push({ x: pos.x, z: pos.z, ph: rand(0, 6.3), sp: rand(5, 9), base: h * rand(0.3, 0.45), t: rand(0, 2) });
      if (Math.random() < 0.22) fallTasks.push({ im: mesh, n, x: pos.x, z: pos.z, h, t: 0 });
      if (lights < 8 && Math.random() < 0.3) {
        const fl = new THREE.PointLight(0xff6020, 0, 16, 1.6);
        fl.position.set(pos.x, h * 0.5, pos.z);
        worldGroup.add(fl);
        burnLights.push(fl);
        lights++;
      }
    }
  }
  // ТЦ «Пётр» сгорел
  if (kupinoLand) {
    for (const key of ['mall', 'glassBand', 'signMall']) {
      const m = kupinoLand[key];
      if (!m) continue;
      m.traverse(o => {
        if (o.isMesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const mt of mats) {
            if (!mt) continue;
            if (mt.color) mt.color.multiplyScalar(0.28);
            if (mt.emissive) mt.emissive.multiplyScalar(0.1);
          }
        }
      });
    }
    if (kupinoLand.signMall) kupinoLand.signMall.rotation.x = 0.45;
    const cx = 10 * TILE, cz = 26.5 * TILE;
    flamePts.push({ x: cx - 2, z: cz, ph: 0, sp: 7, base: 4.5, t: 0 });
    flamePts.push({ x: cx + 2, z: cz + 1, ph: 2, sp: 8, base: 4, t: 1 });
    const fl = new THREE.PointLight(0xff6020, 7, 22, 1.5);
    fl.position.set(cx, 8, cz);
    worldGroup.add(fl);
    burnLights.push(fl);
    showMsg('\ud83d\udd25 \u041e\u0413\u041e\u041d\u042c \u041f\u0415\u0420\u0415\u041a\u0418\u041d\u0423\u041b\u0421\u042f \u041d\u0410 \u041a\u0423\u041f\u0418\u041d\u041e! \u041f\u041e\u041b\u041e\u0412\u0418\u041d\u0410 \u0413\u041e\u0420\u041e\u0414\u0410 \u0413\u041e\u0420\u0418\u0422!');
    tsmAlert('crit', 'TSGES \u00b7 \u041c\u0427\u0421 \u041a\u0423\u041f\u0418\u041d\u041e', '\U0001f525 \u041f\u041e\u0416\u0410\u0420 \u0412 \u041a\u0423\u041f\u0418\u041d\u041e', '\u041e\u0433\u043e\u043d\u044c \u043e\u0445\u0432\u0430\u0442\u0438\u043b \u0446\u0435\u043d\u0442\u0440 \u0433\u043e\u0440\u043e\u0434\u0430. \u0422\u0426 \u00ab\u041f\u0451\u0442\u0440\u00bb \u0433\u043e\u0440\u0438\u0442. \u041f\u043e\u043a\u0438\u043d\u044c\u0442\u0435 \u0446\u0435\u043d\u0442\u0440!', true);
  }
  // языки пламени одним InstancedMesh
  if (flamePts.length) {
    const geo = new THREE.ConeGeometry(1.1, 1, 7);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff7818, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
    flameIM = new THREE.InstancedMesh(geo, mat, flamePts.length);
    flameIM.frustumCulled = false;
    worldGroup.add(flameIM);
    // дым над городом
    const smN = Math.min(8, flamePts.length);
    for (let k = 0; k < smN; k++) {
      const src = flamePts[randInt(flamePts.length)];
      const sm = new THREE.Mesh(
        new THREE.SphereGeometry(rand(1.4, 2.2), 8, 8),
        new THREE.MeshStandardMaterial({ color: 0x3a3a3e, transparent: true, opacity: 0.45, roughness: 1 })
      );
      sm.position.set(src.x + rand(-2, 2), rand(2, 6), src.z + rand(-2, 2));
      worldGroup.add(sm);
      citySmoke.push({ mesh: sm, t: rand(0, 4), src });
    }
    updateCityFires(0);
  }
}

function updateCityFires(dt) {
  if (!flameIM) return;
  const mm = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const now = performance.now() * 0.001;
  for (let n = 0; n < flamePts.length; n++) {
    const f = flamePts[n];
    f.t += dt;
    const w = 0.85 + Math.sin(now * f.sp + f.ph) * 0.18 + rand(-0.05, 0.05);
    const s = f.base * w * Math.min(1, 0.3 + f.t * 0.5);
    e.set(0, f.ph + now * 0.4, 0);
    q.setFromEuler(e);
    v.set(f.x, 0, f.z);
    sc.set(s * 0.8, s, s * 0.8);
    mm.compose(v, q, sc);
    flameIM.setMatrixAt(n, mm);
  }
  flameIM.instanceMatrix.needsUpdate = true;
  for (const bl of burnLights) {
    bl.intensity = 5 + Math.sin(now * 9 + bl.position.x) * 2 + rand(-0.5, 0.5);
  }
  for (const ft of fallTasks) {
    if (ft.t > 3) continue;
    ft.t += dt;
    const sink = Math.min(ft.t * ft.h * 0.25, ft.h * 0.3);
    e.set(0, 0, Math.min(ft.t * 0.06, 0.14));
    q.setFromEuler(e);
    v.set(ft.x, ft.h / 2 - sink, ft.z);
    sc.set(1, 1, 1);
    mm.compose(v, q, sc);
    ft.im.setMatrixAt(ft.n, mm);
    ft.im.instanceMatrix.needsUpdate = true;
  }
  for (const sm of citySmoke) {
    sm.t += dt;
    sm.mesh.position.y += dt * 1.8;
    sm.mesh.position.x += Math.sin(sm.t) * dt * 0.5;
    sm.mesh.material.opacity = Math.max(0, 0.45 - sm.mesh.position.y * 0.01);
    if (sm.mesh.position.y > 45 || sm.mesh.material.opacity <= 0) {
      sm.mesh.position.set(sm.src.x + rand(-2, 2), rand(2, 6), sm.src.z + rand(-2, 2));
      sm.t = 0;
    }
  }
}

// ---------- 14 декабря: TSGES взломали ----------
const TSGES_HACK_DATE = new Date(2025, 11, 14);
let hackT = -1;
const hackUnits = [];

function playSirenGlitch() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'square';
  const gn = AC.createGain();
  gn.gain.setValueAtTime(0.04, t);
  gn.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
  o.frequency.setValueAtTime(rand(300, 900), t);
  for (let k = 1; k <= 6; k++) o.frequency.linearRampToValueAtTime(rand(200, 1200), t + k * 0.18);
  o.connect(gn); gn.connect(AC.destination);
  o.start(t); o.stop(t + 1.15);
}

function hackTSGESLocal() {
  if (S.map !== 'world' || !worldGroup) return;
  if (hackUnits.length) return;
  playSirenGlitch();
  setTimeout(playSirenGlitch, 900);
  setTimeout(playSirenGlitch, 1900);
  S.staticT = Math.max(S.staticT || 0, 6);
  showMsg('\u26a0 \u0412\u041d\u0418\u041c\u0410\u041d\u0418\u0415! \u0421\u0418\u0421\u0422\u0415\u041c\u0410 TSGES \u0412\u0417\u041b\u041e\u041c\u0410\u041d\u0410!');
  setTimeout(() => showMsg('\ud83d\udc47 TSG TERMINAL: \u041d\u0415\u0421\u0410\u041d\u041a\u0426\u0418\u041e\u041d\u0418\u0420\u041e\u0412\u0410\u041d\u041d\u042b\u0419 \u0414\u041e\u0421\u0422\u0423\u041f'), 2500);
  setTimeout(() => showMsg('\ud83d\udea8 \u041c\u0410\u0428\u0418\u041d\u042b TSGES \u0412\u042b\u0428\u041b\u0418 \u0418\u0417-\u041f\u041e\u0414 \u041a\u041e\u041d\u0422\u0420\u041e\u041b\u042f'), 5200);
  tsmAlert('crit', 'TSG \u00b7 \u0426\u041e\u0414', '\U0001f480 \u041a\u041e\u041c\u041f\u0420\u041e\u041c\u0415\u0422\u0410\u0426\u0418\u042f', '\u0421\u0438\u0441\u0442\u0435\u043c\u0430 TSM \u0432\u0437\u043b\u043e\u043c\u0430\u043d\u0430. \u0421\u0438\u0433\u043d\u0430\u043b\u044b \u043c\u043e\u0433\u0443\u0442 \u0431\u044b\u0442\u044c \u043d\u0435\u0434\u043e\u0441\u0442\u043e\u0432\u0435\u0440\u043d\u044b. \u0421\u043e\u0445\u0440\u0430\u043d\u044f\u0439\u0442\u0435 \u0441\u043f\u043e\u043a\u043e\u0439\u0441\u0442\u0432\u0438\u0435.', true);
  panicPos.set(9.5 * TILE, 0, 30 * TILE);
  panicT = 8;
  // бешеные машины носятся по Купино
  const mk = (kind, sx) => {
    const mesh = kind === 'amb' ? buildAmbulanceMesh() : buildFireTruckMesh();
    mesh.position.set(sx, 0, 84);
    worldGroup.add(mesh);
    const wps = [];
    for (let k = 0; k < 6; k++) wps.push({ x: rand(30, 115), z: rand(94, 165) });
    wps.push({ x: sx, z: 84 });
    hackUnits.push({ mesh, kind, wps, wi: 0 });
  };
  mk('amb', 60);
  mk('fire', 72);
}

function updateHackUnits(dt) {
  if (!hackUnits.length) return;
  for (let i = hackUnits.length - 1; i >= 0; i--) {
    const u = hackUnits[i];
    if (u.mesh.userData.light) {
      const st = Math.sin(performance.now() * 0.04) > 0;
      u.mesh.userData.light.material.emissive.setHex(st ? 0xff2020 : 0x2040ff);
      u.mesh.userData.light.material.emissiveIntensity = 3;
    }
    const wp = u.wps[u.wi];
    if (tsgesMoveTo(u.mesh, wp.x, wp.z, 17, dt)) {
      u.wi++;
      if (u.wi >= u.wps.length) {
        worldGroup.remove(u.mesh);
        hackUnits.splice(i, 1);
        if (!hackUnits.length) {
          showMsg('\u2705 TSGES: \u0421\u0418\u0421\u0422\u0415\u041c\u0410 \u041f\u0415\u0420\u0415\u0417\u0410\u041f\u0423\u0429\u0415\u041d\u0410. \u0423\u0413\u0420\u041e\u0417\u0410 \u0423\u0421\u0422\u0420\u0410\u041d\u0415\u041d\u0410.');
          tsmAlert('info', 'TSG \u00b7 \u0426\u041e\u0414', '\u2705 \u0421\u0418\u0421\u0422\u0415\u041c\u0410 \u0412\u041e\u0421\u0421\u0422\u0410\u041d\u041e\u0412\u041b\u0415\u041d\u0410', '\u0423\u0433\u0440\u043e\u0437\u0430 \u0443\u0441\u0442\u0440\u0430\u043d\u0435\u043d\u0430. \u0421\u0438\u0433\u043d\u0430\u043b\u044b TSM \u0441\u043d\u043e\u0432\u0430 \u0434\u043e\u0441\u0442\u043e\u0432\u0435\u0440\u043d\u044b.', false);
        }
      }
    }
  }
}

function hackTSGES() {
  if (S.map !== 'world' || !worldGroup) { showMsg('\u26a0 \u0412\u0437\u043b\u043e\u043c TSGES \u0434\u043e\u0441\u0442\u0443\u043f\u0435\u043d \u0442\u043e\u043b\u044c\u043a\u043e \u0432 \u043e\u0442\u043a\u0440\u044b\u0442\u043e\u043c \u043c\u0438\u0440\u0435'); return; }
  hackTSGESLocal();
  mpBroadcast({ t: 'hack' });
}

// ---------- Мемориал погибших ----------
const VICTIM_NAMES = [
  'Алексей Стеклов',
  'Мария Купинина',
  'Иван Генераторов',
  'Ольга Трассина',
  'Пётр Центровый',
  'Нина Филекарлова',
  'Сергей Дежурный',
  'Вера Перегрева',
  'Дмитрий Шоссейный',
  'Люба Проводница',
  'Григорий Киловатт',
  'Зоя Киловаттова',
  'Борис Запасной',
  'Анна Вольтова',
  'Максим Короткоезамыкание',
  'Ева Синияяискра',
];
let memorialShown = false;
function showMemorial() {
  if (memorialShown || !S.started) return;
  memorialShown = true;
  S.playing = false;
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  const list = document.getElementById('memorial-list');
  list.innerHTML = '';
  const pool = [...VICTIM_NAMES].sort(() => Math.random() - 0.5);
  const cnt = 8 + randInt(5);
  for (let k = 0; k < cnt; k++) {
    const row = document.createElement('div');
    row.style.animationDelay = (0.4 + k * 0.7) + 's';
    row.textContent = '🕫 ' + pool[k % pool.length];
    list.appendChild(row);
  }
  const extra = document.createElement('div');
  extra.style.animationDelay = (0.4 + cnt * 0.7) + 's';
  extra.innerHTML = 'и ещё <b>' + (18 + randInt(60)) + '</b> жителей Стеклянного и Купино';
  list.appendChild(extra);
  const ov = document.getElementById('memorial-overlay');
  ov.classList.remove('hidden');
  ov.classList.remove('done');
  setTimeout(() => ov.classList.add('done'), Math.min(14000, 2500 + cnt * 700 + 1200));
  playThunder();
}
function closeMemorial() {
  memorialShown = false;
  const ov = document.getElementById('memorial-overlay');
  ov.classList.add('hidden');
  if (S.started) {
    if (IS_TOUCH) S.playing = true;
    else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  }
}

// ---------- TSG Terminal ----------
const termOverlay = document.getElementById('terminal-overlay');
const termLog = document.getElementById('terminal-log');
const termInput = document.getElementById('terminal-input');
const termHistory = [];
let termHistPos = -1;

function tlog(text, cls) {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  d.textContent = text;
  termLog.appendChild(d);
  termLog.scrollTop = termLog.scrollHeight;
}

function openTerminal() {
  if (!S.started || termOverlay.classList.contains('hidden') === false) return;
  termOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
  if (!termLog.childNodes.length) {
    tlog('TSG TERMINAL — связь с 120-м генератором установлена', 'tinfo');
    tlog('введи help для списка команд', 'tinfo');
  }
  setTimeout(() => termInput.focus(), 50);
}

function closeTerminal() {
  if (termOverlay.classList.contains('hidden')) return;
  termInput.blur();
  termOverlay.classList.add('hidden');
  if (S.started) {
    if (IS_TOUCH) S.playing = true;
    else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  }
}

function runCommand(raw) {
  const cmd = raw.trim();
  if (!cmd) return;
  if (cmd.toUpperCase().replace(/\s+/g, '') === 'HAAAAAAAAAAOJCOP') {
    closeTerminal();
    breadRage();
    return;
  }
  tlog('> ' + cmd, 'tin');
  termHistory.push(cmd);
  termHistPos = -1;
  const parts = cmd.toLowerCase().split(/\s+/);
  const c = parts[0];
  const arg = parts.slice(1).join(' ');
  if (c === 'help' || c === '?') {
    tlog('КОМАНДЫ:', 'tinfo');
    tlog('  generator_boom — взорвать 120-й генератор (с новостью и мемориалом)');
    tlog('  ozoz — ОЗОЗОЗОЗ (все кудахтают + VHS)');
    tlog('  shout — крик (G)');
    tlog('  day / night — сменить время суток');
    tlog('  heal — полное ЗДоровье');
    tlog('  coins <N> — добавить монеты');
    tlog('  spawn <id> — поставить объект (напр. spawn nuke)');
    tlog('  give <id> — взять в руки (напр. give machete)');
    tlog('  ids — список всех id');
    tlog('  god — вызвать божью кару');
    tlog('  cop — вызвать полицию');
    tlog('  tsges — вызвать службы TSGES (скорая + пожарные)');
    tlog('  fire — пожар в Купино (120-й генератор снесён)');
    tlog('  hack — взломать TSGES (14 декабря)');
    tlog('  kill — погибнуть');
    tlog('  bread — 🍞 призвать Хлебного Монстра');
    tlog('  weather — 🌧 сменить погоду (ясно → дождь → гроза)');
    tlog('  tsga — ✈️ рейсы TSGA в Припольшу (граница закрыта — только самолёт)');
    tlog('  apocalypse — 💀 абсолютный клавиатурный апокалипсис');
    tlog('  spawnkazn — 💀 казнь директора (здание казни, после ареста)');
    tlog('  lecspavn — 🌲 спавн в лесу у моря Оста (палатка беглеца)');
    tlog('  train — 🚆 телепорт к железной дороге (Поездсам / РЖМ 667 / Нижний Ряд)');
    tlog('  dirded — 💀 повтор записи боди-камеры (падение с 12 этажа)');
    tlog('  ripdir — ⚰️ похороны директора (катсцена, кладбище Купино)');
    tlog('  close — закрыть терминал');
  } else if (c === 'generator_boom' || c === 'genboom') {
    closeTerminal();
    explodeGeneratorNow();
  } else if (c === 'spawnkazn') {
    closeTerminal();
    spawnKazn();
  } else if (c === 'lecspavn') {
    closeTerminal();
    lecspavn();
  } else if (c === 'train') {
    closeTerminal();
    trainTeleport();
  } else if (c === 'dirded') {
    closeTerminal();
    playDirdedCutscene();
  } else if (c === 'ripdir') {
    closeTerminal();
    playRipdirCutscene();
  } else if (c === 'ozoz' || c === 'ozozozoz') {
    closeTerminal();
    ozBuf = '';
    ozoz();
  } else if (c === 'shout') {
    closeTerminal();
    shout();
  } else if (c === 'day' || c === 'night') {
    if ((c === 'day') === S.night) toggleDayNight();
    tlog((c === 'day' ? '☐ день' : '☑ ночь') + ' — готово', 'tinfo');
  } else if (c === 'heal') {
    S.hp = 100;
    S.dead = false;
    updateHpBar();
    tlog('❤ ЗДОРОВЬЕ 100/100', 'tinfo');
  } else if (c === 'coins') {
    const n = parseInt(arg);
    if (isNaN(n)) { tlog('ошибка: coins <число>', 'terr'); return; }
    addCoins(n);
    tlog('🪙 +' + n + ' (всего: ' + coins + ')', 'tinfo');
  } else if (c === 'ids') {
    tlog(CATALOG.map(d => d.id).join(', '), 'tinfo');
  } else if (c === 'spawn') {
    const def = CATALOG.find(d => d.id === arg);
    if (!def) { tlog('нет такого id. смотри: ids', 'terr'); return; }
    if (def.weapon) { tlog('оружие спавнить нельзя — используй: give ' + arg, 'terr'); return; }
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    dir.y = 0;
    dir.normalize();
    const px = player.pos.x + dir.x * 2.5, pz = player.pos.z + dir.z * 2.5;
    addSpawned(def, px, 0, pz, rand(0, Math.PI * 2));
    tlog('✔ ' + def.name + ' поставлен', 'tinfo');
  } else if (c === 'give') {
    const def = CATALOG.find(d => d.id === arg);
    if (!def) { tlog('нет такого id. смотри: ids', 'terr'); return; }
    giveItem(def.id);
    tlog('✔ в руках: ' + def.name, 'tinfo');
  } else if (c === 'tsges') {
    closeTerminal();
    dispatchTSGES();
    tlog('\ud83d\udea8 TSGES \u0432\u044b\u0435\u0445\u0430\u043b\u0438', 'tinfo');
  } else if (c === 'fire') {
    closeTerminal();
    startCityFires();
    tlog('\ud83d\udd25 \u041f\u041e\u0416\u0410\u0420 \u0412 \u041a\u0423\u041f\u0418\u041d\u041e \u0417\u0410\u041f\u0423\u0429\u0415\u041d (\u0440\u0443\u0447\u043d\u043e\u0439 \u0440\u0435\u0436\u0438\u043c)', 'tinfo');
  } else if (c === 'overload' || c === 'lever') {
    tlog('120-\u0439 \u0433\u0435\u043d\u0435\u0440\u0430\u0442\u043e\u0440 \u0441\u043d\u0435\u0441\u0451\u043d. \u041a\u043e\u043c\u0430\u043d\u0434\u044b: tsges, fire, hack', 'terr');
  } else if (c === 'hack' || c === 'tsghack') {
    closeTerminal();
    hackTSGES();
  } else if (c === 'apocalypse' || c === 'клавиатурный_апокалипсис') {
    closeTerminal();
    keyboardApocalypse();
  } else if (c === 'tsga' || c === 'припольша' || c === 'pripolsha') {
    tlog('✈️ TSGA — национальный перевозчик', 'tinfo');
    tlog('  АЭРОПОРТ КУПИНО (восток города) ⇄ АЭРОПОРТ ПРИПОЛЬША', 'tinfo');
    tlog('  ⚠️ Граница закрыта — самолёт единственный путь в Припольшу', 'tinfo');
    tlog('  Подойди к самолёту TSGA и нажми E (или кнопку машины на телефоне)', 'tinfo');
    const order = ['clear', 'rain', 'storm'];
    setWeather(order[(order.indexOf(weather) + 1) % 3], true);
    tlog('🌤 погода: ' + weather, 'tinfo');
  } else if (c === 'bread') {
    closeTerminal();
    spawnBreadMonster();
    tlog('🍞 Хлебный Монстр призван', 'tinfo');
  } else if (c === 'god') {
    closeTerminal();
    spawnGod();
  } else if (c === 'cop') {
    closeTerminal();
    spawnCop();
  } else if (c === 'kill') {
    closeTerminal();
    damagePlayer(999, 'cop');
  } else if (c === 'close' || c === 'exit') {
    closeTerminal();
  } else {
    if (isKeyboardGibberish(cmd)) {
      closeTerminal();
      keyboardApocalypse();
      return;
    }
    tlog('неизвестная команда: ' + c + ' (смотри help)', 'terr');
  }
}

termInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    runCommand(termInput.value);
    termInput.value = '';
  } else if (e.key === 'ArrowUp') {
    if (!termHistory.length) return;
    termHistPos = termHistPos === -1 ? termHistory.length - 1 : Math.max(0, termHistPos - 1);
    termInput.value = termHistory[termHistPos] || '';
    e.preventDefault();
  } else if (e.key === 'ArrowDown') {
    if (termHistPos === -1) return;
    termHistPos = Math.min(termHistory.length - 1, termHistPos + 1);
    termInput.value = termHistory[termHistPos] || '';
    e.preventDefault();
  } else if (e.key === 'Escape') {
    closeTerminal();
  }
});

document.getElementById('terminal-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  playClick();
  openTerminal();
});

// ---------- Player ----------
const _sitV = new THREE.Vector3();
const player = {
  pos: new THREE.Vector3((spawnTile[0] + 0.5) * TILE, EYE_HEIGHT, (spawnTile[1] + 0.5) * TILE),
  yaw: Math.PI * 0.75, pitch: 0,
  bobT: 0, stepT: 0, moving: false,
  vy: 0, onGround: true,
};

const carState = { heading: 0, prevFwd: 0, fwd: 0 };

// ---------- NPCs ----------
let npcs = [];
let crimes = 0, crimeTimer = 0, copSpawnT = 0, arrestCd = 0, smiteCd = 0, sirenT = 0, panicT = 0;
const panicPos = new THREE.Vector3();

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
let engineOsc = null, engineGain = null;

// ---------- Touch controls ----------
const touchInput = { moveId: null, lookId: null, moveX: 0, moveZ: 0, lookLast: { x: 0, y: 0 } };
const JOY_R = 46;
let joyCenter = { x: 0, y: 0 };

canvas.addEventListener('touchstart', (e) => {
  if (!S.playing) return;
  for (const t of e.changedTouches) {
    if (t.target.closest && t.target.closest('.tbtn, .slot')) continue;
    e.preventDefault();
    const r = joyBase.getBoundingClientRect();
    joyCenter = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    if (touchInput.moveId === null && Math.hypot(t.clientX - joyCenter.x, t.clientY - joyCenter.y) < 120) {
      touchInput.moveId = t.identifier;
    } else if (touchInput.lookId === null) {
      touchInput.lookId = t.identifier;
      touchInput.lookLast = { x: t.clientX, y: t.clientY };
    }
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  for (const t of e.changedTouches) {
    if (t.identifier === touchInput.moveId) {
      e.preventDefault();
      const dx = t.clientX - joyCenter.x, dy = t.clientY - joyCenter.y;
      const d = Math.hypot(dx, dy);
      const m = Math.min(d, JOY_R);
      const nx = d > 0 ? dx / d : 0, ny = d > 0 ? dy / d : 0;
      joyKnob.style.transform = `translate(${nx * m}px, ${ny * m}px)`;
      touchInput.moveX = nx * (m / JOY_R);
      touchInput.moveZ = ny * (m / JOY_R);
    } else if (t.identifier === touchInput.lookId) {
      e.preventDefault();
      player.yaw -= (t.clientX - touchInput.lookLast.x) * 0.0055;
      player.pitch = clamp(player.pitch - (t.clientY - touchInput.lookLast.y) * 0.0055, -1.45, 1.45);
      touchInput.lookLast = { x: t.clientX, y: t.clientY };
    }
  }
}, { passive: false });

function handleTouchEnd(e) {
  for (const t of e.changedTouches) {
    if (t.identifier === touchInput.moveId) {
      touchInput.moveId = null;
      touchInput.moveX = 0;
      touchInput.moveZ = 0;
      joyKnob.style.transform = 'translate(0, 0)';
    } else if (t.identifier === touchInput.lookId) {
      touchInput.lookId = null;
    }
  }
}
canvas.addEventListener('touchend', handleTouchEnd);
canvas.addEventListener('touchcancel', handleTouchEnd);

function pauseGame() {
  S.playing = false;
  pauseOverlay.classList.remove('hidden');
}
document.getElementById('btn-pause').addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (S.playing) pauseGame();
}, { passive: false });

document.getElementById('btn-spawn').addEventListener('touchstart', (e) => {
  if (S.sitting) { e.preventDefault(); e.stopPropagation(); standUp(); return; }
  e.preventDefault();
  if (!S.playing) return;
  const def = CATALOG[S.sel];
  if (def && def.weapon) { shootHeld = true; tryShoot(); }
  else spawnSelected();
}, { passive: false });
document.getElementById('btn-spawn').addEventListener('touchend', () => { shootHeld = false; });

document.getElementById('btn-del').addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (S.playing) deleteNearest();
}, { passive: false });

document.getElementById('btn-day').addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (S.playing) toggleDayNight();
}, { passive: false });

document.getElementById('btn-shout').addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (S.playing) shout();
}, { passive: false });


btnCar.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (!S.playing) return;
  if (android19TvEvent && S.map === 'world' && android19TvEvent.tryInteract(player.pos)) return;
  if (S.driving) { exitCar(); return; }
  const c = nearestCar(9);
  if (c) { enterCar(c); return; }
  const p = nearestPlane();
  if (p) { enterPlane(p); return; }
  if (nearLiftPad()) { useLift(); return; }
  if (nearSpawnPad()) { useSpawnPad(); return; }
  if (nearOxLift()) { useOxLift(); return; }
  if (nearHrDesk()) { useHrDesk(); return; }
  if (nearComputer()) { doReport(); return; }
  if (nearBurgerCounter()) { openBurger(); return; }
  if (nearBoss5Shout()) { boss5Shout(); return; }
  if (nearBoss5Exec()) { boss5ExecEnter(); return; }
  if (nearWarSign()) { joinWarSide(); return; }
  summonCar();
}, { passive: false });

// вызов машины, если рядом ни одной нет (кнопка 🚗 на телефоне)
function summonCar() {
  const px = player.pos.x, pz = player.pos.z;
  const offs = [[4, 0], [-4, 0], [0, 4], [0, -4], [6, 2], [-6, 2], [2, 6], [2, -6], [8, 0], [0, 8], [-8, 0], [0, -8]];
  let spot = null;
  for (const [ox, oz] of offs) {
    if (!collides(px + ox, pz + oz)) { spot = [px + ox, pz + oz]; break; }
  }
  if (!spot) { showMsg('🚗 Тут тесно — отойди на открытое место и жми ещё раз.'); return; }
  const car = buildCar(randKind());
  car.position.set(spot[0], 0, spot[1]);
  car.rotation.y = rand(0, Math.PI * 2);
  worldGroup.add(car);
  objects.push({ mesh: car, vel: new THREE.Vector3(), tnt: false, type: 'car', id: 'car' });
  playPoof();
  showMsg('🚗 АВТОРЫНОК: машина доставлена! Жми 🚗 — садись.');
}

// Стрелки вождения (телефон)
const carBtn = { up: false, down: false, left: false, right: false };
const carArrowsEl = document.getElementById('car-arrows');
function bindCarArrow(id, prop) {
  const el = document.getElementById(id);
  if (!el) return;
  const on = (e) => { e.preventDefault(); e.stopPropagation(); carBtn[prop] = true; el.classList.add('active'); };
  const off = (e) => { e.preventDefault(); carBtn[prop] = false; el.classList.remove('active'); };
  el.addEventListener('touchstart', on, { passive: false });
  el.addEventListener('touchend', off, { passive: false });
  el.addEventListener('touchcancel', off, { passive: false });
}
bindCarArrow('ca-up', 'up');
bindCarArrow('ca-down', 'down');
bindCarArrow('ca-left', 'left');
bindCarArrow('ca-right', 'right');

function checkOrientation() {
  if (!IS_TOUCH) return;
  const portrait = window.innerHeight > window.innerWidth;
  if (portrait) {
    rotateOverlay.classList.remove('hidden');
    if (S.playing) { S.pausedByRotate = true; S.playing = false; }
  } else {
    rotateOverlay.classList.add('hidden');
    if (S.pausedByRotate && S.started) {
      S.playing = true;
      S.pausedByRotate = false;
      pauseOverlay.classList.add('hidden');
    }
  }
}

// ---------- Keyboard / mouse ----------
const keys = {};

// ---------- Геймпад (джойконы Switch / любой Gamepad API) ----------
const padState = { active: false, moveX: 0, moveZ: 0, lookX: 0, lookY: 0, gas: false, brake: false, jump: false };
let padXPrev = false;
function pollGamepad() {
  padState.active = false;
  try {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null;
    for (const g of gps) if (g && g.connected) { gp = g; break; }
    if (!gp) return padState;
    const dz = (v) => (Math.abs(v) > 0.18 ? v : 0);
    padState.active = true;
    padState.moveX = dz(gp.axes[0] || 0);
    padState.moveZ = dz(gp.axes[1] || 0);
    padState.lookX = dz(gp.axes[2] || 0);
    padState.lookY = dz(gp.axes[3] || 0);
    const b = gp.buttons || [];
    padState.gas = !!(b[0] && b[0].pressed);   // A
    padState.brake = !!(b[1] && b[1].pressed); // B
    padState.jump = padState.gas;
    const x = !!(b[2] && b[2].pressed);        // X
    if (x && !padXPrev && S.started && S.playing && !S.driving) ozoz();
    padXPrev = x;
    return padState;
  } catch (e) { return padState; }
}
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  ozBuf = ((ozBuf || '') + (e.key || '')).toUpperCase().slice(-8);
  if (ozBuf.endsWith('ОЗОЗОЗОЗ') || ozBuf.endsWith('OZOZOZOZ')) { ozBuf = ''; ozoz(); }
  if (!settingsOverlay.classList.contains('hidden') || !mpOverlay.classList.contains('hidden')) return;
  if (!smartOverlay.classList.contains('hidden')) {
    if (e.code === 'Escape' || e.code === 'KeyC') smartTvClose();
    return;
  }
  if (S.sitting) {
    if (e.code === 'KeyC') sleepNow();
    if (e.code === 'Space') { if (S.train) { releaseTrain(true); return; } standUp(); }
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
    return;
  }
  if (e.code === 'KeyB' && S.started && !S.driving) { if (S.bagOpen) closeBag(); else openBag(); return; }
  if (e.code === 'KeyP' && S.started && !S.driving) { if (tsmOpenFlag) closePhone(); else openPhone(); return; }
  if (!S.playing) return;
  if (e.code === 'KeyF') toggleFlashlight();
  if (e.code === 'KeyT') toggleDayNight();
  if (e.code === 'KeyG') shout();
  if (e.code === 'KeyM') { if (document.getElementById('shop-overlay').classList.contains('hidden')) openShop(); else closeShop(); }
  if (e.code === 'KeyX') deleteAimed();
  if (e.code === 'KeyE') { if (S.train) { releaseTrain(true); return; } if (android19TvEvent && S.map === 'world' && android19TvEvent.tryInteract(player.pos)) return; if (S.driving) exitCar(); else { const c = nearestCar(IS_TOUCH ? 7 : 3.6); if (c) enterCar(c); else if (nearLiftPad()) useLift(); else if (nearSpawnPad()) useSpawnPad(); else if (nearOxLift()) useOxLift(); else if (nearHrDesk()) useHrDesk(); else if (nearComputer()) doReport(); else if (nearBurgerCounter()) openBurger(); else if (nearBoss5Shout()) boss5Shout(); else if (nearBoss5Exec()) boss5ExecEnter(); else if (nearCursedCassette()) useCursedCassette(); else if (nearDirectorPhone()) useDirectorPhone(); else if (nearDirectorCorpse()) useDirectorCorpse(); else if (nearDirectorLive()) useDirectorLive(); else if (nearPelmeniFurniture()) usePelmeniFurniture(); else if (dirHomeInteract()); else if (nearTrainDoor()) boardNizryad(); else { const p = nearestPlane(); if (p) enterPlane(p); } } }
  if (e.code === 'KeyV' || e.code === 'KeyC') {
    const o = findAimed();
    if (o && o.tv) { if (e.code === 'KeyV') setTvLink(o); else watchTv(o); }
    else if (e.code === 'KeyC' && S.tvObj) { if (S.tvChan === 'tvcable') tvcNextChannel(S.tvObj); else watchTv(S.tvObj); }
    else if (o && o.seat && e.code === 'KeyC') sitOn(o);
    else if (o && o.console && e.code === 'KeyC') {
      const tv = nearestTvTo(o);
      if (tv) watchTv(tv);
      else showMsg('⚠️ Поставь приставку рядом с телевизором (до 5 м)');
    }
  }
  const digit = e.code.match(/^Digit([1-9])$/);
  if (digit) selectSlot(Math.min(parseInt(digit[1], 10) - 1, CATALOG.length - 1));
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

document.addEventListener('mousemove', (e) => {
  if (!S.playing) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = clamp(player.pitch - e.movementY * 0.0022, -1.45, 1.45);
});

canvas.addEventListener('mousedown', (e) => {
  if (!S.playing || S.driving || S.tvObj || S.sitting) return;
  if (e.button === 0) {
    const def = CATALOG[S.sel];
    if (def && def.weapon) { shootHeld = true; tryShoot(); }
    else spawnSelected();
  }
  if (e.button === 2) deleteAimed();
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) shootHeld = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('wheel', (e) => {
  if (!S.playing) return;
  selectSlot((S.sel + (e.deltaY > 0 ? 1 : CATALOG.length - 1)) % CATALOG.length);
});

function collides(x, z) {
  const r = PLAYER_RADIUS;
  for (const dx of [-r, r]) for (const dz of [-r, r]) {
    if (isWall(Math.floor((x + dx) / TILE), Math.floor((z + dz) / TILE))) return true;
  }
  return false;
}

function forwardFlat() {
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  dir.y = 0;
  return dir.normalize();
}

function updatePlayer(dt) {
  if (S.sitting) {
    const s = S.sitting;
    if (!s.mesh.parent) {
      S.sitting = null;
      player.pos.y = EYE_HEIGHT;
      player.onGround = true;
    } else {
      _sitV.set(0, 1.15, -0.05);
      s.mesh.localToWorld(_sitV);
      player.pos.copy(_sitV);
      player.yaw = s.mesh.rotation.y + Math.PI;
      player.onGround = true;
      player.vy = 0;
      camera.position.set(_sitV.x, _sitV.y, _sitV.z);
      return;
    }
  }
  if (S.flying) { updateFlight(dt); return; }
  if (S.train) { updateTrainRider(dt); return; }
  if (!S.driving && collides(player.pos.x, player.pos.z)) {
    const uo = [[0,0.6],[0,-0.6],[0.6,0],[-0.6,0],[1.2,0],[-1.2,0],[0,1.2],[0,-1.2],[2,0],[-2,0],[0,2],[0,-2],[3,0],[0,3],[-3,0],[0,-3],[4,0],[0,4],[-4,0],[0,-4],[4,4],[-4,4],[4,-4],[-4,-4]];
    for (const [ox, oz] of uo) {
      if (!collides(player.pos.x + ox, player.pos.z + oz)) { player.pos.x += ox; player.pos.z += oz; break; }
    }
  }
  const joyActive = touchInput.moveId !== null;
  const padMove = padState.active && (Math.abs(padState.moveX) > 0.01 || Math.abs(padState.moveZ) > 0.01);
  const fwd = joyActive ? -touchInput.moveZ : (padMove ? -padState.moveZ : ((keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0)));
  const strafe = joyActive ? touchInput.moveX : (padMove ? padState.moveX : ((keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0)));
  const wantSprint = (keys['ShiftLeft'] || keys['ShiftRight'] || (joyActive && Math.hypot(touchInput.moveX, touchInput.moveZ) > 0.95) || (padMove && Math.hypot(padState.moveX, padState.moveZ) > 0.95))
    && (Math.abs(fwd) > 0.01 || Math.abs(strafe) > 0.01);
  if (comaT > 0) {
    comaT -= dt;
    S.shakeT = 0.25;
    if (comaT <= 0) die('coma');
    return;
  }
  if (buffSpeedT > 0) buffSpeedT -= dt;
  if (slowT > 0) slowT -= dt;
  const buffMul = (buffSpeedT > 0 ? buffSpeedMul : 1) * (slowT > 0 ? 0.65 : 1);
  const speed = (wantSprint ? PLAYER_SPRINT : PLAYER_WALK) * buffMul;

  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  let vx = (-sin * fwd + cos * strafe);
  let vz = (-cos * fwd - sin * strafe);
  const len = Math.hypot(vx, vz);
  player.moving = len > 0;
  const stOnStairs = player.pos.y > EYE_HEIGHT + 0.2 && onStairFootprint(player.pos.x, player.pos.z);
  const stOnOx = player.pos.y > EYE_HEIGHT + 0.2 && onOxStairFootprint(player.pos.x, player.pos.z);
  if (player.moving) {
    const mag = Math.min(len, 1);
    vx = vx / len * speed * mag * dt;
    vz = vz / len * speed * mag * dt;
    if (stOnStairs && Math.abs(player.pos.x - STAIRS_BOTTOM.x) <= 1.3) {
      // хитбокс лестницы: идём только по маршу, через перила не пройти
      player.pos.x = Math.max(STAIRS_BOTTOM.x - 0.95, Math.min(STAIRS_BOTTOM.x + 0.95, player.pos.x + vx));
      player.pos.z = Math.max(STAIRS_BOTTOM.z - STAIR_RUN - 1.35, Math.min(STAIRS_BOTTOM.z + 0.6, player.pos.z + vz));
    } else if (stOnOx) {
      // хитбокс лестницы OfficeX
      player.pos.x = Math.max(OX_STAIRS.x - 0.95, Math.min(OX_STAIRS.x + 0.95, player.pos.x + vx));
      player.pos.z = Math.max(OX_STAIRS.z - OX_STAIRS.run - 1.35, Math.min(OX_STAIRS.z + 0.6, player.pos.z + vz));
    } else {
      const nx = player.pos.x + vx;
      if (!collides(nx, player.pos.z)) player.pos.x = nx;
      const nz = player.pos.z + vz;
      if (!collides(player.pos.x, nz)) player.pos.z = nz;
    }
  }

  if (player.fling && !player.onGround) {
    const mvx = player.fling.vx * dt, mvz = player.fling.vz * dt;
    if (!collides(player.pos.x + mvx, player.pos.z)) player.pos.x += mvx;
    if (!collides(player.pos.x, player.pos.z + mvz)) player.pos.z += mvz;
    player.fling.vx *= (1 - Math.min(1, 1.1 * dt));
    player.fling.vz *= (1 - Math.min(1, 1.1 * dt));
  }
  if (player.moving) {
    player.bobT += dt * (wantSprint ? 13 : 9);
    player.stepT -= dt * (wantSprint ? 1.7 : 1);
    if (player.stepT <= 0) { player.stepT = 0.55; playFootstep(); }
  }

  if ((keys['Space'] || padState.jump) && player.onGround) {
    const gt = nearTrainToGrab();
    if (gt) { grabTrainRoof(gt); return; }
    player.vy = 5.4;
    player.onGround = false;
    playPoof();
  }
  // пол учитывает лестницу (хитбокс)
  const gy = EYE_HEIGHT + stairsGroundY(player.pos.x, player.pos.z, player.pos.y);
  if (player.onGround) {
    if (gy < player.pos.y - 0.35) { player.onGround = false; player.vy = 0; } // сошёл с лестницы — падаешь
    else player.pos.y = gy;
  }
  if (!player.onGround) {
    player.vy -= 18 * dt;
    player.pos.y += player.vy * dt;
    if (player.pos.y <= gy) {
      player.pos.y = gy;
      player.vy = 0;
      player.onGround = true;
      playFootstep();
      if (player.fling) { const d = player.fling.dmg; player.fling = null; if (d) { damagePlayer(d, 'поезд'); S.shakeT = 0.4; showMsg('💀 ЖЁСТКОЕ ПРИЗЕМЛЕНИЕ ПОСЛЕ ПОЕЗДА! -' + d + ' HP'); } }
    }
  }
  // дверь с лестницы на 4 этаж (дальше лестница не идёт)
  if (player.pos.y > EYE_HEIGHT + 12 && player.pos.z < STAIRS_BOTTOM.z - STAIR_RUN - 0.95) {
    player.pos.set(LIFT_FLOOR4.x, EYE_HEIGHT, LIFT_FLOOR4.z + 2);
    player.yaw = Math.PI;
    showMsg('🚪 ДВЕРЬ С ЛЕСТНИЦЫ → 4 ЭТАЖ. Выше лестница не идёт — только лифт и только до 4-го!');
  }

  camera.position.set(
    player.pos.x,
    player.pos.y + (player.moving ? Math.sin(player.bobT) * 0.05 : 0),
    player.pos.z
  );
  if (S.shakeT > 0) {
    S.shakeT -= dt;
    const k = S.shakeT * 0.22;
    camera.position.x += rand(-1, 1) * k;
    camera.position.y += rand(-1, 1) * k;
  }
  camera.rotation.set(player.pitch, player.yaw, 0);

  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  flashlight.position.copy(camera.position).addScaledVector(dir, 0.3);
  flashlight.target.position.copy(camera.position).addScaledVector(dir, 10);
  playerLight.position.copy(camera.position);
}

function toggleFlashlight() {
  flashlight.visible = !flashlight.visible;
  playClick();
}

function toggleDayNight() {
  S.night = !S.night;
  applyAtmosphere();
  playClick();
  showMsg(S.night ? 'Ночь 🌙' : 'День ☀️');
}

// ---------- Object catalog ----------
let lampLights = 0;

function buildBox() {
  const g = new THREE.Group();
  const tex = canvasTexture(64, (ctx, s) => {
    ctx.fillStyle = '#8a6a3a';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#75592e';
    for (let p = 0; p < 4; p++) ctx.fillRect(0, p * 16, s, 2);
    ctx.strokeStyle = '#5c451f';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, s - 6, s - 6);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(4, 4); ctx.lineTo(s - 4, s - 4);
    ctx.moveTo(s - 4, 4); ctx.lineTo(4, s - 4);
    ctx.stroke();
  });
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 })
  );
  m.position.y = 0.5;
  g.add(m);
  return g;
}

function buildBarrel() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.32, 1.0, 14),
    new THREE.MeshStandardMaterial({ color: 0x38505c, roughness: 0.55, metalness: 0.45 })
  );
  body.position.y = 0.5;
  const ribMat = new THREE.MeshStandardMaterial({ color: 0x242e34, roughness: 0.6, metalness: 0.5 });
  for (const y of [0.22, 0.5, 0.78]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.025, 6, 14), ribMat);
    rib.rotation.x = Math.PI / 2;
    rib.position.y = y;
    g.add(rib);
  }
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 14), ribMat);
  lid.position.y = 1.0;
  g.add(body, lid);
  return g;
}

const CAR_KINDS = {
  fedralil: { len: 4.3, cabZ: -0.35, cabL: 2.0, hatch: false, pickup: false, colors: [0x8a2020, 0x204a8a, 0x2c2c2c, 0x8a7a20, 0x3a6a3a] },
  lariri: { len: 3.7, cabZ: 0.3, cabL: 2.3, hatch: true, pickup: false, colors: [0x2a7a4a, 0xa06a20, 0x4a4a8a, 0x8a2a4a, 0x6a6a6a] },
  titro: { len: 4.7, cabZ: -0.9, cabL: 1.7, hatch: false, pickup: true, colors: [0x3a5a8a, 0x6a4a2a, 0x4a5a3a, 0x8a8a8a, 0x2c2c30] },
  granta: { len: 4.1, cabZ: -0.2, cabL: 2.1, hatch: false, pickup: false, colors: [0x8a2a2a, 0x2a4a6a, 0xd8d8d8, 0x3a3a3a, 0x6a2020] },
};

function buildMoto() {
  const g = new THREE.Group();
  const frameM = new THREE.MeshStandardMaterial({ color: [0x8a2020, 0x204a8a, 0x2c2c30][randInt(3)], roughness: 0.4, metalness: 0.5 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
  const wheelGeo = new THREE.TorusGeometry(0.36, 0.12, 8, 14);
  const w1 = new THREE.Mesh(wheelGeo, darkM);
  w1.position.set(0, 0.36, 0.85);
  w1.rotation.y = Math.PI / 2;
  const w2 = new THREE.Mesh(wheelGeo, darkM);
  w2.position.set(0, 0.36, -0.85);
  w2.rotation.y = Math.PI / 2;
  const tank = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.7), frameM);
  tank.position.set(0, 0.78, 0.1);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.6), darkM);
  seat.position.set(0, 0.82, -0.45);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.05), frameM);
  bar.position.set(0, 1.02, 0.62);
  const fork = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), frameM);
  fork.position.set(0, 0.66, 0.78);
  fork.rotation.x = 0.35;
  const hl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffe9a0, emissiveIntensity: 0.8 }));
  hl.position.set(0, 0.92, 0.72);
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), new THREE.MeshStandardMaterial({ color: 0x8a8a8e, metalness: 0.7, roughness: 0.3 }));
  pipe.rotation.x = Math.PI / 2 - 0.12;
  pipe.position.set(0.14, 0.4, -0.55);
  g.add(w1, w2, tank, seat, bar, fork, hl, pipe);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

function buildPitbike() {
  const g = buildMoto();
  g.scale.setScalar(0.78);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 0.02), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.5 }));
  plate.position.set(0, 0.98, 0.66);
  plate.rotation.x = -0.25;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.5), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.5 }));
  stripe.position.set(0.13, 0.55, -0.2);
  g.add(plate, stripe);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

function buildCar(kind) {
  if (kind === 'moto') return buildMoto();
  const kd = CAR_KINDS[kind] || CAR_KINDS[randKind()];
  const g = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const L = kd.len, W2 = 1.9;
  const color = kd.colors[randInt(kd.colors.length)];
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.55 });
  const darkTrim = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.7 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0e141c, roughness: 0.15, metalness: 0.6 });
  // нижняя часть кузова
  const lower = new THREE.Mesh(new THREE.BoxGeometry(W2, 0.5, L), bodyMat);
  lower.position.y = 0.55;
  // капот (ступенька спереди)
  const hood = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.25, 0.16, L * 0.3), bodyMat);
  hood.position.set(0, 0.86, L / 2 - L * 0.16);
  bodyGroup.add(lower, hood);
  // кабина со стёклами
  if (kd.pickup) {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.25, 0.75, kd.cabL), glassMat);
    cab.position.set(0, 1.15, kd.cabZ);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.15, 0.1, kd.cabL + 0.2), bodyMat);
    roof.position.set(0, 1.57, kd.cabZ);
    // открытый кузов
    const bedF = 0.5;
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.3, 0.08, L / 2 - bedF), darkTrim);
    bedFloor.position.set(0, 0.84, -L / 2 + bedF + (L / 2 - bedF) / 2);
    const bedSideL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.4, L / 2 - bedF), bodyMat);
    bedSideL.position.set(-(W2 - 0.3) / 2, 1.05, bedFloor.position.z);
    const bedSideR = bedSideL.clone(); bedSideR.position.x = (W2 - 0.3) / 2;
    const bedTail = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.3, 0.4, 0.08), bodyMat);
    bedTail.position.set(0, 1.05, -L / 2 + 0.08);
    bodyGroup.add(cab, roof, bedFloor, bedSideL, bedSideR, bedTail);
  } else {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.25, 0.55, kd.cabL), glassMat);
    cab.position.set(0, 1.12, kd.cabZ);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.15, 0.1, kd.cabL + (kd.hatch ? 0.5 : 0.1)), bodyMat);
    roof.position.set(0, 1.44, kd.cabZ + (kd.hatch ? 0.2 : 0));
    if (kd.hatch) {
      const rear = new THREE.Mesh(new THREE.BoxGeometry(W2 - 0.25, 0.55, 0.1), glassMat);
      rear.position.set(0, 1.12, kd.cabZ + kd.cabL / 2 + 0.3);
      rear.rotation.x = 0.2;
      bodyGroup.add(rear);
    }
    bodyGroup.add(cab, roof);
  }
  // двери (линии) и ручки
  for (const sx of [-1, 1]) {
    const dline = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, L * 0.34), darkTrim);
    dline.position.set(sx * (W2 / 2 + 0.005), 0.62, kd.cabZ - kd.cabL / 2 - 0.2);
    bodyGroup.add(dline);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.22), darkTrim);
    handle.position.set(sx * (W2 / 2 + 0.01), 0.92, kd.cabZ - 0.1);
    bodyGroup.add(handle);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.06), darkTrim);
    mirror.position.set(sx * (W2 / 2 + 0.12), 1.1, kd.cabZ + kd.cabL / 2 - 0.1);
    bodyGroup.add(mirror);
  }
  // бамперы и решётка
  const fBump = new THREE.Mesh(new THREE.BoxGeometry(W2 + 0.06, 0.24, 0.18), darkTrim);
  fBump.position.set(0, 0.42, L / 2 + 0.02);
  const rBump = new THREE.Mesh(new THREE.BoxGeometry(W2 + 0.06, 0.24, 0.18), darkTrim);
  rBump.position.set(0, 0.42, -L / 2 - 0.02);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.05), darkTrim);
  grille.position.set(0, 0.66, L / 2 + 0.05);
  bodyGroup.add(fBump, rBump, grille);
  // свет: перед + зад
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffe9a0, emissiveIntensity: 0.7 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x8a1a1a, emissive: 0xff3020, emissiveIntensity: 0.55 });
  for (const lx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.15, 0.06), headMat);
    hl.position.set(lx, 0.72, L / 2 + 0.06);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.15, 0.06), tailMat);
    tl.position.set(lx, 0.72, -L / 2 - 0.06);
    bodyGroup.add(hl, tl);
  }
  // выхлопная труба
  const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 6), new THREE.MeshStandardMaterial({ color: 0x6a6a70, metalness: 0.7, roughness: 0.4 }));
  ex.rotation.x = Math.PI / 2;
  ex.position.set(-0.5, 0.3, -L / 2 - 0.1);
  bodyGroup.add(ex);
  g.add(bodyGroup);
  g.userData.bodyGroup = bodyGroup;
  // колёса с дисками
  const wz = L / 2 - 0.85;
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
  const hubGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.28, 8);
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x8a8a8e, roughness: 0.4, metalness: 0.7 });
  for (const [wx, wzz] of [[-0.98, wz], [0.98, wz], [-0.98, -wz], [0.98, -wz]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, 0.34, wzz);
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(wx, 0.34, wzz);
    g.add(w, hub);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// ============================================================
// TSG TRAFFIC AI v1.0 — локальный трафик открытого мира
// Работает без серверов; создаёт не более 12 машин рядом с игроком.
// ============================================================

const TRAFFIC_MAX = 12;
const TRAFFIC_ACTIVE_RADIUS = 115;
const TRAFFIC_SPAWN_AHEAD = 55;
const TRAFFIC_LANES = [
  { x: 122, direction: 1 },   // Южное направление: Купино -> Кубитеево
  { x: 126, direction: -1 }   // Северное направление: Кубитеево -> Купино
];
const trafficCars = [];

function createTrafficCar(lane) {
  const mesh = buildCar(randKind());
  const z = clamp(
    player.pos.z + lane.direction * rand(TRAFFIC_SPAWN_AHEAD, 90),
    8,
    GH * TILE - 8
  );
  mesh.position.set(lane.x, 0, z);
  mesh.rotation.y = lane.direction > 0 ? 0 : Math.PI;
  worldGroup.add(mesh);

  const car = {
    mesh,
    lane,
    speed: rand(10, 14),
    cruiseSpeed: rand(12, 18),
    braking: false
  };
  trafficCars.push(car);
  return car;
}

function removeTrafficCar(car) {
  if (!car) return;
  if (worldGroup) worldGroup.remove(car.mesh);
  // Геометрии и материалы buildCar могут совместно использоваться,
  // поэтому здесь удаляем только объект из сцены.
  const index = trafficCars.indexOf(car);
  if (index !== -1) trafficCars.splice(index, 1);
}

function trafficObstacleAhead(car) {
  const x = car.mesh.position.x;
  const z = car.mesh.position.z;
  const direction = car.lane.direction;

  // Проверяем другие машины на той же полосе.
  for (const other of trafficCars) {
    if (other === car) continue;
    const dx = Math.abs(other.mesh.position.x - x);
    const ahead = (other.mesh.position.z - z) * direction;
    if (dx < 2.2 && ahead > 0 && ahead < 12) return true;
  }

  // Игрок тоже считается препятствием.
  if (S.map === 'world') {
    const dx = Math.abs(player.pos.x - x);
    const ahead = (player.pos.z - z) * direction;
    if (dx < 2.1 && ahead > 0 && ahead < 10) return true;
  }

  return false;
}

function updateTrafficAI(dt) {
  if (S.map !== 'world' || !worldGroup || !S.started || !S.playing) {
    return;
  }

  // Удаляем машины, которые далеко от игрока.
  for (const car of [...trafficCars]) {
    const dx = car.mesh.position.x - player.pos.x;
    const dz = car.mesh.position.z - player.pos.z;
    if (Math.hypot(dx, dz) > TRAFFIC_ACTIVE_RADIUS + 25) {
      removeTrafficCar(car);
    }
  }

  // Создаём машины небольшими порциями до лимита.
  while (trafficCars.length < TRAFFIC_MAX) {
    const lane = TRAFFIC_LANES[randInt(TRAFFIC_LANES.length)];
    createTrafficCar(lane);
  }

  for (const car of trafficCars) {
    const mesh = car.mesh;
    car.braking = trafficObstacleAhead(car);

    // Плавное ускорение и торможение.
    const target = car.braking ? 0 : car.cruiseSpeed;
    const rate = car.braking ? 16 : 5.5;
    car.speed += clamp(target - car.speed, -rate * dt, rate * dt);

    // Удержание центра полосы.
    const laneError = car.lane.x - mesh.position.x;
    mesh.position.x += clamp(laneError * 2.5 * dt, -dt * 1.5, dt * 1.5);

    mesh.position.z += car.lane.direction * car.speed * dt;

    // На концах доступной дороги машина удаляется и заменяется новой.
    if (mesh.position.z < 5 || mesh.position.z > GH * TILE - 5) {
      removeTrafficCar(car);
    }
  }
}

function clearTrafficAI() {
  for (const car of [...trafficCars]) removeTrafficCar(car);
}

// ---------- 🚆 ПОЕЗДА (v3.1.0-TRAINS) ----------
const RAIL_X = 140;
const KMH = 12; // спидометр: 1 u/s = 12 км/ч (Поездсам: 50 u/s = 600 км/ч)
const TRAIN_SPECS = {
  poezdsam: { name: 'ПОЕЗДСАМ · 600 КМ/Ч', cruise: 50, wag: 2, roofTop: 2.75 },
  rzhm:     { name: 'РЖМ 667 · ГРУЗОВЫЙ', cruise: 13, wag: 3, roofTop: 3.9 },
  nizryad:  { name: 'НИЖНИЙ РЯД ПОЕЗД',   cruise: 22, wag: 2, roofTop: 3.2 }
};
const trains = [];
let trainHud = null, trainHitT = 0;
function trainHUD() {
  if (trainHud) return trainHud;
  trainHud = document.createElement('div');
  trainHud.id = 'train-hud';
  trainHud.style.cssText = 'position:fixed;left:50%;bottom:16%;transform:translateX(-50%);z-index:60;color:#ffd76a;font:900 15px monospace;background:rgba(0,0,0,.62);border:1px solid #ffd76a;border-radius:6px;padding:7px 14px;letter-spacing:1px;display:none;pointer-events:none;white-space:nowrap;text-shadow:0 0 6px #000;';
  document.body.appendChild(trainHud);
  return trainHud;
}
function trainNamePlate(text, bg) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 256, 64);
  x.strokeStyle = '#ffffff'; x.lineWidth = 4; x.strokeRect(2, 2, 252, 60);
  x.fillStyle = '#ffffff'; x.font = '900 26px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 128, 34);
  return new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c) }));
}
function buildWagon(kind, head) {
  const g = new THREE.Group();
  const box = (w, h, d, col, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 })); m.position.set(x, y, z); g.add(m); return m; };
  if (kind === 'poezdsam') {
    const L = 13;
    box(2.5, 2.2, L, head ? 0xf2f4f7 : 0xe8ecf2, 0, 1.55, 0);
    box(2.54, 0.34, L, 0xd23a3a, 0, 0.9, 0);
    if (head) {
      const nose = new THREE.Mesh(new THREE.ConeGeometry(1.25, 3.2, 4), new THREE.MeshStandardMaterial({ color: 0xf2f4f7, roughness: 0.5 }));
      nose.rotation.x = -Math.PI / 2; nose.rotation.y = Math.PI / 4;
      nose.position.set(0, 1.55, L / 2 + 1.5);
      g.add(nose);
      box(2.0, 0.7, 0.2, 0x18202c, 0, 2.0, L / 2 + 0.5);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2c0 }));
      lamp.position.set(0, 0.95, L / 2 + 2.8); g.add(lamp);
      const pl = trainNamePlate('ПОЕЗДСАМ', '#d23a3a'); pl.position.set(0, 2.0, L / 2 + 0.15); pl.rotation.y = Math.PI; g.add(pl);
    } else {
      box(2.56, 0.5, L - 2, 0x18202c, 0, 2.05, 0);
      const pl = trainNamePlate('ПОЕЗДСАМ', '#d23a3a'); pl.position.set(1.29, 1.35, 0); pl.rotation.y = Math.PI / 2; g.add(pl);
      const pl2 = trainNamePlate('ПОЕЗДСАМ', '#d23a3a'); pl2.position.set(-1.29, 1.35, 0); pl2.rotation.y = -Math.PI / 2; g.add(pl2);
    }
    g.userData.len = L + (head ? 2.4 : 0);
  } else if (kind === 'rzhm') {
    const L = 10;
    if (head) {
      box(2.6, 2.6, L, 0x2e4d3a, 0, 1.7, 0);
      box(2.64, 0.5, L, 0xc8b24a, 0, 2.6, 0);
      box(1.6, 0.6, 1.6, 0x1c2b22, 0, 3.3, -L / 2 + 1.4);
      box(2.2, 0.8, 0.2, 0x0e1410, 0, 2.1, L / 2 + 0.05);
      const pl = trainNamePlate('РЖМ 667', '#2e4d3a'); pl.position.set(0, 1.35, L / 2 + 0.12); pl.rotation.y = Math.PI; g.add(pl);
    } else {
      box(2.6, 2.4, L, 0x6b3a2a, 0, 1.6, 0);
      box(2.3, 1.0, L - 1.8, 0x4a6b8a, 0.1, 3.3, 0.6);
      const pl = trainNamePlate('РЖМ 667', '#6b3a2a'); pl.position.set(1.34, 1.5, 0); pl.rotation.y = Math.PI / 2; g.add(pl);
      const pl2 = trainNamePlate('РЖМ 667', '#6b3a2a'); pl2.position.set(-1.34, 1.5, 0); pl2.rotation.y = -Math.PI / 2; g.add(pl2);
    }
    g.userData.len = L;
  } else {
    const L = 11;
    box(2.7, 1.3, L, 0x274a7a, 0, 0.95, 0);
    box(2.7, 1.5, L, 0xe8e0cc, 0, 2.35, 0);
    box(2.74, 0.5, L - 1.6, 0x18202c, 0, 2.4, 0);
    box(0.08, 1.9, 1.1, 0x3a3f4a, 1.37, 1.6, 0);
    box(0.08, 1.9, 1.1, 0x3a3f4a, -1.37, 1.6, 0);
    if (head) {
      box(2.7, 1.2, 2.0, 0x274a7a, 0, 1.7, L / 2 + 0.9);
      box(2.0, 0.6, 0.2, 0x18202c, 0, 2.3, L / 2 + 1.7);
      const pl = trainNamePlate('НИЖНИЙ РЯД', '#274a7a'); pl.position.set(0, 1.35, L / 2 + 1.92); pl.rotation.y = Math.PI; g.add(pl);
    }
    g.userData.len = L + (head ? 1.6 : 0);
  }
  const bogie = (z) => box(2.2, 0.5, 2.2, 0x14161a, 0, 0.45, z);
  bogie(g.userData.len / 2 - 1.7); bogie(-(g.userData.len / 2 - 1.7));
  return g;
}
function createTrain(kind, z) {
  const spec = TRAIN_SPECS[kind];
  const g = new THREE.Group();
  const parts = [buildWagon(kind, true)];
  for (let i = 0; i < spec.wag; i++) parts.push(buildWagon(kind, false));
  let off = 0;
  const gap = 0.9;
  for (const w of parts) {
    const L = w.userData.len;
    w.position.z = -off - L / 2;
    off += L + gap;
    g.add(w);
  }
  const total = off - gap;
  for (const w of g.children) w.position.z += total / 2;
  g.position.set(RAIL_X, 0, z);
  worldGroup.add(g);
  const zMin = total / 2 + 6, zMax = GH * TILE - total / 2 - 6;
  const t = { g, kind, name: spec.name, cruise: spec.cruise, roofTop: spec.roofTop, speed: spec.cruise * 0.6, dir: Math.random() < 0.5 ? 1 : -1, halfLen: total / 2, zMin, zMax, stops: [0.25, 0.75].map(f => zMin + (zMax - zMin) * f), stopState: 0, dwell: 0, dwellActive: false, forceStop: 0 };
  g.rotation.y = t.dir > 0 ? 0 : Math.PI;
  trains.push(t);
  return t;
}
function buildRailway() {
  const L = GH * TILE;
  const g = new THREE.Group();
  const bed = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, L), new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 1 }));
  bed.position.set(RAIL_X, 0.05, L / 2); g.add(bed);
  const railMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.7 });
  for (const rx of [-0.75, 0.75]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, L), railMat);
    rail.position.set(RAIL_X + rx, 0.18, L / 2); g.add(rail);
  }
  const n = Math.floor(L / 1.7);
  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 0.1, 0.5), new THREE.MeshStandardMaterial({ color: 0x3a322a, roughness: 1 }), n);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) { m4.makeTranslation(RAIL_X, 0.12, 1 + i * 1.7); sleepers.setMatrixAt(i, m4); }
  g.add(sleepers);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x5a5e66, roughness: 0.6 });
  for (let z = 14; z < L; z += 30) {
    const side = (Math.floor(z / 30) % 2) ? 1 : -1;
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6.5, 0.22), poleMat);
    pole.position.set(RAIL_X + side * 2.6, 3.25, z); g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 0.14), poleMat);
    arm.position.set(RAIL_X + side * 1.35, 6.2, z); g.add(arm);
  }
  const plate = trainNamePlate('ЖЕЛЕЗНАЯ ДОРОГА TSG', '#274a7a');
  plate.position.set(RAIL_X + 4.2, 2.6, 34);
  plate.rotation.y = -Math.PI / 2;
  g.add(plate);
  worldGroup.add(g);
  createTrain('poezdsam', L * 0.35);
  createTrain('rzhm', L * 0.6);
  createTrain('nizryad', L * 0.8);
}
function clearTrains() {
  for (const t of [...trains]) { if (t.g.parent) t.g.parent.remove(t.g); }
  trains.length = 0;
  S.train = null;
  if (trainHud) trainHud.style.display = 'none';
}
function nearTrainToGrab() {
  for (const t of trains) {
    if (Math.abs(player.pos.x - RAIL_X) > 3.4) continue;
    if (Math.abs(player.pos.z - t.g.position.z) <= t.halfLen + 0.6) return t;
  }
  return null;
}
function grabTrainRoof(t) {
  S.train = { t, mode: 'roof', ax: clamp(player.pos.x - RAIL_X, -1.2, 1.2), az: clamp(player.pos.z - t.g.position.z, -(t.halfLen - 1.2), t.halfLen - 1.2), grip: 4 };
  playClick();
  showMsg('🚆 ВЗЯЛСЯ ЗА КРЫШУ «' + t.name + '» · руки держат 4 секунды! ПРОБЕЛ/E — отпустить');
}
function nearTrainDoor() {
  for (const t of trains) {
    if (t.kind !== 'nizryad') continue;
    if (Math.abs(player.pos.x - RAIL_X) > 4.2) continue;
    if (Math.abs(player.pos.z - t.g.position.z) <= t.halfLen) return t;
  }
  return null;
}
function boardNizryad() {
  const t = nearTrainDoor();
  if (!t) return;
  if (Math.abs(t.speed) > 9) { showMsg('🚆 «НИЖНИЙ РЯД» ещё не остановился — двери открываются у края карты!'); return; }
  S.train = { t, mode: 'seat', ax: 0.7, az: clamp(player.pos.z - t.g.position.z, -(t.halfLen - 1.5), t.halfLen - 1.5) };
  playClick();
  showMsg('🚆 ТЫ В «НИЖНЕМ РЯДУ» · E — выйти на остановке у края карты');
}
function releaseTrain(fling, msg) {
  const r = S.train;
  if (!r) return;
  const t = r.t;
  S.train = null;
  trainHUD().style.display = 'none';
  const sp = Math.abs(t.speed);
  if (fling && sp > 10) {
    player.fling = { vx: r.mode === 'roof' ? (r.ax > 0.8 ? 5 : (r.ax < -0.8 ? -5 : 0)) : 0, vz: t.dir * sp * 0.8, dmg: sp > 30 ? 28 : 10 };
    player.vy = Math.min(4 + sp * 0.1, 8.5);
    player.onGround = false;
    S.shakeT = 0.5;
    showMsg(msg || ('💀 ОТПУСТИЛ РУКИ НА ХОДУ (' + Math.round(sp * KMH) + ' км/ч)! ПОЛЕТЕЛ!'));
  } else {
    player.pos.set(RAIL_X + 2.6, EYE_HEIGHT, player.pos.z);
    player.vy = 0; player.onGround = true;
    showMsg('🚆 сошёл с поезда «' + t.name + '».');
  }
  playClick();
}
function updateTrainRider(dt) {
  const r = S.train;
  if (!r || !r.t.g.parent) { S.train = null; if (trainHud) trainHud.style.display = 'none'; return; }
  const t = r.t;
  const fz = (keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0);
  const fx = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
  if (r.mode === 'roof') {
    r.az += fz * 4.2 * dt;
    r.ax += fx * 2.6 * dt;
    if (Math.abs(r.az) > t.halfLen - 1.1 || Math.abs(r.ax) > 1.25) { releaseTrain(true, '💀 Соскользнул с крыши на ходу! ПОЛЕТЕЛ!'); return; }
    if (t.speed > 44 && Math.random() < 0.4 * dt) { releaseTrain(true, '💨 СДУЛО ВЕТРОМ НА 600 КМ/Ч!'); return; }
    // руки держат 4 с на ходу; пока поезд стоит — руки отдыхают
    if (Math.abs(t.speed) > 6) {
      r.grip -= dt;
      if (r.grip <= 0) { releaseTrain(true, '💀 РУКИ ОТПУСТИЛИСЬ (держался 4 секунды)! ПОЛЕТЕЛ!'); return; }
    } else {
      r.grip = Math.min(4, r.grip + dt * 2.5);
    }
    player.pos.set(RAIL_X + r.ax, t.roofTop + EYE_HEIGHT, t.g.position.z + r.az);
  } else {
    player.pos.set(RAIL_X + r.ax, 1.5, t.g.position.z + r.az);
  }
  player.vy = 0; player.onGround = true; player.moving = false;
  camera.position.set(player.pos.x, player.pos.y, player.pos.z);
  const hud = trainHUD();
  hud.style.display = 'block';
  hud.textContent = '🚆 ' + t.name + ' · ' + Math.round(Math.abs(t.speed) * KMH) + ' км/ч · ' + (r.mode === 'roof'
    ? 'РУКИ: ' + Math.max(0, r.grip).toFixed(1) + 'с · ПРОБЕЛ/E — отпустить'
    : (t.dwell > 0 ? 'ОСТАНОВКА · ' + Math.ceil(t.dwell) + 'с · E — выйти' : 'E — выйти на остановке'));
}
function updateTrains(dt) {
  if (S.map !== 'world' || !worldGroup || !S.started || !S.playing) return;
  trainHitT = Math.max(0, trainHitT - dt);
  for (const t of trains) {
    const edge = Math.min(t.g.position.z - t.zMin, t.zMax - t.g.position.z);
    if (edge <= 0.15) t.dir *= -1;
    // остановки по маршруту (стоят 6с — можно зайти/сесть, руки на крыше отдыхают)
    let stopT = Infinity;
    for (const sz of t.stops) { const d = Math.abs(t.g.position.z - sz); if (d < stopT) stopT = d; }
    if (t.stopState === 1 && stopT > 14) { t.stopState = 0; t.dwellActive = false; }
    if (t.stopState === 0 && stopT < 12) t.stopState = 1;
    let target = t.cruise * Math.min(1, Math.max(0, edge) / 12);
    if (t.stopState === 1) {
      target = Math.min(target, t.cruise * Math.min(1, stopT / 10));
      if (stopT < 0.6 && !t.dwellActive) { t.dwellActive = true; t.dwell = 6; }
    }
    if (t.dwell > 0) { t.dwell -= dt; target = 0; if (t.dwell <= 0) t.dwell = 0; }
    // торможение по кнопке с телефона
    if (t.forceStop > 0) { t.forceStop -= dt; target = 0; }
    t.speed += clamp(target - t.speed, -9 * dt, 7 * dt);
    t.g.position.z += t.dir * t.speed * dt;
    t.g.rotation.y = t.dir > 0 ? 0 : Math.PI;
    if (!S.train && !S.driving && trainHitT <= 0 && Math.abs(player.pos.x - RAIL_X) < 2.1 && Math.abs(player.pos.z - t.g.position.z) < t.halfLen && t.speed > 4 && player.pos.y < 2.2) {
      trainHitT = 1.5;
      player.fling = { vx: (player.pos.x - RAIL_X) * 6 + (Math.random() - 0.5) * 4, vz: t.dir * t.speed * 0.9, dmg: 25 };
      player.vy = 7;
      player.onGround = false;
      S.shakeT = 0.6;
      damagePlayer(20, 'поезд');
      showMsg('🚆 ТЕБЯ СБИЛ «' + t.name + '»! Он не останавливается.');
    }
  }
  if (S.train) updateTrainRider(dt);
}
// ---------- конец 🚆 ----------


function randKind() {
  return ['fedralil', 'lariri', 'titro', 'granta'][randInt(4)];
}

function buildTree() {
  const g = new THREE.Group();
  const h = rand(2.4, 3.2);
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.3, h, 7),
    new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 1 })
  );
  trunk.position.y = h / 2;
  g.add(trunk);
  const leafMat = new THREE.MeshStandardMaterial({ color: [0x2d5a22, 0x3a6a26, 0x27502a][randInt(3)], roughness: 1 });
  for (let k = 0; k < 3; k++) {
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.8, 1.25), 0), leafMat);
    blob.position.set(rand(-0.35, 0.35), h + rand(0.1, 0.9), rand(-0.35, 0.35));
    blob.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    g.add(blob);
  }
  return g;
}

function buildLamp() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.8, metalness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.25, 8), mat);
  base.position.y = 0.12;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 3, 8), mat);
  pole.position.y = 1.6;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.08), mat);
  arm.position.set(0.22, 3.12, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.24), mat);
  head.position.set(0.42, 3.05, 0);
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.06, 0.18),
    new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffc866, emissiveIntensity: 0.9 })
  );
  glass.position.set(0.42, 2.96, 0);
  g.add(base, pole, arm, head, glass);
  if (lampLights < 12) {
    const light = new THREE.PointLight(0xffb060, 9, 13, 1.8);
    light.position.set(0.42, 2.8, 0);
    g.add(light);
    lampLights++;
  }
  return g;
}

function buildHay() {
  const g = new THREE.Group();
  const tex = canvasTexture(64, (ctx, s) => {
    ctx.fillStyle = '#b8963a';
    ctx.fillRect(0, 0, s, s);
    ctx.globalAlpha = 0.5;
    for (let k = 0; k < 160; k++) {
      ctx.strokeStyle = Math.random() < 0.5 ? '#9a7c2c' : '#cfae52';
      const x = rand(0, s), y = rand(0, s);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + rand(-4, 4), y + rand(-6, 2));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.85, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 })
  );
  dome.scale.y = 1.15;
  g.add(dome);
  return g;
}

function buildWell() {
  const g = new THREE.Group();
  const stoneTex = canvasTexture(64, (ctx, s) => {
    ctx.fillStyle = '#7a7a76';
    ctx.fillRect(0, 0, s, s);
    for (let k = 0; k < 26; k++) {
      ctx.fillStyle = ['#6a6a66', '#8a8a84', '#5e5e5a'][randInt(3)];
      ctx.fillRect(rand(0, s - 12), rand(0, s - 8), rand(8, 14), rand(5, 8));
    }
  });
  const stone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.85, 0.95, 0.9, 12),
    new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 1 })
  );
  stone.position.y = 0.45;
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(0.72, 12),
    new THREE.MeshStandardMaterial({ color: 0x1c3448, roughness: 0.2, metalness: 0.4 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.78;
  g.add(stone, water);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6a4e2c, roughness: 1 });
  for (const px of [-0.75, 0.75]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), woodMat);
    post.position.set(px, 1.55, 0);
    g.add(post);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6), woodMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.y = 2.1;
  g.add(bar);
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a3a22, roughness: 1 });
  for (const s of [-1, 1]) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.07, 1.5), roofMat);
    slope.position.set(s * 0.42, 2.55, 0);
    slope.rotation.z = -s * 0.6;
    g.add(slope);
  }
  const rope = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.5, 4),
    new THREE.MeshStandardMaterial({ color: 0xc8b088 })
  );
  rope.position.y = 1.85;
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.2, 8), woodMat);
  bucket.position.y = 1.5;
  g.add(rope, bucket);
  return g;
}

function buildTnt() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a1a1a, emissive: 0xaa2010, emissiveIntensity: 0.3, roughness: 0.5 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.8 });
  const stickGeo = new THREE.CylinderGeometry(0.16, 0.16, 1.0, 10);
  const bandGeo = new THREE.CylinderGeometry(0.165, 0.165, 0.09, 10);
  for (const [ox, oz] of [[0, 0.19], [-0.165, -0.095], [0.165, -0.095]]) {
    const stick = new THREE.Mesh(stickGeo, mat);
    stick.position.set(ox, 0.5, oz);
    g.add(stick);
    for (const y of [0.3, 0.7]) {
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.set(ox, y, oz);
      g.add(band);
    }
  }
  const fuse = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 0.3, 5),
    new THREE.MeshStandardMaterial({ color: 0xd8c090 })
  );
  fuse.position.set(0, 1.12, 0);
  fuse.rotation.z = 0.2;
  g.add(fuse);
  return g;
}

function buildBombMed() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x7a1a1a, emissive: 0xaa2010, emissiveIntensity: 0.25, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.25, 14), mat);
  body.position.y = 0.62;
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.8 });
  for (const y of [0.25, 0.62, 1.0]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.1, 14), bandMat);
    band.position.y = y;
    g.add(band);
  }
  const fuse = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 0.35, 5),
    new THREE.MeshStandardMaterial({ color: 0xd8c090 })
  );
  fuse.position.y = 1.4;
  g.add(body, fuse);
  return g;
}

function buildBombBig() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.35, metalness: 0.6 });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 10), mat);
  sphere.position.y = 0.72;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.22, 10), mat);
  cap.position.y = 1.35;
  const fuse = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 0.4, 5),
    new THREE.MeshStandardMaterial({ color: 0xd8c090 })
  );
  fuse.position.y = 1.62;
  fuse.rotation.z = 0.25;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.62, 0.035, 6, 18),
    new THREE.MeshStandardMaterial({ color: 0x8a2020, roughness: 0.5 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.72;
  g.add(sphere, cap, fuse, ring);
  return g;
}

function buildBombNuke() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a5a38, roughness: 0.6, metalness: 0.3 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.15, 14), mat);
  body.position.y = 0.58;
  const warnMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: 0x5aff30, emissiveIntensity: 0.7, roughness: 0.5 });
  for (const y of [0.35, 0.82]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.51, 0.09, 14), warnMat);
    band.position.y = y;
    g.add(band);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.4, 14), mat);
  nose.position.y = 1.35;
  const finGeo = new THREE.BoxGeometry(0.06, 0.3, 0.35);
  for (let k = 0; k < 4; k++) {
    const fin = new THREE.Mesh(finGeo, mat);
    const a = k * Math.PI / 2;
    fin.position.set(Math.sin(a) * 0.48, 0.2, Math.cos(a) * 0.48);
    fin.rotation.y = a;
    g.add(fin);
  }
  const light = new THREE.PointLight(0x5aff30, 3, 5, 2);
  light.position.y = 1.2;
  g.add(body, nose, light);
  return g;
}

function tvScreenMesh(w, h) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0x0b0d12 }));
  m.rotation.y = Math.PI;
  return m;
}

function buildTvCrt() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a26, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.85, 0.7), wood);
  body.position.y = 0.75;
  const screen = tvScreenMesh(0.82, 0.6);
  screen.position.set(0, 0.78, -0.36);
  const knobG = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12);
  knobG.rotateX(Math.PI / 2);
  const knobM = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6 });
  const knob1 = new THREE.Mesh(knobG, knobM); knob1.position.set(0.42, 0.9, -0.36);
  const knob2 = new THREE.Mesh(knobG, knobM); knob2.position.set(0.42, 0.72, -0.36);
  const antM = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.6 });
  const a1 = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 6), antM);
  a1.position.set(-0.2, 1.55, 0); a1.rotation.z = 0.5;
  const a2 = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 6), antM);
  a2.position.set(0.2, 1.55, 0); a2.rotation.z = -0.5;
  const legG = new THREE.BoxGeometry(0.08, 0.32, 0.08);
  const l1 = new THREE.Mesh(legG, wood); l1.position.set(-0.42, 0.16, -0.22);
  const l2 = new THREE.Mesh(legG, wood); l2.position.set(0.42, 0.16, -0.22);
  const l3 = new THREE.Mesh(legG, wood); l3.position.set(-0.42, 0.16, 0.22);
  const l4 = new THREE.Mesh(legG, wood); l4.position.set(0.42, 0.16, 0.22);
  g.add(body, screen, knob1, knob2, a1, a2, l1, l2, l3, l4);
  g.userData.screen = screen; g.userData.screenW = 0.82; g.userData.screenH = 0.6;
  return g;
}

function buildTvRadio() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a30, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.72, 0.55), wood);
  body.position.y = 0.56;
  const screen = tvScreenMesh(0.72, 0.52);
  screen.position.set(-0.06, 0.6, -0.28);
  const handleMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.5 });
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 8, 16, Math.PI), handleMat);
  handle.position.set(-0.1, 0.94, 0); handle.rotation.y = Math.PI / 2;
  const antM = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.6 });
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6), antM);
  ant.position.set(0.28, 1.1, 0.1); ant.rotation.z = -0.45;
  const radio = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.5, 0.12), new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.6 }));
  radio.position.set(0.62, 0.62, -0.2);
  const grillM = new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.9 });
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.02), grillM);
    bar.position.set(0.62, 0.78 - i * 0.07, -0.27);
    g.add(bar);
  }
  const dialG = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12);
  dialG.rotateX(Math.PI / 2);
  const dialM = new THREE.MeshStandardMaterial({ color: 0xd8b23a, roughness: 0.4 });
  const d1 = new THREE.Mesh(dialG, dialM); d1.position.set(0.55, 0.5, -0.27);
  const d2 = new THREE.Mesh(dialG, dialM); d2.position.set(0.7, 0.5, -0.27);
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.015), new THREE.MeshBasicMaterial({ color: 0xff4040 }));
  led.position.set(0.62, 0.44, -0.27);
  const knobG2 = new THREE.CylinderGeometry(0.04, 0.04, 0.04, 12);
  knobG2.rotateX(Math.PI / 2);
  const knobM = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6 });
  const knob1 = new THREE.Mesh(knobG2, knobM); knob1.position.set(0.36, 0.85, -0.28);
  const knob2 = new THREE.Mesh(knobG2, knobM); knob2.position.set(0.36, 0.7, -0.28);
  g.add(body, screen, handle, ant, radio, d1, d2, led, knob1, knob2);
  g.userData.screen = screen; g.userData.screenW = 0.72; g.userData.screenH = 0.52;
  return g;
}

function buildCursedCassette() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.05), new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 0.55 }));
  shell.position.y = 0.11;
  const label = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.052), new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.9 }));
  label.position.set(0, 0.16, 0);
  const reelM = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 });
  const r1 = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.056, 12), reelM);
  r1.rotation.x = Math.PI / 2; r1.position.set(-0.06, 0.07, 0);
  const r2 = r1.clone(); r2.position.x = 0.06;
  const dot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.056), new THREE.MeshStandardMaterial({ color: 0x8a1010, emissive: 0xff2020, emissiveIntensity: 0.9 }));
  dot.position.set(0.13, 0.07, 0);
  g.add(shell, label, r1, r2, dot);
  g.name = 'cursed-cassette';
  return g;
}

function buildTvFlat() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.5 });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 0.07), dark);
  panel.position.y = 1.15;
  const screen = tvScreenMesh(1.45, 0.8);
  screen.position.set(0, 1.16, -0.045);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.35, 0.14), dark);
  neck.position.y = 0.5;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.4), dark);
  base.position.y = 0.33;
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.012), new THREE.MeshBasicMaterial({ color: 0x30ff60 }));
  led.position.set(0.7, 0.72, -0.04);
  g.add(panel, screen, neck, base, led);
  g.userData.screen = screen; g.userData.screenW = 1.45; g.userData.screenH = 0.8;
  return g;
}

function buildTvBig() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.5 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.7, 0.1), dark);
  frame.position.y = 1.7;
  const screen = tvScreenMesh(2.6, 1.45);
  screen.position.set(0, 1.72, -0.06);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 10), new THREE.MeshStandardMaterial({ color: 0x3a3f45, metalness: 0.5, roughness: 0.5 }));
  pole.position.y = 0.45;
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.55, 0.08, 16), new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.7 }));
  foot.position.y = 0.04;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.12), new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.6 }));
  bar.position.set(0, 0.78, -0.05);
  g.add(frame, screen, pole, foot, bar);
  g.userData.screen = screen; g.userData.screenW = 2.6; g.userData.screenH = 1.45;
  return g;
}

function buildTvRetro() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a30, roughness: 0.85 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.75, 0.55), wood);
  body.position.y = 0.65;
  const screen = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24), new THREE.MeshBasicMaterial({ color: 0x0b0d12 }));
  screen.rotation.y = Math.PI;
  screen.position.set(-0.15, 0.68, -0.28);
  const dialG = new THREE.CylinderGeometry(0.06, 0.06, 0.03, 14);
  dialG.rotateX(Math.PI / 2);
  const dialM = new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.5 });
  const d1 = new THREE.Mesh(dialG, dialM); d1.position.set(0.3, 0.82, -0.28);
  const d2 = new THREE.Mesh(dialG, dialM); d2.position.set(0.3, 0.62, -0.28);
  const legG = new THREE.CylinderGeometry(0.03, 0.045, 0.28, 8);
  const legM = new THREE.MeshStandardMaterial({ color: 0x54401f, roughness: 0.8 });
  const w1 = new THREE.Mesh(legG, legM); w1.position.set(-0.38, 0.14, -0.18);
  const w2 = new THREE.Mesh(legG, legM); w2.position.set(0.38, 0.14, -0.18);
  const w3 = new THREE.Mesh(legG, legM); w3.position.set(-0.38, 0.14, 0.18);
  const w4 = new THREE.Mesh(legG, legM); w4.position.set(0.38, 0.14, 0.18);
  g.add(body, screen, d1, d2, w1, w2, w3, w4);
  g.userData.screen = screen; g.userData.screenW = 0.52; g.userData.screenH = 0.52;
  return g;
}

function buildConsole() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.65), bodyMat);
  body.position.y = 0.09;
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.65), new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.4 }));
  top.position.y = 0.2;
  const cart = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.4), new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.6 }));
  cart.position.set(-0.15, 0.29, 0.05);
  cart.rotation.x = -0.25;
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.06), new THREE.MeshBasicMaterial({ color: 0xff3030 }));
  led.position.set(0.35, 0.24, -0.2);
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.6 });
  const padG = new THREE.BoxGeometry(0.24, 0.05, 0.13);
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.7 });
  const cableG = new THREE.CylinderGeometry(0.012, 0.012, 0.55, 6);
  const p1 = new THREE.Mesh(padG, padMat);
  p1.position.set(-0.75, 0.025, 0.55);
  p1.rotation.y = 0.4;
  const c1 = new THREE.Mesh(cableG, cableMat);
  c1.position.set(-0.5, 0.03, 0.32);
  c1.rotation.z = Math.PI / 2;
  c1.rotation.y = 0.45;
  const p2 = new THREE.Mesh(padG, padMat);
  p2.position.set(0.75, 0.025, 0.55);
  p2.rotation.y = -0.4;
  const c2 = new THREE.Mesh(cableG, cableMat);
  c2.position.set(0.5, 0.03, 0.32);
  c2.rotation.z = Math.PI / 2;
  c2.rotation.y = -0.45;
  g.add(body, top, cart, led, p1, c1, p2, c2);
  g.userData.console = true;
  return g;
}

function buildConnector() {
  const g = new THREE.Group();
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.7 });
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.65, 0.03, 0),
    new THREE.Vector3(-0.3, 0.03, 0.18),
    new THREE.Vector3(0, 0.4, 0.22),
    new THREE.Vector3(0.3, 0.03, 0.18),
    new THREE.Vector3(0.65, 0.03, 0),
  ]);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.028, 6), cableMat);
  const plugMat = new THREE.MeshStandardMaterial({ color: 0x35393f, roughness: 0.4, metalness: 0.5 });
  const tipMat = new THREE.MeshStandardMaterial({ color: 0xb8b09a, roughness: 0.3, metalness: 0.8 });
  const plugG = new THREE.BoxGeometry(0.12, 0.07, 0.09);
  const tipG = new THREE.CylinderGeometry(0.016, 0.016, 0.08, 8);
  const plug1 = new THREE.Mesh(plugG, plugMat);
  plug1.position.set(-0.72, 0.045, 0);
  const tip1 = new THREE.Mesh(tipG, tipMat);
  tip1.rotation.z = Math.PI / 2;
  tip1.position.set(-0.81, 0.045, 0);
  const plug2 = new THREE.Mesh(plugG, plugMat);
  plug2.position.set(0.72, 0.045, 0);
  const tip2 = new THREE.Mesh(tipG, tipMat);
  tip2.rotation.z = Math.PI / 2;
  tip2.position.set(0.81, 0.045, 0);
  g.add(tube, plug1, tip1, plug2, tip2);
  return g;
}

function buildSofa() {
  const g = new THREE.Group();
  const fabric = new THREE.MeshStandardMaterial({ color: 0x9a4a3a, roughness: 1 });
  const fabricDark = new THREE.MeshStandardMaterial({ color: 0x7a382c, roughness: 1 });
  const legM = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.9 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.35, 0.85), fabric);
  base.position.y = 0.3;
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.6, 0.25), fabricDark);
  back.position.set(0, 0.75, 0.3);
  const armG = new THREE.BoxGeometry(0.26, 0.6, 0.85);
  const arm1 = new THREE.Mesh(armG, fabricDark);
  arm1.position.set(-0.95, 0.55, 0);
  const arm2 = new THREE.Mesh(armG, fabricDark);
  arm2.position.set(0.95, 0.55, 0);
  const cushG = new THREE.BoxGeometry(0.78, 0.16, 0.68);
  const cu1 = new THREE.Mesh(cushG, fabric);
  cu1.position.set(-0.42, 0.55, -0.02);
  const cu2 = new THREE.Mesh(cushG, fabric);
  cu2.position.set(0.42, 0.55, -0.02);
  const legG = new THREE.CylinderGeometry(0.04, 0.03, 0.14, 8);
  for (const [lx, lz] of [[-0.82, -0.32], [0.82, -0.32], [-0.82, 0.32], [0.82, 0.32]]) {
    const leg = new THREE.Mesh(legG, legM);
    leg.position.set(lx, 0.07, lz);
    g.add(leg);
  }
  g.add(base, back, arm1, arm2, cu1, cu2);
  g.userData.seat = true;
  return g;
}

// ---------- Weapons ----------
const WEAPONS = {
  'gun-pistol': { dmg: 25, rate: 0.32, spread: 0.008, pellets: 1 },
  'gun-shotgun': { dmg: 11, rate: 0.95, spread: 0.055, pellets: 6 },
  'gun-rifle': { dmg: 16, rate: 0.13, spread: 0.028, pellets: 1 },
  'shovel': { dmg: 70, rate: 0.55, spread: 0, pellets: 1, melee: true, range: 3.0 },
  'machete': { dmg: 95, rate: 0.4, spread: 0, pellets: 1, melee: true, range: 2.8 },
  'pistol-debil': { dmg: 6, rate: 0.45, spread: 0.02, pellets: 1, chicken: true },
};

function gunMetal() {
  return new THREE.MeshStandardMaterial({ color: 0x24242a, roughness: 0.45, metalness: 0.55 });
}
function gunWood() {
  return new THREE.MeshStandardMaterial({ color: 0x6a4526, roughness: 0.8 });
}

function buildPistol() {
  const g = new THREE.Group();
  const m = gunMetal();
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.24), m);
  slide.position.set(0, 0.03, -0.06);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.07, 8), m);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.03, -0.2);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.13, 0.06), gunWood());
  grip.position.set(0, -0.05, 0.05);
  grip.rotation.x = 0.3;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.08), m);
  guard.position.set(0, -0.025, -0.03);
  g.add(slide, barrel, grip, guard);
  return g;
}

function buildShotgun() {
  const g = new THREE.Group();
  const m = gunMetal();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 8), m);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.03, -0.22);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.45, 8), m);
  tube.rotation.x = Math.PI / 2;
  tube.position.set(0, -0.015, -0.18);
  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.14), gunWood());
  pump.position.set(0, -0.015, -0.2);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.22), gunWood());
  stock.position.set(0, -0.02, 0.14);
  stock.rotation.x = -0.12;
  g.add(barrel, tube, pump, stock);
  return g;
}

function buildRifle() {
  const g = new THREE.Group();
  const m = gunMetal();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.4), m);
  body.position.set(0, 0.02, -0.1);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.32, 8), m);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.03, -0.44);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.14, 0.06), m);
  mag.position.set(0, -0.08, -0.05);
  mag.rotation.x = 0.2;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.08, 0.2), gunWood());
  stock.position.set(0, -0.01, 0.16);
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.035, 0.015), m);
  sight.position.set(0, 0.07, -0.2);
  g.add(body, barrel, mag, stock, sight);
  return g;
}

function buildShovel() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 8), new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 1 }));
  handle.position.y = 0.5;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.05), new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 1 }));
  grip.position.y = 1.0;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.04), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.6 }));
  blade.position.y = -0.12;
  g.add(handle, grip, blade);
  return g;
}

function buildMachete() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.04), new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.9 }));
  handle.position.y = 0.11;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.05), new THREE.MeshStandardMaterial({ color: 0x6a6a70, metalness: 0.6, roughness: 0.4 }));
  guard.position.y = 0.23;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.015), new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.25, metalness: 0.8 }));
  blade.position.y = 0.6;
  g.add(handle, guard, blade);
  return g;
}

function buildDebilGun() {
  const g = new THREE.Group();
  const pink = new THREE.MeshStandardMaterial({ color: 0xe87ab0, roughness: 0.5 });
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.34), pink);
  slide.position.set(0, 0.1, 0.08);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.12), new THREE.MeshStandardMaterial({ color: 0xc85a90, roughness: 0.5 }));
  barrel.position.set(0, 0.1, 0.3);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.09), new THREE.MeshStandardMaterial({ color: 0xfff0f6, roughness: 0.6 }));
  grip.position.set(0, -0.02, -0.08);
  grip.rotation.x = 0.25;
  const comb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.1), new THREE.MeshStandardMaterial({ color: 0xc03028, roughness: 1 }));
  comb.position.set(0, 0.17, 0.02);
  g.add(slide, barrel, grip, comb);
  return g;
}

const CATALOG = [
  { id: 'box', name: 'ЯЩИК', icon: '📦', build: buildBox },
  { id: 'barrel', name: 'БОЧКА', icon: '🛢️', build: buildBarrel },
  { id: 'car', name: 'МАШИНА', icon: '🚗', build: () => buildCar(randKind()), drive: true },
  { id: 'car-fedralil', name: 'FEDRALIL', icon: '🚗', build: () => buildCar('fedralil'), drive: true },
  { id: 'car-lariri', name: 'LARIRI', icon: '🚙', build: () => buildCar('lariri'), drive: true },
  { id: 'car-titro', name: 'ТИТРО ПИКАП', icon: '🛻', build: () => buildCar('titro'), drive: true },
  { id: 'car-granta', name: 'ГРАНТА', icon: '🚗', build: () => buildCar('granta'), drive: true },
  { id: 'car-moto', name: 'МОТОЦИКЛ', icon: '🏍️', build: buildMoto, drive: true },
  { id: 'car-pitbike', name: 'ПИТБАЙК', icon: '🏍️', build: buildPitbike, drive: true },
  { id: 'tree', name: 'ДЕРЕВО', icon: '🌳', build: buildTree },
  { id: 'lamp', name: 'ФОНАРЬ', icon: '🏮', build: buildLamp },
  { id: 'hay', name: 'СТОГ', icon: '🌾', build: buildHay },
  { id: 'well', name: 'КОЛОДЕЦ', icon: '⛲', build: buildWell },
  { id: 'tnt', name: 'МАЛАЯ', icon: '💥', build: buildTnt, tnt: true },
  { id: 'bomb-med', name: 'СРЕДНЯЯ', icon: '🧨', build: buildBombMed, tnt: true },
  { id: 'bomb-big', name: 'БОМБА', icon: '💣', build: buildBombBig, tnt: true },
  { id: 'nuke', name: 'ЯДЕРКА', icon: '☢️', build: buildBombNuke, tnt: true },
  { id: 'tv-crt', name: 'ТВ ЛАМПОВЫЙ', icon: '📺', build: buildTvCrt, tv: true },
  { id: 'tv-flat', name: 'ТВ ПЛОСКИЙ', icon: '📺', build: buildTvFlat, tv: true },
  { id: 'tv-big', name: 'ТВ КИНОТЕАТР', icon: '📺', build: buildTvBig, tv: true },
  { id: 'tv-retro', name: 'ТВ РЕТРО', icon: '📺', build: buildTvRetro, tv: true },
  { id: 'tv-ultra', name: 'ULTRA TV · SMART', icon: '📺', build: buildTvUltra, tv: true, smart: true },
  { id: 'tv-radio', name: 'ТВ РАДИО-ТВ', icon: '📼', build: buildTvRadio, tv: true, radio: true },
  { id: 'cassette-cursed', name: 'ПРОКЛЯТАЯ КАССЕТА', icon: '📼', build: buildCursedCassette },
  { id: 'console', name: 'ПРИСТАВКА', icon: '🎮', build: buildConsole, console: true },
  { id: 'connector', name: 'КОННЕКТОР', icon: '🔌', build: buildConnector },
  { id: 'sofa', name: 'ДИВАН', icon: '🛋️', build: buildSofa, seat: true },
  { id: 'gun-pistol', name: 'ПИСТОЛЕТ', icon: '🔫', build: buildPistol, weapon: true },
  { id: 'gun-shotgun', name: 'ДРОБОВИК', icon: '🔫', build: buildShotgun, weapon: true },
  { id: 'gun-rifle', name: 'АВТОМАТ', icon: '🔫', build: buildRifle, weapon: true },
  { id: 'shovel', name: 'ЛОПАТА', icon: '⛏️', build: buildShovel, weapon: true },
  { id: 'machete', name: 'МАЧЕТЕ', icon: '🗡️', build: buildMachete, weapon: true },
  { id: 'pistol-debil', name: 'ПИСТОЛЕТ «Я ДЕБИЛ»', icon: '🐔', build: buildDebilGun, weapon: true },
];

const BOMBS = {
  tnt: { radius: 8, impulse: 13, shake: 0.6, flash: 80, flashDist: 28, crime: 1 },
  'bomb-med': { radius: 14, impulse: 19, shake: 0.8, flash: 150, flashDist: 40, crime: 1 },
  'bomb-big': { radius: 22, impulse: 26, shake: 1.0, flash: 260, flashDist: 60, crime: 2 },
  nuke: { radius: 45, impulse: 34, shake: 1.3, flash: 520, flashDist: 130, crime: 3, nuke: true },
};

function selectSlot(i) {
  S.sel = i;
  const def = CATALOG[i];
  if (def) selnameEl.textContent = `${def.icon} ${def.name}`;
}

function shadowify(g) {
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

function addSpawned(def, x, y, z, ry, uid) {
  const mesh = def.build();
  mesh.position.set(x, y, z);
  mesh.rotation.y = ry;
  spawnedGroup.add(shadowify(mesh));
  const o = { mesh, vel: new THREE.Vector3(), tnt: !!def.tnt, type: def.drive ? 'car' : 'prop', id: def.id, spec: BOMBS[def.id] || null, tv: !!def.tv, seat: !!def.seat, url: null, uid: uid || uidCounter++ };
  if (uid && uid >= uidCounter) uidCounter = uid + 1;
  objects.push(o);
  return o;
}

function spawnSelected() {
  if (S.driving) return;
  const def = CATALOG[S.sel];
  if (def && def.weapon) return;
  const dir = forwardFlat();
  const x = player.pos.x + dir.x * 3, z = player.pos.z + dir.z * 3;
  const o = addSpawned(def, x, 0, z, player.yaw + Math.PI);
  playPop();
  if (homeRect(x, z)) {
    const items = homeLoad();
    items.push({ id: def.id, x: +x.toFixed(2), y: 0, z: +z.toFixed(2), ry: +o.mesh.rotation.y.toFixed(3) });
    if (items.length > 60) items.shift();
    homeSave(items);
    showMsg('🏠 Мебель сохранена в твоём доме');
  }
  mpBroadcast({ t: 'spawn', id: def.id, x, y: 0, z, ry: o.mesh.rotation.y, uid: o.uid });
}

function removeObject(obj) {
  if (obj && obj.mesh && obj.id && homeRect(obj.mesh.position.x, obj.mesh.position.z)) {
    const hitems = homeLoad();
    const hi = hitems.findIndex(it => it.id === obj.id && Math.abs(it.x - obj.mesh.position.x) < 0.5 && Math.abs(it.z - obj.mesh.position.z) < 0.5);
    if (hi !== -1) { hitems.splice(hi, 1); homeSave(hitems); }
  }
  if (S.tvObj === obj) stopTvScreen();
  if (S.sitting === obj) {
    S.sitting = null;
    player.pos.y = EYE_HEIGHT;
    player.onGround = true;
  }
  const i = objects.indexOf(obj);
  if (i === -1) return;
  objects.splice(i, 1);
  if (!mpQuiet) mpBroadcast({ t: 'rm', uid: obj.uid });
  if (obj.mesh.parent) obj.mesh.parent.remove(obj.mesh);
  obj.mesh.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mt of mats) {
        if (mt.map) mt.map.dispose();
        mt.dispose();
      }
    }
  });
}

const raycaster = new THREE.Raycaster();
const NDC_CENTER = new THREE.Vector2(0, 0);

function findAimed() {
  raycaster.far = Infinity;
  raycaster.setFromCamera(NDC_CENTER, camera);
  const hits = raycaster.intersectObjects(spawnedGroup.children, true);
  if (!hits.length) return null;
  let n = hits[0].object;
  while (n && n.parent !== spawnedGroup) n = n.parent;
  return objects.find(o => o.mesh === n) || null;
}

function deleteAimed() {
  if (!objects.length) return;
  const obj = findAimed();
  if (!obj || obj === S.driving) return;
  if (obj.tnt) explode(obj);
  else { removeObject(obj); playPoof(); }
}

function deleteNearest() {
  if (!objects.length) return;
  const dir = forwardFlat();
  const tx = player.pos.x + dir.x * 2.2, tz = player.pos.z + dir.z * 2.2;
  let best = null, bestD = 2.8;
  for (const o of objects) {
    const d = Math.hypot(o.mesh.position.x - tx, o.mesh.position.z - tz);
    if (d < bestD) { bestD = d; best = o; }
  }
  if (!best || best === S.driving) return;
  if (best.tnt) explode(best);
  else { removeObject(best); playPoof(); }
}

function nukeDevastation(p, radius) {
  const flash = new THREE.PointLight(0xffa040, 520, 130, 1.5);
  flash.position.copy(p).setY(1.5);
  worldGroup.add(flash);
  setTimeout(() => { if (worldGroup) worldGroup.remove(flash); }, 400);
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(1, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.85 })
  );
  ball.position.copy(p).setY(2);
  worldGroup.add(ball);
  const t0 = performance.now();
  const grow = () => {
    const t = (performance.now() - t0) / 1000;
    if (!ball.parent) return;
    if (t > 2.2) { worldGroup.remove(ball); return; }
    ball.scale.setScalar(1 + t * 14);
    ball.material.opacity = 0.85 * (1 - t / 2.2);
    ball.position.y = 2 + t * 9;
    requestAnimationFrame(grow);
  };
  grow();
  const pd = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
  if (pd < radius && !S.driving) {
    player.vy = 14;
    player.onGround = false;
    damagePlayer(Math.round(30 + 200 * (1 - pd / radius)), 'nuke');
  }
  if (S.driving) exitCar();
  for (const n of [...npcs]) {
    if (n.type === 'god') continue;
    removeNPC(n);
  }
  crimes = 0;
  crimeTimer = 0;
  copSpawnT = 0;
  if (SET.staticFx) S.staticT = 12;
  for (const o of [...objects]) removeObject(o);
  const zeroM = new THREE.Matrix4();
  const _im = new THREE.Matrix4();
  const _ip = new THREE.Vector3();
  const _iq = new THREE.Quaternion();
  const _is = new THREE.Vector3();
  for (const child of [...worldGroup.children]) {
    if (child === spawnedGroup) continue;
    if (child.isInstancedMesh) {
      let changed = false;
      for (let k = 0; k < child.count; k++) {
        child.getMatrixAt(k, _im);
        _ip.setFromMatrixPosition(_im);
        if (Math.hypot(_ip.x - p.x, _ip.z - p.z) < radius) {
          _im.compose(_ip, _iq.identity(), _is.set(0.0001, 0.0001, 0.0001));
          child.setMatrixAt(k, _im);
          changed = true;
        }
      }
      if (changed) child.instanceMatrix.needsUpdate = true;
      continue;
    }
    const gp = child.geometry && child.geometry.parameters
      ? Math.max(child.geometry.parameters.width || 0, child.geometry.parameters.height || 0, child.geometry.parameters.depth || 0)
      : 0;
    if (gp > 90) continue;
    _ip.setFromMatrixPosition(child.matrixWorld);
    if (Math.hypot(_ip.x - p.x, _ip.z - p.z) < radius) worldGroup.remove(child);
  }
  const ri = Math.ceil(radius / TILE);
  const ci = Math.floor(p.x / TILE), cj = Math.floor(p.z / TILE);
  for (let i = ci - ri; i <= ci + ri; i++) {
    for (let j = cj - ri; j <= cj + ri; j++) {
      if (i < 0 || j < 0 || i >= GW || j >= GH) continue;
      if (Math.hypot((i + 0.5) * TILE - p.x, (j + 0.5) * TILE - p.z) < radius) grid[idx(i, j)] = 0;
    }
  }
  const scorch = new THREE.Mesh(
    new THREE.CircleGeometry(Math.min(radius * 0.55, 60), 32),
    new THREE.MeshBasicMaterial({ color: 0x14100c, transparent: true, opacity: 0.85 })
  );
  scorch.rotation.x = -Math.PI / 2;
  scorch.position.set(p.x, 0.03, p.z);
  worldGroup.add(scorch);
}

function explode(obj) {
  const p = obj.mesh.position.clone();
  const spec = obj.spec || BOMBS.tnt;
  removeObject(obj);
  mpBroadcast({ t: 'boom', id: obj.id, x: +p.x.toFixed(2), z: +p.z.toFixed(2) });
  playBoom();
  if (spec.nuke) { playThunder(); flashScreen(); }
  S.shakeT = spec.shake;
  const pdist = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
  if (pdist < spec.radius) damagePlayer(Math.round(10 + 45 * (1 - pdist / spec.radius)), 'boom');
  for (let k = 0; k < spec.crime; k++) commitCrime();
  panicPos.copy(p);
  panicT = 3;
  if (spec.nuke) {
    nukeDevastation(p, Math.hypot(GW * TILE, GH * TILE));
    return;
  }
  for (const n of [...npcs]) {
    if (n.type === 'god' || n.downT > 0) continue;
    if (Math.hypot(n.mesh.position.x - p.x, n.mesh.position.z - p.z) < spec.radius * 0.8) knockNPC(n, 4);
  }
  const flash = new THREE.PointLight(0xffa040, spec.flash, spec.flashDist, 1.5);
  flash.position.copy(p).setY(1.5);
  worldGroup.add(flash);
  setTimeout(() => { if (worldGroup) worldGroup.remove(flash); }, spec.nuke ? 400 : 160);
  for (const o of [...objects]) {
    const d = o.mesh.position.distanceTo(p);
    if (d < spec.radius) {
      const dir = o.mesh.position.clone().sub(p).setY(0);
      if (dir.lengthSq() < 0.01) dir.set(rand(-1, 1), 0, rand(-1, 1));
      dir.normalize();
      const power = 1 - d / spec.radius;
      o.vel.addScaledVector(dir, spec.impulse * power);
      o.vel.y += spec.impulse * 0.55 * power;
      if (o.type === 'car') {
        o.av = rand(-3, 3);
        ensureSoft(o);
        if (o.soft) for (const c of o.soft.corners) {
          c.vel.add(_sv.set(rand(-1, 1), rand(0.2, 1), rand(-1, 1)).multiplyScalar(9 * power));
        }
      }
    }
  }
}

function updatePhysics(dt) {
  for (const o of objects) {
    if (S.driving === o) continue;
    if (o.type === 'car' && o.mesh.position.distanceTo(player.pos) < 75) updateSoftBody(o, dt);
    if (o.av && o.mesh.position.y > 0.05) o.mesh.rotation.y += o.av * dt;
    if (o.vel.lengthSq() < 0.0001) continue;
    o.vel.y -= 18 * dt;
    o.mesh.position.addScaledVector(o.vel, dt);
    if (o.mesh.position.y < 0) {
      o.mesh.position.y = 0;
      o.vel.y *= -0.35;
      o.vel.x *= 0.7;
      o.vel.z *= 0.7;
      if (o.vel.lengthSq() < 0.05) { o.vel.set(0, 0, 0); o.av = 0; }
    }
  }
}

// ---------- Driving ----------
function nearestCar(maxD) {
  let best = null, bestD = maxD || 3.6;
  for (const o of objects) {
    if (o.type !== 'car') continue;
    const d = Math.hypot(o.mesh.position.x - player.pos.x, o.mesh.position.z - player.pos.z);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

function carCollides(x, z, h) {
  const fx = Math.sin(h), fz = Math.cos(h);
  const rx = Math.cos(h), rz = -Math.sin(h);
  for (const a of [-2.0, 0, 2.0]) for (const b of [-0.85, 0.85]) {
    if (collides(x + fx * a + rx * b, z + fz * a + rz * b)) return true;
  }
  return false;
}

function enterCar(obj) {
  S.driving = obj;
  carState.heading = obj.mesh.rotation.y;
  carState.prevFwd = 0;
  startEngine();
  showMsg('🚗 WASD / джойстик — езда · E — выйти');
  playClick();
}

function exitCar() {
  const obj = S.driving;
  if (!obj) return;
  const h = carState.heading;
  const fx = Math.sin(h), fz = Math.cos(h);
  const rx = Math.cos(h), rz = -Math.sin(h);
  const cands = [
    [obj.mesh.position.x + rx * 2.3, obj.mesh.position.z + rz * 2.3],
    [obj.mesh.position.x - rx * 2.3, obj.mesh.position.z - rz * 2.3],
    [obj.mesh.position.x - fx * 3.6, obj.mesh.position.z - fz * 3.6],
  ];
  for (const [x, z] of cands) {
    if (!collides(x, z)) { player.pos.set(x, EYE_HEIGHT, z); break; }
    player.pos.set(obj.mesh.position.x, EYE_HEIGHT, obj.mesh.position.z);
  }
  S.driving = null;
  stopEngine();
  player.vy = 0;
  player.onGround = true;
  playClick();
}

function updateCar(dt) {
  const obj = S.driving;
  if (!obj) return;
  const grounded = obj.mesh.position.y <= 0.02 && obj.vel.y <= 0.01;
  const joy = touchInput.moveId !== null;
  const carThr = (carBtn.up ? 1 : 0) - (carBtn.down ? 1 : 0);
  const carStr = (carBtn.left ? 1 : 0) - (carBtn.right ? 1 : 0);
  const kThr = ((keys['KeyW'] || padState.gas) ? 1 : 0) - ((keys['KeyS'] || padState.brake) ? 1 : 0);
  const kStr = (keys['KeyA'] ? 1 : 0) - (keys['KeyD'] ? 1 : 0) - (padState.active ? padState.moveX : 0);
  const throttle = grounded ? (carThr !== 0 ? carThr : (joy ? -touchInput.moveZ : kThr)) : 0;
  const steer = grounded ? (carStr !== 0 ? carStr : (joy ? touchInput.moveX : kStr)) : 0;

  const fx = Math.sin(carState.heading), fz = Math.cos(carState.heading);
  const rx = Math.cos(carState.heading), rz = -Math.sin(carState.heading);
  let fwdSpeed = obj.vel.x * fx + obj.vel.z * fz;
  let latSpeed = obj.vel.x * rx + obj.vel.z * rz;

  if (grounded) {
    const pit = obj.id === 'car-pitbike';
    const acc = Math.abs(fwdSpeed) < (pit ? 20 : 28) ? (pit ? 40 : 34) : (pit ? 27 : 22); // v3.0.2-FASTCAR: машины быстрее
    fwdSpeed += throttle * acc * dt;
    fwdSpeed *= (1 - (throttle !== 0 ? 0.4 : 2.2) * dt);
    latSpeed *= (1 - 6 * dt);
    carState.heading += steer * dt * 2.1 * clamp(Math.abs(fwdSpeed) / 6, 0, 1) * (fwdSpeed < 0 ? -1 : 1);
  }
  fwdSpeed = clamp(fwdSpeed, -15, obj.id === 'car-pitbike' ? 80 : 72); // v3.0.2-FASTCAR: макс. скорость 72/80
  obj.vel.x = fx * fwdSpeed + rx * latSpeed;
  obj.vel.z = fz * fwdSpeed + rz * latSpeed;

  obj.vel.y -= 18 * dt;
  obj.mesh.position.addScaledVector(obj.vel, dt);
  if (obj.mesh.position.y < 0) {
    obj.mesh.position.y = 0;
    if (obj.vel.y < -6) { S.shakeT = 0.3; playBoom(); }
    obj.vel.y = Math.abs(obj.vel.y) > 1.5 ? obj.vel.y * -0.3 : 0;
    obj.vel.x *= 0.82;
    obj.vel.z *= 0.82;
  }

  if (carCollides(obj.mesh.position.x, obj.mesh.position.z, carState.heading)) {
    obj.mesh.position.addScaledVector(obj.vel, -dt);
    if (Math.abs(fwdSpeed) > 7) { S.shakeT = 0.3; playBoom(); }
    const bounce = -fwdSpeed * 0.3;
    obj.vel.x = fx * bounce + rx * latSpeed * 0.4;
    obj.vel.z = fz * bounce + rz * latSpeed * 0.4;
    ensureSoft(obj);
    if (obj.soft) {
      const imp = Math.min(Math.abs(fwdSpeed), 15);
      for (const c of obj.soft.corners) {
        if (c.rest.z > 0) {
          c.vel.z -= imp * rand(0.9, 1.4);
          c.vel.x += rand(-1, 1) * imp * 0.25;
          c.vel.y += rand(-1, 1) * imp * 0.15;
        }
      }
    }
  }

  const body = obj.mesh.userData.bodyGroup;
  if (body) {
    const accel = (fwdSpeed - carState.prevFwd) / Math.max(dt, 0.001);
    carState.prevFwd = fwdSpeed;
    const targetPitch = clamp(-accel * 0.006, -0.09, 0.09);
    const targetRoll = clamp(-steer * fwdSpeed * 0.012, -0.12, 0.12);
    const k = Math.min(1, 8 * dt);
    body.rotation.x += (targetPitch - body.rotation.x) * k;
    body.rotation.z += (targetRoll - body.rotation.z) * k;
  }

  obj.mesh.rotation.y = carState.heading;
  carState.fwd = fwdSpeed;
  updateSoftBody(obj, dt);
  player.pos.set(obj.mesh.position.x, EYE_HEIGHT, obj.mesh.position.z);

  if (Math.abs(fwdSpeed) > 3) {
    for (const n of [...npcs]) {
      if (n.type === 'god' || n.downT > 0) continue;
      const d = Math.hypot(n.mesh.position.x - obj.mesh.position.x, n.mesh.position.z - obj.mesh.position.z);
      if (d < 1.8) {
        knockNPC(n, n.type === 'cop' ? 3 : 4);
        commitCrime();
        playEek();
        S.shakeT = Math.max(S.shakeT, 0.2);
      }
    }
  }
  if (engineOsc && engineGain) {
    const sp = Math.abs(fwdSpeed);
    engineOsc.frequency.value = 55 + sp * 9;
    engineGain.gain.value = Math.min(0.09, 0.025 + sp * 0.004);
  }
}

function startEngine() {
  if (!AC || engineOsc) return;
  engineOsc = AC.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 60;
  const f = AC.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 340;
  engineGain = AC.createGain();
  engineGain.gain.value = 0.0001;
  engineOsc.connect(f);
  f.connect(engineGain);
  engineGain.connect(master);
  engineOsc.start();
}

function stopEngine() {
  if (!engineOsc) return;
  const o = engineOsc;
  engineGain.gain.setTargetAtTime(0, AC.currentTime, 0.06);
  setTimeout(() => { try { o.stop(); } catch (e) {} }, 350);
  engineOsc = null;
  engineGain = null;
}

// ---------- Save / Load (XML) ----------
const SAVE_KEY = 'sandbox-save-v1';

function worldToXML() {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<sandbox map="' + S.map + '"';
  xml += ' night="' + (S.night ? 1 : 0) + '"';
  xml += ' px="' + player.pos.x.toFixed(2) + '" pz="' + player.pos.z.toFixed(2) + '" yaw="' + player.yaw.toFixed(3) + '">\n';
  for (const o of objects) {
    if (!o.id) continue;
    xml += '  <object type="' + o.id + '"';
    xml += ' x="' + o.mesh.position.x.toFixed(2) + '"';
    xml += ' y="' + o.mesh.position.y.toFixed(2) + '"';
    xml += ' z="' + o.mesh.position.z.toFixed(2) + '"';
    xml += ' ry="' + o.mesh.rotation.y.toFixed(3) + '"';
    if (o.url) xml += ' url="' + o.url.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"';
    xml += '/>\n';
  }
  xml += '</sandbox>';
  return xml;
}

function loadFromXML(text) {
  let doc;
  try { doc = new DOMParser().parseFromString(text, 'text/xml'); }
  catch (e) { return false; }
  if (doc.querySelector('parsererror')) return false;
  const root = doc.querySelector('sandbox');
  if (!root || !MAPS[root.getAttribute('map')]) return false;

  S.map = root.getAttribute('map');
  buildWorld(S.map);
  S.night = root.getAttribute('night') === '1';
  applyAtmosphere();

  const px = parseFloat(root.getAttribute('px'));
  const pz = parseFloat(root.getAttribute('pz'));
  const yaw = parseFloat(root.getAttribute('yaw'));
  if (!Number.isNaN(px) && !Number.isNaN(pz) && !collides(px, pz)) {
    player.pos.set(px, EYE_HEIGHT, pz);
  }
  if (!Number.isNaN(yaw)) player.yaw = yaw;

  for (const el of doc.querySelectorAll('object')) {
    const def = CATALOG.find(d => d.id === el.getAttribute('type'));
    if (!def) continue;
    const x = parseFloat(el.getAttribute('x'));
    const y = parseFloat(el.getAttribute('y')) || 0;
    const z = parseFloat(el.getAttribute('z'));
    if ([x, z].some(Number.isNaN)) continue;
    const mesh = def.build();
    mesh.position.set(x, y, z);
    mesh.rotation.y = parseFloat(el.getAttribute('ry')) || 0;
    spawnedGroup.add(shadowify(mesh));
    const rawUrl = el.getAttribute('url');
    objects.push({ mesh, vel: new THREE.Vector3(), tnt: !!def.tnt, type: def.drive ? 'car' : 'prop', id: def.id, spec: BOMBS[def.id] || null, tv: !!def.tv, seat: !!def.seat, url: rawUrl && parseVideo(rawUrl) ? rawUrl : null, uid: uidCounter++ });
  }

  document.querySelectorAll('.map-card').forEach(c => c.classList.toggle('selected', c.dataset.map === S.map));
  if (S.started) mapnameEl.textContent = MAPS[S.map].name.toUpperCase();
  return true;
}

function saveLocal(silent) {
  try {
    localStorage.setItem(SAVE_KEY, worldToXML());
    if (!silent) { showMsg('💾 Карта сохранена'); playClick(); }
  } catch (e) {
    if (!silent) showMsg('⚠️ Ошибка сохранения');
  }
}

function loadLocal() {
  const xml = localStorage.getItem(SAVE_KEY);
  if (!xml) { showMsg('Нет сохранений'); return; }
  if (loadFromXML(xml)) { showMsg('📂 Карта загружена'); playClick(); }
  else showMsg('⚠️ Сохранение повреждено');
}

function exportXML() {
  const blob = new Blob([worldToXML()], { type: 'text/xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'sandbox-map.xml';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showMsg('⬇️ sandbox-map.xml скачан');
  playClick();
}

function importXML() {
  document.getElementById('xml-file').click();
}

window.addEventListener('pagehide', () => { try { saveLocal(true); } catch (e) {} });
setInterval(() => { if (S.started) saveLocal(true); }, 20000);

// ---------- SoftBody (car shell) ----------
const SOFT_K = 90, SOFT_D = 4.5;
const _sd = new THREE.Vector3(), _sr = new THREE.Vector3(), _sv = new THREE.Vector3();

function ensureSoft(o) {
  if (o.soft || o.type !== 'car') return;
  const bg = o.mesh.userData.bodyGroup;
  if (!bg) return;
  const corners = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const rest = new THREE.Vector3(sx, 0.8 + sy * 0.75, sz * 2.15);
    corners.push({ rest, pos: rest.clone(), vel: new THREE.Vector3() });
  }
  o.soft = { corners, active: false };
  o.deformMeshes = [];
  bg.traverse(m => {
    if (m.isMesh) {
      m.userData.base = m.geometry.attributes.position.array.slice();
      o.deformMeshes.push(m);
    }
  });
}

function updateSoftBody(o, dt) {
  ensureSoft(o);
  if (!o.soft) return;
  const s = o.soft;
  const sub = Math.min(dt, 0.05) / 3;
  for (let it = 0; it < 3; it++) {
    for (const c of s.corners) {
      c.vel.y -= 5 * sub;
      c.vel.multiplyScalar(1 - 0.4 * sub);
    }
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
      const a = s.corners[i], b = s.corners[j];
      _sd.subVectors(b.pos, a.pos);
      const dist = _sd.length() || 0.0001;
      const rest = a.rest.distanceTo(b.rest);
      const f = (dist - rest) * SOFT_K * sub / dist;
      a.vel.addScaledVector(_sd, f * 0.5);
      b.vel.addScaledVector(_sd, -f * 0.5);
      const rel = _sr.subVectors(b.vel, a.vel).dot(_sd) / (dist * dist);
      const dmp = rel * SOFT_D * sub;
      a.vel.addScaledVector(_sd, dmp * 0.5);
      b.vel.addScaledVector(_sd, -dmp * 0.5);
    }
    const floor = -o.mesh.position.y + 0.03;
    for (const c of s.corners) {
      c.pos.addScaledVector(c.vel, sub);
      if (c.pos.y < floor) {
        c.pos.y = floor;
        if (c.vel.y < 0) c.vel.y *= -0.35;
        c.vel.x *= 0.92;
        c.vel.z *= 0.92;
      }
    }
  }
  let maxVel = 0, maxOff = 0;
  for (const c of s.corners) {
    maxVel = Math.max(maxVel, c.vel.length());
    maxOff = Math.max(maxOff, c.pos.distanceTo(c.rest));
  }
  if (maxVel < 0.06 && maxOff < 0.02) {
    for (const c of s.corners) { c.pos.copy(c.rest); c.vel.set(0, 0, 0); }
    if (s.active) { softDeform(o); s.active = false; }
  } else {
    s.active = true;
    softDeform(o);
  }
}

const _sm = new THREE.Matrix4(), _smi = new THREE.Matrix4(), _svp = new THREE.Vector3();

function softDeform(o) {
  const bg = o.mesh.userData.bodyGroup;
  if (!bg) return;
  bg.updateMatrix();
  const HX = 1.0, HY = 0.75, CY = 0.8, HZ = 2.15;
  const d = new Float32Array(24);
  for (let i = 0; i < 8; i++) {
    const c = o.soft.corners[i];
    d[i * 3] = c.pos.x - c.rest.x;
    d[i * 3 + 1] = c.pos.y - c.rest.y;
    d[i * 3 + 2] = c.pos.z - c.rest.z;
  }
  for (const mesh of o.deformMeshes) {
    _sm.multiplyMatrices(bg.matrix, mesh.matrix);
    _smi.copy(_sm).invert();
    const pos = mesh.geometry.attributes.position;
    const base = mesh.userData.base;
    for (let i = 0; i < pos.count; i++) {
      _svp.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]).applyMatrix4(_sm);
      const tx = clamp(_svp.x / HX * 0.5 + 0.5, 0, 1);
      const ty = clamp((_svp.y - CY) / HY * 0.5 + 0.5, 0, 1);
      const tz = clamp(_svp.z / HZ * 0.5 + 0.5, 0, 1);
      const wx = [1 - tx, tx], wy = [1 - ty, ty], wz = [1 - tz, tz];
      let dx = 0, dy = 0, dz = 0;
      for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c2 = 0; c2 < 2; c2++) {
        const ci = a * 4 + b * 2 + c2;
        const w = wx[a] * wy[b] * wz[c2];
        dx += d[ci * 3] * w;
        dy += d[ci * 3 + 1] * w;
        dz += d[ci * 3 + 2] * w;
      }
      _svp.x += dx; _svp.y += dy; _svp.z += dz;
      _svp.applyMatrix4(_smi);
      pos.setXYZ(i, _svp.x, _svp.y, _svp.z);
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
}

// ---------- NPC models ----------
function buildHumanoid(opts) {
  const g = new THREE.Group();
  const shirtMat = new THREE.MeshStandardMaterial({ color: opts.shirt, roughness: 0.9 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: opts.pants, roughness: 0.9 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd8a878, roughness: 0.8 });
  const legGeo = new THREE.BoxGeometry(0.16, 0.5, 0.16);
  legGeo.translate(0, -0.25, 0);
  const legL = new THREE.Mesh(legGeo, pantsMat);
  legL.position.set(-0.11, 0.5, 0);
  const legR = new THREE.Mesh(legGeo, pantsMat);
  legR.position.set(0.11, 0.5, 0);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.24), shirtMat);
  torso.position.y = 0.78;
  const armGeo = new THREE.BoxGeometry(0.12, 0.46, 0.12);
  armGeo.translate(0, -0.2, 0);
  const armL = new THREE.Mesh(armGeo, shirtMat);
  armL.position.set(-0.28, 1.0, 0);
  const armR = new THREE.Mesh(armGeo, shirtMat);
  armR.position.set(0.28, 1.0, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.24), skinMat);
  head.position.y = 1.2;
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.1), skinMat);
  neck.position.y = 1.04;
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hair === undefined ? 0x2a1e14 : opts.hair, roughness: 0.95 });
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.26), hairMat);
  hair.position.set(0, 1.37, -0.01);
  const handGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const handL = new THREE.Mesh(handGeo, skinMat);
  handL.position.set(0, -0.42, 0);
  const handR = new THREE.Mesh(handGeo, skinMat);
  handR.position.set(0, -0.42, 0);
  armL.add(handL);
  armR.add(handR);
  const shoeGeo = new THREE.BoxGeometry(0.16, 0.08, 0.24);
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1e, roughness: 0.9 });
  const shoeL = new THREE.Mesh(shoeGeo, shoeMat);
  shoeL.position.set(0, -0.5, 0.04);
  const shoeR = new THREE.Mesh(shoeGeo, shoeMat);
  shoeR.position.set(0, -0.5, 0.04);
  legL.add(shoeL);
  legR.add(shoeR);
  if (!opts.noShoulders) {
    const shGeo = new THREE.BoxGeometry(0.08, 0.1, 0.2);
    const shL = new THREE.Mesh(shGeo, shirtMat);
    shL.position.set(-0.25, 1.0, 0);
    const shR = new THREE.Mesh(shGeo, shirtMat);
    shR.position.set(0.25, 1.0, 0);
    g.add(shL, shR);
  }
  g.add(legL, legR, torso, armL, armR, head, neck);
  if (!opts.cap || opts.hair !== undefined) g.add(hair);
  if (opts.cap) {
    const capMat = new THREE.MeshStandardMaterial({ color: opts.cap, roughness: 0.9 });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.32), capMat);
    cap.position.set(0, 1.37, 0.02);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.14), capMat);
    visor.position.set(0, 1.33, 0.2);
    g.add(cap, visor);
  }
  g.userData.limbs = { legL, legR, armL, armR };
  return g;
}

function buildGod() {
  const g = new THREE.Group();
  const robeMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e0, emissive: 0xffe9a0, emissiveIntensity: 0.45, roughness: 0.6 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xffc830, emissiveIntensity: 0.8, roughness: 0.3, metalness: 0.6 });
  const robe = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.5, 10), robeMat);
  robe.position.y = 0.75;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.26), robeMat);
  torso.position.y = 1.7;
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.28, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xffe0b0, emissive: 0xffd890, emissiveIntensity: 0.5 })
  );
  head.position.y = 2.1;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 8, 20), goldMat);
  halo.position.y = 2.42;
  halo.rotation.x = Math.PI / 2;
  const wingGeo = new THREE.BoxGeometry(0.06, 0.9, 0.3);
  const wingL = new THREE.Mesh(wingGeo, robeMat);
  wingL.position.set(-0.3, 1.75, -0.12);
  const wingR = new THREE.Mesh(wingGeo, robeMat);
  wingR.position.set(0.3, 1.75, -0.12);
  const light = new THREE.PointLight(0xffe0a0, 14, 16, 1.6);
  light.position.y = 1.8;
  g.add(robe, torso, head, halo, wingL, wingR, light);
  g.userData.limbs = { halo, wingL, wingR };
  return g;
}

function removeNPC(n) {
  const i = npcs.indexOf(n);
  if (i === -1) return;
  npcs.splice(i, 1);
  scene.remove(n.mesh);
  n.mesh.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
}

function randomSpawnPoint(minDist) {
  for (let tries = 0; tries < 40; tries++) {
    const t = floors[randInt(floors.length)];
    const c = tileCenter(t[0], t[1]);
    if (Math.hypot(c.x - player.pos.x, c.z - player.pos.z) > minDist) return c;
  }
  return null;
}

function spawnCiv() {
  const c = randomSpawnPoint(7);
  if (!c) return;
  spawnCivAt(c.x, c.z);
}

function spawnCop() {
  const c = randomSpawnPoint(9);
  if (!c) return;
  const mesh = buildHumanoid({ shirt: 0x1c2c5a, pants: 0x14203c, cap: 0x101830 });
  mesh.position.set(c.x, 0, c.z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'cop', dir: 0, t: 0, animT: 0, downT: 0 });
  showMsg('🚨 Полиция выехала на вызов!');
}

function spawnGod() {
  const c = randomSpawnPoint(10);
  if (!c) return;
  const mesh = buildGod();
  mesh.position.set(c.x, 0.35, c.z);
  scene.add(shadowify(mesh));
  npcs.push({ mesh, type: 'god' });
  playThunder();
  showMsg('⚡ БОЖЬЯ КАРА СПУСТИЛАСЬ С НЕБЕС');
}

// ---------- NPC AI ----------
function npcWalk(n, dt, speed) {
  const step = speed * dt;
  const nx = n.mesh.position.x + Math.sin(n.dir) * step;
  const nz = n.mesh.position.z + Math.cos(n.dir) * step;
  if (!collides(nx, nz)) {
    n.mesh.position.x = nx;
    n.mesh.position.z = nz;
  } else {
    n.dir += rand(1.2, 2.2) * (Math.random() < 0.5 ? 1 : -1);
  }
  n.animT += dt * (4 + speed * 1.6);
  const sw = Math.sin(n.animT) * 0.65;
  const l = n.mesh.userData.limbs;
  l.legL.rotation.x = sw;
  l.legR.rotation.x = -sw;
  l.armL.rotation.x = -sw * 0.8;
  l.armR.rotation.x = sw * 0.8;
  n.mesh.rotation.y = n.dir;
}

function knockNPC(n, dur) {
  n.downT = dur;
  n.mesh.rotation.x = -Math.PI / 2;
  n.mesh.position.y = 0.3;
}

function reviveNPC(n) {
  n.downT = 0;
  n.mesh.rotation.x = 0;
  n.mesh.position.y = 0;
}

function fleeFrom(n, x, z) {
  n.state = 'flee';
  n.t = 4;
  n.dir = Math.atan2(n.mesh.position.x - x, n.mesh.position.z - z);
  playEek();
}

function updateCiv(n, dt) {
  if (n.downT > 0) {
    n.downT -= dt;
    if (n.downT <= 0) reviveNPC(n);
    return;
  }
  if (OWNED.maniac && n.state !== 'flee' && Math.hypot(n.mesh.position.x - player.pos.x, n.mesh.position.z - player.pos.z) < 11) {
    n.state = 'flee';
    n.dir = Math.atan2(n.mesh.position.x - player.pos.x, n.mesh.position.z - player.pos.z);
    n.t = rand(2, 4);
    playEek();
  }
  n.t -= dt;
  if (n.state === 'flee') {
    npcWalk(n, dt, 5.0);
    if (n.t <= 0) {
      if (OWNED.maniac && Math.hypot(n.mesh.position.x - player.pos.x, n.mesh.position.z - player.pos.z) < 9) { n.t = rand(1, 2); }
      else { n.state = 'wander'; n.t = rand(2, 5); }
    }
    return;
  }
  if (panicT > 0 && Math.hypot(n.mesh.position.x - panicPos.x, n.mesh.position.z - panicPos.z) < 14) {
    fleeFrom(n, panicPos.x, panicPos.z);
    return;
  }
  if (S.driving && Math.abs(carState.fwd) > 4) {
    const d = Math.hypot(n.mesh.position.x - S.driving.mesh.position.x, n.mesh.position.z - S.driving.mesh.position.z);
    if (d < 5) { fleeFrom(n, S.driving.mesh.position.x, S.driving.mesh.position.z); return; }
  }
  if (n.t <= 0) { n.dir = rand(0, Math.PI * 2); n.t = rand(2, 5); }
  npcWalk(n, dt, 1.5);
}

function arrest() {
  arrestCd = 6;
  if (S.driving) exitCar();
  player.pos.copy(tileCenter(activeSpawn[0], activeSpawn[1]));
  player.pos.y = EYE_HEIGHT;
  player.vy = 0;
  player.onGround = true;
  showMsg('\U0001f6a8 \u0422\u0415\u0411\u042f \u0417\u0410\u0414\u0415\u0420\u0416\u0410\u041b\u0418!');
  tsmAlert('info', '\u041f\u041e\u041b\u0418\u0426\u0418\u042f \u041a\u0423\u041f\u0418\u041d\u041e', '\U0001f6a8 \u0417\u0410\u0414\u0415\u0420\u0416\u0410\u041d\u0418\u0415', '\u0412\u044b \u0434\u043e\u0441\u0442\u0430\u0432\u043b\u0435\u043d\u044b \u0432 \u043e\u0442\u0434\u0435\u043b. \u0428\u0442\u0440\u0430\u0444 \u0432\u044b\u043f\u0438\u0441\u0430\u043d.', false);
  playWhistle();
  crimes = 0;
  for (const n of [...npcs]) if (n.type === 'cop') removeNPC(n);
}

function updateCop(n, dt) {
  if (n.downT > 0) {
    n.downT -= dt;
    if (n.downT <= 0) reviveNPC(n);
    return;
  }
  if ((OWNED.police || crimes <= 0) && !S.dead) {
    n.t -= dt;
    if (n.t <= 0) {
      if (n.guard) {
        // охрана патрулирует возле своего поста
        const hd = Math.hypot(n.mesh.position.x - n.homeX, n.mesh.position.z - n.homeZ);
        if (hd > 8) n.dir = Math.atan2(n.homeX - n.mesh.position.x, n.homeZ - n.mesh.position.z);
        else n.dir = rand(0, Math.PI * 2);
        n.t = rand(2, 4);
      } else { n.dir = rand(0, Math.PI * 2); n.t = rand(2, 5); }
    }
    npcWalk(n, dt, 1.4);
    return;
  }
  const dx = player.pos.x - n.mesh.position.x;
  const dz = player.pos.z - n.mesh.position.z;
  const d = Math.hypot(dx, dz);
  n.dir = lerpAngle(n.dir, Math.atan2(dx, dz), Math.min(1, 6 * dt));
  const step = 5.6 * dt;
  for (const off of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4]) {
    const a = n.dir + off;
    const nx = n.mesh.position.x + Math.sin(a) * step;
    const nz = n.mesh.position.z + Math.cos(a) * step;
    if (!collides(nx, nz)) {
      n.mesh.position.x = nx;
      n.mesh.position.z = nz;
      n.mesh.rotation.y = a;
      break;
    }
  }
  n.animT += dt * 10;
  const sw = Math.sin(n.animT) * 0.7;
  const l = n.mesh.userData.limbs;
  l.legL.rotation.x = sw;
  l.legR.rotation.x = -sw;
  l.armL.rotation.x = -sw * 0.9;
  l.armR.rotation.x = sw * 0.9;
  n.shootT = (n.shootT || 0) - dt;
  if (d < 16 && d > 2.5 && n.shootT <= 0 && !S.dead) {
    n.shootT = 0.9;
    const from = n.mesh.position.clone();
    from.y = 1.25;
    const to = player.pos.clone();
    addTracer(from, to, 0xff6050);
    playShot('pistol');
    damagePlayer(6, 'cop');
  }
  if (d < 1.5 && arrestCd <= 0 && (!S.driving || Math.abs(carState.fwd) < 2.5)) arrest();
}

function smite(n) {
  smiteCd = 8;
  if (S.driving) exitCar();
  playThunder();
  flashScreen();
  S.shakeT = 0.8;
  player.vy = 15;
  player.onGround = false;
  damagePlayer(35, 'god');
  for (const o of objects) {
    const d = Math.hypot(o.mesh.position.x - player.pos.x, o.mesh.position.z - player.pos.z);
    if (d < 6) {
      o.vel.y += 9;
      o.vel.x += rand(-4, 4);
      o.vel.z += rand(-4, 4);
    }
  }
  showMsg('⚡ БОЖЬЯ КАРА! НЕ ГРЕШИ!');
  removeNPC(n);
  crimes = 0;
}

function updateGod(n, dt) {
  const dx = player.pos.x - n.mesh.position.x;
  const dz = player.pos.z - n.mesh.position.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.01) {
    n.mesh.position.x += dx / d * 3.4 * dt;
    n.mesh.position.z += dz / d * 3.4 * dt;
  }
  n.mesh.position.y = 0.35 + Math.sin(performance.now() * 0.002) * 0.15;
  n.mesh.rotation.y = Math.atan2(dx, dz);
  const now = performance.now();
  const l = n.mesh.userData.limbs;
  l.halo.rotation.z += dt * 2;
  l.wingL.rotation.z = 0.5 + Math.sin(now * 0.006) * 0.25;
  l.wingR.rotation.z = -0.5 - Math.sin(now * 0.006) * 0.25;
  if (d < 1.7 && smiteCd <= 0) smite(n);
}

// ---------- ВОЙНА: AI и вербовка (v2.17.0-WAR) ----------
function warKill(n) {
  if (n.dead) return;
  const west = n.type === 'ksold';
  if (west) war.p++; else war.k++;
  warSave();
  n.dead = true;
  n.dieT = 2.2;
  playEek();
  playPoof();
  panicPos.copy(n.mesh.position);
  panicT = 3;
  war.respawn.push({ type: n.type, idx: n.respawnIdx, t: 12 });
}

function warVictoryCheck() {
  if (war.k < WAR_WIN_SCORE && war.p < WAR_WIN_SCORE) return;
  const kupinoWon = war.k >= WAR_WIN_SCORE;
  war.occupied = kupinoWon ? 'pripolsha' : 'kupino';
  flashScreen();
  tsmAlert('crit', 'TSGES · ФРОНТ', kupinoWon ? '🏆 КУПИНО ПОБЕДИЛО В ВОЙНЕ' : '🏆 ПРИПОЛЬША ПОБЕДИЛА В ВОЙНЕ', kupinoWon ? 'Припольша капитулировала и переходит под контроль Купино. Новая территория получает название СЕВЕР-КУПИНО. Оккупационная администрация уже на месте.' : 'Купино капитулировало и переходит под контроль Припольши. Президент Купино эвакуирован... в соседний двор. Оккупационная администрация уже на месте.', true);
  war.k = 0;
  war.p = 0;
  warSave();
}

function updateWarSoldier(n, dt) {
  const west = n.type === 'ksold';
  if (n.patrol) {
    if (n.dir === undefined) n.dir = rand(0, Math.PI * 2);
    if (Math.random() < 0.008) n.dir = rand(0, Math.PI * 2);
    npcWalk(n, dt, 1.1);
  }
  const enemyType = west ? 'psold' : 'ksold';
  let target = null, best = 1e9;
  for (const m of npcs) {
    if (m.dead || m.type !== enemyType) continue;
    const d = Math.hypot(m.mesh.position.x - n.mesh.position.x, m.mesh.position.z - n.mesh.position.z);
    if (d < best) { best = d; target = m; }
  }
  const playerEnemy = war.side && ((west && war.side === 'pripolsha') || (!west && war.side === 'kupino'));
  const pd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
  n.warT = (n.warT || 0) - dt;
  if (n.warT <= 0) {
    n.warT = rand(1.4, 3.2);
    const from = n.mesh.position.clone();
    from.y = 1.25;
    if (playerEnemy && pd < 34 && !S.dead) {
      addTracer(from, player.pos.clone(), west ? 0xffd060 : 0xff7050);
      playShot('rifle');
      if (Math.random() < 0.3) damagePlayer(6, 'war');
    } else if (!war.occupied && target && best < 30) {
      const to = target.mesh.position.clone();
      to.y = 1.1;
      addTracer(from, to, west ? 0xffd060 : 0xff7050);
      playShot('rifle');
      if (Math.random() < 0.18) warKill(target);
    }
  }
  let face = west ? Math.PI / 2 : -Math.PI / 2;
  if (playerEnemy && pd < 34) face = Math.atan2(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
  else if (!war.occupied && target && best < 30) face = Math.atan2(target.mesh.position.x - n.mesh.position.x, target.mesh.position.z - n.mesh.position.z);
  else if (n.patrol) face = n.dir;
  n.mesh.rotation.y = face;
  n.animT = (n.animT || 0) + dt * 2;
  const l = n.mesh.userData.limbs;
  if (l) { l.armR.rotation.x = -1.35; l.armL.rotation.x = -0.7; }
}

function warSignSide() {
  for (const s of ['kupino', 'pripolsha']) {
    const r = WAR_RECRUIT[s];
    if (Math.hypot(player.pos.x - r.x, player.pos.z - r.z) < 4) return s;
  }
  return null;
}

function nearWarSign() { return !!warSignSide(); }

function joinWarSide() {
  const s = warSignSide();
  if (!s) return;
  if (war.side === s) { showMsg('🫡 Ты уже в армии ' + (s === 'kupino' ? 'Купино' : 'Припольши') + '! Враг у границы!'); return; }
  war.side = s;
  warSave();
  giveItem('gun-rifle');
  flashScreen();
  tsmAlert(s === 'kupino' ? 'info' : 'warn', 'ВЕРБОВОЧНЫЙ ПУНКТ ' + (s === 'kupino' ? 'КУПИНО' : 'ПРИПОЛЬШИ'), '🪖 ТЫ В АРМИИ', 'Ты вступил в армию ' + (s === 'kupino' ? 'Купино. Автомат выдан. Стреляй по солдатам Припольши (красная форма) — за каждого +200 монет. Своих не трогай!' : 'Припольши. Автомат выдан. Стреляй по солдатам Купино (синяя форма) — за каждого +200 монет. Своих не трогай!'), false);
  showMsg('🪖 Ты в армии ' + (s === 'kupino' ? 'Купино' : 'Припольши') + '! Автомат в рюкзаке');
}

const WAR_PEACE = [
  'Граница открыта: очередь из Купино в Север-Купино уже 3 км. В обратную сторону никому не надо.',
  'Пельмени возвращены владельцам. Владельцы пока не нашлись.',
  'Бывший забор Припольши продаётся по частям. Спрос нулевой.',
  'Первый турист из Купино сфотографировался на месте бывшей границы. Получилось размыто.',
  'Валюта Север-Купино — монета Купино. Курс: 1 к 1.',
  'Гимн Север-Купино утверждён. Мелодия — из рекламы Хрумки.'
];

const WAR_NEWS = [
  'Хлебный Монстр мобилизован обеими сторонами. Ест пайки с двух фронтов.',
  'Танки не участвуют: ГРАНТА не доехала до фронта.',
  'Солдат Припольши перепутал окопы и воюет за Купино. Уже повышен.',
  'Авиация TSGA бомбит... мимо. Опять мимо.',
  'Курицы эвакуированы из зоны боевых действий. Вернулись сами.',
  'Президент Купино заявил, что войны нет. TSGES сообщает обратное.',
  'Перестрелка через двойной забор. Забор целее всех.',
  'Вербовка продолжается: [E] у табличек на фронте.'
];

function updateWarNews(dt) {
  if (S.map !== 'world' || !war.side) return;
  war.newsT = (war.newsT === undefined ? 40 : war.newsT) - dt;
  if (war.newsT <= 0) {
    war.newsT = rand(70, 110);
    if (war.occupied) tsmAlert('info', 'TSGES · СЕВЕР-КУПИНО', '🕊 ГРАНИЦА ОТКРЫТА', WAR_PEACE[Math.floor(Math.random() * WAR_PEACE.length)], false);
    else tsmAlert('info', 'TSGES · СВОДКА С ФРОНТА', '⚔️ КУПИНО ' + war.k + ' : ' + war.p + ' ПРИПОЛЬША', WAR_NEWS[Math.floor(Math.random() * WAR_NEWS.length)], false);
  }
}

function updateNPCs(dt) {
  arrestCd = Math.max(0, arrestCd - dt);
  smiteCd = Math.max(0, smiteCd - dt);
  if (panicT > 0) panicT -= dt;
  if (sirenT > 0) sirenT -= dt;

  if (crimes > 0) {
    crimeTimer -= dt;
    if (crimeTimer <= 0) { crimes--; crimeTimer = 30; }
  }
  const copsAll = npcs.filter(n => n.type === 'cop');
  const copCount = copsAll.filter(n => !n.guard).length;
  if (crimes <= 0 && copCount > 0) {
    for (const n of copsAll) if (!n.guard) removeNPC(n);
  } else if (SET.police && crimes > 0 && copCount < 2) {
    copSpawnT -= dt;
    if (copSpawnT <= 0) { spawnCop(); copSpawnT = 3; }
  }
  if (crimes >= 4 && !npcs.some(n => n.type === 'god') && smiteCd <= 0) spawnGod();
  for (let wi = war.respawn.length - 1; wi >= 0; wi--) {
    const wr = war.respawn[wi];
    wr.t -= dt;
    if (wr.t <= 0) { war.respawn.splice(wi, 1); if (wr.idx >= 0 && S.map === 'world') spawnWarSoldier(wr.type, wr.idx); }
  }

  for (const n of [...npcs]) {
    if (n.dead) {
      n.dieT -= dt;
      n.mesh.rotation.x = Math.max(-Math.PI / 2, n.mesh.rotation.x - dt * 6);
      if (n.dieT <= 0) removeNPC(n);
      continue;
    }
    if (n.cluckT > 0) {
      updateCluck(n, dt);
      continue;
    }
    if (n.type === 'god') updateGod(n, dt);
    else if (n.type === 'cop') updateCop(n, dt);
    else if (n.type === 'bread') updateBreadMonster(n, dt);
    else if (n.type === 'boss3guard') updateBoss3Guard(n, dt);
    else if (n.type === 'boss3wife') {
      n.animT += dt;
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      n.mesh.rotation.y = Math.atan2(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      const wd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      if (wd < 6 && n.talkCd <= 0) {
        if (!n.met) {
          n.met = true;
          n.talkCd = 9;
          showMsg('🗣 Ты: «Я к боссу.»');
          if (Math.random() < 0.5) {
            n.understood = true;
            setTimeout(() => showMsg('😅 Жена: «А… к боссу. Ну проходи, только тихо.»'), 1100);
          } else {
            setTimeout(() => showMsg('😠 Жена: «ЧТО?! Я НЕ ПОНЯЛА!»'), 1100);
            setTimeout(() => showMsg('🔫 Жена не поняла — стреляй в неё или подойди ещё раз.'), 2500);
          }
        } else if (!n.understood) {
          n.understood = true;
          n.talkCd = 12;
          showMsg('🗣 Ты: «Я. К. БОССУ.»');
          setTimeout(() => showMsg('😅 Жена: «А, Я К БОССУ! Теперь поняла. Проходи…»'), 1100);
        }
      }
    }
    else if (n.type === 'boss3') {
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      if (!n.awake) {
        const d3 = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
        if (d3 < 5) wakeBoss3(n);
      } else {
        n.scriptT += dt;
        if (!n.s1 && n.scriptT > 0.5) { n.s1 = 1; showMsg('😱 Босс №3: «Помогите! Охрана!»'); }
        if (!n.s2 && n.scriptT > 2.3) { n.s2 = 1; showMsg('🗣 Ты: «Выбирай: тебя убьют или ты умрёшь сам.»'); }
        if (!n.s3 && n.scriptT > 4.3) { n.s3 = 1; showMsg('😨 Босс №3: «Я выбираю первое! Не надо! Охрана! Помо—»'); }
        if (!n.s4 && n.scriptT > 6.0) { n.s4 = 1; showMsg('🦵 Ты: выстрел в ногу!'); playShot('rifle'); vmKick = 1; n.hp = (n.hp === undefined ? 300 : n.hp) - 150; }
        if (!n.s5 && n.scriptT > 7.2) { n.s5 = 1; showMsg('🩸 Ты: выстрел в живот! Он мучается…'); playShot('rifle'); vmKick = 1; }
        if (!n.s6 && n.scriptT > 9.0) { killNPC(n); }
      }
    }
    else if (n.type === 'boss') {
      // босс в отпуске — отдыхает в номере, не нападает
      n.animT += dt;
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      n.mesh.rotation.y = Math.sin(n.animT * 0.7) * 0.5;
      const bd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      if (bd < 7 && n.talkCd <= 0) {
        n.talkCd = 9;
        showMsg('🍹 Босс: «Отпуск… серверы подождут. Не мешай.»');
      }
    }
    else if (n.type === 'boss2') {
      // второй босс лежит на кровати и храпит
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      if (n.talkCd <= 0) {
        n.talkCd = 8;
        const d2 = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
        if (d2 < 10) showMsg('😴 Босс №2: «Хр-р-р… ЗЛОЙ… хр-р-р…»');
      }
    }
    else if (n.type === 'boss2guard') {
      // охрана уже боится тебя — дрожит и не нападает
      n.animT += dt;
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      const gd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      n.mesh.rotation.y = (n.baseRy || 0) + Math.sin(n.animT * 14) * (gd < 12 ? 0.25 : 0.05);
      if (gd < 12 && n.talkCd <= 0) {
        n.talkCd = 10;
        showMsg('😨 Охрана: «Н-не стреляй!! Мы ничего не видели!»');
      }
    }
    else if (n.type === 'wife') {
      n.animT += dt;
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      n.mesh.rotation.y = (n.baseRy || 0) + Math.sin(n.animT * 0.9) * 0.3;
      const wd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      if (wd < 8 && n.talkCd <= 0) {
        n.talkCd = 12;
        showMsg('😅 Жена: «Он опять злой… Охрана тебя боится, делай что хотел, только не сюда!»');
      }
    }
    else if (n.type === 'son') {
      n.animT += dt;
      n.talkCd = Math.max(0, (n.talkCd || 0) - dt);
      n.mesh.rotation.y = (n.baseRy || 0) + Math.sin(n.animT * 0.7) * 0.3;
      const sd = Math.hypot(player.pos.x - n.mesh.position.x, player.pos.z - n.mesh.position.z);
      if (sd < 7 && n.talkCd <= 0) {
        n.talkCd = 14;
        showMsg('😔 Сын босса: «Я свалил в Стеклянное в 19 лет. Папа был злой каждый день…»');
      }
    }
    else if (n.type === 'oktguard' || n.type === 'sobr' || n.type === 'pol5') {
      n.animT += dt;
      n.mesh.rotation.y = Math.PI + Math.sin(n.animT * 1.4) * 0.25;
    } else if (n.type === 'dancer5') {
      n.animT += dt;
      if (n.down) { n.mesh.rotation.x = -Math.PI / 2; n.mesh.position.y = 0.35; }
      else {
        n.mesh.rotation.y += dt * 2.2;
        n.mesh.position.y = Math.abs(Math.sin(n.animT * 6)) * 0.3;
      }
    } else if (n.type === 'boss5') {
      n.animT += dt;
      if (n.captured) {
        n.mesh.rotation.y = Math.PI + Math.sin(n.animT * 1.1) * 0.15;
      } else {
        n.mesh.rotation.y = Math.PI + Math.sin(n.animT * 3.2) * 0.9;
        n.mesh.position.y = Math.abs(Math.sin(n.animT * 7)) * 0.35;
      }
    }
    else if (n.type === 'protester') updateProtester(n, dt);
    else if (n.type === 'director') updateDirector(n, dt);
    else if (n.type === 'chasecop') { n.animT += dt; n.mesh.rotation.y = Math.sin(n.animT * 1.5) * 0.25; }
    else if (n.type === 'worker12') { n.animT += dt; n.mesh.rotation.y = Math.PI + Math.sin(n.animT * 1.2) * 0.2; }
    else if (n.type === 'dirlive') { n.animT += dt; n.mesh.rotation.y = Math.sin(n.animT * 0.8) * 0.5; }
    else if (n.type === 'prisoner') { n.animT += dt; n.mesh.rotation.y = (n.baseRy || 0) + Math.sin(n.animT * 1.5) * 0.2; }
    else if (n.type === 'ksold' || n.type === 'psold') updateWarSoldier(n, dt);
    else updateCiv(n, dt);
  }
  if (copCount > 0 && sirenT <= 0) { playSiren(); sirenT = 1.6; }
  updateWarNews(dt);
}

function commitCrime() {
  crimes = Math.min(6, crimes + 1);
  crimeTimer = 30;
}

function flashScreen() {
  flashEl.style.transition = 'none';
  flashEl.style.opacity = 0.9;
  requestAnimationFrame(() => {
    flashEl.style.transition = 'opacity 0.6s';
    flashEl.style.opacity = 0;
  });
}

function playScream() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(500, t);
  o.frequency.linearRampToValueAtTime(950, t + 0.18);
  o.frequency.linearRampToValueAtTime(700, t + 0.36);
  o.frequency.linearRampToValueAtTime(1050, t + 0.5);
  const vib = AC.createOscillator();
  vib.type = 'sine';
  vib.frequency.value = 26;
  const vg = AC.createGain();
  vg.gain.value = 130;
  vib.connect(vg);
  vg.connect(o.frequency);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22, t + 0.05);
  g.gain.setValueAtTime(0.22, t + 0.45);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + 0.62);
  vib.start(t);
  vib.stop(t + 0.62);
}

function playCluck(deep) {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(deep ? 520 : 760, t);
  o.frequency.exponentialRampToValueAtTime(deep ? 230 : 330, t + 0.09);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(deep ? 0.1 : 0.12, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + 0.12);
}

// ---------- Shout ----------
let shoutCd = 0;
function shout() {
  if (shoutCd > 0) return;
  shoutCd = 1.4;
  playScream();
  let cnt = 0;
  for (const n of npcs) {
    if (n.type === 'god') continue;
    if (Math.hypot(n.mesh.position.x - player.pos.x, n.mesh.position.z - player.pos.z) > 20) continue;
    n.state = 'cluck';
    n.cluckT = 10;
    n.cluckCd = rand(0.05, 0.4);
    n.cluckAnimT = 0;
    cnt++;
  }
  showMsg(cnt ? '📢 ААААА!!! КУДАХ-КУДАХ! 🐔 (10 сек)' : '📢 ААААА!!! (в радиусе 20 м никого)');
  mpBroadcast({ t: 'shout', x: +player.pos.x.toFixed(1), z: +player.pos.z.toFixed(1) });
}
window.shout = shout;

function updateCluck(n, dt) {
  n.cluckT -= dt;
  if (n.downT > 0) {
    n.downT -= dt;
    if (n.downT <= 0) reviveNPC(n);
  }
  n.cluckAnimT += dt;
  const t = n.cluckAnimT;
  const flap = Math.sin(t * 13);
  const L = n.mesh.userData.limbs;
  if (L && !n.downT) {
    L.armL.rotation.set(0, 0, -2.2 + flap * 0.35);
    L.armR.rotation.set(0, 0, 2.2 - flap * 0.35);
    L.legL.rotation.x = flap * 0.45;
    L.legR.rotation.x = -flap * 0.45;
  }
  if (!n.downT) {
    n.mesh.position.y = Math.abs(Math.sin(t * 6.5)) * 0.18;
    n.mesh.rotation.y = n.dir + Math.sin(t * 3.2) * 0.7;
  }
  n.cluckCd -= dt;
  if (n.cluckCd <= 0) {
    playCluck(n.type === 'cop');
    setTimeout(() => playCluck(n.type === 'cop'), 150);
    n.cluckCd = rand(0.8, 1.4);
  }
  if (n.cluckT <= 0) {
    if (L) {
      L.armL.rotation.set(0, 0, 0);
      L.armR.rotation.set(0, 0, 0);
      L.legL.rotation.set(0, 0, 0);
      L.legR.rotation.set(0, 0, 0);
    }
    if (!n.downT) n.mesh.position.y = 0;
    if (n.type === 'civ') { n.state = 'wander'; n.t = rand(1, 3); }
  }
}

// ---------- HUD ----------
let msgTimer = 0;
function showMsg(text) {
  msgEl.textContent = text;
  msgEl.style.opacity = 1;
  msgTimer = 2;
}

function updateFX(dt) {
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) msgEl.style.opacity = 0; }
  shoutCd = Math.max(0, shoutCd - dt);
  updateStatic(dt);
  updateTracers(dt);
  updateViewmodel(dt);
  shootCd = Math.max(0, shootCd - dt);
  if (shootHeld) tryShoot();
  S.lastDmg += dt;
  if (S.hp < 100 && S.lastDmg > 6 && !S.dead) {
    S.hp = Math.min(100, S.hp + 4 * dt);
    updateHpBar();
  }
}

const noiseCanvas = document.createElement('canvas');
noiseCanvas.width = 160;
noiseCanvas.height = 90;
noiseCanvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;image-rendering:pixelated;pointer-events:none;z-index:18;opacity:0;display:none;';
document.body.appendChild(noiseCanvas);
const noiseCtx = noiseCanvas.getContext('2d');
const noiseImg = noiseCtx.createImageData(160, 90);
let noiseFrame = 0;

function updateStatic(dt) {
  if (!SET.staticFx) {
    S.staticT = 0;
    noiseCanvas.style.display = 'none';
    return;
  }
  if (!S.staticT || S.staticT <= 0) return;
  S.staticT -= dt;
  if (S.staticT <= 0) {
    S.staticT = 0;
    noiseCanvas.style.display = 'none';
    return;
  }
  noiseCanvas.style.display = 'block';
  noiseCanvas.style.opacity = Math.min(0.6, (S.staticT / 12) * 0.6 + 0.06);
  noiseFrame++;
  if (noiseFrame % 2) return;
  const d = noiseImg.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = (Math.random() * 255) | 0;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  noiseCtx.putImageData(noiseImg, 0, 0);
}

// ---------- Audio ----------
let AC = null, master = null, noiseBuf = null;

function initAudio() {
  if (AC) return;
  AC = new (window.AudioContext || window.webkitAudioContext)();
  master = AC.createGain();
  master.gain.value = 0.7;
  master.connect(AC.destination);

  const len = AC.sampleRate * 2;
  noiseBuf = AC.createBuffer(1, len, AC.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
}

function playFootstep() {
  if (!AC) return;
  const src = AC.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = rand(0.9, 1.1);
  const f = AC.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 320;
  const g = AC.createGain();
  g.gain.setValueAtTime(0.14, AC.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.12);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(); src.stop(AC.currentTime + 0.14);
}

function playClick() {
  if (!AC) return;
  const o = AC.createOscillator();
  o.type = 'square';
  o.frequency.value = 1400;
  const g = AC.createGain();
  g.gain.setValueAtTime(0.06, AC.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.05);
  o.connect(g); g.connect(master);
  o.start(); o.stop(AC.currentTime + 0.06);
}

function playPop() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(300, t);
  o.frequency.exponentialRampToValueAtTime(720, t + 0.1);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.15, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.18);
}

function playPoof() {
  if (!AC) return;
  const t = AC.currentTime;
  const src = AC.createBufferSource();
  src.buffer = noiseBuf;
  const f = AC.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 1200;
  const g = AC.createGain();
  g.gain.setValueAtTime(0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t); src.stop(t + 0.14);
}

function playEek() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(rand(800, 1000), t);
  o.frequency.exponentialRampToValueAtTime(1500, t + 0.12);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.05, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.16);
}

function playSiren() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(660, t);
  o.frequency.linearRampToValueAtTime(880, t + 0.3);
  o.frequency.linearRampToValueAtTime(660, t + 0.6);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.045, t);
  g.gain.setValueAtTime(0.045, t + 0.5);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.62);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.65);
}

function playWhistle() {
  if (!AC) return;
  const t = AC.currentTime;
  for (const off of [0, 0.18]) {
    const o = AC.createOscillator();
    o.type = 'square';
    o.frequency.value = 1250;
    const g = AC.createGain();
    g.gain.setValueAtTime(0.06, t + off);
    g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.14);
    o.connect(g); g.connect(master);
    o.start(t + off); o.stop(t + off + 0.15);
  }
}

function playThunder() {
  if (!AC) return;
  const t = AC.currentTime;
  const src = AC.createBufferSource();
  src.buffer = noiseBuf;
  const f = AC.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(500, t);
  f.frequency.exponentialRampToValueAtTime(50, t + 1.1);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.55, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t); src.stop(t + 1.35);
  const o = AC.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(55, t);
  o.frequency.exponentialRampToValueAtTime(24, t + 1.0);
  const g2 = AC.createGain();
  g2.gain.setValueAtTime(0.4, t);
  g2.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
  o.connect(g2); g2.connect(master);
  o.start(t); o.stop(t + 1.25);
}

function playBoom() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(28, t + 0.6);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.85);

  const src = AC.createBufferSource();
  src.buffer = noiseBuf;
  const f = AC.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(2500, t);
  f.frequency.exponentialRampToValueAtTime(90, t + 0.55);
  const ng = AC.createGain();
  ng.gain.setValueAtTime(0.45, t);
  ng.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
  src.connect(f); f.connect(ng); ng.connect(master);
  src.start(t); src.stop(t + 0.75);
}

// ---------- Flow ----------
function startGame() {
  initAudio();
  if (AC && AC.state === 'suspended') AC.resume();
  applySettings();
  if (builtMap !== S.map) buildWorld(S.map);

  menuOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  mapnameEl.textContent = MAPS[S.map].name.toUpperCase();
  hintEl.textContent = IS_TOUCH
    ? '➕ поставить/стрелять · 🗑️ удалить · 🚗 машина · 🎒 рюкзак · 📺 ТВ · 📢 крик'
    : 'ЛКМ — поставить/стрелять · ПКМ/X — удалить · E — машина · B — рюкзак (🔫 оружие) · V/C — ТВ · T — день/ночь · G — крик';
  S.started = true;
  S.hp = 100;
  S.dead = false;
  S.lastDmg = 99;
  updateHpBar();
  deathOverlay.classList.add('hidden');

  // 💥 ТРЦ OfficeX взорвался — срочная новость 12.0 при старте (v3.1.6-BOOM)
  setTimeout(() => {
    if (!S.started || S.map !== 'world') return;
    showMsg('💥 ТРЦ «OfficeX» ВЗОРВАЛСЯ! Башня не выдержала после удара воздушной бомбы. «Рабочий Бургер» на 20 этаже… всё ещё работает. 🍔');
    try { tsmAlert('warn', 'TSGES · СЕВЕР-КУПИНО', '💥 ТРЦ OFFICEX ВЗОРВАЛСЯ', '20-этажная башня ТРЦ «OfficeX» взорвалась 21.12.2026 — сталь не выдержала после удара воздушной бомбы. Жертв нет: все были в «Рабочем Бургере». Лифт OfficeX работает ЧУДОМ.', false); } catch (e) {}
    try { NEWS_ITEMS.unshift('ТРЦ «OFFICEX» ВЗОРВАЛСЯ. БАШНЯ НЕ ВЫДЕРЖАЛА ПОСЛЕ УДАРА ВОЗДУШНОЙ БОМБЫ. «РАБОЧИЙ БУРГЕР» НА 20 ЭТАЖЕ УЦЕЛЕЛ. 🍔'); } catch (e) {}
  }, 3500);
  // 🎬 v3.2.0-AGENT: сериал закрыт — режиссёр иноагент
  setTimeout(() => {
    if (!S.started || S.map !== 'world') return;
    showMsg('🎬 СЕРИАЛ «ИСТОРИЯ ДИРЕКТОРА» ЗАКРЫТ после 9 части. Причина: режиссёр признан иноагентом.');
    try { tsmAlert('info', 'ТВ 12.0 · ПРЕСС-РЕЛИЗ', '🎬 СЕРИАЛ ЗАКРЫТ', 'Сериал «История директора» прекращён после 9 части. Причина: режиссёр признан иноагентом (внесён в реестр TSG). Все 9 частей доступны в архиве 12.0. Комментарий режиссёра-иноагента: «вот тупой». Также подтверждено: режиссёр*(иноагент) НЕ ПОДДЕРЖИВАЕТ политику президента TSG. Президент: «Я тебе говорил! С ВЕЩАМИ!!». Директор (живой) от комментариев отказался: «я вообще актёр».', false); } catch (e) {}
    try { NEWS_ITEMS.unshift('СЕРИАЛ «ИСТОРИЯ ДИРЕКТОРА» ЗАКРЫТ ПОСЛЕ 9 ЧАСТИ. РЕЖИССЁР ПРИЗНАН ИНОАГЕНТОМ. ДИРЕКТОР: «Я ВООБЩЕ АКТЁР».'); } catch (e) {}
    try { NEWS_ITEMS.unshift('РЕЖИССЁР*(ИНОАГЕНТ) НЕ ПОДДЕРЖИВАЕТ ПОЛИТИКУ ПРЕЗИДЕНТА TSG. ПРЕЗИДЕНТ: «Я ТЕБЕ ГОВОРИЛ! С ВЕЩАМИ!!».'); } catch (e) {}
  }, 9000);

  if (IS_TOUCH) {
    S.playing = true;
    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    return;
  }
  S.playing = false;
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
}

document.querySelectorAll('.map-card').forEach(card => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.map-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    S.map = card.dataset.map;
    buildWorld(S.map);
    if (MP.active && MP.host) mpBroadcast({ t: 'map', map: S.map });
  });
});

document.getElementById('start-btn').addEventListener('click', startGame);
document.getElementById('save-btn').addEventListener('click', (e) => { e.stopPropagation(); saveLocal(); });
document.getElementById('load-btn').addEventListener('click', (e) => { e.stopPropagation(); loadLocal(); });
document.getElementById('export-btn').addEventListener('click', (e) => { e.stopPropagation(); exportXML(); });
document.getElementById('import-btn').addEventListener('click', (e) => { e.stopPropagation(); importXML(); });

document.getElementById('xml-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (loadFromXML(String(reader.result))) { showMsg('⬆️ Карта открыта'); playClick(); }
    else showMsg('⚠️ Не XML-файл карты');
  };
  reader.readAsText(file);
  e.target.value = '';
});

// ---------- TVs: video on screen ----------
const btnTvWatch = document.getElementById('btn-tv-watch');
const btnTvLink = document.getElementById('btn-tv-link');

const tvOffBtn = document.createElement('button');
tvOffBtn.textContent = '✕ ВЫКЛЮЧИТЬ ТВ (C)';
tvOffBtn.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:30;display:none;background:#1a1208;color:#ffcf5a;border:2px solid #d89628;padding:8px 18px;font:bold 13px \'Courier New\',monospace;letter-spacing:0.1em;cursor:pointer;border-radius:6px;';
tvOffBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (S.tvObj) watchTv(S.tvObj);
  else stopTvScreen();
  if (!IS_TOUCH && S.started) canvas.requestPointerLock();
});
document.body.appendChild(tvOffBtn);

const cssWrap = document.createElement('div');
cssWrap.style.cssText = 'position:fixed;left:0;top:0;overflow:hidden;pointer-events:none;z-index:5;display:none;';
const cssInner = document.createElement('div');
cssInner.style.cssText = 'transform-style:preserve-3d;width:100%;height:100%;';
cssWrap.appendChild(cssInner);
const tvIframe = document.createElement('iframe');
tvIframe.style.cssText = 'position:absolute;border:0;pointer-events:auto;left:0;top:0;';
tvIframe.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
tvIframe.setAttribute('allowfullscreen', '');
cssInner.appendChild(tvIframe);
document.body.appendChild(cssWrap);

const _cssM = new THREE.Matrix4();
const _cssS = new THREE.Matrix4().makeScale(0.01, 0.01, 0.01);
const _tvV1 = new THREE.Vector3();
const _tvV2 = new THREE.Vector3();
const _tvV3 = new THREE.Vector3();
let tvVideo = null;
let tvTexture = null;

function cssEps(v) { return Math.abs(v) < 1e-10 ? 0 : v; }
function cssCameraMatrix(m) {
  const e = m.elements;
  return 'matrix3d(' + cssEps(e[0]) + ',' + cssEps(-e[1]) + ',' + cssEps(e[2]) + ',' + cssEps(e[3]) + ','
    + cssEps(e[4]) + ',' + cssEps(-e[5]) + ',' + cssEps(e[6]) + ',' + cssEps(e[7]) + ','
    + cssEps(e[8]) + ',' + cssEps(-e[9]) + ',' + cssEps(e[10]) + ',' + cssEps(e[11]) + ','
    + cssEps(e[12]) + ',' + cssEps(-e[13]) + ',' + cssEps(e[14]) + ',' + cssEps(e[15]) + ')';
}
function cssObjectMatrix(m) {
  const e = m.elements;
  return 'translate(-50%,-50%) matrix3d(' + cssEps(e[0]) + ',' + cssEps(e[1]) + ',' + cssEps(e[2]) + ',' + cssEps(e[3]) + ','
    + cssEps(-e[4]) + ',' + cssEps(-e[5]) + ',' + cssEps(-e[6]) + ',' + cssEps(-e[7]) + ','
    + cssEps(e[8]) + ',' + cssEps(e[9]) + ',' + cssEps(e[10]) + ',' + cssEps(e[11]) + ','
    + cssEps(e[12]) + ',' + cssEps(e[13]) + ',' + cssEps(e[14]) + ',' + cssEps(e[15]) + ')';
}

function parseVideo(u) {
  if (!u) return null;
  const m = u.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/);
  if (m) return { kind: 'yt', id: m[1] };
  if (/^https?:\/\//i.test(u)) return { kind: 'file', src: u };
  return null;
}

function ensureTvVideo() {
  if (tvVideo) return tvVideo;
  tvVideo = document.createElement('video');
  tvVideo.crossOrigin = 'anonymous';
  tvVideo.loop = true;
  tvVideo.playsInline = true;
  tvVideo.setAttribute('playsinline', '');
  tvVideo.addEventListener('error', () => {
    if (S.tvChan === 'tvcable' && tvcState.cur) { tvcNoSignal(tvcState.cur); return; }
    if (S.tvObj) showMsg('⚠️ Не удалось загрузить видео с этой ссылки (нет доступа/CORS)');
    stopTvScreen();
  });
  return tvVideo;
}

function stopTvScreen() {
  S.gameOn = false;
  S.tvChan = null;
  smartTvDestroyHls();
  tvcState.noSig = false;
  smartTvClose(true);
  if (S.tvObj) {
    const scr = S.tvObj.mesh.userData.screen;
    if (scr) {
      scr.material.map = null;
      scr.material.color.set(0x0b0d12);
      scr.material.needsUpdate = true;
    }
  }
  S.tvObj = null;
  if (tvVideo) tvVideo.pause();
  if (newsVid) newsVid.pause();
  if (tvTexture) { tvTexture.dispose(); tvTexture = null; }
  tvIframe.src = 'about:blank';
}

function nearestTvTo(o) {
  let best = null, bd = 5;
  for (const t of objects) {
    if (!t.tv) continue;
    const d = t.mesh.position.distanceTo(o.mesh.position);
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

function nearestConsoleTo(tv) {
  let best = null, bd = 5;
  for (const c of objects) {
    if (c.id !== 'console') continue;
    const d = c.mesh.position.distanceTo(tv.mesh.position);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

const gameCanvas = document.createElement('canvas');
gameCanvas.width = 256;
gameCanvas.height = 192;
const gameCtx = gameCanvas.getContext('2d');
let gameTexture = null;
const gameSt = { bx: 128, by: 96, vx: 130, vy: 85, p1: 96, p2: 96, s1: 0, s2: 0 };

function resetBall() {
  gameSt.bx = 128;
  gameSt.by = 96;
  gameSt.vx = (Math.random() < 0.5 ? -1 : 1) * 130;
  gameSt.vy = (Math.random() - 0.5) * 160;
}

function startGameMode(tvObj) {
  const wasSame = S.tvObj === tvObj && S.gameOn;
  stopTvScreen();
  if (wasSame) { showMsg('🎮 Приставка выключена'); return; }
  S.tvObj = tvObj;
  S.gameOn = true;
  S.tvChan = 'game';
  const scr = tvObj.mesh.userData.screen;
  if (!gameTexture) {
    gameTexture = new THREE.CanvasTexture(gameCanvas);
    gameTexture.colorSpace = THREE.SRGBColorSpace;
  }
  if (scr) {
    scr.material.map = gameTexture;
    scr.material.color.set(0xffffff);
    scr.material.needsUpdate = true;
  }
  showMsg('🎮 Понг на экране! C — след. канал');
}

function updateTvGame(dt) {
  const st = gameSt, W = 256, H = 192;
  st.bx += st.vx * dt;
  st.by += st.vy * dt;
  if (st.by < 6) { st.by = 6; st.vy = Math.abs(st.vy); }
  if (st.by > H - 6) { st.by = H - 6; st.vy = -Math.abs(st.vy); }
  if (st.bx < 16 && Math.abs(st.by - st.p1) < 22 && st.vx < 0) st.vx = Math.min(Math.abs(st.vx) * 1.06, 280);
  if (st.bx > W - 16 && Math.abs(st.by - st.p2) < 22 && st.vx > 0) st.vx = -Math.min(Math.abs(st.vx) * 1.06, 280);
  if (st.bx < 0) { st.s2++; resetBall(); }
  if (st.bx > W) { st.s1++; resetBall(); }
  st.p1 = clamp(st.p1 + clamp(st.by - st.p1, -95 * dt, 95 * dt), 22, H - 22);
  st.p2 = clamp(st.p2 + clamp(st.by - st.p2, -80 * dt, 80 * dt), 22, H - 22);
  const c = gameCtx;
  c.fillStyle = '#0a120c';
  c.fillRect(0, 0, W, H);
  c.strokeStyle = '#2c5a38';
  c.setLineDash([6, 8]);
  c.beginPath();
  c.moveTo(W / 2, 8);
  c.lineTo(W / 2, H - 8);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = '#39ff70';
  c.font = 'bold 30px monospace';
  c.textAlign = 'center';
  c.fillText(String(st.s1), W / 2 - 40, 38);
  c.fillText(String(st.s2), W / 2 + 40, 38);
  c.fillRect(10, st.p1 - 20, 5, 40);
  c.fillRect(W - 15, st.p2 - 20, 5, 40);
  c.fillRect(st.bx - 3, st.by - 3, 6, 6);
  gameTexture.needsUpdate = true;
}

// ---------- Channel: 12.0 GAME NEWS ----------
const NEWS_ITEMS = [
  'В СЕВЕР-КУПИНО ОТКРЫЛСЯ 20-ЭТАЖНЫЙ ТРЦ «OFFICEX». ОФИСЫ — НА ЭТАЖАХ, ФАСТФУД «РАБОЧИЙ БУРГЕР» — НА 20-М.',
  'В КУПИНО ПРОТЕСТ У ЗДАНИЯ ПРЕЗИДЕНТА: ТРЕБУЮТ ПЕЛЬМЕНИ И СТАБИЛЬНОСТЬ. ПРОТЕСТУЮЩИЕ ПЕРЕКРЫЛИ ДОРОГУ.',
  'КТО-ТО ЗАПУСТИЛ ВОЗДУШНУЮ БОМБУ ПО СТРОЙКЕ ТЦ «СЕВЕРНЫЙ» В СЕВЕР-КУПИНО. НЕДОСТРОЙ ОБРУШИЛСЯ. ПЕЛЬМЕНИ УЦЕЛЕЛИ.',
  'В КУПИНО ОТКРЫЛСЯ ТЦ «ГРИГОРИЙ»! ПРОСТО НАПРОТИВ ТЦ «ПЁТР». МАМА ОДОБРИЛА.',
  'ФИНАЛЬНАЯ СБОРКА! ОТКРЫТЫЙ МИР: СТЕКЛЯННОЕ - КУПИНО - ФИЛЕКАРЛ!',
  'В КУПИНО ОТКРЫЛСЯ ТЦ «ПЁТР». ФОНТАН УЖЕ ВКЛЮЧИЛИ!',
  'СНЕГ В СТЕКЛЯННОМ НЕ ПРЕКРАЩАЕТСЯ ТРЕТИЙ ГОД. КУРЫ ДОВОЛЬНЫ.',
  'ДОМ РАЗРАБОТЧИКА: КОТ СНОВА ЗАСПАЛ НА КЛАВИАТУРЕ. СБОРКА СОРВАНА.',
  'НА МЕСТЕ 120-ГО ГЕНЕРАТОРА ТЕПЕРЬ ПУСТО. СТАРИКИ СТЕКЛЯННОГО ВСПОМИНАЮТ.',
  'ФИЛЕКАРЛ: ЦЕРКОВЬ ЗОВЁТ НА СУББОТНИК. КЛАДБИЩЕ ПЕРЕПОЛНЕНО... ОПЯТЬ.',
  'ПРЕЗИДЕНТ ВЫШЕЛ НА БАЛКОН И ПОМАХАЛ. ОХРАНА НЕ ВЫШЛА.',
  'МУСОРОЗ ГОТОВИТ ПЕРЕВОРОТ. ПОКУПАЙТЕ КОМБО В МАГАЗИНЕ (M)!',
  'ЯДЕРКА УНИЧТОЖАЕТ КАРТУ ЦЕЛИКОМ. ПОЛИЦИЯ ПРОВЕРЯЕТ УБЫТКИ.',
  'КРИКНИ (G) - И ВСЕ ВОКРУГ ЗАКУДАХТАЮТ НА 10 СЕКУНД!',
  '120-Й ГЕНЕРАТОР ДЕМОНТИРОВАН. НА ЕГО МЕСТЕ ОБЕЩАЮТ ПАРКОВКУ.',
  'TSGES ПЕРЕОСНАЩЕНЫ: СКОРАЯ И ПОЖАРНЫЕ НА СЛУЧАЙ ВЗРЫВА ГЕНЕРАТОРА.',
  'ПОЛОВИНА КУПИНО ГОРИТ. ТЦ «ПЁТР» ЗАКРЫТ НА РЕМОНТ... НАВСЕГДА.',
  '14 ДЕКАБРЯ: СИСТЕМУ TSGES ВЗЛОМАЛИ. МАШИНЫ ЕЗДЯТ САМИ. НЕ СТОЙТЕ НА ДОРОГЕ.',
  'АВАРИЯ 15: ЖОПА. ТАК ЗАПИСАНО В ЖУРНАЛЕ TSGES. РУКОПИСЬ НЕ РАЗОБРАТЬ.',
  'ПИТБАЙК ИЗ АВТОРЫНКА ОБГОНАЛ FEDRALIL НА ТРАССЕ. ВЛАДЕЛЕЦ FEDRALIL В ШОКЕ.',
  'МУЖИК ВЫПИЛ 39 БАНОК MONSTER И УСНУЛ НА УЛИЦЕ. ВРАЧИ: «ПАЦАН ПРОСТО СПИТ».',
  'TSGBANK ОТКРЫЛСЯ В ТЦ «ПЁТР». КРЕДИТЫ ПОД 0%... ПОТОМ ПОД 100%.',
  'ХРУМКИ ИЗЪЯТЫ ИЗ ТРЁХ МАГАЗИНОВ. ПОЛИЦИЯ: «СЛИШКОМ ХРУСТЯТ».',
  'ГРЕЧКА ПОВЫШАЕТ HP, ДОКАЗАНО. БАБУШКИ СТЕКЛЯННОГО УЖЕ ЗНАЛИ.',
];

const newsCanvas = document.createElement('canvas');
newsCanvas.width = 256;
newsCanvas.height = 192;
const newsCtx = newsCanvas.getContext('2d');
let newsTexture = null;
const newsSt = { t: 0, ticker: 0 };
const NEWS_VID_SRC = 'videos/cctv-petr.mp4?v=112';
let newsVid = null;
function ensureNewsVid() {
  if (!newsVid) {
    newsVid = document.createElement('video');
    newsVid.src = NEWS_VID_SRC;
    newsVid.crossOrigin = 'anonymous';
    newsVid.muted = true;
    newsVid.loop = true;
    newsVid.playsInline = true;
    newsVid.setAttribute('playsinline', '');
    newsVid.play().catch(() => {});
  }
  return newsVid;
}

const radioCanvas = document.createElement('canvas');
radioCanvas.width = 256; radioCanvas.height = 192;
const radioCtx = radioCanvas.getContext('2d');
let radioTexture = null;
const radioSt = { t: 0, track: 0 };
const RADIO_TRACKS = [
  'Новости: силуэт арестован',
  'Хит: «ЗА ЗАПИСЬ.» — Гоша feat. СОБР',
  'Пельменный час (24/7)',
  'Прогноз: кетчуп в районе ТЦ «Пётр»'
];

function startRadioMode(tvObj) {
  S.tvObj = tvObj;
  S.tvChan = 'radio';
  S.gameOn = false;
  radioSt.t = 0; radioSt.track = 0;
  if (!radioTexture) {
    radioTexture = new THREE.CanvasTexture(radioCanvas);
    radioTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const scr = tvObj.mesh.userData.screen;
  if (scr) {
    scr.material.map = radioTexture;
    scr.material.color.set(0xffffff);
    scr.material.needsUpdate = true;
  }
}

function updateRadio(dt) {
  if (!S.tvObj || S.tvChan !== 'radio' || !radioTexture) return;
  radioSt.t += dt;
  const c = radioCtx, W = 256, H = 192;
  c.fillStyle = '#081321';
  c.fillRect(0, 0, W, H);
  const grad = c.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#1b3d69'); grad.addColorStop(1, '#080d18');
  c.fillStyle = grad; c.fillRect(0, 0, W, H);
  c.fillStyle = '#ffd34e';
  c.fillRect(0, 0, W, 24);
  c.fillStyle = '#141210';
  c.font = 'bold 14px monospace';
  c.fillText('📻 РАДИО-ТВ TSG', 8, 17);
  c.fillStyle = '#ff4040';
  c.fillRect(W - 40, 8, 8, 8);
  c.fillStyle = '#141210';
  c.font = 'bold 10px monospace';
  c.fillText('ЭФИР', W - 28, 17);
  c.fillStyle = '#55d8ff';
  for (let i = 0; i < 24; i++) {
    const h = 6 + Math.abs(Math.sin(radioSt.t * 3 + i * 0.9)) * (18 + (i % 5) * 6);
    c.fillRect(14 + i * 10, 92 - h, 6, h);
  }
  radioSt.track = Math.floor(radioSt.t / 6) % RADIO_TRACKS.length;
  c.fillStyle = '#0a1a2e';
  c.fillRect(10, 104, W - 20, 56);
  c.strokeStyle = '#4779a8'; c.lineWidth = 2; c.strokeRect(10, 104, W - 20, 56); c.lineWidth = 1;
  c.fillStyle = '#76edaa';
  c.font = 'bold 10px monospace';
  c.fillText('СЕЙЧАС В ЭФИРЕ:', 18, 120);
  c.fillStyle = '#ffffff';
  c.font = 'bold 12px monospace';
  const tr = RADIO_TRACKS[radioSt.track];
  c.fillText(tr.length > 30 ? tr.slice(0, 29) + '…' : tr, 18, 140);
  c.fillStyle = '#a9c9ed';
  c.font = 'bold 9px monospace';
  c.fillText('высокий уровень развития TVCable', 18, 154);
  c.fillStyle = '#241a08';
  c.fillRect(0, H - 22, W, 22);
  c.fillStyle = '#ffd34e';
  c.font = 'bold 10px monospace';
  const full = RADIO_TRACKS.join('  •  ') + '  •  ';
  const tw = c.measureText(full).width || 1;
  const off = -((radioSt.t * 40) % tw);
  c.fillText(full, off, H - 7);
  c.fillText(full, off + tw, H - 7);
  radioTexture.needsUpdate = true;
}

const CHAN_NAME = { video: '📺 ВИДЕО', news: '📢 12.0 НОВОСТИ', game: '🎮 ПОНГ', tvcable: '📺 TVCABLE', radio: '📻 РАДИО-ТВ TSG' };

function startNewsMode(tvObj) {
  S.tvObj = tvObj;
  S.tvChan = 'news';
  S.gameOn = false;
  newsSt.t = 0;
  newsSt.ticker = 0;
  if (newsVid) newsVid.play().catch(() => {});
  if (!newsTexture) {
    newsTexture = new THREE.CanvasTexture(newsCanvas);
    newsTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const scr = tvObj.mesh.userData.screen;
  if (scr) {
    scr.material.map = newsTexture;
    scr.material.color.set(0xffffff);
    scr.material.needsUpdate = true;
  }
}

function newsWrap(c, text, x, y, maxW, lh) {
  const words = text.split(' ');
  let line = '', yy = y;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (c.measureText(test).width > maxW && line) { c.fillText(line, x, yy); line = w; yy += lh; }
    else line = test;
  }
  if (line) c.fillText(line, x, yy);
  return yy;
}

function updateNews(dt) {
  if (!S.tvObj || S.tvChan !== 'news' || !newsTexture) return;
  newsSt.t += dt;
  newsSt.ticker += dt * 55;
  const c = newsCtx, W = 256, H = 192;
  c.fillStyle = '#0d0b06';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#d89628';
  c.fillRect(0, 0, W, 26);
  c.fillStyle = '#141210';
  c.font = 'bold 15px monospace';
  c.textAlign = 'left';
  c.fillText('12.0', 8, 18);
  c.font = 'bold 12px monospace';
  c.fillText('НОВОСТИ ИГРЫ', 52, 17);
  c.fillStyle = '#ff4040';
  c.fillRect(W - 48, 8, 8, 8);
  c.fillStyle = '#141210';
  c.font = 'bold 10px monospace';
  c.fillText('LIVE', W - 36, 17);
  const idx = Math.floor(newsSt.t / 5) % NEWS_ITEMS.length;
  const newsItem = NEWS_ITEMS[idx];
  if (/ТЕРРОРИСТ|ВООРУЖЁННОЕ/i.test(newsItem)) {
    // спецрепортаж: эксклюзивные кадры с камеры ТЦ «Пётр» (20.12.2026 12:56:09)
    const nv = ensureNewsVid();
    if (nv.readyState >= 2) {
      c.drawImage(nv, 10, 36, W - 20, 78);
    } else {
      c.fillStyle = '#0a0a0a';
      c.fillRect(10, 36, W - 20, 78);
      c.fillStyle = '#ff6a6a';
      c.font = 'bold 11px monospace';
      c.fillText('ПОДКЛЮЧЕНИЕ К КАМЕРЕ ТЦ «ПЁТР»…', 22, 80);
    }
    c.fillStyle = 'rgba(170,20,20,0.92)';
    c.fillRect(10, 36, W - 20, 16);
    c.fillStyle = '#ffe9a8';
    c.font = 'bold 10px monospace';
    c.fillText('ЭКСКЛЮЗИВ · КАМЕРЫ ТЦ «ПЁТР» · 20.12.2026 12:56:09', 16, 48);
  } else {
    c.fillStyle = '#1a1208';
    c.fillRect(10, 36, W - 20, 78);
    c.strokeStyle = '#d89628';
    c.lineWidth = 2;
    c.strokeRect(10, 36, W - 20, 78);
    c.lineWidth = 1;
    c.fillStyle = '#ffcf5a';
    c.font = 'bold 13px monospace';
    newsWrap(c, newsItem, 18, 58, W - 36, 17);
  }
  c.fillStyle = '#5c564d';
  c.font = 'bold 9px monospace';
  c.fillText('СЛЕДУЮЩАЯ НОВОСТЬ ЧЕРЕЗ ' + (5 - Math.floor(newsSt.t % 5)) + '…', 18, 106);
  c.fillStyle = '#241a08';
  c.fillRect(0, H - 24, W, 24);
  c.fillStyle = '#d89628';
  c.fillRect(0, H - 24, W, 2);
  const full = NEWS_ITEMS.join('  •  ') + '  •  ';
  c.font = 'bold 11px monospace';
  const tw = c.measureText(full).width || 1;
  const off = -(newsSt.ticker % tw);
  c.fillStyle = '#ffe9a8';
  c.fillText(full, off, H - 8);
  c.fillText(full, off + tw, H - 8);
  newsTexture.needsUpdate = true;
}

// ---------- TV channels ----------
function tvChannels(o) {
  const ch = [];
  if (parseVideo(o.url)) ch.push('video');
  if (o.id === 'tv-radio') ch.push('radio');
  ch.push('news');
  if (nearestConsoleTo(o)) ch.push('game');
  return ch;
}

function startVideoMode(o, p) {
  S.tvObj = o;
  S.tvChan = 'video';
  S.gameOn = false;
  const scr = o.mesh.userData.screen;
  if (p.kind === 'yt') {
    tvIframe.src = 'https://www.youtube.com/embed/' + p.id + '?autoplay=1&playsinline=1&rel=0&modestbranding=1';
    tvIframe.style.width = (o.mesh.userData.screenW * 100) + 'px';
    tvIframe.style.height = (o.mesh.userData.screenH * 100) + 'px';
  } else {
    const v = ensureTvVideo();
    v.src = p.src;
    tvTexture = new THREE.VideoTexture(v);
    tvTexture.colorSpace = THREE.SRGBColorSpace;
    if (scr) {
      scr.material.map = tvTexture;
      scr.material.color.set(0xffffff);
      scr.material.needsUpdate = true;
    }
    v.play().catch(() => showMsg('▶️ Нажми ещё раз, чтобы включить звук'));
  }
}

function watchTv(o) {
  if (o.smart) { smartTvToggle(o); return; }
  const p = parseVideo(o.url);
  if (S.tvObj !== o) {
    stopTvScreen();
    const first = p ? 'video' : (nearestConsoleTo(o) ? 'game' : (o.id === 'tv-radio' ? 'radio' : 'news'));
    if (first === 'video') startVideoMode(o, p);
    else if (first === 'game') startGameMode(o);
    else if (first === 'radio') startRadioMode(o);
    else startNewsMode(o);
    showMsg(CHAN_NAME[first] + ' · C — след. канал');
    return;
  }
  const chs = tvChannels(o);
  const i = chs.indexOf(S.tvChan);
  if (i === -1 || i === chs.length - 1) {
    stopTvScreen();
    showMsg('📺 ТВ выключен');
    return;
  }
  stopTvScreen();
  const next = chs[i + 1];
  if (next === 'video') startVideoMode(o, p);
  else if (next === 'game') startGameMode(o);
  else if (next === 'radio') startRadioMode(o);
  else startNewsMode(o);
  showMsg(CHAN_NAME[next] + ' · C — след. канал');
}

function sitOn(o) {
  S.sitting = o;
  showMsg(IS_TOUCH ? '🛋️ Устроился · 📺 — спать · ➕ — встать' : '🛋️ Устроился · C — спать · Space — встать');
}

function standUp() {
  S.sitting = null;
  player.pos.y = EYE_HEIGHT;
  player.onGround = true;
  showMsg('🛋️ Ты встал');
}

function sleepNow() {
  flashScreen();
  if (S.night) {
    S.night = false;
    applyAtmosphere();
    showMsg('😴 Ты выспался — наступило утро');
  } else {
    showMsg('😴 Ты вздремнул');
  }
}

function setTvLink(o) {
  const u = window.prompt('Ссылка на видео (YouTube или mp4):', o.url || '');
  if (u === null) return;
  const t = u.trim();
  if (S.tvObj === o) stopTvScreen();
  o.url = parseVideo(t) ? t : null;
  showMsg(o.url ? '📺 Видео привязано к ТВ' : '🔗 Ссылка убрана');
}

function updateTvCss() {
  const o = S.tvObj;
  if (!o || !o.mesh.parent || !S.playing || S.driving) {
    cssWrap.style.display = 'none';
    tvOffBtn.style.display = 'none';
    return;
  }
  tvOffBtn.style.display = 'block';
  tvOffBtn.textContent = '📢 СЛЕД. КАНАЛ (C) · ' + (CHAN_NAME[S.tvChan] || 'ТВ');
  const scr = o.mesh.userData.screen;
  if (!scr) { cssWrap.style.display = 'none'; return; }
  _tvV1.setFromMatrixPosition(scr.matrixWorld);
  const dist = _tvV1.distanceTo(camera.position);
  _tvV2.set(0, 0, 1).transformDirection(scr.matrixWorld);
  _tvV3.copy(_tvV1).sub(camera.position).normalize();
  if (dist > 28 || _tvV2.dot(_tvV3) < 0.2) {
    cssWrap.style.display = 'none';
    return;
  }
  const w = window.innerWidth, h = window.innerHeight;
  const focal = camera.projectionMatrix.elements[5] * (h / 2);
  cssWrap.style.display = 'block';
  cssWrap.style.width = w + 'px';
  cssWrap.style.height = h + 'px';
  cssInner.style.width = w + 'px';
  cssInner.style.height = h + 'px';
  cssInner.style.transform = 'perspective(' + focal + 'px) ' + cssCameraMatrix(camera.matrixWorldInverse) + 'translate(' + (w / 2) + 'px,' + (h / 2) + 'px)';
  _cssM.copy(scr.matrixWorld).multiply(_cssS);
  tvIframe.style.transform = cssObjectMatrix(_cssM);
}

btnTvWatch.addEventListener('touchstart', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (S.sitting) { sleepNow(); return; }
  const o = findAimed();
  if (o && o.seat) { sitOn(o); return; }
  if (o && o.tv) watchTv(o);
  else if (o && o.console) {
    const tv = nearestTvTo(o);
    if (tv) watchTv(tv);
    else showMsg('⚠️ Поставь приставку рядом с телевизором (до 5 м)');
  }
}, { passive: false });

btnTvLink.addEventListener('touchstart', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const o = findAimed();
  if (o && o.tv) setTvLink(o);
}, { passive: false });


// ---------- TVCable + Smart TV ----------
const TVCABLE_PLAYLISTS = [
  { id: 'all', name: 'ВСЕ' },
  { id: 'federal', name: 'ФЕДЕРАЛЬНЫЕ' },
  { id: 'znanie', name: 'ПОЗНАВАТЕЛЬНЫЕ' },
  { id: 'premiumserials', name: 'СЕРИАЛЫ' },
];
// Каналы зашиты прямо в игру — никакие .m3u файлы не нужны
const TVCABLE_CHANNELS = {
  all: [
    { name: 'Прямой эфир: Открытие границы (TSG)', group: 'Прямой эфир', url: 'https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8' },
    { name: 'НТВ', group: 'Федеральные', url: 'https://cdn.ntv.ru/ntv0/tracks-v3a1/mono.m3u8' },
    { name: 'France 24 (англ.)', group: 'Новости', url: 'https://static.france24.com/live/F24_EN_LO_HLS/live_web.m3u8' },
    { name: 'DW English', group: 'Новости', url: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8' },
    { name: 'Big Buck Bunny (мультик)', group: 'Мультики', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    { name: 'Tears of Steel (фантастика)', group: 'Кино', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' },
    { name: 'BipBop (тестовая сетка)', group: 'Тест', url: 'https://d2zihajmogu5jn.cloudfront.net/bipbop-advanced/bipbop_16x9_variant.m3u8' },
    { name: 'Apple BipBop (демо)', group: 'Демо', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8' }
  ],
  federal: [
    { name: 'Прямой эфир: Открытие границы (TSG)', group: 'Прямой эфир', url: 'https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8' },
    { name: 'НТВ', group: 'Федеральные', url: 'https://cdn.ntv.ru/ntv0/tracks-v3a1/mono.m3u8' },
    { name: 'France 24 (англ.)', group: 'Новости', url: 'https://static.france24.com/live/F24_EN_LO_HLS/live_web.m3u8' },
    { name: 'DW English', group: 'Новости', url: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8' },
    { name: 'Big Buck Bunny (мультик)', group: 'Мультики', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    { name: 'Tears of Steel (фантастика)', group: 'Кино', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' }
  ],
  znanie: [
    { name: 'Big Buck Bunny (мультик)', group: 'Мультики', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    { name: 'Tears of Steel (фантастика)', group: 'Фантастика', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' },
    { name: 'BipBop (тестовая сетка)', group: 'Тест', url: 'https://d2zihajmogu5jn.cloudfront.net/bipbop-advanced/bipbop_16x9_variant.m3u8' }
  ],
  premiumserials: [
    { name: 'Tears of Steel (фильм)', group: 'Фильмы', url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' },
    { name: 'Big Buck Bunny (мультфильм)', group: 'Фильмы', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    { name: 'Apple BipBop (демо)', group: 'Демо', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8' }
  ]
};
const smartTvSt = (() => {
  let st = { volume: 0.9, wifi: true, pl: 'all' };
  try { const raw = localStorage.getItem('tsg-smarttv'); if (raw) st = Object.assign(st, JSON.parse(raw)); } catch (e) {}
  return st;
})();
function smartTvSave() { try { localStorage.setItem('tsg-smarttv', JSON.stringify(smartTvSt)); } catch (e) {} }
const tvcState = { cur: null, hls: null, noSig: false, err: '', cache: {} };

const smartOverlay = document.getElementById('smarttv-overlay');
const smartView = document.getElementById('smarttv-view');
const smartStatus = document.getElementById('smarttv-status');
let smartObj = null;
let smartViewName = 'home';

document.getElementById('smarttv-home').addEventListener('click', () => { smartViewName = 'home'; smartTvRender(); });
document.getElementById('smarttv-back').addEventListener('click', () => { smartViewName = 'home'; smartTvRender(); });
document.getElementById('smarttv-off').addEventListener('click', () => { stopTvScreen(); });

function smartTvOpen(o) {
  smartObj = o;
  smartViewName = 'home';
  smartOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
  smartTvRender();
}
function smartTvClose(silent) {
  if (smartOverlay.classList.contains('hidden')) return;
  smartOverlay.classList.add('hidden');
  if (!silent && S.started && !S.dead) {
    if (IS_TOUCH) S.playing = true;
    else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
  }
}
function smartTvToggle(o) {
  if (!smartOverlay.classList.contains('hidden')) { smartTvClose(); return; }
  if (S.tvObj !== o) stopTvScreen();
  smartTvOpen(o);
}
function smartTvDestroyHls() {
  if (tvcState.hls) { try { tvcState.hls.destroy(); } catch (e) {} tvcState.hls = null; }
}

function loadHls(cb) {
  if (window.Hls) { cb(window.Hls); return; }
  if (!loadHls.waiting) {
    loadHls.waiting = true;
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
    s.onload = () => { loadHls.waiting = false; };
    s.onerror = () => { loadHls.waiting = false; showMsg('⚠️ TVCable: не удалось загрузить видеоплеер (hls.js)'); };
    document.head.appendChild(s);
  }
  const iv = setInterval(() => {
    if (window.Hls) { clearInterval(iv); cb(window.Hls); }
  }, 250);
  setTimeout(() => clearInterval(iv), 20000);
}

function tvcFetch(pid, cb) {
  // каналы встроены в игру — загрузка мгновенная, без внешних .m3u
  cb(TVCABLE_CHANNELS[pid] || TVCABLE_CHANNELS.all);
}

let tvcNoiseCv = null, tvcNoiseTex = null, tvcNoiseT = 0;
function tvcNoiseTexture() {
  if (!tvcNoiseTex) {
    tvcNoiseCv = document.createElement('canvas');
    tvcNoiseCv.width = 128;
    tvcNoiseCv.height = 96;
    tvcNoiseTex = new THREE.CanvasTexture(tvcNoiseCv);
    tvcNoiseTex.colorSpace = THREE.SRGBColorSpace;
  }
  return tvcNoiseTex;
}
function updateTvcNoise(dt) {
  if (S.tvChan !== 'tvcable' || !tvcState.noSig || !tvcNoiseTex) return;
  tvcNoiseT += dt;
  if (tvcNoiseT < 0.07) return;
  tvcNoiseT = 0;
  const c = tvcNoiseCv.getContext('2d');
  const img = c.createImageData(128, 96);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.floor(Math.random() * 190);
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  c.fillStyle = '#0a0a0a';
  c.fillRect(28, 40, 72, 16);
  c.fillStyle = '#ff5540';
  c.font = 'bold 10px monospace';
  c.textAlign = 'center';
  c.fillText('НЕТ СИГНАЛА', 64, 51);
  tvcNoiseTex.needsUpdate = true;
}

function tvcNoSignal(ch) {
  tvcState.noSig = true;
  showMsg('⚠️ Нет сигнала: «' + (ch ? ch.name : 'канал') + '» недоступен');
  if (S.tvObj) {
    const scr = S.tvObj.mesh.userData.screen;
    if (scr) {
      scr.material.map = tvcNoiseTexture();
      scr.material.color.set(0xffffff);
      scr.material.needsUpdate = true;
    }
  }
}

function tvcPlay(o, ch) {
  if (netRegion() === 'pripolsha' && war.occupied !== 'pripolsha') { showMsg('📺 Нет сигнала TVCable — в Припольше нет серверов'); return; }
  if (!smartTvSt.wifi) { showMsg('📡 Нет Wi-Fi — включи его в Настройках Smart TV'); return; }
  tvcState.noSig = false;
  tvcState.cur = ch;
  stopTvScreen();
  S.tvObj = o;
  S.tvChan = 'tvcable';
  S.gameOn = false;
  smartTvClose();
  showMsg('📺 TVCABLE · ' + ch.name + ' · C — след. канал');
  loadHls((Hls) => {
    if (S.tvChan !== 'tvcable' || tvcState.cur !== ch) return;
    const v = ensureTvVideo();
    v.volume = smartTvSt.volume;
    v.muted = false;
    if (Hls && Hls.isSupported()) {
      smartTvDestroyHls();
      tvcState.hls = new Hls();
      tvcState.hls.loadSource(ch.url);
      tvcState.hls.attachMedia(v);
      tvcState.hls.on(Hls.Events.ERROR, (ev, data) => {
        if (data && data.fatal && S.tvChan === 'tvcable' && tvcState.cur === ch) tvcNoSignal(ch);
      });
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = ch.url;
    } else {
      tvcNoSignal(ch);
      return;
    }
    tvTexture = new THREE.VideoTexture(v);
    tvTexture.colorSpace = THREE.SRGBColorSpace;
    const scr = o.mesh.userData.screen;
    if (scr) {
      scr.material.map = tvTexture;
      scr.material.color.set(0xffffff);
      scr.material.needsUpdate = true;
    }
    v.play().catch(() => {});
  });
}

function tvcNextChannel(o) {
  const chs = tvcState.cache[smartTvSt.pl];
  if (!chs || !chs.length) { smartTvOpen(o); return; }
  let i = -1;
  if (tvcState.cur) i = chs.findIndex(c => c.url === tvcState.cur.url && c.name === tvcState.cur.name);
  tvcPlay(o, chs[(i + 1) % chs.length]);
}

function escHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function smartRegionName() {
  const r = netRegion();
  return r === 'glass' ? 'Стеклянное' : r === 'kupino' ? (war.occupied === 'kupino' ? 'Юг-Припольша' : 'Купино') : r === 'pripolsha' ? (war.occupied === 'pripolsha' ? 'Север-Купино' : 'Припольша') : r === 'filekarl' ? 'Филекарле' : 'Город';
}

function smartTvRender() {
  if (!smartObj) return;
  if (smartStatus) smartStatus.textContent = netName() + ' · ' + smartRegionName();
  smartView.innerHTML = '';
  if (smartViewName === 'tvcable') smartTvRenderTvc();
  else if (smartViewName === 'settings') smartTvRenderSettings();
  else smartTvRenderHome();
}

function smartTvRenderHome() {
  const d = document.createElement('div');
  d.className = 'stv-tiles';
  const noSig = netRegion() === 'pripolsha' && war.occupied !== 'pripolsha';
  const mk = (icon, label, sub, fn) => {
    const t = document.createElement('div');
    t.className = 'stv-tile';
    t.innerHTML = '<div class="stv-ticon">' + icon + '</div><div class="stv-tname">' + label + '</div><div class="stv-tsub">' + sub + '</div>';
    t.addEventListener('click', fn);
    d.appendChild(t);
  };
  const cached = tvcState.cache[smartTvSt.pl];
  mk('📺', 'TVCable', noSig ? 'Нет сигнала' : (cached ? cached.length + ' каналов' : 'кабельное ТВ'), () => { smartViewName = 'tvcable'; smartTvRender(); });
  mk('📢', 'Новости', '12.0 Новости игры', () => {
    if (netRegion() === 'pripolsha' && war.occupied !== 'pripolsha') { showMsg('📺 Нет сигнала TVCable'); return; }
    smartTvClose();
    startNewsMode(smartObj);
    showMsg('📢 12.0 НОВОСТИ · C — след. канал');
  });
  mk('⚙️', 'Настройки', 'громкость · источник · Wi-Fi', () => { smartViewName = 'settings'; smartTvRender(); });
  smartView.appendChild(d);
  const info = document.createElement('div');
  info.className = 'stv-info';
  info.textContent = 'ULTRA TV 4K · SmartTSG 5.0 · ' + smartRegionName() + (noSig ? ' · 📺 Нет сигнала TVCable' : ' · 📺 TVCable: OK');
  smartView.appendChild(info);
}

function smartTvRenderTvc() {
  const noSig = netRegion() === 'pripolsha' && war.occupied !== 'pripolsha';
  const head = document.createElement('div');
  head.className = 'stv-plrow';
  for (const pl of TVCABLE_PLAYLISTS) {
    const b = document.createElement('button');
    b.className = 'stv-pl' + (pl.id === smartTvSt.pl ? ' act' : '');
    b.textContent = pl.name;
    b.addEventListener('click', () => { smartTvSt.pl = pl.id; smartTvSave(); smartTvRenderTvc(); });
    head.appendChild(b);
  }
  smartView.appendChild(head);
  const list = document.createElement('div');
  list.className = 'stv-chlist';
  smartView.appendChild(list);
  if (noSig) {
    list.innerHTML = '<div class="stv-off"><div class="stv-big">📺</div><div class="stv-t1">Нет сигнала TVCable</div><div class="stv-t2">В Припольше нет серверов TVCable. Кабель тянут только до Филекарле.</div></div>';
    return;
  }
  if (!smartTvSt.wifi) {
    list.innerHTML = '<div class="stv-off"><div class="stv-big">📡</div><div class="stv-t1">Нет Wi-Fi</div><div class="stv-t2">Включи Wi-Fi в Настройках Smart TV</div></div>';
    return;
  }
  list.innerHTML = '<div class="stv-load">📺 Каналы TVCable</div>';
  tvcFetch(smartTvSt.pl, (chs) => {
    if (smartViewName !== 'tvcable' || !smartObj) return;
    list.innerHTML = '';
    if (!chs) {
      list.innerHTML = '<div class="stv-off"><div class="stv-big">⚠️</div><div class="stv-t1">TVCable недоступен</div><div class="stv-t2">' + escHtml(tvcState.err || 'Серверы не отвечают') + '</div></div>';
      return;
    }
    if (!chs.length) {
      list.innerHTML = '<div class="stv-load">Плейлист пуст</div>';
      return;
    }
    for (let i = 0; i < chs.length; i++) {
      const ch = chs[i];
      const row = document.createElement('div');
      row.className = 'stv-ch' + (tvcState.cur && tvcState.cur.url === ch.url ? ' act' : '');
      row.innerHTML = '<span class="stv-chname">' + (i + 1) + '. ' + escHtml(ch.name) + '</span><span class="stv-chsub">' + escHtml(ch.group || '') + '</span>';
      row.addEventListener('click', () => tvcPlay(smartObj, ch));
      list.appendChild(row);
    }
  });
}

function smartTvRenderSettings() {
  const d = document.createElement('div');
  d.className = 'stv-set';
  const vol = document.createElement('div');
  vol.className = 'stv-row';
  vol.innerHTML = '<span>🔊 Громкость: <b id="stv-volnum">' + Math.round(smartTvSt.volume * 100) + '%</b></span>';
  const rng = document.createElement('input');
  rng.type = 'range';
  rng.min = 0;
  rng.max = 100;
  rng.value = Math.round(smartTvSt.volume * 100);
  rng.addEventListener('input', () => {
    smartTvSt.volume = rng.value / 100;
    smartTvSave();
    if (tvVideo) tvVideo.volume = smartTvSt.volume;
    const num = document.getElementById('stv-volnum');
    if (num) num.textContent = rng.value + '%';
  });
  vol.appendChild(rng);
  d.appendChild(vol);
  const srcRow = document.createElement('div');
  srcRow.className = 'stv-row';
  srcRow.innerHTML = '<span>🔌 Источник:</span>';
  const mkSrc = (label, act, fn) => {
    const b = document.createElement('button');
    b.className = 'stv-btn' + (act ? ' act' : '');
    b.textContent = label;
    b.addEventListener('click', fn);
    srcRow.appendChild(b);
  };
  mkSrc('📺 ТВ Cable', S.tvChan === 'tvcable', () => { smartViewName = 'tvcable'; smartTvRender(); });
  mkSrc('🔗 Видео-ссылка', S.tvChan === 'video', () => {
    setTvLink(smartObj);
    const p = parseVideo(smartObj.url);
    if (p) { smartTvClose(); startVideoMode(smartObj, p); }
  });
  mkSrc('🎮 Консоль', S.gameOn, () => {
    if (!nearestConsoleTo(smartObj)) { showMsg('⚠️ Рядом с ULTRA TV нет приставки (до 5 м)'); return; }
    smartTvClose();
    startGameMode(smartObj);
  });
  d.appendChild(srcRow);
  const wf = document.createElement('div');
  wf.className = 'stv-row';
  const wb = document.createElement('button');
  wb.className = 'stv-btn' + (smartTvSt.wifi ? ' act' : '');
  wb.textContent = smartTvSt.wifi ? '📶 Wi-Fi: ВКЛ (fg-Selo)' : '📶 Wi-Fi: ВЫКЛ';
  wb.addEventListener('click', () => {
    smartTvSt.wifi = !smartTvSt.wifi;
    smartTvSave();
    smartTvRenderSettings();
    showMsg(smartTvSt.wifi ? '📶 Wi-Fi подключён (fg-Selo)' : '📡 Wi-Fi отключён');
  });
  wf.appendChild(wb);
  d.appendChild(wf);
  const info = document.createElement('div');
  info.className = 'stv-info';
  info.textContent = 'Модель: ULTRA TV 4K · Прошивка: SmartTSG 5.0 · Сеть: ' + netName() + ' · Регион: ' + smartRegionName();
  d.appendChild(info);
  smartView.appendChild(d);
}

// ---------- Backpack (inventory) ----------
const bagOverlay = document.getElementById('bag-overlay');
const bagList = document.getElementById('bag-list');
const btnBag = document.getElementById('btn-bag');

function bagCount(id) {
  let n = 0;
  for (const o of objects) if (o.id === id) n++;
  return n;
}

function renderBag() {
  bagList.innerHTML = '';
  CATALOG.forEach((def, i) => {
    const n = bagCount(def.id);
    const row = document.createElement('div');
    row.className = 'bag-row' + (i === S.sel ? ' bsel' : '');
    const isW = !!def.weapon;
    row.innerHTML = `<span>${def.icon}</span><span>${def.name}</span><span class="cnt">${n && !isW ? '×' + n : ''}</span><span class="add">${isW ? '✋ ВЗЯТЬ' : '＋ ПОСТАВИТЬ'}</span>${n && !isW ? '<span class="rm">🗑</span>' : ''}`;
    row.addEventListener('click', () => {
      selectSlot(i);
      closeBag();
    });
    row.querySelector('.add').addEventListener('click', (e) => {
      e.stopPropagation();
      selectSlot(i);
      if (!isW) spawnSelected();
      renderBag();
    });
    const rm = row.querySelector('.rm');
    if (rm) rm.addEventListener('click', (e) => {
      e.stopPropagation();
      for (const o of objects.filter(o => o.id === def.id)) removeObject(o);
      renderBag();
      playPoof();
    });
    bagList.appendChild(row);
  });
  const FOOD_ICONS = { monster: '\ud83e\udd64', lime: '\ud83c\udf4b', limonad: '\ud83c\udf7e', grechka: '\ud83c\udf5a', rak: '\ud83e\udd80', hrumki: '\ud83e\udd54', energetic: '\u26a1' };
  if (typeof SHOP !== 'undefined') {
    const hdr = document.createElement('div');
    hdr.className = 'bag-row';
    hdr.style.cssText = 'justify-content:center;color:#8a847a;font-size:10px;letter-spacing:.2em;cursor:default;';
    hdr.innerHTML = '<span>\u2014 \u0415\u0414\u0410 \u0418 \u041d\u0410\u041f\u0418\u0422\u041a\u0418 \u2014</span>';
    bagList.appendChild(hdr);
    SHOP.filter(it => it.food).forEach(item => {
      const n = foodBag[item.id] || 0;
      const row = document.createElement('div');
      row.className = 'bag-row';
      const verb = (item.id === 'grechka' || item.id === 'rak' || item.id === 'hrumki') ? '\ud83c\udf2d \u0421\u042a\u0415\u0421\u0422\u0418' : '\ud83e\udd64 \u0412\u042b\u041f\u0418\u0422\u042c';
      row.innerHTML = '<span>' + (FOOD_ICONS[item.id] || '\u26a1') + '</span>' +
        '<span>' + item.name + '<br><small style="color:#8a847a;font-size:10px;">' + item.desc + '</small></span>' +
        '<span class="cnt">' + (n ? '\u00d7' + n : '\u2014') + '</span>' +
        '<span class="add">' + (n ? verb : '\ud83d\uded2 \u0432 \u043c\u0430\u0433\u0430\u0437\u0438\u043d\u0435') + '</span>';
      row.querySelector('.add').addEventListener('click', (e) => {
        e.stopPropagation();
        if ((foodBag[item.id] || 0) > 0) consumeFood(item);
        else showMsg('\ud83d\uded2 \u041a\u0443\u043f\u0438 \u0432 \u043c\u0430\u0433\u0430\u0437\u0438\u043d\u0435 \u0422\u0426 \u00ab\u041f\u0451\u0442\u0440\u00bb (\u043a\u043d\u043e\u043f\u043a\u0430 \u041c\u0410\u0413\u0410\u0417\u0418\u041d).');
        renderBag();
      });
      bagList.appendChild(row);
    });
  }
}

function openBag() {
  if (!S.started || S.bagOpen || S.driving) return;
  S.bagOpen = true;
  renderBag();
  bagOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
}

function closeBag() {
  if (!S.bagOpen) return;
  S.bagOpen = false;
  bagOverlay.classList.add('hidden');
  if (IS_TOUCH) {
    if (S.started) S.playing = true;
  } else {
    canvas.requestPointerLock();
  }
}

btnBag.addEventListener('touchstart', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (S.bagOpen) closeBag(); else openBag();
}, { passive: false });

document.getElementById('bag-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  openBag();
});

document.getElementById('exit-page-btn').addEventListener('click', () => {
  window.open('', '_self');
  window.close();
  setTimeout(() => location.reload(), 150);
});
function openDiscord() {
  try { window.open('https://discord.gg/FMuHhddR', '_blank'); } catch (e) {}
  showMsg('💬 Сообщество TSG Official — ссылка открыта в новой вкладке!');
}
document.getElementById('discord-btn').addEventListener('click', (e) => { e.stopPropagation(); openDiscord(); });
const dbtn2 = document.getElementById('discord-btn2');
if (dbtn2) dbtn2.addEventListener('click', (e) => { e.stopPropagation(); openDiscord(); });

document.getElementById('shop-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  playClick();
  openShop();
});

document.getElementById('shop-close').addEventListener('click', (e) => {
  e.stopPropagation();
  closeShop();
});

document.getElementById('memorial-close').addEventListener('click', (e) => {
  e.stopPropagation();
  closeMemorial();
});

document.getElementById('shop-overlay').addEventListener('click', (e) => {
  if (e.target.id === 'shop-overlay') closeShop();
});

document.getElementById('bag-close').addEventListener('click', (e) => {
  e.stopPropagation();
  closeBag();
});

bagOverlay.addEventListener('click', (e) => e.stopPropagation());

function exitToMenu() {
  if (S.bagOpen) closeBag();
  closePhone();
  stopTvScreen();
  if (S.driving) exitCar();
  S.sitting = null;
  S.dead = false;
  S.hp = 100;
  updateHpBar();
  deathOverlay.classList.add('hidden');
  saveLocal(true);
  S.playing = false;
  S.started = false;
  pauseOverlay.classList.add('hidden');
  hud.classList.add('hidden');
  menuOverlay.classList.remove('hidden');
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

document.getElementById('exit-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  exitToMenu();
});

pauseOverlay.addEventListener('click', () => {
  if (IS_TOUCH) {
    S.playing = true;
    pauseOverlay.classList.add('hidden');
  } else {
    canvas.requestPointerLock();
  }
});

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) {
    S.playing = true;
    pauseOverlay.classList.add('hidden');
  } else if (S.started) {
    S.playing = false;
    pauseOverlay.classList.remove('hidden');
  }
});

// ---------- Health / damage ----------
const hpFill = document.getElementById('hp-fill');
const hpNum = document.getElementById('hp-num');
const dmgEl = document.getElementById('dmg');
const deathOverlay = document.getElementById('death-overlay');

const DEATH_REASONS = {
  cop: '🔫 Тебя застрелила полиция',
  boom: '💥 Тебя взорвало',
  nuke: '☢️ Ядерка накрыла всё живое',
  god: '⚡ Божья кара покарала тебя',
  coma: '🫠 Кома: 39 банок Monster Drink',
};

function updateHpBar() {
  const p = Math.max(0, Math.min(100, S.hp));
  hpFill.style.width = p + '%';
  hpNum.textContent = Math.round(p);
  hpFill.style.background = p > 50
    ? 'linear-gradient(90deg, #3f9a3a, #6ac850)'
    : p > 25 ? 'linear-gradient(90deg, #c88a20, #e8b040)' : 'linear-gradient(90deg, #c83820, #e86830)';
}

function damagePlayer(amount, reason) {
  if (S.dead || !S.started) return;
  S.hp = Math.max(0, S.hp - amount);
  S.lastDmg = 0;
  updateHpBar();
  dmgEl.style.transition = 'none';
  dmgEl.style.opacity = 0.55;
  requestAnimationFrame(() => {
    dmgEl.style.transition = 'opacity 0.5s';
    dmgEl.style.opacity = 0;
  });
  if (S.hp <= 0) die(reason);
}

function die(reason) {
  if (S.dead) return;
  S.dead = true;
  S.playing = false;
  shootHeld = false;
  stopTvScreen();
  if (S.driving) exitCar();
  S.sitting = null;
  document.getElementById('death-reason').textContent = DEATH_REASONS[reason] || 'Ты погиб';
  deathOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  playThunder();
  S.shakeT = 0.6;
  const rb = document.getElementById('respawn-btn');
  if (rb) { rb.disabled = false; rb.textContent = 'ВОЗРОДИТЬСЯ'; }
}


function respawn() {
  S.hp = 100;
  S.dead = false;
  S.lastDmg = 99;
  updateHpBar();
  deathOverlay.classList.add('hidden');
  player.pos.copy(tileCenter(activeSpawn[0], activeSpawn[1]));
  player.pos.y = EYE_HEIGHT;
  player.vy = 0;
  player.onGround = true;
  if (IS_TOUCH) {
    S.playing = true;
  } else {
    try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
  }
  playClick();
}

document.getElementById('respawn-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  respawn();
});
deathOverlay.addEventListener('click', (e) => e.stopPropagation());

// ---------- Shooting ----------
let shootCd = 0;
let shootHeld = false;
let vmGroup = null;
let vmKick = 0;

const tracers = [];
function addTracer(a, b, color) {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const mat = new THREE.LineBasicMaterial({ color: color || 0xffd070, transparent: true, opacity: 0.9 });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  tracers.push({ line, t: 0.09 });
}

function updateTracers(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    tr.t -= dt;
    tr.line.material.opacity = Math.max(0, tr.t / 0.09) * 0.9;
    if (tr.t <= 0) {
      scene.remove(tr.line);
      tr.line.geometry.dispose();
      tr.line.material.dispose();
      tracers.splice(i, 1);
    }
  }
}

function updateViewmodel(dt) {
  const def = CATALOG[S.sel];
  const wid = def && def.weapon ? def.id : null;
  if (vmGroup && vmGroup.userData.wid !== wid) {
    camera.remove(vmGroup);
    vmGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    vmGroup = null;
  }
  if (wid && !vmGroup) {
    vmGroup = def.build();
    vmGroup.userData.wid = wid;
    vmGroup.position.set(0.26, -0.24, -0.45);
    camera.add(vmGroup);
  }
  if (vmGroup) {
    vmGroup.visible = S.started && !S.driving && !S.tvObj && !S.sitting && !S.dead;
    vmKick = Math.max(0, vmKick - dt * 7);
    vmGroup.position.z = -0.45 + vmKick * 0.07;
    vmGroup.rotation.x = vmKick * 0.08;
  }
}

function playShot(kind) {
  if (!AC) return;
  const t = AC.currentTime;
  const src = AC.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = kind === 'shotgun' ? 0.7 : kind === 'rifle' ? 1.3 : 1;
  const f = AC.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = kind === 'shotgun' ? 900 : 1600;
  const g = AC.createGain();
  g.gain.setValueAtTime(kind === 'shotgun' ? 0.42 : 0.3, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'shotgun' ? 0.25 : 0.12));
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t); src.stop(t + 0.3);
  const o = AC.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
  const g2 = AC.createGain();
  g2.gain.setValueAtTime(0.22, t);
  g2.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  o.connect(g2); g2.connect(master);
  o.start(t); o.stop(t + 0.14);
}

function hitNPC(n, dmg) {
  if (buffPowerT > 0) dmg = Math.round(dmg * 1.5); // бургер «Х»: +30 к силе
  if (n.type === 'bread') {
    if (n.downT > 0 || n.tripT > 0) return;
    breadBreak(n, 'Я дебил, но я сильный');
    return;
  }
  if (n.type === 'god') {
    showMsg('⚡ БОЖЬЯ КАРА НЕУБИВАЕМА!');
    playWhistle();
    if (smiteCd <= 0) smite(n);
    return;
  }
  if (n.type === 'boss5') { showMsg('🚫 Нельзя по-простому! Госзаказ: казнь в здании казни!'); return; }
  if (n.type === 'boss3' && !n.awake) wakeBoss3(n);
  n.hp = (n.hp === undefined ? 100 : n.hp) - dmg;
  if (n.hp <= 0) {
    killNPC(n);
  } else if (n.type === 'civ') {
    fleeFrom(n, player.pos.x, player.pos.z);
    panicPos.copy(player.pos);
    panicT = 2;
  }
}

function killNPC(n) {
  if (n.dead) return;
  n.dead = true;
  n.dieT = 2.2;
  playEek();
  playPoof();
  if (n.type === 'boss') {
    // миссия «Напади на босса»: государство одобряет — преступлением не считается
    const p = portalLoad();
    if (p.bossMission && !p.bossDone) {
      p.bossDone = true;
      portalSave(p);
      addCoins(1000);
      flashScreen();
      tsmAlert('ok', 'ПРЕЗИДЕНТ TSG', '🎯 МИССИЯ «НАПАДИ НА БОССА» — ВЫПОЛНЕНА', 'Босс ликвидирован в отеле «Третьякова», номер 1. ГОСУДАРСТВО ОДОБРЯЕТ ✅ — преступлением не считается, ареста не будет. Награда: 1000 монет.', true);
      showMsg('🎯 БОСС ЛИКВИДИРОВАН. Государство одобряет ✅');
    }
    return;
  }
  if (n.type === 'boss2') {
    // миссия «Второй Босс»: государство одобряет, наследство — 1 трлн монет
    const p = portalLoad();
    if (p.boss2Mission && !p.boss2Done) {
      p.boss2Done = true;
      portalSave(p);
      addCoins(1e12);
      flashScreen();
      tsmAlert('ok', 'ПРЕЗИДЕНТ TSG', '🎯 МИССИЯ «ВТОРОЙ БОСС» — ВЫПОЛНЕНА', 'Второй босс ликвидирован в Припольше, дом №4 (он даже не встал с кровати). ГОСУДАРСТВО ОДОБРЯЕТ ✅ — ареста не будет. Наследство: 1 000 000 000 000 монет (триллион). Жена и сын в порядке… наверное.', true);
      showMsg('💰 ТРИЛЛИОН ТВОЙ. Государство одобряет ✅');
    }
    return;
  }
  if (n.type === 'director') {
    addCoins(500);
    showMsg('🎯 Директор нейтрализован. МРСБ и СОБР одобряют ✅ (+500)');
    chaseState = 'done';
    chaseSession++;
    try { NEWS_ITEMS.unshift('ДИРЕКТОР НЕЙТРАЛИЗОВАН У МОРЯ ОСТА. МРСБ: «ДЕЛО ЗАКРЫТО».'); } catch (e) {}
    return;
  }
  if (n.type === 'boss2guard') {
    // охрану второго босса тоже можно — государство не против
    addCoins(50);
    showMsg('🔫 Охранник ликвидирован. Государство не против ✅ (+50)');
    return;
  }
  if (n.type === 'boss3guard') {
    addCoins(50);
    const others = npcs.filter(m => m.type === 'boss3guard' && m !== n && !m.fled);
    for (const m of others) m.fled = true;
    showMsg(n.fled ? '🔪 Догнал охранника по пути домой. Государство одобряет ✅' : '💀 Выстрел в голову! Охранник упал.');
    if (others.length) showMsg('🏃 Второй охранник побежал домой! Догони и убей ножом!');
    return;
  }
  if (n.type === 'boss3wife') {
    showMsg('🔫 Жена так и не поняла. Государство не против ✅');
    return;
  }
  if (n.type === 'boss3') {
    const p = portalLoad();
    if (!p.boss3Done) {
      p.boss3Done = true;
      portalSave(p);
      if (p.boss3Mission) {
        addCoins(3e12);
        flashScreen();
        tsmAlert('ok', 'ПРЕЗИДЕНТ TSG', '🎯 МИССИЯ «РЕЗНЯ НА 3 БОССА» — ВЫПОЛНЕНА', 'Третий босс выбрал «убьют» — и получил своё. Охрана: один — в голову, второй — догнан по пути домой. Жена так и не поняла. ГОСУДАРСТВО ОДОБРЯЕТ ✅. Наследство: 3 000 000 000 000 монет (по триллиону за босса).', true);
        showMsg('💀 РЕЗНЯ НА 3 БОССА ЗАВЕРШЕНА. +3 ТРЛН 💰');
      } else {
        showMsg('💀 Босс №3 мёртв. (Госзаказ не принят — награды нет)');
      }
    }
    return;
  }
  if (n.type === 'boss5') {
    const p = portalLoad();
    if (!p.boss5Done) {
      p.boss5Done = true;
      p.boss5Stage = 8;
      portalSave(p);
      if (p.boss5Mission) {
        addCoins(5e12);
        flashScreen();
        tsmAlert('ok', 'TSG Госпортал', '🎯 ГОСЗАКАЗ: БОСС 5 — ВЫПОЛНЕН', 'Казнь босса №5 приведена в исполнение. Государство благодарит тебя. +5 000 000 000 000 монет.');
        showMsg('💀 КАЗНЬ ПРИВЕДЕНА В ИСПОЛНЕНИЕ. +5 ТРЛН 💰');
      }
    }
    return;
  }
  if ((n.type === 'ksold' || n.type === 'psold') && war.side) {
    const isEnemy = (n.type === 'ksold') === (war.side === 'pripolsha');
    if (isEnemy) {
      if (n.type === 'ksold') war.k++; else war.p++;
      warSave();
      addCoins(200);
      showMsg('⚔️ Вражеский солдат уничтожен! +200 · счёт ' + war.k + ' : ' + war.p);
      warVictoryCheck();
    } else {
      showMsg('🫡 Своих не убивают! Военный трибунал уже выехал...');
      commitCrime();
    }
    war.respawn.push({ type: n.type, idx: n.respawnIdx, t: 12 });
    return;
  }
  addCoins(n.type === 'cop' ? 50 : 25);
  commitCrime();
  if (n.type === 'cop') commitCrime();
  panicPos.copy(n.mesh.position);
  panicT = 4;
}

function tryShoot() {
  if (S.dead || S.driving || S.sitting || S.tvObj) return;
  const def = CATALOG[S.sel];
  if (!def || !def.weapon) return;
  if (shootCd > 0) return;
  const w = WEAPONS[def.id];
  shootCd = w.rate;
  if (w.melee) {
    vmKick = 1;
    playShot('pistol');
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    let hit = false;
    for (const n of npcs) {
      if (n.dead) continue;
      const dx = n.mesh.position.x - player.pos.x, dz = n.mesh.position.z - player.pos.z;
      const dd = Math.hypot(dx, dz);
      if (dd < w.range && (dx * fwd.x + dz * fwd.z) > 0.35 * dd) { hitNPC(n, w.dmg); hit = true; }
    }
    for (const o of objects) {
      const dx = o.mesh.position.x - player.pos.x, dz = o.mesh.position.z - player.pos.z;
      const dd = Math.hypot(dx, dz);
      if (dd < w.range && (dx * fwd.x + dz * fwd.z) > 0.25 * dd) {
        if (o.tnt) { explode(o); return; }
        o.vel.addScaledVector(fwd, 7);
        o.vel.y = 3;
        hit = true;
      }
    }
    if (hit) S.shakeT = Math.max(S.shakeT || 0, 0.12);
    return;
  }
  if (w.chicken) {
    vmKick = 1;
    playCluck(true);
    fireChicken();
    return;
  }
  playShot(def.id === 'gun-shotgun' ? 'shotgun' : def.id === 'gun-rifle' ? 'rifle' : 'pistol');
  vmKick = 1;
  player.pitch = clamp(player.pitch + 0.012, -1.45, 1.45);
  S.shakeT = Math.max(S.shakeT || 0, 0.08);
  const origin = camera.position.clone();
  const baseDir = new THREE.Vector3();
  camera.getWorldDirection(baseDir);
  const targets = [...spawnedGroup.children];
  for (const n of npcs) if (!n.dead) targets.push(n.mesh);
  for (let p = 0; p < w.pellets; p++) {
    const dir = baseDir.clone();
    dir.x += rand(-w.spread, w.spread);
    dir.y += rand(-w.spread, w.spread);
    dir.z += rand(-w.spread, w.spread);
    dir.normalize();
    raycaster.set(origin, dir);
    raycaster.far = 80;
    const hits = raycaster.intersectObjects(targets, true);
    const end = origin.clone().addScaledVector(dir, 80);
    if (hits.length) {
      const h = hits[0];
      end.copy(h.point);
      let node = h.object;
      let npc = null;
      while (node) {
        npc = npcs.find(nn => nn.mesh === node && !nn.dead) || null;
        if (npc) break;
        node = node.parent;
      }
      if (npc) {
        hitNPC(npc, w.dmg);
      } else {
        let n2 = h.object;
        while (n2 && n2.parent !== spawnedGroup) n2 = n2.parent;
        const obj = objects.find(oo => oo.mesh === n2);
        if (obj) {
          if (obj.tnt) {
            explode(obj);
          } else {
            const push = dir.clone().setY(0.3).normalize();
            obj.vel.addScaledVector(push, 6);
            obj.vel.y += 2;
          }
        } else {
          playPoof();
        }
      }
    }
    const from = origin.clone().addScaledVector(dir, 0.9);
    from.y -= 0.12;
    addTracer(from, end);
  }
}

// ---------- Резиновые курицы (пистолет «Я дебил») ----------
const projectiles = [];
function fireChicken() {
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  const m = buildChicken(0.55);
  m.position.copy(camera.position).addScaledVector(dir, 0.6);
  scene.add(m);
  projectiles.push({ mesh: m, vel: dir.multiplyScalar(16), t: 2.5 });
}
function updateProjectiles(dt) {
  for (const p of [...projectiles]) {
    p.t -= dt;
    p.vel.y -= 9 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += dt * 9;
    let gone = p.t <= 0 || p.mesh.position.y < 0.05;
    if (!gone) {
      for (const n of npcs) {
        if (n.dead || n.downT > 0 || n.cluckT > 0) continue;
        if (n.state === 'flee') continue;
        if (n.mesh.position.distanceTo(p.mesh.position) < 5) fleeFrom(n, p.mesh.position.x, p.mesh.position.z);
      }
    }
    if (!gone) {
      for (const n of npcs) {
        if (n.dead) continue;
        _pj.copy(n.mesh.position);
        _pj.y += 1;
        if (p.mesh.position.distanceTo(_pj) < 1.15) { hitNPC(n, 6); playCluck(); gone = true; break; }
      }
    }
    if (gone) {
      scene.remove(p.mesh);
      projectiles.splice(projectiles.indexOf(p), 1);
    }
  }
}
const _pj = new THREE.Vector3();

// ---------- Монеты и магазин ----------
let coins = 300;
try { const sc = parseInt(localStorage.getItem('tsg-coins')); if (!isNaN(sc)) coins = sc; } catch (e) {}
const OWNED = { maniac: false, kuku: false, police: false, gerda: false };
try { Object.assign(OWNED, JSON.parse(localStorage.getItem('tsg-owned') || '{}')); } catch (e) {}
function saveCoins() { try { localStorage.setItem('tsg-coins', String(coins)); } catch (e) {} }
function addCoins(n) { coins += n; saveCoins(); updateCoinsHud(); }
function updateCoinsHud() {
  const el = document.getElementById('coins');
  if (el) el.textContent = '🪙 ' + coins;
}
let foodBag = {};
try { foodBag = JSON.parse(localStorage.getItem('tsg-foodbag')) || {}; } catch (e) {}
function saveFoodBag() { try { localStorage.setItem('tsg-foodbag', JSON.stringify(foodBag)); } catch (e) {} }
const SHOP = [
  { id: 'maniac', name: 'КОМБО «МАНЬЯК»', desc: 'маска + мачете + NPC в страхе', price: 1000 },
  { id: 'kuku', name: 'КОМБО «КУКУШНИК»', desc: 'костюм курицы + пистолет «Я дебил» (стреляет курицами)', price: 2000 },
  { id: 'police', name: 'КОМБО «ПОЛИЦИЯ»', desc: 'форма + пистолет + наручники (копы не трогают)', price: 3400 },
  { id: 'gerda', name: 'ГЕРДА ГОМБГУМ', desc: 'скин + дробовик + 1000 монет', price: 100, once: true },
  { id: 'mirror', name: '🪞 ЗЕРКАЛО ДЛЯ ДОМА', desc: 'Новое зеркало для дома в Стеклянном', price: 80 },
  { id: 'monster', name: '🥤 MONSTER DRINK', desc: 'ускорение 30 сек (39 банок = кома?)', price: 25, food: true },
  { id: 'lime', name: '🍋 LIME JUICE', desc: 'восстанавливает 50 HP', price: 15, food: true },
  { id: 'limonad', name: '🍾 ЛИМОНАД', desc: 'лёгкий бафф скорости 60 сек', price: 10, food: true },
  { id: 'grechka', name: '🍚 ГРЕЧКА', desc: 'восстановление +40 HP', price: 12, food: true },
  { id: 'rak', name: '🦀 РАК', desc: 'сытость +25 HP, но замедление 45 сек', price: 30, food: true },
  { id: 'hrumki', name: '🥔 ХРУМКИ', desc: 'чипсы. ХРУСТ привлекает полицию!', price: 8, food: true },
  { id: 'energetic', name: '\u26a1 \u042d\u041d\u0415\u0420\u0413\u0415\u0422\u0418\u041a', desc: '\u0441\u043a\u043e\u0440\u043e\u0441\u0442\u044c 45 \u0441\u0435\u043a + 10 HP', price: 20, food: true },
];
function giveItem(id) {
  const i = CATALOG.findIndex(d => d.id === id);
  if (i >= 0) selectSlot(i);
}
function saveOwned() { try { localStorage.setItem('tsg-owned', JSON.stringify(OWNED)); } catch (e) {} }
function buyCombo(item) {
  if (item.food) { buyFood(item); return; }
  if (item.id === 'mirror' && (!mopMirrorEvent || !mopMirrorEvent.canBuyMirror(player.pos))) {
    showMsg('🪞 Зеркало можно купить только после поломки и в магазине Купино.');
    return;
  }
  if (item.once && OWNED.gerda) { showMsg('🧴 Герда уже была. Одноразово!'); return; }
  if (OWNED[item.id]) { showMsg('Уже куплено!'); return; }
  if (coins < item.price) { showMsg('🪙 Не хватает монет: нужно ' + item.price + ', у тебя ' + coins); return; }
  coins -= item.price;
  OWNED[item.id] = true;
  saveCoins();
  saveOwned();
  updateCoinsHud();
  renderShop();
  playPoof();
  if (item.id === 'mirror') { mopMirrorEvent.markPurchased(); return; }
  if (item.id === 'maniac') { giveItem('machete'); showMsg('💀 МАНЬЯК! Мачете в рюкзаке. NPC тебя боятся!'); }
  if (item.id === 'kuku') { giveItem('pistol-debil'); showMsg('🐔 КУКУШНИК! Пистолет «Я дебил» — стреляет резиновыми курицами!'); }
  if (item.id === 'police') { giveItem('gun-pistol'); showMsg('👮 ПОЛИЦИЯ! Копы считают тебя своим. Пистолет в рюкзаке.'); }
  if (item.id === 'gerda') { addCoins(1000); giveItem('gun-shotgun'); showMsg('🧴 ГЕРДА ГОМБГУМ! +1000 монет и дробовик в рюкзаке!'); }
}
// ---------- Еда, напитки и эффекты (v1.5.0-beta) ----------
let monsterCans = 0;
try { monsterCans = parseInt(localStorage.getItem('tsg-monster')) || 0; } catch (e) {}
let buffSpeedT = 0, buffSpeedMul = 1, slowT = 0, comaT = 0;
function saveMonster() { try { localStorage.setItem('tsg-monster', String(monsterCans)); } catch (e) {} }
function buyFood(item) {
  if (coins < item.price) { showMsg('🧅 Недостаточно монет: нужно ' + item.price + ', у тебя ' + coins); return; }
  coins -= item.price;
  saveCoins();
  updateCoinsHud();
  playPop();
  foodBag[item.id] = (foodBag[item.id] || 0) + 1;
  saveFoodBag();
  showMsg('\ud83d\uded2 ' + item.name + ' \u2014 \u0432 \u0440\u044e\u043a\u0437\u0430\u043a\u0435! \u041e\u0442\u043a\u0440\u043e\u0439 \u0440\u044e\u043a\u0437\u0430\u043a (B), \u0447\u0442\u043e\u0431\u044b \u0443\u043f\u043e\u0442\u0440\u0435\u0431\u0438\u0442\u044c.');
  renderShop();
}
function consumeFood(item) {
  if (!foodBag[item.id]) { showMsg('\u26a0\ufe0f \u042d\u0442\u043e\u0433\u043e \u043d\u0435\u0442 \u0432 \u0440\u044e\u043a\u0437\u0430\u043a\u0435.'); return; }
  foodBag[item.id]--;
  if (foodBag[item.id] <= 0) delete foodBag[item.id];
  saveFoodBag();
  if (item.id === 'energetic') {
    buffSpeedT = 45; buffSpeedMul = 1.4;
    S.hp = Math.min(100, S.hp + 10); updateHpBar();
    showMsg('\u26a1 \u042d\u041d\u0415\u0420\u0413\u0415\u0422\u0418\u041a! +10 HP \u0438 \u0431\u043e\u0434\u0440\u043e\u0441\u0442\u044c \u043d\u0430 45 \u0441\u0435\u043a. \u0421\u0435\u0440\u0434\u0446\u0435 \u0441\u0442\u0443\u0447\u0438\u0442!');
  }
  if (item.id === 'monster') {
    monsterCans++;
    saveMonster();
    buffSpeedT = 30;
    buffSpeedMul = 1.55;
    if (monsterCans >= 39) {
      monsterCans = 0;
      saveMonster();
      comaT = 6;
      showMsg('🫠 39 БАНОК MONSTER... МИР ПЛАВИТСЯ. ТЫ ПАДАЕШЬ БЕЗ СОЗНАНИЯ.');
      tsmAlert('crit', 'СКОРАЯ TSGES', '🫠 КОМА', 'Пациент выпил 39 банок Monster Drink. Зафиксирована кома.', false);
    } else {
      showMsg('🥤 Monster Drink! Ускорение 30 сек. Банок выпито: ' + monsterCans + '/39' + (monsterCans >= 30 ? ' ⚠️ сердце колотится...' : ''));
    }
  }
  if (item.id === 'lime') { S.hp = Math.min(100, S.hp + 50); updateHpBar(); showMsg('🍋 Lime Juice! +50 HP. Кисленько.'); }
  if (item.id === 'limonad') { buffSpeedT = 60; buffSpeedMul = 1.2; showMsg('🍾 Лимонад! Лёгкий бафф скорости на 60 сек.'); }
  if (item.id === 'grechka') { S.hp = Math.min(100, S.hp + 40); updateHpBar(); showMsg('🍚 Гречка! +40 HP. Сыт и доволен.'); }
  if (item.id === 'rak') { S.hp = Math.min(100, S.hp + 25); slowT = 45; updateHpBar(); showMsg('🦀 Рак! Сытость +25 HP, но ползёшь как черепаха (45 сек).'); }
  if (item.id === 'hrumki') {
    S.hp = Math.min(100, S.hp + 10);
    updateHpBar();
    commitCrime();
    showMsg('🥔 ХРУМ-ХРУМ-ХРУМ!!! Хруст было слышно на всю улицу...');
    tsmAlert('info', 'ПОЛИЦИЯ КУПИНО', '📢 ЖАЛОБА НА ШУМ', 'Датчики зафиксировали хруст чипсов. Патруль выехал на вызов.', false);
  }
  renderShop();
}
function renderShop() {
  const list = document.getElementById('shop-list');
  if (!list) return;
  list.innerHTML = '';
  for (const item of SHOP) {
    const row = document.createElement('div');
    row.className = 'bag-row';
    const owned = !item.food && (OWNED[item.id] || (item.once && OWNED.gerda));
    row.innerHTML = '<span>' + (item.id === 'maniac' ? '💀' : item.id === 'kuku' ? '🐔' : item.id === 'police' ? '👮' : item.id === 'mirror' ? '🪞' : '🧴') + '</span>' +
      '<span>' + item.name + '<br><small style="color:#8a847a;font-size:10px;">' + item.desc + '</small></span>' +
      '<span class="cnt">' + (owned ? '✅' : '🪙' + item.price) + '</span>' +
      '<span class="add">' + (owned ? 'КУПЛЕНО' : 'КУПИТЬ') + '</span>';
    row.querySelector('.add').addEventListener('click', (e) => { e.stopPropagation(); buyCombo(item); });
    list.appendChild(row);
  }
  const cb = document.getElementById('shop-coins');
  if (cb) cb.textContent = '🪙 ' + coins;
}
function openShop() {
  if (!S.started) return;
  renderShop();
  document.getElementById('shop-overlay').classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  S.playing = false;
}
function closeShop() {
  document.getElementById('shop-overlay').classList.add('hidden');
  if (IS_TOUCH) { if (S.started) S.playing = true; }
  else { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
}

// ---------- Пасхалка ОЗОЗОЗОЗ ----------
let ozCd = 0;
function ozLocal() {
  for (const n of npcs) {
    if (n.type === 'god') continue;
    n.state = 'cluck';
    n.cluckT = 10;
    n.cluckCd = 0.15;
    n.cluckAnimT = 0;
  }
  S.staticT = Math.max(S.staticT || 0, 10);
  playCluck();
  showMsg('📼 ОЗОЗОЗОЗ!!! ВЕСЬ МИР ЗАКУДАХТАЛ! (VHS-режим)');
}
function ozoz() {
  if (ozCd > 0) { showMsg('ОЗОЗОЗОЗ перезаряжается (' + Math.ceil(ozCd) + ' с)'); return; }
  ozCd = 15;
  ozLocal();
  mpBroadcast({ t: 'oz' });
}
window.ozoz = ozoz;
let ozBuf = '';

// ---------- Multiplayer (P2P) ----------
const mpOverlay = document.getElementById('mp-overlay');
const MP = { peer: null, conns: [], host: false, active: false, code: '', remotes: new Map(), sendT: 0 };
let mpQuiet = false;

let mpLibState = 0;
const mpLibCbs = [];
function mpLib(cb) {
  if (window.Peer) return cb(true);
  mpLibCbs.push(cb);
  if (mpLibState === 1) return;
  mpLibState = 1;
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
  s.onload = () => { mpLibState = 2; mpLibCbs.forEach(f => f(window.Peer ? true : false)); mpLibCbs.length = 0; };
  s.onerror = () => { mpLibState = 0; mpLibCbs.forEach(f => f(false)); mpLibCbs.length = 0; };
  document.head.appendChild(s);
}

const MP_ICE = { config: { iceServers: [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  { urls: 'stun:stun1.l.google.com:19302' },
] } };

function mpStatus(t) { const el = document.getElementById('mp-status'); if (el) el.textContent = t; }

function mpGenCode() {
  const ab = new Uint8Array(5);
  crypto.getRandomValues(ab);
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(ab, b => abc[b % abc.length]).join('');
}

function mpEnsureRemote(pid) {
  let r = MP.remotes.get(pid);
  if (r) return r;
  const mesh = buildHumanoid({ shirt: 0x7a3cc9, pants: 0x1e2a4a, cap: 0x30104a });
  scene.add(shadowify(mesh));
  r = { mesh, tx: null, ty: 0, tz: 0, yaw: 0, seen: performance.now(), walkT: 0 };
  MP.remotes.set(pid, r);
  return r;
}

function mpRemoveRemote(pid) {
  const r = MP.remotes.get(pid);
  if (!r) return;
  scene.remove(r.mesh);
  r.mesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  MP.remotes.delete(pid);
}

function mpBroadcast(msg) {
  if (!MP.active) return;
  for (const c of MP.conns) {
    if (c.open) { try { c.send(msg); } catch (e) {} }
  }
}

function mpAddObject(id, x, y, z, ry, uid) {
  if (uid && objects.some(o => o.uid === uid)) return;
  const def = CATALOG.find(d => d.id === id);
  if (!def) return;
  const o = addSpawned(def, x, y || 0, z, ry || 0, uid);
  o.remote = true;
}

function mpUseMap(map) {
  if (!MAPS[map] || map === S.map) return;
  S.map = map;
  buildWorld(S.map);
  mapnameEl.textContent = MAPS[S.map].name.toUpperCase();
  document.querySelectorAll('.map-card').forEach(c => c.classList.toggle('selected', c.dataset.map === S.map));
}

function mpOnData(d, c) {
  if (!d || typeof d !== 'object') return;
  if (d.t === 'init') {
    if (MP.host) return;
    mpUseMap(d.map);
    S.night = !!d.night;
    applyAtmosphere();
    mpQuiet = true;
    for (const o of [...objects]) removeObject(o);
    mpQuiet = false;
    for (const od of (d.objs || [])) mpAddObject(od.id, od.x, od.y, od.z, od.ry, od.uid);
    if (!S.started) startGame();
    else showMsg('🎮 Мир синхронизирован');
  } else if (d.t === 'st') {
    if (!Array.isArray(d.p) || d.p.length < 3) return;
    const r = mpEnsureRemote(c.peer);
    r.tx = d.p[0]; r.ty = d.p[1]; r.tz = d.p[2]; r.yaw = d.y; r.seen = performance.now();
  } else if (d.t === 'spawn') {
    mpAddObject(d.id, d.x, d.y, d.z, d.ry, d.uid);
  } else if (d.t === 'rm') {
    const o = objects.find(oo => oo.uid === d.uid);
    if (o) removeObject(o);
  } else if (d.t === 'map') {
    if (!MP.host) { mpUseMap(d.map); showMsg('🗺 Хост сменил карту'); }
  } else if (d.t === 'boom') {
    const spec = BOMBS[d.id] || BOMBS.tnt;
    const p = new THREE.Vector3(d.x, 1, d.z);
    playBoom();
    S.shakeT = Math.max(S.shakeT || 0, spec.shake);
    if (spec.nuke) {
      playThunder();
      flashScreen();
      nukeDevastation(p, Math.hypot(GW * TILE, GH * TILE));
    } else {
      const flash = new THREE.PointLight(0xffa040, spec.flash, spec.flashDist, 1.5);
      flash.position.copy(p).setY(1.5);
      worldGroup.add(flash);
      setTimeout(() => { if (worldGroup) worldGroup.remove(flash); }, 160);
      for (const o of [...objects]) {
        if (o.mesh.position.distanceTo(p) < spec.radius) removeObject(o);
      }
    }
  } else if (d.t === 'shout') {
    playScream();
    let sc = 0;
    for (const n of npcs) {
      if (n.type === 'god') continue;
      if (Math.hypot(n.mesh.position.x - d.x, n.mesh.position.z - d.z) > 20) continue;
      n.state = 'cluck';
      n.cluckT = 10;
      n.cluckCd = rand(0.05, 0.4);
      n.cluckAnimT = 0;
      sc++;
    }
    if (sc) showMsg('📢 Кто-то крикнул рядом! КУДАХ-КУДАХ! 🐔');
  } else if (d.t === 'oz') {
    ozLocal();
  } else if (d.t === 'genboom') {
    doGeneratorBoom();
  } else if (d.t === 'hack') {
    hackTSGESLocal();
  } else if (d.t === 'bye') {
    mpRemoveRemote(c.peer);
  }
}

function mpHost(retry) {
  if (mpClosed()) { mpStatus('🛑 Мультиплеер закрыт с 04.12.2025'); return; }
  mpLib(ok => {
    if (!ok) return mpStatus('⚠️ Не удалось загрузить сетевую библиотеку. Проверь интернет.');
    if (MP.peer) { try { MP.peer.destroy(); } catch (e) {} }
    MP.conns = [];
    MP.host = true; MP.active = true;
    for (const pid of [...MP.remotes.keys()]) mpRemoveRemote(pid);
    MP.code = mpGenCode();
    document.getElementById('mp-code').textContent = '...';
    mpStatus('Создание игры...');
    const peer = new Peer('tsg-' + MP.code.toLowerCase(), MP_ICE);
    MP.peer = peer;
    let opened = false;
    peer.on('open', () => {
      opened = true;
      mpStatus('✅ Игра создана! Отправь код другу — он вводит его и жмёт «Подключиться»');
      document.getElementById('mp-code').textContent = 'КОД: ' + MP.code;
      playClick();
    });
    peer.on('connection', c => {
      MP.conns.push(c);
      c.on('open', () => {
        c.send({ t: 'init', map: S.map, night: S.night, objs: objects.map(o => ({ id: o.id, x: +o.mesh.position.x.toFixed(2), y: +o.mesh.position.y.toFixed(2), z: +o.mesh.position.z.toFixed(2), ry: +o.mesh.rotation.y.toFixed(2), uid: o.uid })) });
        mpStatus('✅ Игрок подключился! Можно играть');
        playClick();
      });
      c.on('data', d => mpOnData(d, c));
      c.on('close', () => {
        MP.conns = MP.conns.filter(x => x !== c);
        mpRemoveRemote(c.peer);
        mpStatus('Игрок отключился');
      });
      c.on('error', () => {});
    });
    peer.on('error', e => {
      if (e.type === 'unavailable-id' && !(retry > 2)) {
        try { peer.destroy(); } catch (err) {}
        mpHost((retry || 0) + 1);
        return;
      }
      if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') {
        mpStatus('⚠️ Сервер связи недоступен. Проверь интернет (или VPN) и нажми «Создать игру» ещё раз');
      } else {
        mpStatus('⚠️ Ошибка сети: ' + (e.type || 'неизвестно'));
      }
    });
    setTimeout(() => {
      if (!opened && MP.peer === peer) mpStatus('⚠️ Сервер связи не отвечает. Проверь интернет и нажми «Создать игру» ещё раз');
    }, 12000);
  });
}

function mpJoin(codeRaw) {
  if (mpClosed()) { mpStatus('🛑 Мультиплеер закрыт с 04.12.2025'); return; }
  const code = String(codeRaw || '').trim().toUpperCase();
  if (code.length < 4) return mpStatus('⚠️ Введи код игры (5 символов)');
  mpLib(ok => {
    if (!ok) return mpStatus('⚠️ Не удалось загрузить сетевую библиотеку. Проверь интернет.');
    if (MP.peer) { try { MP.peer.destroy(); } catch (e) {} }
    MP.conns = [];
    MP.host = false; MP.active = true;
    for (const pid of [...MP.remotes.keys()]) mpRemoveRemote(pid);
    mpStatus('Подключение к ' + code + '...');
    const peer = new Peer(MP_ICE);
    MP.peer = peer;
    let opened = false;
    peer.on('open', () => {
      const c = peer.connect('tsg-' + code.toLowerCase(), { reliable: true });
      MP.conns = [c];
      c.on('open', () => { opened = true; mpStatus('✅ Подключено!'); playClick(); });
      c.on('data', d => mpOnData(d, c));
      c.on('close', () => { mpStatus('⚠️ Соединение потеряно'); mpRemoveRemote(c.peer); });
      c.on('error', () => mpStatus('⚠️ Ошибка подключения'));
    });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') mpStatus('⚠️ Игра с таким кодом не найдена');
      else mpStatus('⚠️ Ошибка сети: ' + (e.type || 'неизвестно'));
    });
    setTimeout(() => { if (!opened && MP.active && !MP.host) mpStatus('⚠️ Хост не отвечает. Проверь код.'); }, 9000);
  });
}

function mpLeave() {
  mpBroadcast({ t: 'bye' });
  for (const pid of [...MP.remotes.keys()]) mpRemoveRemote(pid);
  MP.conns = [];
  MP.active = false; MP.host = false;
  if (MP.peer) { try { MP.peer.destroy(); } catch (e) {} MP.peer = null; }
  document.getElementById('mp-code').textContent = '—';
  mpStatus('Офлайн');
}

function mpUpdate(dt) {
  if (!MP.active) return;
  MP.sendT -= dt;
  if (MP.sendT <= 0) {
    MP.sendT = 0.1;
    mpBroadcast({ t: 'st', p: [+player.pos.x.toFixed(2), +player.pos.y.toFixed(2), +player.pos.z.toFixed(2)], y: +player.yaw.toFixed(2) });
  }
  const now = performance.now();
  const k = Math.min(1, dt * 12);
  for (const [pid, r] of MP.remotes) {
    if (now - r.seen > 10000) { mpRemoveRemote(pid); continue; }
    if (r.tx === null) continue;
    const dx = r.tx - r.mesh.position.x, dz = r.tz - r.mesh.position.z;
    const moving = Math.hypot(dx, dz) > 0.05;
    r.mesh.position.x += dx * k;
    r.mesh.position.y += (r.ty - r.mesh.position.y) * k;
    r.mesh.position.z += dz * k;
    r.mesh.rotation.y = lerpAngle(r.mesh.rotation.y, r.yaw + Math.PI, k);
    r.walkT += dt * (moving ? 9 : 0);
    const L = r.mesh.userData.limbs;
    if (L) {
      const sw = moving ? Math.sin(r.walkT) * 0.7 : 0;
      L.legL.rotation.x = sw; L.legR.rotation.x = -sw;
      L.armL.rotation.x = -sw * 0.7; L.armR.rotation.x = sw * 0.7;
    }
  }
}

window.addEventListener('pagehide', () => mpBroadcast({ t: 'bye' }));

const MP_CLOSE_DATE = new Date(2025, 11, 4);
function mpClosed() { return new Date() >= MP_CLOSE_DATE; }
function mpOpenOverlay() {
  if (mpClosed()) {
    playThunder();
    flashScreen();
    showMsg('🛑 МУЛЬТИПЛЕЕР ЗАКРЫТ С 04.12.2025. Серверы связи TSG отключены.');
    return;
  }
  mpOverlay.classList.remove('hidden');
}
document.getElementById('mp-btn').addEventListener('click', (e) => { e.stopPropagation(); mpOpenOverlay(); });
document.getElementById('mp-btn2').addEventListener('click', (e) => { e.stopPropagation(); mpOpenOverlay(); });
document.getElementById('mp-close').addEventListener('click', (e) => { e.stopPropagation(); mpOverlay.classList.add('hidden'); });
document.getElementById('mp-host').addEventListener('click', (e) => { e.stopPropagation(); playClick(); mpHost(0); });
document.getElementById('mp-copy').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!MP.code) return;
  const txt = MP.code;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => mpStatus('📋 Код скопирован: ' + txt)).catch(() => mpStatus('Код: ' + txt));
  } else {
    mpStatus('Код: ' + txt);
  }
});
document.getElementById('mp-join').addEventListener('click', (e) => { e.stopPropagation(); playClick(); mpJoin(document.getElementById('mp-join-code').value); });
document.getElementById('mp-leave').addEventListener('click', (e) => { e.stopPropagation(); mpLeave(); });
document.getElementById('mp-join-code').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.code === 'Enter') mpJoin(e.target.value);
});
mpOverlay.addEventListener('click', (e) => e.stopPropagation());

// ---------- Settings UI ----------
const settingsOverlay = document.getElementById('settings-overlay');
const soundEl = document.getElementById('set-sound');
const soundValEl = document.getElementById('set-sound-val');

function refreshSettingsUI() {
  soundEl.value = SET.sound;
  soundValEl.textContent = SET.sound + '%';
  document.querySelectorAll('#set-gfx button').forEach(b => b.classList.toggle('on', b.dataset.g === SET.gfx));
  document.querySelectorAll('#set-police button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === SET.police));
  document.querySelectorAll('#set-static button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === SET.staticFx));
}

function openSettings() {
  refreshSettingsUI();
  settingsOverlay.classList.remove('hidden');
  if (!IS_TOUCH && document.pointerLockElement === canvas) document.exitPointerLock();
  if (S.started) S.playing = false;
}

function closeSettings() {
  settingsOverlay.classList.add('hidden');
  if (!S.started) return;
  if (IS_TOUCH) {
    S.playing = true;
    pauseOverlay.classList.add('hidden');
  } else {
    try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
  }
}

soundEl.addEventListener('input', () => {
  SET.sound = +soundEl.value;
  soundValEl.textContent = SET.sound + '%';
  applySettings();
});
soundEl.addEventListener('keydown', (e) => e.stopPropagation());
soundEl.addEventListener('click', (e) => e.stopPropagation());
document.querySelectorAll('#set-gfx button').forEach(b => b.addEventListener('click', (e) => {
  e.stopPropagation();
  SET.gfx = b.dataset.g;
  applySettings();
  refreshSettingsUI();
  playClick();
}));
document.querySelectorAll('#set-police button').forEach(b => b.addEventListener('click', (e) => {
  e.stopPropagation();
  SET.police = b.dataset.v === '1';
  applySettings();
  refreshSettingsUI();
  playClick();
}));
document.querySelectorAll('#set-static button').forEach(b => b.addEventListener('click', (e) => {
  e.stopPropagation();
  SET.staticFx = b.dataset.v === '1';
  applySettings();
  refreshSettingsUI();
  playClick();
}));
document.getElementById('set-close').addEventListener('click', (e) => { e.stopPropagation(); closeSettings(); });
settingsOverlay.addEventListener('click', (e) => e.stopPropagation());
document.getElementById('settings-btn').addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });
document.getElementById('settings-btn2').addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });

// ---------- Новогодний эффект v3.0.0: безопасный 3D-фейерверк ----------
// Только визуальные частицы в игровом мире; без реальной пиротехники.
const tsgNewYearParticles = [];
let tsgNewYearTimer = 3.5;
const tsgNewYearColors = [0xffd34e, 0xff5d73, 0x55d8ff, 0x9b7bff, 0x75ed9b, 0xffffff];
// ===== ПРОКЛЯТАЯ КАССЕТА (СЕЗОН 2 · ЧАСТЬ 7) =====
let curseOn = false, curseSt = 0, curseAfterT = 0, curseOverlay = null;
function nearCursedCassette() {
  if (S.map !== 'world') return false;
  const o = worldGroup.children.find(m => m.name === 'cursed-cassette');
  if (!o) return false;
  return Math.hypot(player.pos.x - o.position.x, player.pos.z - o.position.z) < 3.4;
}
function playCurseTone() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(220, t);
  o.frequency.exponentialRampToValueAtTime(38, t + 5.6);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.22, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 6);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 6.1);
}
function playCurseBlip() {
  if (!AC) return;
  const t = AC.currentTime;
  const o = AC.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(66, t);
  const g = AC.createGain();
  g.gain.setValueAtTime(0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + 0.3);
}
function useCursedCassette() { startCurseCutscene(); }
function startCurseCutscene() {
  S.playing = false;
  playCurseTone();
  if (!curseOverlay) {
    curseOverlay = document.createElement('div');
    curseOverlay.style.cssText = 'position:fixed;inset:0;z-index:9998;background:#000;display:none;';
    const cv = document.createElement('canvas');
    cv.width = 480; cv.height = 300;
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;';
    curseOverlay.appendChild(cv);
    document.body.appendChild(curseOverlay);
    curseOverlay._cv = cv; curseOverlay._ctx = cv.getContext('2d');
  }
  curseOverlay.style.display = 'block';
  curseSt = 0; curseOn = true;
}
function updateCurse(dt) {
  curseSt += dt;
  const cv = curseOverlay && curseOverlay._cv;
  if (cv) {
    const c = curseOverlay._ctx, W = cv.width, H = cv.height;
    const img = c.createImageData(W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.random() * 90;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    c.fillStyle = 'rgba(0,0,0,0.25)';
    for (let y = 0; y < H; y += 3) c.fillRect(0, y, W, 1);
    const k = Math.min(1, Math.max(0, (curseSt - 2.2) / 3.4));
    if (k > 0) {
      const h = 40 + k * 300, w = h * 0.32;
      c.fillStyle = '#050508';
      c.beginPath();
      c.arc(W / 2, H - h, w * 0.42, 0, Math.PI * 2); c.fill();
      c.fillRect(W / 2 - w * 0.42, H - h, w * 0.84, h);
    }
    if (curseSt > 2 || Math.floor(curseSt * 8) % 2 === 0) {
      c.fillStyle = '#cfd4ff'; c.font = 'bold 22px monospace'; c.textAlign = 'center';
      c.fillText('ПРОКЛЯТАЯ КАССЕТА', W / 2, 40);
    }
    c.fillStyle = '#ff5a5a'; c.font = '14px monospace'; c.textAlign = 'center';
    c.fillText('20.12.2026 12:56:09 · ЗАПИСЬ НЕ ДОЛЖНА СУЩЕСТВОВАТЬ', W / 2, 64);
    if (k > 0.85) {
      c.fillStyle = '#fff'; c.font = 'bold 30px monospace';
      c.fillText('ОН ВИДИТ ТЕБЯ', W / 2, H / 2);
    }
  }
  if (curseSt > 6.2) {
    curseOn = false;
    curseOverlay.style.display = 'none';
    curseAfterT = 60;
    S.playing = true;
    flashScreen();
    S.shakeT = Math.max(S.shakeT, 0.6);
    tsmAlert('crit', '12.0 · АРХИВ', '📼 ПРОКЛЯТАЯ КАССЕТА', 'Ты посмотрел запись 20.12.2026 12:56:09 с камер ТЦ «Пётр». Проклятие активно 60 секунд. Силуэт знает, где ты.', true);
    try { NEWS_ITEMS.unshift('ПРОКЛЯТАЯ КАССЕТА: запись 20.12.2026 найдена у камер ТЦ «Пётр» · зритель проклят · 12.0 не рекомендует смотреть'); } catch (e) {}
  }
}
function updateCurseAfter(dt) {
  if (curseAfterT <= 0) return;
  const prev = curseAfterT;
  curseAfterT -= dt;
  if (prev > 20 && Math.floor(prev) % 7 === 0 && Math.floor(curseAfterT) < Math.floor(prev)) {
    flashScreen();
    S.shakeT = Math.max(S.shakeT, 0.5);
    playCurseBlip();
    if (Math.random() < 0.5) showMsg('📼 кассета шепчет: «ЗА ЗАПИСЬ.»');
    else showMsg('📼 силуэт уже был здесь... сзади. шутка. наверное.');
  }
  if (curseAfterT <= 0) showMsg('📼 проклятие кассеты ослабло... пока что.');
}
function updateNewYearFirework(dt) {
  tsgNewYearTimer -= dt;
  if (tsgNewYearTimer <= 0) {
    tsgNewYearTimer = 10 + Math.random() * 5;
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
    const center = camera.position.clone().addScaledVector(forward, 27);
    center.y = Math.max(center.y + 13, 18);
    const color = tsgNewYearColors[Math.floor(Math.random() * tsgNewYearColors.length)];
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
    const geo = new THREE.SphereGeometry(0.105, 6, 5);
    for (let i = 0; i < 30; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(center);
      scene.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const z = Math.random() * 2 - 1;
      const spread = 4.2 + Math.random() * 3.2;
      const flat = Math.sqrt(1 - z * z);
      tsgNewYearParticles.push({
        mesh,
        geo,
        vx: Math.cos(a) * flat * spread,
        vy: z * spread + 1.4,
        vz: Math.sin(a) * flat * spread,
        life: 1.45 + Math.random() * 0.35,
        maxLife: 1.8
      });
    }
    if (typeof playPop === 'function') playPop();
  }
  for (let i = tsgNewYearParticles.length - 1; i >= 0; i--) {
    const p = tsgNewYearParticles[i];
    p.life -= dt;
    p.vy -= 5.2 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
    p.mesh.scale.setScalar(Math.max(0.05, p.life / p.maxLife));
    if (p.life <= 0) {
      scene.remove(p.mesh);
      tsgNewYearParticles.splice(i, 1);
      // освобождаем GPU-ресурсы залпа, когда умерла его последняя частица
      if (!tsgNewYearParticles.some(q => q.geo === p.geo)) {
        p.geo.dispose();
        p.mesh.material.dispose();
      }
    }
  }
}

// ---------- Main loop ----------
let lastT = performance.now();
let fpsAcc = 0, fpsN = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  pollGamepad();

  if (S.started) {
    if (S.playing) {
      if (S.driving) {
        document.body.classList.add('driving');
        carArrowsEl.classList.add('on');
        updateCar(dt);
        const obj = S.driving;
        const fx = Math.sin(carState.heading), fz = Math.cos(carState.heading);
        const target = new THREE.Vector3(obj.mesh.position.x - fx * 7.5, 3.4, obj.mesh.position.z - fz * 7.5);
        camera.position.lerp(target, 1 - Math.pow(0.001, dt));
        camera.lookAt(obj.mesh.position.x, 1.2, obj.mesh.position.z);
        playerLight.position.copy(camera.position);
        promptEl.textContent = 'E — выйти из машины';
        promptEl.style.opacity = 1;
      } else {
        document.body.classList.remove('driving');
        carArrowsEl.classList.remove('on');
        updatePlayer(dt);
        updateTrains(dt);
        const near = nearestCar(IS_TOUCH ? 9 : undefined);
        const aim = near ? null : findAimed();
        const tvAim = aim && aim.tv ? aim : null;
        const conAim = aim && aim.console ? aim : null;
        const seatAim = aim && aim.seat ? aim : null;
        if (S.sitting) {
          promptEl.textContent = IS_TOUCH ? '📺 — спать · ➕ — встать' : 'C — спать · Space — встать';
          promptEl.style.opacity = 1;
        } else if (near) {
          promptEl.textContent = IS_TOUCH ? '🚗 — сесть в машину' : 'E — сесть в машину';
          promptEl.style.opacity = 1;
        } else if (seatAim) {
          promptEl.textContent = IS_TOUCH ? '📺 — сесть на диван' : 'C — сесть на диван';
          promptEl.style.opacity = 1;
        } else if (nearGenLever() && !genBoomed) {
          promptEl.textContent = IS_TOUCH ? '📺 — рычаг: ПЕРЕГРУЗКА ⚠' : 'E — рычаг: ПЕРЕГРУЗКА ГЕНЕРАТОРА ⚠';
          promptEl.style.opacity = 1;
        } else if (tvAim) {
          promptEl.textContent = tvAim.url
            ? (IS_TOUCH ? '📺 — каналы · 🔗 — ссылка' : 'C — каналы (видео/12.0/понг) · V — ссылка')
            : (IS_TOUCH ? '📺 — каналы · 🔗 — ссылка' : 'C — каналы (12.0 НОВОСТИ/понг) · V — ссылка (YouTube/mp4)');
          promptEl.style.opacity = 1;
        } else if (conAim) {
          const tvForCon = nearestTvTo(conAim);
          promptEl.textContent = tvForCon
            ? (IS_TOUCH ? '📺 — играть на приставке' : 'C — играть на приставке')
            : (IS_TOUCH ? 'Поставь рядом телевизор (до 5 м)' : 'Поставь приставку рядом с ТВ (до 5 м)');
          promptEl.style.opacity = 1;
        } else if (promptEl.style.opacity) {
          promptEl.style.opacity = 0;
        }
        btnCar.classList.toggle('nearest', !!near || !!S.driving);
        btnCar.textContent = S.driving ? '\u{1F6AA}' : '\u{1F697}';
        btnCar.classList.toggle('can-enter', !!near && !S.driving);
        btnCar.classList.toggle('exit-mode', !!S.driving);
        btnTvWatch.classList.toggle('nearest', !!tvAim || !!(conAim && nearestTvTo(conAim)) || !!seatAim || !!S.sitting || nearGenLever());
        btnTvLink.classList.toggle('nearest', !!tvAim);
      }
      updatePhysics(dt);
      updateTrafficAI(dt);
      updateNPCs(dt);
      updateChickens(dt);
      updateProjectiles(dt);
      updateKbRain(dt);
      updateFX(dt);
      if (mopMirrorEvent && S.map === 'world' && !S.driving) mopMirrorEvent.update(dt, player.pos);
  if (android19TvEvent && S.map === 'world' && S.started && !S.driving) android19TvEvent.update(dt, player.pos);
      ozCd = Math.max(0, ozCd - dt);
      if (S.gameOn && S.tvObj) updateTvGame(dt);
      if (S.tvChan === 'news' && S.tvObj) updateNews(dt);
      if (S.tvChan === 'radio' && S.tvObj) updateRadio(dt);
      if (S.tvChan === 'tvcable' && S.tvObj) updateTvcNoise(dt);
    } else {
      camera.position.set(player.pos.x, player.pos.y, player.pos.z);
      camera.rotation.set(player.pitch, player.yaw, 0);
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
      flashlight.position.copy(camera.position);
      flashlight.target.position.copy(camera.position).addScaledVector(dir, 10);
      playerLight.position.copy(camera.position);
    }
  }

  if (tsgPeterMissionButton) tsgPeterMissionButton.style.display = S.started ? 'block' : 'none';
  if (S.started) mpUpdate(dt);

  if (sun.castShadow) {
    sun.position.set(camera.position.x + 30, 55, camera.position.z + 18);
    sun.target.position.set(camera.position.x, 0, camera.position.z);
  }

  updateSnow(dt);
  updateWeather(dt);
  if (S.started) updateNewYearFirework(dt);
  if (curseOn) updateCurse(dt);
  if (S.started) updateCurseAfter(dt);
  if (S.started) updateKubiteevoClimate();
  skyDome.position.copy(camera.position);
  if (skyDome.material.uniforms) skyDome.material.uniforms.sunDir.value.copy(sun.position).normalize();
  if (padState.active && S.started && S.playing && !S.bagOpen) {
    player.yaw -= padState.lookX * 2.6 * dt;
    player.pitch = clamp(player.pitch - padState.lookY * 2.0 * dt, -1.45, 1.45);
  }
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 5) {
    const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
    if (S.started && fps < 26 && SET.gfx !== 'low' && SET.gfx !== 'calc') {
      SET.gfx = 'low'; applySettings();
      showMsg('\ud83d\udda5 \u0410\u0432\u0442\u043e\u043f\u043e\u043d\u0438\u0436\u0435\u043d\u0438\u0435 \u0433\u0440\u0430\u0444\u0438\u043a\u0438 \u0434\u043e \u043d\u0438\u0437\u043a\u043e\u0439 (30+ FPS)');
    }
  }
  if (S.started) updateGeneratorEvent(dt);
  if (S.started) updateAirBomb(dt);
  if (S.started) updateFireBreath(dt);
  if (S.started) updateTSGES(dt);
  if (S.started) updateSchool(dt);
  if (S.started) updatePortalPickup(dt);
  if (S.started) updateBoss5(dt);
  if (S.started) updateCityFires(dt);
  if (S.started) updateHackUnits(dt);
  if (tsmOpenFlag) {
    phoneTimeEl.textContent = tsmFmtTime(new Date());
    const s5 = net5GStrength();
    const b5 = '▮'.repeat(s5) + '▯'.repeat(4 - s5);
    const wifiId = wifiConnectedId();
    if (wifiId && wifiSignal(WIFI_NETS.find(n => n.id === wifiId)) > 0) phoneNetEl.textContent = '📶 ' + WIFI_NETS.find(n => n.id === wifiId).ssid;
    else phoneNetEl.textContent = s5 ? netName() + ' ' + b5 : netName();
    if (phoneView === 'tv') drawPhoneTV();
    if (phoneView === 'net' && Math.random() < 0.02) renderNet();
  }
  if (towerLampM) towerLampM.emissiveIntensity = Math.sin(performance.now() * 0.004) > 0 ? 2.2 : 0.15;
  if (tvcLampM) tvcLampM.emissiveIntensity = Math.sin(performance.now() * 0.0035) > 0 ? 2.2 : 0.15;
  if (!S.started && menuScene && menuSpin) {
    menuSpin.rotation.y += dt * 0.45;
    renderer.render(menuScene, menuCam);
  } else {
    renderer.render(scene, camera);
  }
  updateTvCss();
}


/* ============================================================
   TSG STORY MISSION — «ТЦ ПЁТР»
   Локальная сюжетная миссия, без внешних серверов.
   ============================================================ */
const TSG_PETER_MISSION_STEPS = [
  { title: 'Предыстория · Кубитеево', place: 'Дом директора, Кубитеево', body: 'Кат-сцена за несколько часов до происшествия. Директор нервничает, смотрит на фотографию ТЦ «Пётр» и произносит: «Я ненавижу ТЦ Пётр! Я их ненавижу, я хочу убить их директора!». Затем он надевает одежду в военном стиле и выходит из дома. Подробности подготовки нападения не показываются.', objective: 'Посмотреть вступительную кат-сцену.' },
  { title: 'Тревога в ТЦ «Пётр»', place: 'Купино · ТЦ «Пётр»', body: 'В торговом центре объявлена чрезвычайная ситуация. Посетители эвакуируются. В звуковом фоне слышны тревожные объявления и отдалённые резкие звуки. Четыре человека оказались затронуты происшествием; диспетчер направляет полицию и скорую помощь.', objective: 'Получить вызов и прибыть к торговому центру.' },
  { title: 'CCTV · Потеря сигнала', place: 'Комната охраны ТЦ', body: 'На мониторах охраны видны разные зоны торгового центра. На одной записи появляется директор. Слышны тревожные звуки; затем камера повреждается и падает. Изображение пропадает, а монитор показывает CAM 03 — SIGNAL LOST. Остальные камеры продолжают работать.', objective: 'Просмотреть запись системы видеонаблюдения.' },
  { title: 'Полицейская операция', place: 'ТЦ «Пётр»', body: 'Игрок получает вызов по рации: CODE RED. Игрок — сотрудник полиции. Вместе с коллегами он помогает посетителям покинуть опасную зону, поддерживает безопасный периметр и координируется со спецподразделением. Опасность устраняют подготовленные сотрудники.', objective: 'Помочь эвакуации и дождаться команды полиции.' },
  { title: 'Задержание', place: 'ТЦ «Пётр» · периметр', body: 'После устранения угрозы директор задержан сотрудниками полиции. Игрок участвует в оформлении задержания и сопровождает подозреваемого к служебному автомобилю. Сцена без рукопашных инструкций и без графических подробностей.', objective: 'Подтвердить задержание и завершить оформление.' },
  { title: 'Доставка в тюрьму', place: 'Полицейский участок · тюрьма', body: 'Задержанного доставляют в тюрьму. Сотрудники учреждения принимают его и оформляют документы. Материалы происшествия передаются следственным органам.', objective: 'Завершить передачу задержанного.' },
  { title: 'Судебное решение', place: 'Здание исполнения приговора', body: 'После отдельного судебного разбирательства судья объявляет решение. Игрок телепортируется в уже существующее здание исполнения приговора. Кат-сцена заканчивается затемнением до любых событий исполнения; казнь и жестокие сцены не показываются.', objective: 'Посмотреть финальную судебную кат-сцену.' },
  { title: 'BODY CAM · EVIDENCE #004', place: 'Полицейский участок', body: 'После операции сотрудники обнаруживают телефон директора. Следователь открывает сохранённую вертикальную видеозапись с интерфейсом BODY CAM — REC. На ней слышны объявления ТЦ и фоновые звуки происшествия; изображение теряет фокус, появляются помехи, затем запись обрывается.', objective: 'Просмотреть запись и сохранить её как улику.' },
  { title: 'Финальная улика', place: 'Кабинет следователя', body: 'На мониторе появляется: EVIDENCE #004 · BODY CAM RECORDING · LOCATION: ТЦ ПЁТР · STATUS: SAVED. Следователь сохраняет материалы дела. Камера медленно отдаляется от монитора.', objective: 'Завершить расследовательскую часть миссии.' },
  { title: 'Миссия завершена', place: 'Полицейский участок', body: 'Чрезвычайная ситуация локализована. Материалы переданы следствию. На экране появляется надпись: «Расследование продолжается…».', objective: 'Миссия завершена.' }
];
let tsgPeterMissionIndex = -1;
let tsgPeterMissionDone = false;
let tsgPeterMissionWasPlaying = false;
let tsgPeterMissionIntroTimer = null;
let tsgPeterMissionButton = null;
let tsgPeterMissionOverlay = null;
let tsgPeterMissionCard = null;

function tsgPeterMissionTeleportToExecutionBuilding() {
  if (S.map !== 'world') return;
  // Координаты внутренней площадки существующего buildExecutionBuilding().
  player.pos.set(78, EYE_HEIGHT, 138);
  player.yaw = Math.PI;
  player.pitch = 0;
  camera.position.set(player.pos.x, player.pos.y, player.pos.z);
  camera.rotation.set(0, player.yaw, 0);
  flashlight.position.copy(camera.position);
  playerLight.position.copy(camera.position);
}

function tsgPeterMissionRender() {
  if (!tsgPeterMissionCard) return;
  if (tsgPeterMissionIndex < 0) {
    tsgPeterMissionCard.innerHTML = '<div style="font-size:11px;letter-spacing:1.5px;color:#8fb4d8;font-weight:800">TSG STORY MODE</div><h2 style="margin:8px 0">ТЦ «Пётр»</h2><p>Полицейская сюжетная миссия: Кубитеево → Купино → расследование.</p><p style="color:#aab7c5">Прогресс сохраняется на этом устройстве. Миссия работает офлайн.</p><button id="tsg-peter-next" class="tsg-peter-action">Начать миссию</button>';
  } else {
    const st = TSG_PETER_MISSION_STEPS[tsgPeterMissionIndex];
    const isLast = tsgPeterMissionIndex === TSG_PETER_MISSION_STEPS.length - 1;
    tsgPeterMissionCard.innerHTML =
      '<div style="font-size:11px;letter-spacing:1.5px;color:#8fb4d8;font-weight:800">МИССИЯ · ' + (tsgPeterMissionIndex + 1) + '/' + TSG_PETER_MISSION_STEPS.length + '</div>' +
      '<h2 style="margin:8px 0 4px">' + st.title + '</h2>' +
      '<div style="font-size:12px;color:#9eafbf;margin-bottom:12px">📍 ' + st.place + '</div>' +
      '<p style="line-height:1.5">' + st.body + '</p>' +
      '<div style="margin:14px 0;padding:10px;border-left:3px solid #6ca9e8;background:#182330;border-radius:6px"><b>Задача:</b><br>' + st.objective + '</div>' +
      (tsgPeterMissionDone ? '<div style="color:#8fe0a4;font-weight:800">✓ МИССИЯ ПРОЙДЕНА</div>' : '') +
      '<button id="tsg-peter-next" class="tsg-peter-action">' + (isLast ? 'Завершить' : 'Продолжить') + '</button>' +
      '<div style="font-size:11px;color:#8292a3;margin-top:8px">Кат-сцена сюжетная; опасные события не воспроизводятся интерактивно.</div>';
  }
  const next = document.getElementById('tsg-peter-next');
  if (next) next.addEventListener('click', () => {
    playClick();
    if (tsgPeterMissionIndex < 0) {
      if (S.map !== 'world') { showMsg('Миссия доступна на карте открытого мира.'); return; }
      tsgPeterMissionDone = false;
      tsgPeterMissionIndex = 0;
      try { localStorage.setItem('tsg-peter-mission-v1', JSON.stringify({ index: 0, done: false })); } catch (e) {}
      tsgPeterMissionPlayIntro();
      return;
    } else if (tsgPeterMissionIndex < TSG_PETER_MISSION_STEPS.length - 1) {
      tsgPeterMissionIndex++;
      if (tsgPeterMissionIndex === 6) tsgPeterMissionTeleportToExecutionBuilding();
    } else {
      tsgPeterMissionPlayFinalCutscene();
      return;
    }
    try { localStorage.setItem('tsg-peter-mission-v1', JSON.stringify({ index: tsgPeterMissionIndex, done: false })); } catch (e) {}
    tsgPeterMissionRender();
  });
}

function tsgPeterMissionPlayIntro() {
  // Настоящая 3D-кат-сцена: директор выходит из своего дома в Кубитеево
  // и пешком направляется к ТЦ «Пётр». Опасные действия не показываются.
  if (S.map !== 'world') {
    showMsg('Миссия доступна на карте открытого мира.');
    return;
  }
  const home = new THREE.Vector3(148, 0, 304.6);
  const mallGate = new THREE.Vector3(40, 0, 119.5);
  const actor = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({ color: 0x343b48, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9b69b, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.25, 0.42), coat);
  body.position.y = 1.05;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 10), skin);
  head.position.y = 1.86;
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.75, 0.28), coat);
  const legR = legL.clone();
  legL.position.set(-0.2, 0.38, 0);
  legR.position.set(0.2, 0.38, 0);
  actor.add(body, head, legL, legR);
  actor.position.copy(home);
  scene.add(actor);

  const oldPlaying = S.playing;
  S.playing = false;
  if (tsgPeterMissionOverlay) tsgPeterMissionOverlay.style.display = 'none';
  const oldCameraPosition = camera.position.clone();
  const oldCameraRotation = camera.rotation.clone();
  const duration = 18000;
  const startedAt = performance.now();
  showMsg('🎬 КАТ-СЦЕНА: ДОМ ДИРЕКТОРА · КУБИТЕЕВО');
  showMsg('Директор выходит из дома и направляется в сторону Купино.');

  const animate = (now) => {
    const t = Math.min(1, (now - startedAt) / duration);
    const eased = t * t * (3 - 2 * t);
    actor.position.lerpVectors(home, mallGate, eased);
    actor.rotation.y = Math.atan2(mallGate.x - home.x, -(mallGate.z - home.z));
    const step = Math.sin((now - startedAt) * 0.012) * 0.28;
    legL.rotation.x = step;
    legR.rotation.x = -step;
    const camTarget = actor.position.clone().add(new THREE.Vector3(0, 1.2, 0));
    const camOffset = new THREE.Vector3(7, 5, 10);
    camera.position.copy(actor.position).add(camOffset);
    camera.lookAt(camTarget);
    if (t < 1) {
      requestAnimationFrame(animate);
      return;
    }
    scene.remove(actor);
    actor.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    // Игрок встречает продолжение миссии у ТЦ «Пётр».
    player.pos.set(40, EYE_HEIGHT, 127);
    player.yaw = 0;
    player.pitch = 0;
    camera.position.set(player.pos.x, player.pos.y, player.pos.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(0, player.yaw, 0);
    flashlight.position.copy(camera.position);
    playerLight.position.copy(camera.position);
    S.playing = tsgPeterMissionWasPlaying;
    tsgPeterMissionIndex = 1;
    try { localStorage.setItem('tsg-peter-mission-v1', JSON.stringify({ index: 1, done: false })); } catch (e) {}
    showMsg('📍 Директор дошёл до ТЦ «Пётр». Поступил вызов полиции.');
    if (tsgPeterMissionOverlay) tsgPeterMissionOverlay.style.display = 'flex';
    tsgPeterMissionRender();
  };
  requestAnimationFrame(animate);
}


function tsgPeterMissionPlayFinalCutscene() {
  if (S.map !== 'world') return;
  const oldPlaying = S.playing;
  S.playing = false;
  if (tsgPeterMissionOverlay) tsgPeterMissionOverlay.style.display = 'none';
  const stage = new THREE.Group();
  const mat = (color) => new THREE.MeshStandardMaterial({color, roughness:0.9});
  const wall=mat(0x343b45), floorMat=mat(0x55545a), wood=mat(0x503b2e), suit=mat(0x242b35), skin=mat(0xc99f82), gold=mat(0xb69a58);
  const floor=new THREE.Mesh(new THREE.BoxGeometry(18,.3,14),floorMat); floor.position.y=-.16; stage.add(floor);
  const back=new THREE.Mesh(new THREE.BoxGeometry(18,7,.35),wall); back.position.set(0,3.5,-6.8); stage.add(back);
  const door=new THREE.Group(), panel=new THREE.Mesh(new THREE.BoxGeometry(2.2,4.1,.18),wood);
  panel.position.y=2.05; door.add(panel); door.position.set(5.2,0,-6.48); stage.add(door);
  const person=(x,z,clothing)=>{
    const p=new THREE.Group();
    const torso=new THREE.Mesh(new THREE.BoxGeometry(.72,1.05,.38),clothing); torso.position.y=1.03; p.add(torso);
    const head=new THREE.Mesh(new THREE.SphereGeometry(.23,12,10),skin); head.position.y=1.69; p.add(head);
    const legs=new THREE.Mesh(new THREE.BoxGeometry(.58,.75,.32),clothing); legs.position.y=.38; p.add(legs);
    p.position.set(x,0,z); stage.add(p); return p;
  };
  person(0,-4.1,suit);
  person(0,1.5,mat(0x4b515c));
  person(-2.2,1.3,suit); person(2.2,1.3,suit);
  const bench=new THREE.Mesh(new THREE.BoxGeometry(4.5,1.05,1.1),wood); bench.position.set(0,.8,-4.7); stage.add(bench);
  const emblem=new THREE.Mesh(new THREE.CylinderGeometry(.55,.55,.12,24),gold); emblem.rotation.x=Math.PI/2; emblem.position.set(0,4.2,-6.55); stage.add(emblem);
  const lamp=new THREE.PointLight(0xffdca8,2.2,24); lamp.position.set(0,5.8,1); stage.add(lamp);
  stage.position.set(player.pos.x,0,player.pos.z+9); scene.add(stage);
  const cameraStart=camera.position.clone(), cameraRot=camera.rotation.clone();
  const target=stage.position.clone().add(new THREE.Vector3(0,1.7,-1.5));
  const start=performance.now(), duration=8500;
  const black=document.createElement('div');
  black.style.cssText='position:fixed;inset:0;z-index:3000;background:#000;opacity:0;display:flex;align-items:center;justify-content:center;flex-direction:column;color:#fff;font-family:Arial,sans-serif;transition:opacity 1.2s ease;pointer-events:none';
  black.innerHTML='<div style="font-size:clamp(22px,5vw,42px);font-weight:900;letter-spacing:5px;text-align:center">ДЕЛО ЗАКРЫТО</div>';
  document.body.appendChild(black);
  const sound=()=>{
    try {
      const AC=window.AudioContext||window.webkitAudioContext; if(!AC)return;
      const ctx=new AC(), osc=ctx.createOscillator(), gain=ctx.createGain();
      osc.type='triangle'; osc.frequency.setValueAtTime(115,ctx.currentTime); osc.frequency.exponentialRampToValueAtTime(48,ctx.currentTime+.16);
      gain.gain.setValueAtTime(.0001,ctx.currentTime); gain.gain.exponentialRampToValueAtTime(.22,ctx.currentTime+.012); gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.24);
      osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime+.25); setTimeout(()=>ctx.close().catch(()=>{}),500);
    } catch(e) {}
  };
  let ended=false;
  const animate=(now)=>{
    const t=Math.min(1,(now-start)/duration), e=t*t*(3-2*t);
    camera.position.set(cameraStart.x+(target.x+.5-cameraStart.x)*e,cameraStart.y+(target.y+2.4-cameraStart.y)*e,cameraStart.z+(target.z+8.5-cameraStart.z)*e);
    camera.lookAt(target);
    if(t<.72){requestAnimationFrame(animate);return;}
    if(ended)return; ended=true; door.rotation.y=-.15; sound();
    setTimeout(()=>{black.style.opacity='1';},260);
    setTimeout(()=>{
      black.style.pointerEvents='auto';
      const btn=document.createElement('button'); btn.textContent='ВЕРНУТЬСЯ В ИГРУ';
      btn.style.cssText='margin-top:24px;padding:13px 20px;border:1px solid #777;border-radius:10px;background:#171717;color:#fff;font-weight:800';
      btn.onclick=()=>{
        black.remove(); scene.remove(stage);
        stage.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material.dispose();}});
        camera.position.copy(cameraStart); camera.rotation.copy(cameraRot); S.playing=oldPlaying;
        tsgPeterMissionDone=true;
        try{localStorage.setItem('tsg-peter-mission-v1',JSON.stringify({index:6,done:true}));}catch(e){}
        if(tsgPeterMissionOverlay){tsgPeterMissionOverlay.style.display='flex';tsgPeterMissionRender();}
      };
      black.appendChild(btn);
    },2200);
  };
  requestAnimationFrame(animate);
}

function initTsgPeterMission() {
  try {
    const saved = JSON.parse(localStorage.getItem('tsg-peter-mission-v1') || 'null');
    if (saved && Number.isInteger(saved.index) && saved.index >= 0 && saved.index < TSG_PETER_MISSION_STEPS.length) {
      tsgPeterMissionIndex = saved.index;
      tsgPeterMissionDone = !!saved.done;
    }
  } catch (e) {}
  const style = document.createElement('style');
  style.textContent = '.tsg-peter-launch{position:fixed;right:12px;top:calc(env(safe-area-inset-top,0px) + 58px);z-index:45;border:1px solid #5b86b5;border-radius:12px;background:#142334;color:#f4f7fb;padding:10px 13px;font:800 12px Arial;box-shadow:0 4px 18px #0008}.tsg-peter-overlay{position:fixed;inset:0;z-index:1000;background:#05090eeF;display:none;align-items:center;justify-content:center;padding:18px;box-sizing:border-box;font-family:Arial,sans-serif;color:#f1f5f9}.tsg-peter-card{width:min(520px,100%);max-height:82vh;overflow:auto;background:#111b27;border:1px solid #42566d;border-radius:18px;padding:20px;box-shadow:0 20px 70px #000b}.tsg-peter-card p{font-size:14px;color:#d4deea}.tsg-peter-action{width:100%;border:0;border-radius:11px;padding:13px;background:#3978b8;color:white;font-weight:800;font-size:14px;margin-top:8px}.tsg-peter-close{float:right;border:0;border-radius:8px;background:#293747;color:#fff;padding:7px 10px}';
  document.head.appendChild(style);
  tsgPeterMissionButton = document.createElement('button');
  tsgPeterMissionButton.className = 'tsg-peter-launch';
  tsgPeterMissionButton.textContent = '📋 МИССИЯ: ТЦ ПЁТР';
  tsgPeterMissionButton.style.display = 'none';
  document.body.appendChild(tsgPeterMissionButton);
  tsgPeterMissionOverlay = document.createElement('div');
  tsgPeterMissionOverlay.className = 'tsg-peter-overlay';
  tsgPeterMissionOverlay.innerHTML = '<div class="tsg-peter-card"><button class="tsg-peter-close" id="tsg-peter-close">Закрыть ✕</button><div id="tsg-peter-card"></div></div>';
  document.body.appendChild(tsgPeterMissionOverlay);
  tsgPeterMissionCard = document.getElementById('tsg-peter-card');
  const close = () => {
    if (tsgPeterMissionIntroTimer) clearTimeout(tsgPeterMissionIntroTimer);
    tsgPeterMissionIntroTimer = null;
    tsgPeterMissionOverlay.style.display = 'none';
    if (S.started) S.playing = tsgPeterMissionWasPlaying;
  };
  document.getElementById('tsg-peter-close').addEventListener('click', close);
  tsgPeterMissionButton.addEventListener('click', () => {
    if (S.map !== 'world') { showMsg('Перейди на карту открытого мира, чтобы начать миссию.'); return; }
    tsgPeterMissionWasPlaying = S.playing;
    S.playing = false;
    tsgPeterMissionOverlay.style.display = 'flex';
    tsgPeterMissionRender();
    playPop();
  });
  tsgPeterMissionOverlay.addEventListener('click', e => { if (e.target === tsgPeterMissionOverlay) close(); });
}
try { localStorage.removeItem('tsg-peter-mission-v1'); } catch (e) {} // миссии удалены из игры


buildWorld('world');

// ---------- 3D-фон главного меню ----------
let menuScene = null, menuCam = null, menuSpin = null;
(function buildMenuBg() {
  try {
    menuScene = new THREE.Scene();
    menuScene.background = new THREE.Color(0x0b0e14);
    menuScene.fog = new THREE.Fog(0x0b0e14, 12, 38);
    menuCam = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 100);
    menuCam.position.set(5.4, 2.8, 5.4);
    menuCam.lookAt(0, 0.9, 0);
    menuScene.add(new THREE.AmbientLight(0x8899bb, 1.0));
    const keyL = new THREE.DirectionalLight(0xffe8c8, 1.7); keyL.position.set(6, 9, 4); menuScene.add(keyL);
    const rimL = new THREE.DirectionalLight(0x4466ff, 1.2); rimL.position.set(-7, 4, -6); menuScene.add(rimL);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 40), new THREE.MeshStandardMaterial({ color: 0x14171f, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; menuScene.add(floor);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.05, 8, 60), new THREE.MeshBasicMaterial({ color: 0x33d17a }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; menuScene.add(ring);
    menuSpin = new THREE.Group();
    const mcar = buildCar(randKind());
    mcar.position.y = 0.1;
    menuSpin.add(mcar);
    menuSpin.position.y = 0.4;
    menuScene.add(menuSpin);
  } catch (e) { menuScene = null; }
})();
selectSlot(0);
updateCoinsHud();

camera.position.set(player.pos.x, EYE_HEIGHT, player.pos.z);
camera.rotation.set(0, player.yaw, 0);
flashlight.position.copy(camera.position);
flashlight.target.position.set(player.pos.x, EYE_HEIGHT, player.pos.z - 10);
playerLight.position.copy(camera.position);

setTimeout(checkOrientation, 0);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (menuCam) { menuCam.aspect = window.innerWidth / window.innerHeight; menuCam.updateProjectionMatrix(); }
});
window.addEventListener('orientationchange', () => setTimeout(checkOrientation, 120));

requestAnimationFrame(loop);
window.__gameBooted = true;
