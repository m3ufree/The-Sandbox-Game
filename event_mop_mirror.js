/*
 * The Sandbox Game — пасхалка «Швабра и зеркало»
 * Отдельный лёгкий модуль: только несколько Mesh, без собственного RAF.
 */
export function createMopMirrorEvent({ THREE, parent, getPlayerPosition, showMessage }) {
  const SAVE_KEY = 'tsg-mop-mirror-v1';
  const HOME = new THREE.Vector3(86, 0, 28);       // дом игрока в Стеклянном
  const SHOP = new THREE.Vector3(96, 0, 102);      // магазин в Купино
  let stage = 0;
  try { stage = Math.max(0, Math.min(3, Number(localStorage.getItem(SAVE_KEY)) || 0)); } catch (_) {}

  const root = new THREE.Group();
  root.name = 'mopMirrorEasterEgg';
  parent.add(root);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x68472f, roughness: 0.78 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x9abac5, metalness: 0.72, roughness: 0.16,
    transparent: true, opacity: 0.92, side: THREE.DoubleSide
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x9da6aa, metalness: 0.7, roughness: 0.35 });
  const mopMat = new THREE.MeshStandardMaterial({ color: 0xd7d0bd, roughness: 0.9 });
  const mirrorPivot = new THREE.Group();
  mirrorPivot.position.set(HOME.x + 6.35, 0.12, HOME.z - 0.2);
  root.add(mirrorPivot);

  // Рама с отражающей поверхностью на восточной стене дома.
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.05, 1.28), frameMat);
  frame.position.set(0, 1.04, 0);
  const pane = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.82, 1.05), glassMat);
  pane.position.set(-0.095, 1.04, 0);
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 1.38), metalMat);
  top.position.set(0, 2.08, 0);
  mirrorPivot.add(frame, pane, top);

  // Швабра стоит рядом с зеркалом.
  const mop = new THREE.Group();
  mop.position.set(HOME.x + 5.55, 0.12, HOME.z + 1.25);
  mop.rotation.z = -0.12;
  root.add(mop);
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.62, 7), frameMat);
  stick.position.y = 0.88;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 0.22), metalMat);
  head.position.y = 0.12;
  const fibers = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.3), mopMat);
  fibers.position.y = 0.02;
  mop.add(stick, head, fibers);

  const shards = [];
  let fallT = 0;
  let fallStarted = false;
  let soundPlayed = false;

  function save() {
    try { localStorage.setItem(SAVE_KEY, String(stage)); } catch (_) {}
  }
  function distance(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }

  function glassSound() {
    // Короткий синтетический звон; не загружает аудиофайл и не требует сервера.
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(260, ctx.currentTime + 0.28);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.31);
      osc.onended = () => ctx.close();
    } catch (_) {}
  }

  function makeShards() {
    // Маленькие плоские осколки лежат у стены; без тяжёлой физики.
    for (let i = 0; i < 9; i++) {
      const shard = new THREE.Mesh(
        new THREE.BoxGeometry(0.12 + (i % 3) * 0.045, 0.025, 0.08 + (i % 2) * 0.035),
        glassMat
      );
      shard.position.set(
        HOME.x + 6.05 + Math.random() * 0.55,
        0.16 + Math.random() * 0.04,
        HOME.z - 0.75 + Math.random() * 1.1
      );
      shard.rotation.y = Math.random() * Math.PI;
      root.add(shard);
      shards.push(shard);
    }
  }

  function breakMirror() {
    if (stage !== 0 || fallStarted) return;
    fallStarted = true;
    fallT = 0;
    stage = 1;
    save();
    glassSound();
    makeShards();
    showMessage('🪞 Зеркало разбилось! Поехали за новым зеркалом');
  }

  function canBuyMirror(position) {
    return stage === 1 && !!position && distance(position, SHOP) < 13;
  }

  function markPurchased() {
    if (stage !== 1) return false;
    stage = 2;
    save();
    showMessage('🛒 Новое зеркало куплено. Возвращайся домой в Стеклянное!');
    return true;
  }

  function update(dt, position) {
    if (!position) return;
    // Подход к швабре автоматически запускает событие.
    if (stage === 0 && distance(position, mop.position) < 1.45) breakMirror();

    // Падение зеркала с плавным наклоном, без физического движка.
    if (fallStarted && fallT < 0.65) {
      fallT = Math.min(0.65, fallT + dt);
      const t = fallT / 0.65;
      mirrorPivot.rotation.z = -1.32 * (t * t * (3 - 2 * t));
    }

    // После покупки зеркало возвращается на место, когда игрок дома.
    if (stage === 2 && distance(position, HOME) < 5.2) {
      stage = 3;
      save();
      mirrorPivot.rotation.z = 0;
      mirrorPivot.visible = true;
      for (const shard of shards) {
        root.remove(shard);
        shard.geometry.dispose();
      }
      shards.length = 0;
      showMessage('🧹 Швабра задела. История повторяется');
    }
  }

  // При перезагрузке мира сохраняем стадию события.
  if (stage >= 1 && stage <= 2) {
    mirrorPivot.rotation.z = -1.32;
    if (stage === 1) makeShards();
  }
  if (stage === 3) mirrorPivot.visible = true;

  function dispose() {
    parent.remove(root);
    root.traverse(obj => {
      if (obj.geometry) obj.geometry.dispose();
    });
    frameMat.dispose(); glassMat.dispose(); metalMat.dispose(); mopMat.dispose();
  }

  return { update, canBuyMirror, markPurchased, dispose };
}
