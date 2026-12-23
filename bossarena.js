// ============ ГОСЗАКАЗ: БОССЫ — арена 10 миссий ============
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

// ---------- сохранение ----------
function saveLoad() { try { return JSON.parse(localStorage.getItem('tsg-boss-save') || '{}'); } catch (e) { return {}; } }
function saveSave() { try { localStorage.setItem('tsg-boss-save', JSON.stringify({ unlocked: S.unlocked, coins: S.coins, weapons: S.weapons, sens: S.sens, sound: S.sound })); } catch (e) {} }

const S = { phase: 'menu', unlocked: 1, coins: 500, weapons: [true, false, false, false], weapon: 0, hp: 100, mission: 0, shakeT: 0, sens: 1, sound: true };
const sv = saveLoad();
if (sv.unlocked) S.unlocked = sv.unlocked;
if (sv.coins !== undefined) S.coins = sv.coins;
if (sv.weapons) S.weapons = sv.weapons;
if (sv.sens) S.sens = sv.sens;
if (sv.sound !== undefined) S.sound = sv.sound;

// ---------- сцена ----------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.1, 400);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x404850, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(30, 50, 20);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(sun);
const world = new THREE.Group();
scene.add(world);

// ---------- звук ----------
let AC = null;
function ac() { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); return AC; }
function sfx(kind) {
  if (!S.sound) return;
  try {
    const c = ac(), t = c.currentTime;
    if (kind === 'shot' || kind === 'shot2') {
      const b = c.createBuffer(1, Math.floor(c.sampleRate * 0.12), c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.2);
      const src = c.createBufferSource(); src.buffer = b;
      const g = c.createGain(); g.gain.value = kind === 'shot2' ? 0.5 : 0.35;
      src.connect(g); g.connect(c.destination); src.start(t);
    } else if (kind === 'hit' || kind === 'die') {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(kind === 'hit' ? 220 : 110, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
      g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.25);
    } else if (kind === 'coin') {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(1320, t + 0.07);
      g.gain.setValueAtTime(0.1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.18);
    } else if (kind === 'scream') {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(180, t + 0.5);
      g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.55);
    }
  } catch (e) {}
}

// ---------- гуманоиды ----------
function buildHumanoid(opt) {
  const o = opt || {};
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: o.shirt !== undefined ? o.shirt : 0x4a6a8a, roughness: 0.9 });
  const pants = new THREE.MeshStandardMaterial({ color: o.pants !== undefined ? o.pants : 0x22262e, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd8a878, roughness: 0.8 });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.78, 0.34), shirt);
  torso.position.y = 1.12; torso.castShadow = true; g.add(torso);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skin);
  head.position.y = 1.72; head.castShadow = true; g.add(head);
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.36), new THREE.MeshStandardMaterial({ color: o.hair !== undefined ? o.hair : 0x2c2c2c }));
  hair.position.y = 1.92; g.add(hair);
  const mkLimb = (mat, w, h, x, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat);
    m.geometry.translate(0, -h / 2, 0);
    m.position.set(x, y, 0); m.castShadow = true; g.add(m);
    return m;
  };
  const armL = mkLimb(shirt, 0.16, 0.66, -0.41, 1.46);
  const armR = mkLimb(shirt, 0.16, 0.66, 0.41, 1.46);
  const legL = mkLimb(pants, 0.2, 0.74, -0.16, 0.74);
  const legR = mkLimb(pants, 0.2, 0.74, 0.16, 0.74);
  g.userData.limbs = { armL, armR, legL, legR };
  return g;
}
function tagFor(mesh, text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 512, 96);
  x.font = 'bold 44px Segoe UI'; x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 50);
  const t = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.42), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  t.position.set(0, 2.25, 0);
  mesh.add(t);
}

// ---------- оружие ----------
const WEAPONS = [
  { name: 'Пистолет', dmg: 30, cd: 0.34, price: 0, sound: 'shot' },
  { name: 'Дробовик', dmg: 75, cd: 0.95, price: 800, sound: 'shot2' },
  { name: 'Винтовка', dmg: 120, cd: 0.6, price: 5000, sound: 'shot' },
  { name: 'Пулемёт', dmg: 55, cd: 0.11, price: 50000, sound: 'shot' }
];

