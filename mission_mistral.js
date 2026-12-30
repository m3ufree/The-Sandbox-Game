import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

/*
 * TSG · Сатирическая миссия «Штурм офиса Mistral»
 * Изолированная мини-локация. Не меняет worldGroup, NPC и AI-трафик.
 * Финальный эффект — мультяшный RESET PULSE, не взрывное устройство.
 */
export class MistralMission {
  constructor({ scene, player, showMessage }) {
    this.scene = scene;
    this.player = player;
    this.showMessage = showMessage || (() => {});
    this.root = new THREE.Group();
    this.root.visible = false;
    this.active = false;
    this.done = false;
    this.stage = 0;
    this.seconds = 10;
    this.particles = [];
    this.base = new THREE.Vector3();
    this.interactButton = null;
    this.status = null;
    this.onKey = this.onKey.bind(this);
    this.build();
  }

  mat(color, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.72, ...extra });
  }

  box(parent, x, y, z, w, h, d, color, material = null) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      material || this.mat(color)
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  build() {
    // Пол и стеклянные стены.
    this.box(this.root, 0, -0.15, 0, 24, 0.3, 20, 0x303943);
    const glass = this.mat(0x74b9d1, { transparent: true, opacity: 0.28 });
    this.box(this.root, 0, 4.5, -9.8, 24, 9, 0.18, 0x74b9d1, glass);
    this.box(this.root, -11.9, 4.5, 0, 0.18, 9, 20, 0x74b9d1, glass);
    this.box(this.root, 11.9, 4.5, 0, 0.18, 9, 20, 0x74b9d1, glass);
    this.box(this.root, 0, 4.5, 9.8, 24, 9, 0.18, 0x74b9d1, glass);

    // Столовая и оливье.
    this.box(this.root, -6, 0.85, 5, 4.5, 0.18, 2.4, 0x765034);
    for (let i = 0; i < 3; i++) {
      const bowl = new THREE.Mesh(
        new THREE.SphereGeometry(0.34, 10, 8),
        this.mat(0xb8d889)
      );
      bowl.scale.y = 0.48;
      bowl.position.set(-7 + i, 1.08, 5);
      this.root.add(bowl);
    }
    const sign = this.box(this.root, -6, 2.2, 3.75, 3.6, 0.65, 0.12, 0x243b30);
    sign.userData.label = 'СТОЛОВАЯ · ОЛИВЬЕ';

    // Серверная: стойки и светящиеся индикаторы.
    this.box(this.root, 7.2, 2, -4.7, 8.8, 4, 0.25, 0x1b2531);
    this.racks = [];
    for (let i = 0; i < 4; i++) {
      const rack = this.box(this.root, 4 + i * 1.9, 1.65, -7, 1.25, 3.3, 1.2, 0x111923);
      this.racks.push(rack);
      for (let j = 0; j < 3; j++) {
        const led = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 0.09, 0.035),
          new THREE.MeshBasicMaterial({ color: j === 0 ? 0x46e39a : 0x58a9ff })
        );
        led.position.set(3.55 + i * 1.9, 0.8 + j * 0.55, -6.36);
        this.root.add(led);
      }
    }

    // Декоративные таблички.
    this.box(this.root, 7.2, 4.1, -8.9, 5, 0.55, 0.1, 0x263e55);

    // Боты поддержки и AI Agent — условные игровые персонажи.
    this.bots = [
      this.makeBot(-3, 0, -1, false),
      this.makeBot(1, 0, 2, false),
      this.makeBot(8.5, 0, 1, true)
    ];
    this.scene.add(this.root);
  }

  makeBot(x, y, z, boss) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 1.15, 0.55),
      this.mat(boss ? 0x7650b5 : 0x367aa9)
    );
    body.position.y = 0.75;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 12, 10),
      this.mat(0xd8e5eb)
    );
    head.position.y = 1.55;
    group.add(body, head);
    group.position.set(x, y, z);
    group.userData = { boss, disabled: false, shield: boss };
    this.root.add(group);
    return group;
  }

  makeHud() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;z-index:90;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);transform:translateX(-50%);width:min(440px,92vw);padding:12px;background:#101b28ee;border:1px solid #587b9d;border-radius:14px;color:#eef6ff;font:13px Arial;box-shadow:0 8px 30px #0009;text-align:center';
    const status = document.createElement('div');
    status.style.cssText = 'font-weight:800;margin-bottom:8px;line-height:1.45';
    const button = document.createElement('button');
    button.textContent = 'ВЗАИМОДЕЙСТВОВАТЬ';
    button.style.cssText = 'width:100%;padding:12px;border:0;border-radius:9px;background:#397bb8;color:white;font-weight:800';
    button.addEventListener('click', () => this.interact());
    wrap.append(status, button);
    document.body.appendChild(wrap);
    this.hud = wrap;
    this.status = status;
    this.interactButton = button;
    this.refreshHud();
  }

  refreshHud() {
    if (!this.status) return;
    const tasks = [
      'Вход в офис · осмотритесь',
      'Подойдите к ботам поддержки',
      'Отключите щит AI Agent',
      'Найдите стойки серверной',
      'RESET PULSE: ' + Math.ceil(this.seconds) + ' сек.',
      'ЛИМИТ СБРОШЕН · МИССИЯ ВЫПОЛНЕНА'
    ];
    this.status.textContent = 'MISTRAL OFFICE · ' + (tasks[this.stage] || tasks[5]);
  }

  activate() {
    if (this.active) return;
    this.active = true;
    this.done = false;
    this.stage = 0;
    this.seconds = 10;
    // Создаём офис рядом с игроком, не перестраивая основную карту.
    // Ставим офис перед игроком, а самого игрока — снаружи перед входом.
    // Так здание не появляется вокруг камеры и его видно сразу после запуска.
    const forwardX = -Math.sin(this.player.yaw || 0);
    const forwardZ = -Math.cos(this.player.yaw || 0);
    this.base.set(
      this.player.pos.x + forwardX * 18,
      0,
      this.player.pos.z + forwardZ * 18
    );
    this.root.position.copy(this.base);
    this.root.visible = true;
    this.player.pos.set(this.base.x, 1.7, this.base.z + 14);
    this.player.yaw = 0;
    this.player.pitch = 0;
    this.makeHud();
    window.addEventListener('keydown', this.onKey);
    this.showMessage('🎬 MISTRAL OFFICE: «Thanks for reaching out…»');
    this.showMessage('Миссия началась. Найдите ботов поддержки.');
    this.refreshHud();
  }

  onKey(event) {
    if (!this.active || this.done || event.repeat) return;
    if (event.key === 'e' || event.key === 'E' || event.key === 'у' || event.key === 'У') {
      event.preventDefault();
      this.interact();
    }
  }

  nearestBot() {
    let found = null;
    let best = 3.2;
    for (const bot of this.bots) {
      if (bot.userData.disabled) continue;
      const dx = this.player.pos.x - (this.base.x + bot.position.x);
      const dz = this.player.pos.z - (this.base.z + bot.position.z);
      const d = Math.hypot(dx, dz);
      if (d < best) { best = d; found = bot; }
    }
    return found;
  }

  interact() {
    if (!this.active || this.done) return;
    if (this.stage === 0) {
      const dx = this.player.pos.x - this.base.x;
      const dz = this.player.pos.z - (this.base.z - 1);
      if (Math.hypot(dx, dz) > 7) {
        this.showMessage('Осмотрите офис и подойдите к стойке поддержки.');
        return;
      }
      this.stage = 1;
      this.showMessage('Support Bot: Thanks for reaching out…');
      this.showMessage('Подойдите к ботам и нажмите E / кнопку взаимодействия.');
    } else if (this.stage === 1) {
      const bot = this.nearestBot();
      if (!bot) {
        this.showMessage('Рядом нет бота. Подойдите ближе.');
        return;
      }
      if (bot.userData.boss && bot.userData.shield) {
        bot.userData.shield = false;
        this.showMessage('AI Agent: «передам человеку». Щит поддержки отключён!');
        this.refreshHud();
        return;
      }
      bot.userData.disabled = true;
      bot.visible = false;
      this.showMessage(bot.userData.boss
        ? 'AI Agent отключён.'
        : 'Support Bot отключён. Thanks for reaching out…');
      if (this.bots.every(b => b.userData.disabled)) {
        this.stage = 2;
        this.showMessage('Все боты отключены. Найдите серверную справа.');
      }
    } else if (this.stage === 2) {
      const dx = this.player.pos.x - (this.base.x + 7);
      const dz = this.player.pos.z - (this.base.z - 5);
      if (Math.hypot(dx, dz) > 5) {
        this.showMessage('Серверная находится справа, за стеклянной перегородкой.');
        return;
      }
      this.stage = 3;
      this.seconds = 10;
      this.showMessage('Сервер лимитов найден. Активирован комедийный RESET PULSE!');
      this.showMessage('Обратный отсчёт: 10');
    } else if (this.stage === 3) {
      this.showMessage('RESET PULSE уже запущен. Осталось ' + Math.ceil(this.seconds) + ' сек.');
    }
    this.refreshHud();
  }

  spawnPulse() {
    const center = new THREE.Vector3(this.base.x + 7, 1.5, this.base.z - 5);
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.8, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xffdf75, transparent: true, opacity: 0.9 })
    );
    flash.position.copy(center);
    this.scene.add(flash);
    this.particles.push({ mesh: flash, life: 1.1, flash: true });

    // Декоративный дым и кубические обломки, без физики взрывного устройства.
    for (let i = 0; i < 14; i++) {
      const smoke = new THREE.Mesh(
        new THREE.SphereGeometry(0.25 + Math.random() * 0.3, 7, 6),
        new THREE.MeshBasicMaterial({
          color: 0x7d8790, transparent: true, opacity: 0.5
        })
      );
      smoke.position.copy(center);
      this.scene.add(smoke);
      this.particles.push({
        mesh: smoke, life: 2.2,
        velocity: new THREE.Vector3((Math.random() - 0.5) * 1.7, 0.7 + Math.random(), (Math.random() - 0.5) * 1.7)
      });
    }
    for (const rack of this.racks) {
      rack.rotation.z = 0.18;
      rack.position.y = 0.45;
      rack.material.color.setHex(0x303943);
    }
  }

  complete() {
    this.done = true;
    this.stage = 4;
    this.spawnPulse();
    this.showMessage('✨ RESET PULSE ЗАВЕРШЁН!');
    this.showMessage('ЛИМИТ СБРОШЕН');
    this.showMessage('ИДИТЕ НАХУЙ');
    this.showMessage('МИССИЯ ВЫПОЛНЕНА');
    try { localStorage.setItem('tsg-mistral-mission-v1', 'done'); } catch (e) {}
    this.refreshHud();
    if (this.interactButton) this.interactButton.style.display = 'none';
  }

  update(dt) {
    if (!this.active) return;
    if (this.stage === 3 && !this.done) {
      this.seconds = Math.max(0, this.seconds - dt);
      if (this.seconds <= 0) this.complete();
      else this.refreshHud();
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.velocity) p.mesh.position.addScaledVector(p.velocity, dt);
      if (p.flash) {
        p.mesh.scale.multiplyScalar(1 + dt * 2.2);
        p.mesh.material.opacity = Math.max(0, p.life / 1.1);
      } else {
        p.mesh.scale.multiplyScalar(1 + dt * 0.25);
        p.mesh.material.opacity = Math.max(0, p.life / 2.2) * 0.5;
      }
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey);
    if (this.hud) this.hud.remove();
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }
    this.scene.remove(this.root);
    this.root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(m => m.dispose());
      }
    });
    this.active = false;
    this.particles.length = 0;
  }
}
