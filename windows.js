/* ============================================================
   NEXUS VOICE // HOLOGRAPHIC WINDOW MANAGER  (v4.8)
   ------------------------------------------------------------
   Окна рождаются из центра шара, живут в 4 углах (мини-режим),
   делят экран сеткой при мультиокне и соединяются пульсирующими
   нейронными связями на Canvas. Управление — JSON-командами ИИ.

   Команды:
     {"action":"spawn_video","query":"ремонт стиралки"}
     {"action":"spawn_images","query":"породы кошек","count":3}
     {"action":"spawn_weather","city":"Саратов"}
     {"action":"close_all"}
     {"action":"connect_windows","ids":[1,2],"label":"связано"}
     {"action":"spawn_multi","windows":[{...},{...}]}
   ============================================================ */
window.NexusWindows = (function () {
  'use strict';

  const layer  = document.getElementById('win-layer');
  const linkCv = document.getElementById('links');
  const lctx   = linkCv ? linkCv.getContext('2d') : null;

  let wins  = [];   // активные окна
  let links = [];   // нейронные связи {a,b,label}
  let seq   = 1;
  let pulse = 0;

  const PAD = 14;

  const vw = () => window.innerWidth;
  const vh = () => window.innerHeight;

  /* ==================== ГЕОМЕТРИЯ ==================== */

  // Первое окно: центр, ~45% экрана
  function centerRect() {
    const w0 = vw(), h0 = vh();
    const base = Math.max(w0, h0);
    const w = Math.min(base * 0.45, w0 * 0.94);
    const h = Math.min(base * 0.45, h0 * 0.62);
    return { x: (w0 - w) / 2, y: (h0 - h) / 2, w: w, h: h };
  }

  // Видео-окно: крупное, почти на весь экран (16:9)
  function videoRect() {
    const w0 = vw(), h0 = vh();
    const w = Math.min(w0 * 0.92, 1100);
    const h = Math.min(h0 * 0.86, w * 0.62);
    return { x: (w0 - w) / 2, y: (h0 - h) / 2, w: w, h: h };
  }

  function miniSize() {
    const w0 = vw(), h0 = vh();
    return { w: Math.min(w0 * 0.30, 250), h: Math.min(h0 * 0.26, 210) };
  }

  // 4 свободные зоны (углы). 5-е окно ложится стопкой со смещением 15px.
  function cornerRect(idx, stack) {
    const w0 = vw(), h0 = vh();
    const s = miniSize();
    const off = (stack || 0) * 15;
    const spots = [
      { x: PAD,               y: PAD },
      { x: w0 - s.w - PAD,    y: PAD },
      { x: PAD,               y: h0 - s.h - PAD },
      { x: w0 - s.w - PAD,    y: h0 - s.h - PAD }
    ];
    const p = spots[idx % 4];
    return { x: p.x + off, y: p.y + off, w: s.w, h: s.h };
  }

  // Мультиокно: широкий экран — рядом, узкий — друг под другом
  function gridRects(n) {
    const w0 = vw(), h0 = vh();
    const gap = 12;
    const cols = (w0 >= h0) ? Math.min(n, 2) : 1;
    const rows = Math.ceil(n / cols);
    const cw = (w0 - gap * (cols + 1)) / cols;
    const ch = (h0 - gap * (rows + 1)) / rows;
    const out = [];
    for (let i = 0; i < n; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      out.push({ x: gap + c * (cw + gap), y: gap + r * (ch + gap), w: cw, h: ch });
    }
    return out;
  }

  function applyRect(win, r) {
    const s = win.el.style;
    s.left   = r.x + 'px';
    s.top    = r.y + 'px';
    s.width  = r.w + 'px';
    s.height = r.h + 'px';
  }

  /* ==================== УТИЛИТЫ ==================== */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  /* ==================== СОЗДАНИЕ ОКНА ==================== */
  function spawn(opts) {
    const id = seq++;
    const el = document.createElement('div');
    el.className = 'holo-win';
    el.dataset.id = id;
    const noBar = opts.kind === 'images' || opts.kind === 'video' || opts.noBar;
    if (noBar) el.classList.add('no-bar');
    el.innerHTML =
      (noBar ? '' :
      '<div class="holo-bar">' +
        '<span class="holo-dot"></span>' +
        '<span class="holo-title">' + esc(opts.title || 'ОКНО') + '</span>' +
        '<button class="holo-x" title="Закрыть">✕</button>' +
      '</div>') +
      '<div class="holo-body">' + (opts.html || '') + '</div>';

    // РОЖДЕНИЕ ИЗ ЦЕНТРА ШАРА
    const c = (opts.kind === 'video') ? videoRect() : centerRect();
    el.style.left = c.x + 'px';
    el.style.top = c.y + 'px';
    el.style.width = c.w + 'px';
    el.style.height = c.h + 'px';
    el.style.opacity = '0';
    el.style.transform = 'scale(.15)';
    layer.appendChild(el);

    const win = { id: id, el: el, kind: opts.kind || 'generic', title: opts.title || '', mode: 'center', corner: 0, stack: 0 };
    wins.push(win);

    const x = el.querySelector('.holo-x');
    if (x) x.addEventListener('click', () => closeWin(id));

    // ПРУЖИННЫЙ ВЫЛЕТ
    requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'scale(1)';
    });
    return win;
  }

  function reassignCorners() {
    const minis = wins.filter((w) => w.mode === 'corner');
    minis.forEach((w, i) => { w.corner = i % 4; w.stack = Math.floor(i / 4); });
  }

  function toCorner(win) {
    if (win.mode === 'corner') return;
    win.mode = 'corner';
    win.el.classList.add('mini');
    reassignCorners();
    wins.filter((w) => w.mode === 'corner').forEach((w) => applyRect(w, cornerRect(w.corner, w.stack)));
  }

  // Одиночное окно: старое плавно улетает в угол, новое — в центр
  function spawnSingle(opts) {
    wins.forEach((w) => { if (w.mode !== 'corner') toCorner(w); });
    const win = spawn(opts);
    win.mode = 'center';
    return win;
  }

  // Мультиокно: делят экран сеткой
  function spawnMulti(items) {
    wins.forEach((w) => { if (w.mode !== 'corner') toCorner(w); });
    const built = items.map(buildItem);
    const rects = gridRects(built.length);
    built.forEach((b, i) => {
      const win = spawn(b);
      win.mode = 'grid';
      applyRect(win, rects[i]);
      if (b.city) loadWeather(win, b.city);
      if (b.wikiQuery) loadWikiImage(win, b.wikiQuery);
      if (b.videoQuery) loadVideo(win, b.videoQuery);
    });
  }

  function closeWin(id) {
    const i = wins.findIndex((w) => w.id === id);
    if (i < 0) return;
    const w = wins[i];
    w.el.style.opacity = '0';
    w.el.style.transform = 'scale(.3)';
    const el = w.el;
    setTimeout(() => { try { el.remove(); } catch (_) {} }, 320);
    wins.splice(i, 1);
    links = links.filter((l) => l.a !== id && l.b !== id);
    reassignCorners();
    wins.filter((x) => x.mode === 'corner').forEach((x) => applyRect(x, cornerRect(x.corner, x.stack)));
  }

  function closeAll() {
    wins.forEach((w) => {
      w.el.style.opacity = '0';
      w.el.style.transform = 'scale(.2)';
      const el = w.el;
      setTimeout(() => { try { el.remove(); } catch (_) {} }, 320);
    });
    wins = [];
    links = [];
  }

  function connect(ids, label) {
    if (!ids || ids.length < 2) return;
    for (let i = 0; i < ids.length - 1; i++) {
      links.push({ a: ids[i], b: ids[i + 1], label: label || '' });
    }
  }

  /* ==================== КОНТЕНТ ==================== */

  // Наш сервер (VIVO) — прокси к Rutube API: браузер → наш сервер → Rutube.
  // Так обходим CORS (серверу он не мешает), а плеер /play/embed/ встраивается.
  const VIDEO_PROXY = 'https://shtab-boss.duckdns.org:8443/api/video/search?q=';

  // Спрашиваем наш сервер — он вернёт готовую embed-ссылку плеера Rutube
  async function fetchRutubeVideo(query) {
    const url = VIDEO_PROXY + encodeURIComponent(String(query || '').trim() || 'видео');
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    return (d && d.ok && d.embed) ? d.embed : null;
  }

  function videoHTML(q) {
    return '<div class="holo-video"><div class="holo-loading">🎬 ПОИСК ВИДЕО…</div></div>';
  }

  // Грузим видео: наш сервер → embed-плеер Rutube. Не вышло — понятная заглушка.
  async function loadVideo(win, query) {
    const box = win.el.querySelector('.holo-video');
    if (!box) return;
    let embed = null;
    try { embed = await fetchRutubeVideo(query); } catch (_e) { embed = null; }
    if (embed) {
      box.innerHTML = '<iframe class="holo-frame" src="' + embed +
        '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen frameborder="0"></iframe>';
    } else {
      box.innerHTML = '<div class="holo-loading">📵 Видео не найдено<br><span style="font-size:12px;opacity:.6">Попробуй другой запрос</span></div>';
    }
  }

  // Викисклад (Wikimedia Commons) — открытый API, не блокируется в РФ
  async function fetchWikiImage(query) {
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
      encodeURIComponent(query) + '&gsrnamespace=6&prop=imageinfo&iiprop=url&iiurlwidth=800&format=json&gsrlimit=1&origin=*';
    const r = await fetch(url, { cache: 'no-store' });
    const d = await r.json();
    const pages = (d && d.query && d.query.pages) || {};
    const first = Object.keys(pages).map((k) => pages[k])[0];
    const info = first && first.imageinfo && first.imageinfo[0];
    if (!info) return null;
    // thumb — превью 800px (~100 КБ, грузится мгновенно), full — оригинал для скачивания
    return { thumb: info.thumburl || info.url, full: info.url };
  }

  function imagesHTML(q) {
    return '<div class="holo-photo"><div class="hw-load">🖼 ЗАГРУЗКА ФОТО…</div></div>';
  }

  async function loadWikiImage(win, query) {
    const box = win.el.querySelector('.holo-photo');
    if (!box) return;
    const q = String(query || '').trim() || 'nature';
    let img = null;
    try { img = await fetchWikiImage(q); } catch (_) { img = null; }
    if (!img) {
      box.innerHTML = '<img class="hp-img" src="https://placehold.co/600x400/000000/00e5ff?text=Фото+не+найдено" alt="нет фото">';
      return;
    }
    const ph = 'https://placehold.co/600x400/000000/00e5ff?text=Фото+не+найдено';
    box.innerHTML =
      '<img class="hp-img" src="' + img.thumb + '" alt="' + esc(q) + '" ' +
        'onerror="this.onerror=null;this.src=\'' + ph + '\'">' +
      '<div class="hp-tools">' +
        '<button class="hp-btn hp-open" title="Открыть полностью">⛶</button>' +
        '<button class="hp-btn hp-dl" title="Скачать">⬇</button>' +
      '</div>';

    const full = document.createElement('div');
    full.className = 'hp-full';
    full.innerHTML = '<img src="' + img.full + '" alt="' + esc(q) + '">' +
      '<button class="hp-close" title="Закрыть">✕</button>';
    document.body.appendChild(full);
    const obs = new MutationObserver(() => {
      if (!win.el.isConnected) { full.remove(); obs.disconnect(); }
    });
    obs.observe(document.body, { childList: true, subtree: true });

    const open = () => full.classList.add('on');
    const close = () => full.classList.remove('on');
    box.querySelector('.hp-img').addEventListener('click', open);
    box.querySelector('.hp-open').addEventListener('click', open);
    full.querySelector('.hp-close').addEventListener('click', close);
    full.addEventListener('click', (e) => { if (e.target === full) close(); });

    box.querySelector('.hp-dl').addEventListener('click', async () => {
      const name = (q.replace(/[^\wа-яА-ЯёЁ\- ]/g, '').trim() || 'photo') + '.jpg';
      try {
        const resp = await fetch(img.full, { mode: 'cors' });
        const blob = await resp.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (_) {
        window.open(img.full, '_blank', 'noopener');
      }
    });
  }

  function weatherHTML(city) {
    return '<div class="holo-weather"><div class="hw-load">☁ ЗАПРОС ПОГОДЫ…</div></div>';
  }

  async function loadWeather(win, city) {
    const box = win.el.querySelector('.holo-weather');
    if (!box) return;
    try {
      const r = await fetch('https://wttr.in/' + encodeURIComponent(city) + '?format=j1', { cache: 'no-store' });
      const d = await r.json();
      const c = (d.current_condition && d.current_condition[0]) || {};
      const temp  = c.temp_C || '--';
      const feels = c.FeelsLikeC || temp;
      const desc  = (c.weatherDesc && c.weatherDesc[0] && c.weatherDesc[0].value) || '';
      const hum   = c.humidity || '--';
      const wind  = c.windspeedKmph || '--';
      let days = '';
      (d.weather || []).slice(0, 3).forEach((day) => {
        days += '<div class="hw-day"><b>' + esc(String(day.date || '').slice(5)) + '</b>' +
                '<span>' + esc(day.mintempC) + '° … ' + esc(day.maxtempC) + '°</span></div>';
      });
      box.innerHTML =
        '<div class="hw-city">📍 ' + esc(city) + '</div>' +
        '<div class="hw-temp">' + esc(temp) + '°C</div>' +
        '<div class="hw-desc">' + esc(desc) + '</div>' +
        '<div class="hw-row"><span>💧 ' + esc(hum) + '%</span><span>💨 ' + esc(wind) + ' км/ч</span><span>🌡 ' + esc(feels) + '°</span></div>' +
        '<div class="hw-days">' + days + '</div>';
    } catch (e) {
      box.innerHTML = '<div class="hw-load">⚠ Погода недоступна</div>';
    }
  }

  function buildItem(it) {
    const a = String((it && (it.action || it.type)) || '').toLowerCase();
    if (a === 'spawn_video' || a === 'video') {
      const q = it.query || 'видео';
      return { title: '🎬 ' + q, html: videoHTML(q), kind: 'video', videoQuery: q };
    }
    if (a === 'spawn_images' || a === 'images') {
      const q = it.query || 'фото';
      return { title: '🖼 ' + q, html: imagesHTML(q), kind: 'images', wikiQuery: q };
    }
    if (a === 'spawn_weather' || a === 'weather') {
      const c = it.city || 'Москва';
      return { title: '🌤 ' + c, html: weatherHTML(c), kind: 'weather', city: c };
    }
    return { title: it.title || 'ОКНО', html: '<div class="holo-text">' + esc(it.text || '') + '</div>', kind: 'generic' };
  }

  /* ==================== НЕЙРОННЫЕ СВЯЗИ (CANVAS) ==================== */
  function centerOf(id) {
    const w = wins.find((x) => x.id === id);
    if (!w) return null;
    const r = w.el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function resizeCanvas() {
    if (!linkCv) return;
    linkCv.width  = vw();
    linkCv.height = vh();
  }

  function drawLinks(dt) {
    if (!lctx) return;
    const w0 = vw(), h0 = vh();
    if (linkCv.width !== w0 || linkCv.height !== h0) resizeCanvas();
    lctx.clearRect(0, 0, w0, h0);
    if (!links.length) return;

    pulse += dt;
    const glow = 0.55 + 0.45 * Math.sin(pulse * 3);

    links.forEach((l) => {
      const a = centerOf(l.a), b = centerOf(l.b);
      if (!a || !b) return;
      lctx.save();
      // внешнее свечение
      lctx.strokeStyle = 'rgba(0,229,255,' + (0.22 * glow) + ')';
      lctx.lineWidth = 9;
      lctx.shadowColor = '#00e5ff';
      lctx.shadowBlur = 26 * glow;
      lctx.beginPath(); lctx.moveTo(a.x, a.y); lctx.lineTo(b.x, b.y); lctx.stroke();
      // ядро
      lctx.strokeStyle = 'rgba(182,255,61,' + (0.9 * glow) + ')';
      lctx.lineWidth = 2;
      lctx.beginPath(); lctx.moveTo(a.x, a.y); lctx.lineTo(b.x, b.y); lctx.stroke();
      // бегущие импульсы
      const t = (pulse * 0.55) % 1;
      for (let k = 0; k < 3; k++) {
        const tt = (t + k / 3) % 1;
        lctx.fillStyle = 'rgba(255,43,214,' + glow + ')';
        lctx.beginPath();
        lctx.arc(a.x + (b.x - a.x) * tt, a.y + (b.y - a.y) * tt, 3.5, 0, Math.PI * 2);
        lctx.fill();
      }
      lctx.restore();
      // подпись связи
      if (l.label) {
        lctx.save();
        lctx.font = '600 12px ui-monospace, monospace';
        lctx.fillStyle = 'rgba(0,229,255,.9)';
        lctx.textAlign = 'center';
        lctx.fillText(l.label, (a.x + b.x) / 2, (a.y + b.y) / 2 - 10);
        lctx.restore();
      }
    });
  }

  /* ==================== АДАПТИВНОСТЬ ==================== */
  function relayout() {
    const gridWins = wins.filter((w) => w.mode === 'grid');
    if (gridWins.length) {
      const rects = gridRects(gridWins.length);
      gridWins.forEach((w, i) => applyRect(w, rects[i]));
    }
    wins.forEach((w) => {
      if (w.mode === 'center') applyRect(w, w.kind === 'video' ? videoRect() : centerRect());
      else if (w.mode === 'corner') applyRect(w, cornerRect(w.corner, w.stack));
    });
    resizeCanvas();
  }

  /* ==================== ПАРСЕР КОМАНД ИИ ==================== */
  function parse(text) {
    if (!text) return null;
    let s = String(text).trim();
    s = s.replace(/```json/gi, '```');
    const fence = s.match(/```([\s\S]*?)```/);
    if (fence) s = fence[1].trim();
    const i = s.indexOf('{'), j = s.lastIndexOf('}');
    const ai = s.indexOf('['), aj = s.lastIndexOf(']');
    let raw = null;
    if (ai >= 0 && aj > ai && (i < 0 || ai < i)) raw = s.slice(ai, aj + 1);
    else if (i >= 0 && j > i) raw = s.slice(i, j + 1);
    if (!raw) return null;
    let obj;
    try { obj = JSON.parse(raw); } catch (_) { return null; }
    if (!obj) return null;
    if (Array.isArray(obj)) return obj.length ? obj : null;
    if (typeof obj !== 'object' || !obj.action) return null;
    return obj;
  }

  /* ==================== ИСПОЛНЕНИЕ ==================== */
  function run(cmd) {
    if (!cmd) return null;
    if (Array.isArray(cmd)) {
      let last = null;
      cmd.forEach((c) => { const r = run(c); if (r) last = r; });
      return last;
    }
    const a = String(cmd.action || '').toLowerCase();

    if (a === 'spawn_video') {
      const q = cmd.query || cmd.q || 'видео';
      const w = spawnSingle({ title: '🎬 ' + q, html: videoHTML(q), kind: 'video' });
      loadVideo(w, q);
      return '🎬 Открываю видео: ' + q;
    }
    if (a === 'spawn_images') {
      const q = cmd.query || cmd.q || 'фото';
      const w = spawnSingle({ title: '🖼 ' + q, html: imagesHTML(q), kind: 'images' });
      loadWikiImage(w, q);
      return '🖼 Показываю фото: ' + q;
    }
    if (a === 'spawn_weather') {
      const city = cmd.city || 'Москва';
      const w = spawnSingle({ title: '🌤 ' + city, html: weatherHTML(city), kind: 'weather' });
      loadWeather(w, city);
      return '🌤 Погода: ' + city;
    }
    if (a === 'close_all') { closeAll(); return '🧹 Закрываю все окна.'; }
    if (a === 'close_window') { closeWin(cmd.id); return 'Закрываю окно.'; }
    if (a === 'connect_windows') { connect(cmd.ids || [], cmd.label); return '🔗 Связываю окна.'; }
    if (a === 'spawn_multi' || a === 'spawn') {
      const items = cmd.windows || cmd.items || [];
      if (items.length) { spawnMulti(items); return '🪟 Открываю окон: ' + items.length; }
    }
    return null;
  }

  /* ==================== ИНИЦИАЛИЗАЦИЯ ==================== */
  function init() {
    if (!layer) return;
    resizeCanvas();
    let last = performance.now();
    function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      drawLinks(dt);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);

    window.addEventListener('resize', () => relayout());
    window.addEventListener('orientationchange', () => setTimeout(relayout, 250));
  }

  return {
    init: init,
    parse: parse,
    run: run,
    closeAll: closeAll,
    count: () => wins.length
  };
})();