// ---------- миссии ----------
const MIS = [
  { title: 'НАПАДИ НА БОССА', brief: 'Босс отдыхает в отеле «Третьякова», комната №1. КПП пропустит — ты работаешь с государством.', arena: 'hotel', guards: [{ n: 2, hp: 60, armed: false, kind: 'kpp' }], boss: { hp: 350, name: 'БОСС (В ОТПУСКЕ)', shirt: 0xf0e8d8 }, reward: 1000, win: ['Государство: «Одобрено. Больше он в отпуск не попросит.»'], intro: ['Госзаказ принят. Дробовик и нож уже выдали. Удачи, сотрудник.'] },
  { title: 'ВТОРОЙ БОСС', brief: 'Второй босс отлёг в доме №4 в Север-Купине. Охрана боится, жена дома, 1 трлн под кроватью.', arena: 'house', guards: [{ n: 3, hp: 70, armed: false, kind: 'fear' }, { n: 1, hp: 80, armed: false, kind: 'wife' }], boss: { hp: 500, name: 'БОСС №2 (ОТЛЁГ)', shirt: 0x8a2a3a, lying: true }, reward: 50000, win: ['Государство: «Прекрасно. Его сын унаследовал долги.»'], intro: ['Госзаказ принят. Охрана уже в ужасе — она в курсе, с кем ты работаешь.'] },
  { title: 'РЕЗНЯ НА 3 БОССА', brief: 'Третий босс спит на 4 этаже отеля (теперь 13-этажного). Охрана стреляет, но мажет.', arena: 'floor', guards: [{ n: 2, hp: 90, armed: true, kind: 'guard3' }], boss: { hp: 300, name: 'БОСС №3', shirt: 0x2a6a4a, lying: true, script: true }, reward: 150000, win: ['Государство: «Страдал? Ну и отлично. Оплата проведена.»'], intro: ['Госзаказ принят. Охрана будет стрелять. Не стой на месте.'] },
  { title: 'БОСС 5: ДИСКОТЕКА', brief: 'Босс №5 устроил дискотеку. СОБР привёз тебя к дому 4 в Октилаевске. Кричи «ЛОЖИТЕСЬ ВСЕ!» — кнопка [F].', arena: 'disco', guards: [{ n: 5, hp: 55, armed: false, kind: 'dancer' }], boss: { hp: 300, name: 'БОСС №5', shirt: 0x8a1fd0, special: 'disco' }, reward: 500000, win: ['Казнь приведена в исполнение. ВАЗ доволен.'], intro: ['СОБР: «Здорово! Госзаказ — дискотека. Кричи [F], когда будешь готов.»'] },
  { title: 'БОСС 6: БУНКЕР', brief: 'Шестой босс зарылся в бункере. Свет он отключил. Тараканы — на его стороне.', arena: 'bunker', dark: true, guards: [{ n: 4, hp: 100, armed: true, kind: 'guard' }], boss: { hp: 800, name: 'БОСС №6', shirt: 0x3a3a4a }, reward: 1000000, win: ['Государство: «Бункер конфискован. Тараканы переводятся на госслужбу.»'], intro: ['Госзаказ принят. В бункере темно — но твой карабин видит всё.'] },
  { title: 'БОСС 7: КОРОЛЬ ВАЗ', brief: 'Седьмой босс торгует машинами ВАЗ по тройной цене. Преступление против народа.', arena: 'parking', guards: [{ n: 3, hp: 110, armed: true, kind: 'guard' }], boss: { hp: 1000, name: 'БОСС №7', shirt: 0x8a6a1a }, reward: 2000000, win: ['Государство: «Цены снижены. Народ аплодирует.»'], intro: ['Госзаказ принят. Прячься за машинами — охрана злее, чем обычно.'] },
  { title: 'БОСС 8: КЛОУН В ТЦ', brief: 'Восьмой босс — клоун в торговом центре. Смеётся по госрасценкам.', arena: 'mall', guards: [{ n: 2, hp: 120, armed: true, kind: 'guard' }], boss: { hp: 1200, name: 'КЛОУН-БОСС №8', shirt: 0xd83a8a, fast: true }, reward: 5000000, win: ['Государство: «Шоу окончено. Смеялся он зря.»'], intro: ['Госзаказ принят. Клоун бегает быстро. Не дай ему зайти за спину.'] },
  { title: 'БОСС 9: ДВОЙНИК', brief: 'Девятый босс сделал пластическую операцию и стал твоим двойником. Наглость.', arena: 'mirror', guards: [], boss: { hp: 1500, name: 'ТВОЙ ДВОЙНИК', shirt: 0x3a6a8a, fast: true, shooter: true }, reward: 10000000, win: ['Государство: «Копия изъята. Оригинал — ты. Наверное.»'], intro: ['Госзаказ принят. Он выглядит как ты. Стреляй первым.'] },
  { title: 'БОСС 10: АБСОЛЮТНЫЙ', brief: 'Десятый босс объединил все оставшиеся банды. Личная гвардия в две волны, очки за 10 трлн.', arena: 'final', guards: [{ n: 4, hp: 130, armed: true, kind: 'guard' }, { n: 4, hp: 130, armed: true, kind: 'wave2' }], boss: { hp: 3000, name: 'БОСС №10: АБСОЛЮТНЫЙ', shirt: 0xd0a020, shooter: true }, reward: 100000000, win: ['Государство: «Абсолютный стал абсолютным трупом. Финал близко.»'], intro: ['Последний боевой госзаказ. Гвардия в две волны. Держись.'] },
  { title: 'ФИНАЛ: КАЗНЬ ВСЕХ', brief: 'Все 9 боссов под конвоем у здания казни. Подойди к каждому и нажми [E]. Государство смотрит.', arena: 'execution', guards: [], boss: null, special: 'execution', reward: 1000000000, win: ['Государство: «Все госзаказы закрыты. Ты — легенда ТСГ.»'], intro: ['Финальный госзаказ. Девять боссов. Девять [E]. История.'] }
];

// ---------- мир миссии ----------
let enemies = [], obstacles = [], arenaBox = { w: 60, d: 60 }, missionLights = [], wave2Spawned = false;
const player = { pos: new THREE.Vector3(0, 1.7, 24), yaw: Math.PI, pitch: 0, vy: 0, onGround: true };

function clearWorld() {
  while (world.children.length) world.remove(world.children[0]);
  world.userData = {};
  enemies = []; obstacles = []; missionLights = []; wave2Spawned = false;
}
function addObstacle(x, z, w, d) { obstacles.push({ x, z, w, d }); }

