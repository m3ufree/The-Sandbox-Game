/*
 * The Sandbox Game — Android 19 TV
 * Локальная пасхалка в доме игрока (Стеклянное).
 * Никаких внешних серверов. Экран и меню работают локально.
 */
export function createAndroid19TvEvent({ THREE, parent, showMessage, isPlaying, setPlaying }) {
  const HOME = { x: 86, z: 28 };
  const TV = { x: HOME.x, y: 1.95, z: HOME.z - 6.72 };
  const REMOTE = { x: HOME.x - 3.2, z: HOME.z + 1.2 };
  const SAVE_KEY = 'tsg-android19-tv-v1';
  let state = {};
  try { state = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); } catch (_) {}
  let hasRemote = !!state.hasRemote;
  let wifiConnected = !!state.wifiConnected;
  let powered = false, view = 'off', selected = 0, channel = 0;
  let bootTimer = 0, bootStage = '', previousPlaying = true;
  let disposed = false, hintCooldown = 0;

  const save = () => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ hasRemote, wifiConnected })); } catch (_) {}
  };
  const distance = p => Math.hypot(p.x - HOME.x, p.z - HOME.z);

  const root = new THREE.Group();
  root.name = 'android19-tv-room';
  parent.add(root);

  // Телевизор закреплён на внутренней стороне северной стены.
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(3.05, 1.82, 0.16),
    new THREE.MeshStandardMaterial({ color: 0x111820, metalness: 0.55, roughness: 0.3 })
  );
  frame.position.set(TV.x, TV.y, TV.z);
  root.add(frame);

  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 288;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(2.88, 1.62),
    new THREE.MeshBasicMaterial({ map: texture })
  );
  screen.position.set(TV.x, TV.y, TV.z + 0.086);
  root.add(screen);

  const ledMat = new THREE.MeshBasicMaterial({ color: 0x414a55 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), ledMat);
  led.position.set(TV.x, TV.y - 0.91, TV.z + 0.1);
  root.add(led);

  // Пульт — отдельный подбираемый предмет рядом с диванной зоной.
  const remote = new THREE.Group();
  remote.position.set(REMOTE.x, 0.18, REMOTE.z);
  remote.rotation.y = -0.25;
  root.add(remote);
  const remoteMat = new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.55 });
  const remoteBody = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.07, 0.58), remoteMat);
  remote.add(remoteBody);
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x49bfff, emissive: 0x12334b });
  for (let i = 0; i < 8; i++) {
    const key = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 0.045), keyMat);
    key.position.set(0, 0.045, -0.22 + i * 0.06);
    remote.add(key);
  }
  remote.visible = !hasRemote;

  // Простое изображение телевизора — обновляется только при смене экрана.
  function paint(title, subtitle = '') {
    ctx.fillStyle = '#081321'; ctx.fillRect(0, 0, 512, 288);
    const grad = ctx.createLinearGradient(0, 0, 512, 288);
    grad.addColorStop(0, '#1b3d69'); grad.addColorStop(1, '#080d18');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 512, 288);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 27px Arial'; ctx.fillText(title, 25, 52);
    ctx.fillStyle = '#a9c9ed'; ctx.font = '16px Arial'; ctx.fillText(subtitle, 26, 82);
    texture.needsUpdate = true;
  }

  function paintHome() {
    paint('Android 19', wifiConnected ? 'TVCable • Wi-Fi подключён' : 'TVCable • Wi-Fi не подключён');
    const apps = [['TVCable','#286eaa'],['Медиатека','#7651a9'],['Настройки','#277c70'],['Игры','#a65b2b']];
    apps.forEach((a,i) => {
      const x = 25 + (i % 2) * 235, y = 105 + Math.floor(i / 2) * 78;
      ctx.fillStyle = i === selected ? '#eaf5ff' : a[1];
      ctx.fillRect(x,y,215,62);
      ctx.fillStyle = i === selected ? '#14243a' : '#fff';
      ctx.font = 'bold 20px Arial'; ctx.fillText(a[0],x+17,y+38);
    });
    ctx.fillStyle = wifiConnected ? '#76edaa' : '#ffc078';
    ctx.font = '14px Arial'; ctx.fillText(wifiConnected ? 'Сеть TVCable подключена' : 'Нужна настройка Wi-Fi',25,270);
    texture.needsUpdate = true;
  }

  // DOM-пульт также удобен на Android: все кнопки доступны касанием.
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10020;display:none;align-items:center;justify-content:center;padding:12px;background:rgba(0,0,0,.76);font-family:Arial,sans-serif;color:white;';
  overlay.innerHTML = `
    <section style="width:min(520px,96vw);max-height:92vh;overflow:auto;background:#101b2c;border:1px solid #4779a8;border-radius:16px;padding:16px;box-shadow:0 12px 40px #000">
      <header id="a19-head" style="font-size:23px;font-weight:bold">Android 19</header>
      <p id="a19-info" style="color:#a9c9ed">Пульт телевизора</p>
      <main id="a19-content" style="min-height:100px"></main>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-top:12px">
        <button data-k="back">Назад</button><button data-k="up">▲</button><button data-k="power">⏻</button>
        <button data-k="left">◀</button><button data-k="ok">OK</button><button data-k="right">▶</button>
        <span></span><button data-k="down">▼</button><span></span>
      </div>
      <button id="a19-close" style="width:100%;margin-top:10px">Закрыть</button>
    </section>`;
  document.body.appendChild(overlay);
  const style = document.createElement('style');
  style.textContent = '#a19-content button,#a19-content input,[data-k],#a19-close{border:1px solid #527da8;border-radius:8px;padding:11px;background:#203d5d;color:#fff;font-size:15px;min-height:40px}';
  document.head.appendChild(style);
  const info = overlay.querySelector('#a19-info');
  const content = overlay.querySelector('#a19-content');

  function paintRadio() {
    paint('Радио-ТВ TSG', 'прямой эфир · высокий уровень развития TVCable');
    const tracks = ['Новости: силуэт арестован', 'Хит: «ЗА ЗАПИСЬ.» — Гоша feat. СОБР', 'Пельменный час (24/7)', 'Прогноз: кетчуп в районе ТЦ «Пётр»'];
    ctx.fillStyle = '#0a1a2e';
    for (let i = 0; i < 26; i++) {
      const h = 8 + Math.abs(Math.sin(i * 2.7)) * 42;
      ctx.fillRect(40 + i * 16, 250 - h, 8, h);
    }
    ctx.fillStyle = '#ffd34e'; ctx.font = '15px Arial';
    tracks.forEach((t, i) => ctx.fillText('\u25b6 ' + t, 30, 120 + i * 24));
    ctx.fillStyle = '#76edaa'; ctx.font = '13px Arial';
    ctx.fillText('Радио-ТВ: звук И картинка. TSG работает над этим.', 30, 232);
    texture.needsUpdate = true;
  }

  function render() {
    if (view === 'off') {
      info.textContent = 'Телевизор выключен';
      content.innerHTML = '<p>Нажми ⏻ на пульте.</p>';
      paint('ANDROID 19','Телевизор выключен');
    } else if (view === 'boot') {
      info.textContent = 'Обновление системы…';
      content.innerHTML = '<p style="padding:18px">◌ Проверка системы и загрузка…</p>';
      paint('Обновление системы…','Android 19 • Проверка обновления');
    } else if (view === 'no-wifi') {
      info.textContent = 'Нет подключения к Wi-Fi';
      content.innerHTML = '<p>Не удалось подключиться к TVCable. Возврат в меню…</p>';
      paint('Нет подключения к Wi-Fi','Возврат в меню…');
    } else if (view === 'home') {
      info.textContent = wifiConnected ? 'Wi-Fi: TVCable подключён' : 'Wi-Fi: нет подключения';
      content.innerHTML = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:7px"><button data-app="tv">📡 TVCable</button><button data-app="media">🎬 Медиатека</button><button data-app="settings">⚙ Настройки</button><button data-app="games">🎮 Игры</button></div>';
      content.querySelectorAll('[data-app]').forEach(b => b.addEventListener('click', () => openApp(b.dataset.app)));
      paintHome();
    } else if (view === 'settings') {
      info.textContent = 'Настройки сети';
      content.innerHTML = '<p>Wi-Fi сеть: <b>TVCable</b></p><p id="a19-status">'+(wifiConnected?'Подключено':'Не подключено')+'</p><button id="a19-enter">Ввести пароль Wi-Fi</button><div id="a19-passbox" style="display:none;margin-top:10px"><input id="a19-pass" type="password" inputmode="numeric" maxlength="6" placeholder="Пароль" style="width:100%;box-sizing:border-box;margin-bottom:8px"><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">'+[1,2,3,4,5,6,7,8,9,0].map(n=>'<button data-digit="'+n+'">'+n+'</button>').join('')+'<button data-del="1">⌫</button></div><button id="a19-submit" style="width:100%;margin-top:8px">Подключиться</button></div>';
      content.querySelector('#a19-enter').onclick = () => { content.querySelector('#a19-passbox').style.display='block'; };
      const input = content.querySelector('#a19-pass');
      content.querySelectorAll('[data-digit]').forEach(b=>b.onclick=()=>{ if(input.value.length<6) input.value+=b.dataset.digit; });
      content.querySelector('[data-del]').onclick=()=>{input.value=input.value.slice(0,-1);};
      content.querySelector('#a19-submit').onclick=()=>connectWifi(input.value);
      paint('Настройки','Wi-Fi • TVCable');
    } else if (view === 'tv') {
      const channels = ['TSG Новости','Купино ТВ','Погода TSG','Радио-ТВ TSG'];
      info.textContent = 'TVCable • локальный демонстрационный эфир';
      content.innerHTML = '<p style="font-size:20px">📺 '+channels[channel]+'</p><button id="a19-next">Следующий канал</button>';
      content.querySelector('#a19-next').onclick=()=>{channel=(channel+1)%channels.length;render();};
      if (channel === 3) paintRadio(); else paint('TVCable',channels[channel]);
    } else {
      const label = view === 'media' ? 'Медиатека' : 'Игры';
      info.textContent = label;
      content.innerHTML = '<p>'+label+' • локальное меню Android 19</p><p>Демонстрационное приложение.</p>';
      paint(label,'Android 19');
    }
  }

  function openApp(app) {
    if (app === 'settings') view = 'settings';
    else if (app === 'tv') {
      if (!wifiConnected) { view = 'settings'; showMessage('📡 Подключи TVCable в настройках телевизора'); }
      else view = 'tv';
    } else view = app;
    render();
  }

  function startBoot() {
    powered = true; view = 'boot'; bootStage = 'initial'; bootTimer = 2.4;
    ledMat.color.set(0x35d7ff); render();
  }

  function connectWifi(value) {
    if (value !== '123457') {
      wifiConnected = false; save();
      view = 'boot'; bootStage = 'bad'; bootTimer = 2.2; render();
      return;
    }
    wifiConnected = true; save();
    view = 'boot'; bootStage = 'good'; bootTimer = 2.2; render();
  }

  function key(k) {
    if (!powered && k !== 'power') return;
    if (k === 'power') {
      if (powered) { powered=false; view='off'; ledMat.color.set(0x414a55); render(); }
      else startBoot();
      return;
    }
    if (k === 'back') { view='home'; render(); return; }
    if (view === 'home') {
      if (k==='left') selected=(selected+3)%4;
      if (k==='right') selected=(selected+1)%4;
      if (k==='up') selected=(selected+2)%4;
      if (k==='down') selected=(selected+2)%4;
      if (k==='ok') { openApp(['tv','media','settings','games'][selected]); return; }
      paintHome();
    } else if (view === 'tv' && k === 'ok') { channel=(channel+1)%4; render(); }
  }

  function open() {
    if (overlay.style.display === 'flex') return; // уже открыто — не затираем previousPlaying
    if (!hasRemote) { showMessage('📺 Нужен пульт! Найди пульт рядом с телевизором.'); return; }
    previousPlaying = isPlaying();
    setPlaying(false);
    overlay.style.display='flex';
    render();
  }
  function close() {
    overlay.style.display='none';
    setPlaying(previousPlaying);
  }
  overlay.querySelectorAll('[data-k]').forEach(b=>b.addEventListener('click',()=>key(b.dataset.k)));
  overlay.querySelector('#a19-close').addEventListener('click',close);
  function onKey(e) {
    if (overlay.style.display !== 'flex') return;
    const map = {ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',Enter:'ok',Escape:'back'};
    if (e.code === 'KeyP') { key('power'); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (['KeyE','KeyB','KeyM','KeyX','KeyF','KeyT','KeyG','Space'].includes(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (map[e.key]) { key(map[e.key]); e.preventDefault(); e.stopImmediatePropagation(); }
  }
  window.addEventListener('keydown',onKey,true);

  function tryInteract(position) {
    if (!position || disposed) return false;
    if (!hasRemote && Math.hypot(position.x-REMOTE.x,position.z-REMOTE.z)<2.1) {
      hasRemote=true; remote.visible=false; save();
      showMessage('🎮 Пульт подобран! Подойди к телевизору.');
      return true;
    }
    if (Math.hypot(position.x-TV.x,position.z-TV.z)<4.0) {
      open(); return true;
    }
    return false;
  }

  function update(dt, position) {
    if (disposed) return;
    hintCooldown=Math.max(0,hintCooldown-dt);
    if (!hasRemote && position && Math.hypot(position.x-REMOTE.x,position.z-REMOTE.z)<2.1 && hintCooldown<=0) {
      showMessage('🎮 E (или 🚗) — подобрать пульт');
      hintCooldown=2.5;
    }
    if (view === 'boot') {
      bootTimer-=dt;
      if (bootTimer<=0) {
        if (bootStage==='initial') {
          if (wifiConnected) { view='home'; bootStage=''; }
          else { view='no-wifi'; bootStage='offline'; bootTimer=1.7; }
        } else if (bootStage==='bad') {
          view='no-wifi'; bootStage='offline'; bootTimer=1.7;
        } else { view='home'; bootStage=''; }
        render();
      }
    } else if (view === 'no-wifi' && bootTimer>0) {
      bootTimer-=dt;
      if (bootTimer<=0) { view='home'; render(); }
    }
  }

  function dispose() {
    disposed=true; window.removeEventListener('keydown',onKey,true);
    overlay.remove(); style.remove(); parent.remove(root);
    root.traverse(o=>{ if(o.geometry)o.geometry.dispose(); if(o.material){const ms=Array.isArray(o.material)?o.material:[o.material];ms.forEach(m=>{if(m.map)m.map.dispose();m.dispose();});} });
    texture.dispose();
  }

  paint('ANDROID 19','Нужен пульт');
  return { update, tryInteract, dispose, isOpen:()=>overlay.style.display==='flex' };
}