function buildArena(kind) {
  const W = (kind === 'final' || kind === 'execution') ? 90 : 60, D = (kind === 'final' || kind === 'execution') ? 90 : 60;
  arenaBox = { w: W, d: D };
  let floorC = 0x3a4148, wallC = 0x262c34, fog = 0x11151b;
  if (kind === 'hotel') { floorC = 0x6a5a3e; wallC = 0x4a4032; fog = 0x16130d; }
  if (kind === 'house') { floorC = 0x4a4234; wallC = 0x3a3428; fog = 0x12100b; }
  if (kind === 'floor') { floorC = 0x2e3a44; wallC = 0x22303a; fog = 0x0c1216; }
  if (kind === 'disco') { floorC = 0x1a1424; wallC = 0x140f1e; fog = 0x080510; }
  if (kind === 'bunker') { floorC = 0x2a2c2e; wallC = 0x1e2022; fog = 0x050607; }
  if (kind === 'parking') { floorC = 0x33363a; wallC = 0x26282c; fog = 0x0e1013; }
  if (kind === 'mall') { floorC = 0x5a5f66; wallC = 0x464c54; fog = 0x14171b; }
  if (kind === 'mirror') { floorC = 0x22262e; wallC = 0x2a3040; fog = 0x0a0d14; }
  if (kind === 'execution') { floorC = 0x3c3a36; wallC = 0x2c2a26; fog = 0x0e0d0b; }
  scene.background = new THREE.Color(fog);
  scene.fog = new THREE.Fog(fog, kind === 'bunker' ? 4 : 20, kind === 'bunker' ? 40 : 120);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: floorC, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  world.add(floor);
  const wallMat = new THREE.MeshStandardMaterial({ color: wallC, roughness: 0.95 });
  const mkWall = (x, z, sx, sz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 6, sz), wallMat);
    m.position.set(x, 3, z);
    world.add(m);
    addObstacle(x, z, sx, sz);
  };
  mkWall(0, -D / 2, W, 1); mkWall(0, D / 2, W, 1); mkWall(-W / 2, 0, 1, D); mkWall(W / 2, 0, 1, D);
  const propMat = new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.9 });
  const box = (x, z, sx, sy, sz, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat || propMat);
    m.position.set(x, sy / 2, z);
    m.castShadow = true;
    world.add(m);
    addObstacle(x, z, sx, sz);
    return m;
  };
  if (kind === 'hotel') {
    box(0, -8, 5, 0.6, 12, new THREE.MeshStandardMaterial({ color: 0x8a2a2a }));
    box(-14, -2, 2, 1.4, 2, new THREE.MeshStandardMaterial({ color: 0x8a7a3a }));
    box(12, 4, 3, 1.1, 3);
    tagFor(box(8, -14, 3.4, 3, 0.2, new THREE.MeshStandardMaterial({ color: 0x1a2a1a })), 'КОМНАТА №1', '#2a3a1a', '#ccffaa');
  } else if (kind === 'house') {
    box(0, -6, 6, 0.6, 14, new THREE.MeshStandardMaterial({ color: 0x7a2a4a }));
    box(-10, 2, 2, 1.6, 2, new THREE.MeshStandardMaterial({ color: 0x8a8a3a }));
    box(10, 0, 4, 0.2, 6, new THREE.MeshStandardMaterial({ color: 0x5a3a2a }));
  } else if (kind === 'floor') {
    box(0, -4, 5, 0.6, 11, new THREE.MeshStandardMaterial({ color: 0x2a4a5a }));
    box(-12, 6, 3, 1.2, 3); box(12, 6, 3, 1.2, 3);
    tagFor(box(10, -16, 3.4, 3.4, 0.2, new THREE.MeshStandardMaterial({ color: 0x1a2a3a })), 'БОСС №3', '#1a2a3a', '#aaddff');
  } else if (kind === 'disco') {
    for (let k = 0; k < 3; k++) {
      const L = new THREE.PointLight(0xff3aff, 3, 26);
      L.position.set(-8 + k * 8, 4, -4 + k * 4);
      world.add(L);
      missionLights.push(L);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.8, 20, 20), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 1, roughness: 0.15 }));
    ball.position.set(0, 5, -4);
    world.add(ball);
    world.userData.ball = ball;
  } else if (kind === 'bunker') {
    sun.intensity = 0.05; hemi.intensity = 0.12;
    for (let k = 0; k < 6; k++) box(-18 + k * 7, -10 + (k % 3) * 12, 2.4, 3, 2.4, new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.5 }));
  } else if (kind === 'parking') {
    const carCols = [0x8a3a2a, 0x2a5a8a, 0x3a8a4a, 0x8a8a2a, 0x5a5a5a, 0x7a4a8a];
    for (let k = 0; k < 6; k++) {
      const car = box(-16 + k * 6.5, -4 + (k % 2) * 9, 2.2, 1.3, 4.6, new THREE.MeshStandardMaterial({ color: carCols[k] }));
      car.rotation.y = 0.2 * k;
    }
  } else if (kind === 'mall') {
    for (let k = 0; k < 5; k++) box(-16 + k * 8, -14, 5, 3, 2, new THREE.MeshStandardMaterial({ color: 0x4a5568 }));
    for (let k = 0; k < 5; k++) box(-16 + k * 8, 10, 5, 3, 2, new THREE.MeshStandardMaterial({ color: 0x4a5568 }));
    tagFor(box(0, -18, 6, 2.6, 0.2, new THREE.MeshStandardMaterial({ color: 0x1a1a2a })), 'ТЦ «ПЁТР»', '#1a1a2a', '#ffccff');
  } else if (kind === 'mirror') {
    for (let k = 0; k < 4; k++) box(-12 + k * 8, -12, 5, 5, 0.3, new THREE.MeshStandardMaterial({ color: 0x8ab0c8, metalness: 0.9, roughness: 0.1 }));
  } else if (kind === 'final') {
    for (let k = 0; k < 8; k++) box(-24 + k * 7, -16 + (k % 2) * 26, 2, 4, 2);
  } else if (kind === 'execution') {
    box(0, -18, 16, 6, 10, new THREE.MeshStandardMaterial({ color: 0x6a6a72, roughness: 0.9 }));
    tagFor(box(0, -23.4, 6, 3, 0.2, new THREE.MeshStandardMaterial({ color: 0x2a0a0a })), 'ЗДАНИЕ КАЗНИ', '#2a0a0a', '#ff9999');
    for (let k = 0; k < 9; k++) box(-16 + k * 4, -8, 0.9, 1.3, 0.9, new THREE.MeshStandardMaterial({ color: 0x555558, metalness: 0.7 }));
    const lamp = new THREE.PointLight(0xff2222, 2, 30);
    lamp.position.set(0, 5, -8);
    world.add(lamp);
  }
}

// ---------- спавны ----------
function addEnemy(mesh, e) {
  mesh.userData.enemy = e;
  world.add(mesh);
  enemies.push(e);
}
function spawnEnemies(m) {
  const spots = [[-8, 8], [8, 8], [-14, 0], [14, 0], [-6, 16], [6, 16], [-16, 10], [16, 10]];
  let si = 0;
  for (const grp of (m.guards || [])) {
    for (let k = 0; k < grp.n; k++) {
      const isDancer = grp.kind === 'dancer';
      const isWife = grp.kind === 'wife';
      const isKpp = grp.kind === 'kpp';
      const cols = [0x22282e, 0x2a3a6a, 0x1d2b23, 0x2c2c34];
      const g = buildHumanoid({ shirt: isDancer ? [0xff3aa0, 0x3affd0, 0xffe23a, 0x7a5cff, 0x3a9bff][k % 5] : (isWife ? 0x8a3a5a : (isKpp ? 0x2a3a2a : cols[k % 4])), pants: 0x1c2026, hair: 0x222222 });
      const sp = isKpp ? [[-3, 20], [3, 20]][k % 2] : spots[si % spots.length];
      g.position.set(sp[0], 0, sp[1]);
      tagFor(g, isDancer ? 'ТАНЦОР' : (isWife ? 'ЖЕНА БОССА' : (isKpp ? 'КПП' : 'ОХРАНА')), '#1a1e26', '#cfe0ff');
      addEnemy(g, { hp: grp.hp, boss: false, armed: grp.armed, kind: grp.kind, cd: 1.5 + Math.random(), animT: Math.random() * 6, wave: grp.kind === 'wave2' ? 2 : 1, dead: false });
      si++;
    }
  }
  if (m.boss) {
    const b = buildHumanoid({ shirt: m.boss.shirt, pants: 0x1a0a2a, hair: 0x501050 });
    const bp = m.arena === 'hotel' ? [0, -8] : (m.arena === 'house' || m.arena === 'floor') ? [0, -6] : [0, -10];
    b.position.set(bp[0], m.boss.lying ? 0.35 : 0, bp[1]);
    if (m.boss.lying) b.rotation.x = -Math.PI / 2;
    if (m.boss.special === 'disco') b.userData.dancing = true;
    tagFor(b, m.boss.name, '#4a0a2a', '#ffd0ff');
    addEnemy(b, { hp: m.boss.hp, boss: true, armed: !!m.boss.shooter || m.arena === 'floor', kind: 'boss', cd: 2, animT: 0, awake: !m.boss.lying, dead: false, scriptDone: false });
  }
}
function spawnExecution() {
  const shirts = [0xf0e8d8, 0x8a2a3a, 0x2a6a4a, 0x8a1fd0, 0x3a3a4a, 0x8a6a1a, 0xd83a8a, 0x3a6a8a, 0xd0a020];
  for (let k = 0; k < 9; k++) {
    const b = buildHumanoid({ shirt: shirts[k], pants: 0x1a0a2a, hair: 0x501050 });
    b.position.set(-16 + k * 4, -0.45, -8);
    const l = b.userData.limbs;
    l.legL.rotation.x = -1.6; l.legR.rotation.x = -1.6;
    tagFor(b, 'БОСС №' + (k + 1), '#3a0a1a', '#ffccdd');
    addEnemy(b, { hp: 1, boss: true, armed: false, kind: 'exec', cd: 0, animT: Math.random() * 6, dead: false, idx: k });
  }
  for (let k = 0; k < 4; k++) {
    const c = buildHumanoid({ shirt: 0x22282e, pants: 0x14181c, hair: 0x101010 });
    c.position.set(-18 + k * 12, 0, -3);
    tagFor(c, 'СОБР', '#22282e', '#cfe0ff');
    addEnemy(c, { hp: 9999, boss: false, armed: false, kind: 'sobr', cd: 0, animT: Math.random() * 6, dead: false });
  }
}

// ---------- диалоги ----------
let dialogQueue = [], dialogT = 0;
function say(lines) { dialogQueue = lines.slice(); dialogT = 0; if (S.phase === 'play') S.phase = 'dialog'; nextLine(); }
function nextLine() {
  const el = document.getElementById('sub');
  if (!dialogQueue.length) { el.style.display = 'none'; if (S.phase === 'dialog') S.phase = 'play'; return; }
  const l = dialogQueue.shift();
  el.textContent = l;
  el.style.display = 'block';
  dialogT = Math.max(2.2, l.length * 0.055);
}
function updateDialog(dt) {
  if (!dialogQueue.length && S.phase !== 'dialog') return;
  dialogT -= dt;
  if (dialogT <= 0) nextLine();
}

// ---------- HUD ----------
function fmt(n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + ' млрд' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' млн' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : '' + Math.floor(n); }
function updateHUD() {
  const m = MIS[S.mission];
  document.getElementById('hud-mission').innerHTML = '<b>МИССИЯ ' + (S.mission + 1) + '/10:</b> ' + m.title;
  document.getElementById('hud-stats').innerHTML = '💰 ' + fmt(S.coins) + ' · ❤ ' + Math.max(0, Math.round(S.hp));
  document.getElementById('hud-wep').textContent = 'Оружие: ' + WEAPONS[S.weapon].name + '  [1-4]';
  document.getElementById('hud-hp').style.width = Math.max(0, S.hp) + '%';
}

// ---------- оверлей ----------
const overlay = document.getElementById('overlay'), panel = document.getElementById('panel');
function showTouchUI(on) { const t = document.getElementById('touchui'); if (t) t.style.display = (on && IS_TOUCH) ? 'block' : 'none'; }
function hidePlayButtons() { ['btn-restart', 'btn-home'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; }); }
function showPlayButtons() { if (!IS_TOUCH) return; ['btn-restart', 'btn-home'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'flex'; }); }
let menuSel = 0, menuLevel = 'root', menuMsg = '';
const ROOT_ITEMS = [
  { label: 'Новая игра', sub: null },
  { label: 'Сетевая игра', net: true },
  { label: 'Магазин оружия', sub: 'shop' },
  { label: 'Настройка', sub: 'settings' },
  { label: 'Просмотр', sub: 'view' }
];
function cycleSens() { S.sens = S.sens >= 3 ? 0.5 : Math.round((S.sens + 0.5) * 10) / 10; }
function renderGtaMenu() {
  S.phase = 'menu';
  panel.className = 'panel gta-full';
  showTouchUI(false);
  hidePlayButtons();
  document.getElementById('hud').style.display = 'none';
  document.getElementById('sub').style.display = 'none';
  dialogQueue = [];
  overlay.classList.remove('hidden');
  let html = '';
  if (menuLevel === 'root') {
    html += '<div class="gta-title">ГЛАВНОЕ МЕНЮ</div><div class="gta-sub">ГОСЗАКАЗ: БОССЫ · 10 МИССИЙ</div><div class="gta-list">';
    ROOT_ITEMS.forEach((it, i) => {
      html += '<div class="gta-item' + (i === menuSel ? ' sel' : '') + (it.net ? ' dim' : '') + '" data-mi="' + i + '">' + (i === menuSel ? '▶ ' : '') + it.label + '</div>';
    });
    html += '</div>';
    if (menuMsg) html += '<div class="gta-msg">' + menuMsg + '</div>';
    html += '<div class="gta-coins">💰 ' + fmt(S.coins) + ' монет · Миссия ' + Math.min(S.unlocked, 10) + '/10</div>';
    html += '<div class="gta-hint"><b>Enter</b> Выбор &nbsp;&nbsp; <b>Esc</b> Назад</div>';
  } else if (menuLevel === 'shop') {
    html += '<div class="gta-title" style="font-size:24px">МАГАЗИН ОРУЖИЯ</div><div class="gta-sub">💰 ' + fmt(S.coins) + ' монет</div><div class="shop">';
    for (let k = 1; k < WEAPONS.length; k++) {
      const own = S.weapons[k];
      html += '<button class="graybtn" data-buy="' + k + '"' + (own || S.coins < WEAPONS[k].price ? ' disabled' : '') + '>' + WEAPONS[k].name + (own ? ' — КУПЛЕНО' : ' — ' + fmt(WEAPONS[k].price)) + '</button>';
    }
    html += '</div><div class="gta-hint"><b>Esc</b> Назад</div>';
  } else if (menuLevel === 'settings') {
    html += '<div class="gta-title" style="font-size:24px">НАСТРОЙКА</div><div class="gta-list" style="margin-top:14px">';
    html += '<div class="gta-item' + (menuSel === 0 ? ' sel' : '') + '" data-set="sens">Чувствительность: ' + S.sens.toFixed(1) + '</div>';
    html += '<div class="gta-item' + (menuSel === 1 ? ' sel' : '') + '" data-set="sound">Звук: ' + (S.sound ? 'ВКЛ' : 'ВЫКЛ') + '</div>';
    html += '</div><div class="gta-hint"><b>Esc</b> Назад</div>';
  } else if (menuLevel === 'view') {
    html += '<div class="gta-title" style="font-size:24px">ПРОСМОТР · МИССИИ</div><div class="mission-list" style="margin-top:14px">';
    for (let i = 0; i < MIS.length; i++) {
      const open = i + 1 <= S.unlocked;
      const cls = i + 1 < S.unlocked ? 'done' : (open ? 'cur' : '');
      const mark = i + 1 < S.unlocked ? '✅' : (open ? '▶' : '🔒');
      html += '<div class="' + cls + (open ? '" data-view="' + i : '') + '">' + mark + ' ' + (i + 1) + '. ' + MIS[i].title + '</div>';
    }
    html += '</div><div class="gta-hint"><b>Esc</b> Назад · нажми на миссию, чтобы начать</div>';
  }
  panel.innerHTML = html;
  panel.querySelectorAll('[data-mi]').forEach(el => el.addEventListener('click', () => { menuSel = +el.getAttribute('data-mi'); gtaActivate(); }));
  panel.querySelectorAll('[data-buy]').forEach(b => b.addEventListener('click', () => {
    const k = +b.getAttribute('data-buy');
    if (!S.weapons[k] && S.coins >= WEAPONS[k].price) { S.coins -= WEAPONS[k].price; S.weapons[k] = true; saveSave(); sfx('coin'); renderGtaMenu(); }
  }));
  panel.querySelectorAll('[data-set]').forEach(el => el.addEventListener('click', () => {
    const a = el.getAttribute('data-set');
    if (a === 'sens') cycleSens(); else S.sound = !S.sound;
    saveSave(); renderGtaMenu();
  }));
  panel.querySelectorAll('[data-view]').forEach(el => el.addEventListener('click', () => {
    S.mission = +el.getAttribute('data-view');
    showIntro();
  }));
}
function gtaActivate() {
  const it = ROOT_ITEMS[menuSel];
  if (!it) return;
  if (it.net) { menuMsg = 'Сетевые сервера TSG закрыты на обед. Приходите в 2150 году.'; sfx('hit'); renderGtaMenu(); return; }
  sfx('coin');
  if (it.sub) { menuLevel = it.sub; menuMsg = ''; renderGtaMenu(); return; }
  S.mission = Math.min(S.unlocked, MIS.length) - 1;
  showIntro();
}
function showMenu() { menuLevel = 'root'; menuSel = 0; menuMsg = ''; renderGtaMenu(); }
function showIntro() {
  const m = MIS[S.mission];
  S.phase = 'intro';
  panel.className = 'panel'; showTouchUI(false); hidePlayButtons(); overlay.classList.remove('hidden');
  panel.innerHTML = '<h1>🎯 ГОСЗАКАЗ ' + (S.mission + 1) + '/10</h1><h2>' + m.title + '</h2><p>' + m.brief + '</p><p class="reward">Награда: ' + fmt(m.reward) + ' монет</p><p class="fee">Гос. сбор: уже удержан (государство всё помнит)</p><button class="bigbtn" id="go-play">НАЧАТЬ ОПЕРАЦИЮ</button>';
  document.getElementById('go-play').addEventListener('click', startMission);
}
function showWin() {
  const m = MIS[S.mission];
  S.phase = 'win';
  S.coins += m.reward;
  S.unlocked = Math.max(S.unlocked, S.mission + 2);
  saveSave();
  panel.className = 'panel'; showTouchUI(false); hidePlayButtons(); overlay.classList.remove('hidden');
  let dlg = '';
  for (const l of m.win) dlg += '<p>' + l + '</p>';
  panel.innerHTML = '<h1>✅ ГОСЗАКАЗ ВЫПОЛНЕН</h1><p class="reward">+' + fmt(m.reward) + ' монет</p>' + dlg + '<button class="bigbtn" id="go-next">' + (S.mission + 1 < MIS.length ? 'СЛЕДУЮЩИЙ ГОСЗАКАЗ' : 'ФИНАЛЬНЫЕ ТИТРЫ') + '</button>';
  document.getElementById('go-next').addEventListener('click', () => {
    if (S.mission + 1 < MIS.length) { S.mission++; showIntro(); } else showFinal();
  });
}
function showFinal() {
  S.phase = 'final';
  panel.className = 'panel'; showTouchUI(false); hidePlayButtons(); overlay.classList.remove('hidden');
  panel.innerHTML = '<h1>🏆 ВСЕ ГОСЗАКАЗИ ВЫПОЛНЕНЫ</h1><p>Десять миссий. Десять боссов. Один сотрудник.</p><p>Государство благодарит тебя. Отпуск не положен.</p><p class="reward">Итоговый счёт: ' + fmt(S.coins) + ' монет</p><button class="bigbtn" id="go-menu">В МЕНЮ</button>';
  document.getElementById('go-menu').addEventListener('click', showMenu);
}
function showDead() {
  S.phase = 'dead';
  panel.className = 'panel'; showTouchUI(false); hidePlayButtons(); overlay.classList.remove('hidden');
  panel.innerHTML = '<h1>💀 ТЫ ПОГИБ</h1><p>Государство выражает соболезнования и выдаёт новое тело. Монеты остаются при тебе.</p><button class="bigbtn" id="go-retry">ПОПРОБОВАТЬ СНОВА</button> <button class="graybtn" id="go-menu2">В МЕНЮ</button>';
  document.getElementById('go-retry').addEventListener('click', startMission);
  document.getElementById('go-menu2').addEventListener('click', showMenu);
}

// ---------- запуск миссии ----------
let shootCd = 0, missionT = 0;
function startMission() {
  clearWorld();
  const m = MIS[S.mission];
  sun.intensity = m.dark ? 0.05 : 1.2;
  hemi.intensity = m.dark ? 0.12 : 0.9;
  buildArena(m.arena);
  if (m.special === 'execution') spawnExecution(); else spawnEnemies(m);
  S.hp = 100;
  S.weapon = S.weapons[3] ? 3 : (S.weapons[2] ? 2 : (S.weapons[1] ? 1 : 0));
  player.pos.set(0, 1.7, arenaBox.d / 2 - 6);
  player.yaw = 0; player.pitch = 0;
  missionT = 0;
  S.phase = 'play';
  overlay.classList.add('hidden');
  document.getElementById('hud').style.display = 'block';
  say(m.intro);
  updateHUD();
  if (IS_TOUCH) {
    showTouchUI(true);
    showPlayButtons();
    joyBase.style.display = 'block';
    joyBase.style.opacity = '0.4';
    joyBase.style.left = '26px';
    joyBase.style.top = (innerHeight - 170) + 'px';
    joyStick.style.transform = 'translate(0px,0px)';
    document.getElementById('btn-fire').style.display = 'flex';
    document.getElementById('btn-jump').style.display = 'flex';
    document.getElementById('btn-wep').style.display = 'flex';
    document.getElementById('btn-f').style.display = (S.mission === 3) ? 'flex' : 'none';
    document.getElementById('btn-e').style.display = (MIS[S.mission].special === 'execution') ? 'flex' : 'none';
  } else {
    document.getElementById('btn-restart').style.display = 'flex';
    document.getElementById('btn-home').style.display = 'flex';
    try { const pl = renderer.domElement.requestPointerLock(); if (pl && pl.catch) pl.catch(() => {}); } catch (e) {}
  }
}

// ---------- выстрелы ----------
const tracerPool = [];
function addTracer(a, b) {
  const g = new THREE.BufferGeometry().setFromPoints([a.clone(), b.clone()]);
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffe28f }));
  scene.add(l);
  tracerPool.push({ m: l, t: 0.09 });
}
function updateTracers(dt) {
  for (let i = tracerPool.length - 1; i >= 0; i--) {
    tracerPool[i].t -= dt;
    if (tracerPool[i].t <= 0) { scene.remove(tracerPool[i].m); tracerPool.splice(i, 1); }
  }
}
const ray = new THREE.Raycaster();
function playerShoot() {
  if (shootCd > 0 || S.phase !== 'play') return;
  const w = WEAPONS[S.weapon];
  shootCd = w.cd;
  sfx(w.sound);
  S.shakeT = 0.06;
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = [];
  for (const e of enemies) if (!e.dead) targets.push(e.mesh);
  const hits = ray.intersectObjects(targets, true);
  if (hits.length) {
    let o = hits[0].object, e = null;
    while (o && o !== scene) { if (o.userData.enemy) { e = o.userData.enemy; break; } o = o.parent; }
    if (e) hitEnemy(e, w.dmg);
  }
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  addTracer(camera.position.clone(), camera.position.clone().add(dir.multiplyScalar(60)));
}
function hitEnemy(e, dmg) {
  if (e.kind === 'exec' || e.kind === 'sobr') return;
  if (e.boss && MIS[S.mission].boss && MIS[S.mission].boss.special === 'disco') {
    say(['ТЫ: «Нельзя по-простому! Госзаказ — казнь! Кричи [F]!»']);
    return;
  }
  e.hp -= dmg;
  sfx('hit');
  if (e.boss && !e.awake) {
    e.awake = true;
    e.mesh.rotation.x = 0;
    e.mesh.position.y = 0;
    if (MIS[S.mission].boss && MIS[S.mission].boss.script && !e.scriptDone) boss3Wake(e);
  }
  if (e.hp <= 0 && !e.dead) {
    e.dead = true;
    sfx('die');
    e.mesh.rotation.x = -Math.PI / 2;
    e.mesh.position.y = 0.35;
    S.coins += e.boss ? 500 : 25;
    sfx('coin');
    if (e.boss) setTimeout(checkWin, 700);
  }
}
function boss3Wake(e) {
  e.scriptDone = true;
  e.armed = true;
  say(['Босс №3: «Помогите! Охрана!»', 'ТЫ: «Выбирай: тебя убьют или ты умрёшь сам»', 'Босс №3: «Я выбираю первое! Не надо! Охрана! Помо—»', 'Договорить он не успел. Охрана уже мертва. А он — нет.']);
}
function shout() {
  if (S.mission !== 3 || S.phase !== 'play') return;
  sfx('scream');
  S.shakeT = 0.2;
  for (const e of enemies) {
    if (e.kind === 'dancer' && !e.dead) {
      e.mesh.rotation.x = -Math.PI / 2;
      e.mesh.position.y = 0.35;
      e.dead = true; e.pacified = true;
    }
  }
  const bossE = enemies.find(e => e.boss && !e.dead);
  if (bossE) { bossE.dead = true; bossE.pacified = true; bossE.mesh.rotation.x = 0; bossE.mesh.position.y = 0; }
  say(['ТЫ: «ЛОЖИТЕСЬ ВСЕ!»', 'Босс №5: «Вы на дискотеку пришли?»', 'Полиция: «Нам не до этого. Кстати, на ВАЗ заказывали казнь.»', 'Полиция надевает ручники…', 'Босс №5: «За что? Почему? Я больше не буду!»', 'ТЫ: «Это твоё последнее „больше не буду"»', 'Казнь приведена в исполнение. +500K']);
  setTimeout(checkWin, 500);
}
function checkWin() {
  if (S.phase !== 'play' && S.phase !== 'dialog') return;
  const m = MIS[S.mission];
  if (m.special === 'execution') {
    if (enemies.filter(e => e.kind === 'exec' && !e.dead).length === 0) { document.exitPointerLock(); showWin(); }
  } else if (m.boss) {
    const b = enemies.find(e => e.boss);
    if (b && b.dead) { document.exitPointerLock(); showWin(); }
  }
}

// ---------- ввод ----------
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (S.phase === 'menu') {
    const n = menuLevel === 'root' ? ROOT_ITEMS.length : (menuLevel === 'shop' ? 3 : (menuLevel === 'settings' ? 2 : MIS.length));
    if (e.code === 'ArrowUp' || e.code === 'KeyW') { menuSel = (menuSel + n - 1) % n; renderGtaMenu(); }
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') { menuSel = (menuSel + 1) % n; renderGtaMenu(); }
    else if (e.code === 'Enter' || e.code === 'Space') {
      if (menuLevel === 'root') gtaActivate();
      else if (menuLevel === 'shop') { const k = menuSel + 1; if (!S.weapons[k] && S.coins >= WEAPONS[k].price) { S.coins -= WEAPONS[k].price; S.weapons[k] = true; saveSave(); sfx('coin'); renderGtaMenu(); } }
      else if (menuLevel === 'settings') { if (menuSel === 0) cycleSens(); else S.sound = !S.sound; saveSave(); renderGtaMenu(); }
      else if (menuLevel === 'view') { const i = menuSel; if (i + 1 <= S.unlocked) { S.mission = i; showIntro(); } }
    }
    else if (e.code === 'Escape' && menuLevel !== 'root') { menuLevel = 'root'; menuSel = 0; menuMsg = ''; renderGtaMenu(); }
    return;
  }
  if (S.phase === 'dialog' && (e.code === 'Space' || e.code === 'Enter')) { nextLine(); return; }
  if (S.phase !== 'play') return;
  if (e.code === 'Digit1') S.weapon = 0;
  if (e.code === 'Digit2' && S.weapons[1]) S.weapon = 1;
  if (e.code === 'Digit3' && S.weapons[2]) S.weapon = 2;
  if (e.code === 'Digit4' && S.weapons[3]) S.weapon = 3;
  if (e.code === 'KeyF') shout();
  if (e.code === 'KeyE') execNear();
  if (e.code === 'Space' && player.onGround) { player.vy = 4.6; player.onGround = false; }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
renderer.domElement.addEventListener('mousedown', (e) => {
  if (S.phase !== 'play') return;
  if (document.pointerLockElement !== renderer.domElement) { renderer.domElement.requestPointerLock(); return; }
  if (e.button === 0) playerShoot();
});
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  player.yaw -= e.movementX * 0.0024 * S.sens;
  player.pitch -= e.movementY * 0.0022 * S.sens;
  player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
});

// ---------- сенсорное управление ----------
const IS_TOUCH = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
let joyId = null, joyOrigin = null, joyVec = { x: 0, y: 0 };
let lookId = null, lookLast = null;
let firing = false;
const joyBase = document.getElementById('joy-base'), joyStick = document.getElementById('joy-stick');
if (IS_TOUCH) {
  renderer.domElement.addEventListener('touchstart', (e) => {
    if (S.phase !== 'play' && S.phase !== 'dialog') return;
    for (const t of e.changedTouches) {
      if (t.clientX < innerWidth * 0.45 && joyId === null) {
        joyId = t.identifier;
        joyOrigin = { x: t.clientX, y: t.clientY };
        joyBase.style.display = 'block';
        joyBase.style.opacity = '0.9';
        joyBase.style.left = (t.clientX - 60) + 'px';
        joyBase.style.top = (t.clientY - 60) + 'px';
        joyStick.style.transform = 'translate(0px,0px)';
      } else if (lookId === null) {
        lookId = t.identifier;
        lookLast = { x: t.clientX, y: t.clientY };
      }
    }
    e.preventDefault();
  }, { passive: false });
  addEventListener('touchmove', (e) => {
    let used = false;
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) {
        let dx = t.clientX - joyOrigin.x, dy = t.clientY - joyOrigin.y;
        const d = Math.hypot(dx, dy), max = 50;
        if (d > max) { dx = dx / d * max; dy = dy / d * max; }
        joyVec = { x: dx / max, y: dy / max };
        joyStick.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
        used = true;
      } else if (t.identifier === lookId) {
        player.yaw -= (t.clientX - lookLast.x) * 0.005 * S.sens;
        player.pitch -= (t.clientY - lookLast.y) * 0.005 * S.sens;
        player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
        lookLast = { x: t.clientX, y: t.clientY };
        used = true;
      }
    }
    if (used) e.preventDefault();
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; joyVec = { x: 0, y: 0 }; joyBase.style.opacity = '0.4'; joyStick.style.transform = 'translate(0px,0px)'; }
      if (t.identifier === lookId) lookId = null;
    }
  };
  addEventListener('touchend', endTouch);
  addEventListener('touchcancel', endTouch);
  const bindBtn = (id, down, up) => {
    const el = document.getElementById(id);
    el.addEventListener('touchstart', (e) => { e.preventDefault(); down(); }, { passive: false });
    if (up) el.addEventListener('touchend', (e) => { e.preventDefault(); up(); }, { passive: false });
    el.addEventListener('touchcancel', () => { if (up) up(); });
  };
  bindBtn('btn-fire', () => { firing = true; }, () => { firing = false; });
  bindBtn('btn-jump', () => { if (S.phase === 'play' && player.onGround) { player.vy = 4.6; player.onGround = false; } });
  bindBtn('btn-wep', () => {
    if (S.phase !== 'play') return;
    for (let k = 1; k <= 4; k++) { const w = (S.weapon + k) % 4; if (S.weapons[w]) { S.weapon = w; break; } }
  });
  bindBtn('btn-f', () => shout());
  bindBtn('btn-e', () => execNear());
} 
for (const [pid, pfn] of [['btn-restart', () => { if (S.phase === 'play' || S.phase === 'dialog') startMission(); }], ['btn-home', () => { if (S.phase === 'play' || S.phase === 'dialog') { try { document.exitPointerLock(); } catch (e) {} showMenu(); } }]]) {
  const pel = document.getElementById(pid);
  pel.addEventListener('click', (e) => { e.stopPropagation(); pfn(); });
  pel.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); pfn(); }, { passive: false });
}

function execNear() {
  if (S.phase !== 'play' || MIS[S.mission].special !== 'execution') return;
  for (const e of enemies) {
    if (e.kind === 'exec' && !e.dead && Math.hypot(e.mesh.position.x - player.pos.x, e.mesh.position.z - player.pos.z) < 3.2) {
      e.dead = true;
      sfx('shot2');
      S.shakeT = 0.3;
      flashRed(0.5);
      e.mesh.rotation.x = -Math.PI / 2;
      e.mesh.position.y = 0.35;
      S.coins += 10000000;
      sfx('coin');
      const left = enemies.filter(x => x.kind === 'exec' && !x.dead).length;
      say(left > 0 ? ['Босс №' + (e.idx + 1) + ' казнён. Осталось: ' + left + '. +10 млн'] : ['Последний босс казнён. Госзаказ закрыт.']);
      setTimeout(checkWin, 400);
      return;
    }
  }
}

// ---------- вспышка урона ----------
const flashDiv = document.createElement('div');
flashDiv.style.cssText = 'position:fixed;inset:0;background:#ff2222;opacity:0;pointer-events:none;z-index:8;transition:opacity .12s;';
document.body.appendChild(flashDiv);
let flashT = 0;
function flashRed(a) { flashDiv.style.opacity = a; flashT = 0.14; }

// ---------- коллизии ----------
function resolveCollide(px, pz) {
  const R = 0.45;
  for (const o of obstacles) {
    const hw = o.w / 2 + R, hd = o.d / 2 + R;
    const dx = px - o.x, dz = pz - o.z;
    if (Math.abs(dx) < hw && Math.abs(dz) < hd) {
      const ox = hw - Math.abs(dx), oz = hd - Math.abs(dz);
      if (ox < oz) px = o.x + (dx >= 0 ? hw : -hw); else pz = o.z + (dz >= 0 ? hd : -hd);
    }
  }
  const lim = (v, m) => Math.max(-m / 2 + 0.6, Math.min(m / 2 - 0.6, v));
  return [lim(px, arenaBox.w), lim(pz, arenaBox.d)];
}

// ---------- враги ----------
function updateEnemies(dt) {
  const m = MIS[S.mission];
  for (const e of enemies) {
    if (e.dead) continue;
    e.animT += dt;
    const mp = e.mesh.position;
    const toP = new THREE.Vector3(player.pos.x - mp.x, 0, player.pos.z - mp.z);
    const dist = toP.length();
    if (e.kind !== 'dancer' && e.kind !== 'exec') e.mesh.rotation.y = Math.atan2(toP.x, toP.z);
    if (e.kind === 'exec') continue;
    if (e.kind === 'sobr') continue;
    if (e.kind === 'dancer' && e.pacified) continue;
    if (e.kind === 'dancer') {
      mp.y = Math.abs(Math.sin(e.animT * 6)) * 0.3;
      e.mesh.rotation.y += Math.sin(e.animT * 3) * 0.06;
      continue;
    }
    if (e.boss && m.boss && m.boss.special === 'disco') {
      mp.y = Math.abs(Math.sin(e.animT * 7)) * 0.35;
      e.mesh.rotation.y = Math.PI + Math.sin(e.animT * 3.2) * 0.9;
      continue;
    }
    const l = e.mesh.userData.limbs;
    if (e.kind === 'fear' && l) { l.armL.rotation.x = Math.sin(e.animT * 14) * 0.3; l.armR.rotation.x = Math.sin(e.animT * 15) * 0.3; }
    const canAct = (e.awake !== false) && S.phase === 'play' && (e.armed || e.boss) && (e.wave !== 2 || wave2Spawned);
    if (canAct) {
      const speed = e.boss ? (m.boss.fast ? 5.2 : 3.2) : 2.6;
      if (dist > 9) {
        toP.normalize();
        const r = resolveCollide(mp.x + toP.x * speed * dt, mp.z + toP.z * speed * dt);
        mp.x = r[0]; mp.z = r[1];
      }
      e.cd -= dt;
      if (e.cd <= 0 && dist < 34) {
        e.cd = e.boss ? 1.1 + Math.random() * 0.8 : 1.7 + Math.random() * 1.2;
        sfx('shot');
        addTracer(mp.clone().setY(1.4), player.pos.clone());
        const missChance = e.boss ? (m.boss.fast ? 0.5 : 0.35) : 0.55;
        if (Math.random() > missChance) {
          S.hp -= e.boss ? 9 : 6;
          flashRed(0.35);
          S.shakeT = 0.15;
          if (S.hp <= 0) { S.hp = 0; document.exitPointerLock(); showDead(); return; }
        }
      }
    }
    if (l && e.kind !== 'wife' && e.kind !== 'kpp') { l.legL.rotation.x = Math.sin(e.animT * 7) * 0.4; l.legR.rotation.x = -Math.sin(e.animT * 7) * 0.4; }
  }
  if (S.mission === 8 && !wave2Spawned) {
    const wave1alive = enemies.some(e => e.wave === 1 && !e.dead);
    if (!wave1alive) {
      wave2Spawned = true;
      say(['Государство: «Вторая волна гвардии! Мы в тебя верим. Наверное.»']);
    }
  }
}

// ---------- игрок ----------
function updatePlayer(dt) {
  const sprint = (keys['ShiftLeft'] || keys['ShiftRight']) ? 1.7 : 1;
  const spd = 7.4 * sprint;
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  const fwd = ((keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0)) - joyVec.y;
  const str = ((keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0)) + joyVec.x;
  let vx = (-sin * fwd + cos * str), vz = (-cos * fwd - sin * str);
  const len = Math.hypot(vx, vz);
  if (len > 0) { vx /= len; vz /= len; }
  const r = resolveCollide(player.pos.x + vx * spd * dt, player.pos.z + vz * spd * dt);
  player.pos.x = r[0]; player.pos.z = r[1];
  if (!player.onGround) {
    player.vy -= 13 * dt;
    player.pos.y += player.vy * dt;
    if (player.pos.y <= 1.7) { player.pos.y = 1.7; player.vy = 0; player.onGround = true; }
  }
  if (shootCd > 0) shootCd -= dt;
  camera.position.set(player.pos.x, player.pos.y + (len > 0 ? Math.sin(performance.now() / 90) * 0.035 : 0), player.pos.z);
  if (S.shakeT > 0) {
    S.shakeT -= dt;
    camera.position.x += (Math.random() - 0.5) * 0.05;
    camera.position.y += (Math.random() - 0.5) * 0.05;
  }
  camera.rotation.set(0, 0, 0);
  camera.rotateY(player.yaw);
  camera.rotateX(player.pitch);
}

// ---------- диско-строб ----------
function updateDisco(dt) {
  if (!missionLights.length) return;
  const t = performance.now() / 1000;
  missionLights.forEach((L, i) => {
    L.color.setHSL((t * 0.6 + i * 0.33) % 1, 0.9, 0.55);
    L.intensity = 2.2 + Math.sin(t * 9 + i) * 1.2;
  });
  if (world.userData.ball) world.userData.ball.rotation.y += dt * 3;
}

// ---------- главный цикл ----------
let lastT = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  updateTracers(dt);
  if (firing && S.phase === 'play') playerShoot();
  if (S.phase === 'play' || S.phase === 'dialog') {
    missionT += dt;
    updatePlayer(dt);
    updateEnemies(dt);
    updateDisco(dt);
    updateDialog(dt);
    updateHUD();
    if (S.mission === 2 && S.phase === 'play') {
      const b = enemies.find(e => e.boss);
      if (b && !b.dead && b.awake && !b.scriptDone && b.hp <= 150) boss3Wake(b);
    }
  } else if (S.phase === 'menu' || S.phase === 'intro') {
    camera.position.set(Math.sin(now / 6000) * 8, 3, Math.cos(now / 6000) * 8);
    camera.lookAt(0, 1, 0);
  }
  if (flashT > 0) { flashT -= dt; if (flashT <= 0) flashDiv.style.opacity = 0; }
  renderer.render(scene, camera);
}
buildArena('hotel');
const urlMiss = parseInt(new URLSearchParams(location.search).get('mission') || '0', 10);
if (urlMiss >= 1 && urlMiss <= MIS.length) { S.mission = urlMiss - 1; startMission(); } else showMenu();
loop();
