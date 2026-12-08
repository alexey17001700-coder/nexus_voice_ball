/* ============================================================
   NEXUS VOICE // ЦИФРОВАЯ СУЩНОСТЬ, СЛУШАЮЩАЯ ГОЛОС
   Чистый код: Canvas 2D + Web Audio API + Vosk (локальное распознавание речи)
   Без библиотек. Только requestAnimationFrame + Delta Time.
   ============================================================ */
(() => {
'use strict';

/* ==================== DOM ==================== */
const canvas   = document.getElementById('scene');
const ctx      = canvas.getContext('2d', { alpha: false });
const elStart  = document.getElementById('start');
const elTest   = document.getElementById('test');
const elHint   = document.getElementById('hint');
const elIdle   = document.getElementById('idle');
const elErr    = document.getElementById('err');
const elStatus = document.getElementById('hud-status');
const elLevel  = document.getElementById('hud-level');
const elWords  = document.getElementById('hud-words');
const elFps    = document.getElementById('hud-fps');
const elBrainMs = document.getElementById('hud-brainms');
const elVer    = document.getElementById('hud-ver');
const elLoad      = document.getElementById('load');
const elLoadFill  = document.getElementById('load-fill');
const elLoadPct   = document.getElementById('load-pct');
const elLoadTitle = document.getElementById('load-title');
const elLoadCancel= document.getElementById('load-cancel');
const elDebugLog  = document.getElementById('debug-log');
const elTelRam    = document.getElementById('tel-ram');
const elTelStatus = document.getElementById('tel-status');
const elAnswer    = document.getElementById('answer');
const elBrain     = document.getElementById('hud-brain');
const elAi        = document.getElementById('ai');

// ВЕРСИЯ СБОРКИ — поднимай при каждой правке, чтобы видеть обновление
const VERSION = '5.0';
let NOISE_SUPPRESS = false;   // переключатель шумодава (кнопка ШУМОДАВ)
let STT_ENGINE = 'phone';     // 'vosk' | 'phone' | 'cloud' — активный движок распознавания
const STT_MODES = ['VOSK', 'ТЕЛЕФОН', 'ОБЛАКО'];   // режимы кнопки РАСП (переключение по кругу)
let sttModeIndex = 0;                              // индекс активного режима
if (elVer) elVer.textContent = 'v' + VERSION;
const elBar    = document.getElementById('hud-bar');

/* ==================== АВТООБНОВЛЕНИЕ (ОБХОД КЭША) ==================== */
// Проблема: GitHub Pages + CDN кэшируют index.html и script.js — версия "залипает".
// Решение: тянем version.json с меткой времени (cache:no-store). Если на сервере
// версия новее — перезагружаем страницу с ?u=<время>, это заставляет браузер
// скачать свежий index.html, а тот подтянет свежий script.js.
let updateChecked = false;
async function checkUpdate() {
  if (updateChecked) return;
  updateChecked = true;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (d && d.version && d.version !== VERSION) {
      if (elVer) elVer.textContent = 'v' + VERSION + ' → v' + d.version;
      const u = new URL(location.href);
      u.searchParams.set('u', Date.now().toString());
      location.replace(u.toString());
    }
  } catch (_) { /* нет сети — молча пропускаем */ }
}
checkUpdate();
// при возврате на вкладку — проверяем снова (вдруг вышло обновление)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { updateChecked = false; checkUpdate(); }
});
// настройки/API-ключ удалены — распознавание локальное (Vosk), ключи не нужны

/* ==================== ПРОГРЕСС ЗАГРУЗКИ МОДЕЛИ ==================== */
function showLoad(on) {
  if (!elLoad) return;
  elLoad.classList.toggle('show', !!on);
  if (on) { setLoadPct(0); setLoadText('ЗАГРУЗКА МОДЕЛИ VOSK...'); }
}
function setLoadPct(p) {
  const v = Math.max(0, Math.min(100, p | 0));
  if (elLoadFill) elLoadFill.style.width = v + '%';
  if (elLoadPct) elLoadPct.textContent = v + '%';
}
function setLoadText(t) {
  if (elLoadTitle) elLoadTitle.textContent = t;
}
// отладочный лог на экране — видно, на каком шаге зависает распаковка модели
function log(msg) {
  if (!elDebugLog) return;
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const line = document.createElement('div');
  line.textContent = '[' + hh + ':' + mm + ':' + ss + '] ' + msg;
  elDebugLog.appendChild(line);
  elDebugLog.scrollTop = elDebugLog.scrollHeight;
}

// addLog(msg, extra, kind) — обёртка над log(); kind='error' красит строку в красный
function addLog(msg, extra, kind) {
  log(msg + (extra ? ' ' + extra : ''));
  if (kind === 'error' && elDebugLog) {
    const last = elDebugLog.lastElementChild;
    if (last) { last.style.color = '#ff3355'; last.style.fontWeight = '700'; }
  }
}

/* ==================== ТЕЛЕМЕТРИЯ (РЕАЛЬНАЯ ПАМЯТЬ) ==================== */
// performance.memory есть только в Chrome/Edge. Если нет — показываем "н/д".
let memTimer = null;
let memLast  = 0;
let memStuck = 0;

function memNow() {
  return (performance.memory && performance.memory.usedJSHeapSize)
    ? Math.round(performance.memory.usedJSHeapSize / 1024 / 1024) : -1;
}

// следим за распаковкой: показываем СЕКУНДЫ (честно) + память главного потока (справочно).
// ВАЖНО: распаковка идёт в Web Worker — у него СВОЯ память, performance.memory её НЕ видит.
// Поэтому "память не растёт" НЕ означает зависание. Ошибку даём только по реальному исключению.
function startMemWatch() {
  stopMemWatch();
  memLast  = memNow();
  memStuck = 0;
  let sec = 0;
  if (elTelStatus) elTelStatus.textContent = 'РАСПАКОВКА';
  if (elTelRam) elTelRam.textContent = (memLast >= 0 ? memLast + ' МБ' : 'н/д');
  memTimer = setInterval(() => {
    sec++;
    const mb = memNow();
    if (elTelRam) elTelRam.textContent = (mb >= 0 ? mb + ' МБ' : 'н/д');
    if (elTelStatus) elTelStatus.textContent = 'РАСПАКОВКА ' + sec + ' сек';
    log('Идет распаковка... (' + sec + ' сек, RAM ' + (mb >= 0 ? mb + ' МБ' : 'н/д') + ')');
  }, 1000);
}

function stopMemWatch() {
  if (memTimer) { clearInterval(memTimer); memTimer = null; }
  if (elTelStatus) elTelStatus.textContent = '—';
}

if (elLoadCancel) {
  elLoadCancel.addEventListener('click', () => {
    STT.abort = true;
    STT.loading = false;
    showLoad(false);
    showErr('Загрузка модели отменена.');
  });
}

/* ==================== РАЗМЕРЫ ==================== */
let W = 0, H = 0, DPR = 1;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 1.5);   // ОПТИМИЗАЦИЯ FPS: 2x → 1.5x (на телефоне в 1.8 раза меньше пикселей)
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width  = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width  = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  layout();
  if (P.length) initParticles();   // пересчёт формы шара под новый размер экрана
}
window.addEventListener('resize', resize);

/* ==================== СОСТОЯНИЕ ==================== */
const S = {
  t: 0,
  level: 0,      // сглаженная громкость 0..1
  raw: 0,        // мгновенная громкость
  bass: 0,       // низкие частоты
  flash: 0,      // вспышка
  shake: 0,      // тряска
  listening: false,
  interim: '',
  fps: 60
};

/* ==================== АУДИО ==================== */
const Audio = {
  ctx: null, analyser: null, time: null, freq: null, ready: false, stream: null,

  async start() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Web Audio API не поддерживается');
    this.ctx = new AC();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: NOISE_SUPPRESS, autoGainControl: true }
    });
    this.stream = stream;   // ОДИН микрофон на всё приложение — STT переиспользует этот поток

    const src = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.70;
    src.connect(this.analyser);

    this.time = new Uint8Array(this.analyser.fftSize);
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.ready = true;
  },

  read() {
    if (!this.ready) { S.raw = 0; S.bass = 0; return; }

    // RMS по временной области
    this.analyser.getByteTimeDomainData(this.time);
    let sum = 0;
    for (let i = 0; i < this.time.length; i++) {
      const v = (this.time[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this.time.length);
    S.raw = Math.min(1, rms * 3.6);

    // низкие частоты (бас)
    this.analyser.getByteFrequencyData(this.freq);
    let b = 0;
    const n = Math.min(28, this.freq.length);
    for (let i = 0; i < n; i++) b += this.freq[i];
    S.bass = Math.min(1, (b / n) / 185);
  }
};

/* ==================== РАСПОЗНАВАНИЕ РЕЧИ (VOSK — ЛОКАЛЬНО, БЕЗ КЛЮЧЕЙ) ==================== */
const STT = {
  want: false,
  model: null,
  rec: null,
  loading: false,
  actx: null,
  stream: null,
  ownStream: false,   // true — поток наш, гасим его при stop(); false — чужой (поток анализатора)
  src: null,
  proc: null,
  sink: null,
  base: 0,          // абсолютный индекс первого слова текущей сессии

  // Модель лежит в репозитории (models/vosk-ru.tar.gz) — грузим с GitHub Pages, CORS открыт
  MODEL_URLS: [
    'models/vosk-ru.tar.gz'
  ],

  // загрузка модели (один раз, дальше — в памяти) с прогресс-баром
  async loadModel() {
    if (this.model) return this.model;
    if (this.loading) return null;
    this.loading = true;
    this.abort = false;
    showLoad(true);

    let lastErr = '';
    for (const u of this.MODEL_URLS) {
      // ВАЖНО: модель грузится ВНУТРИ Web Worker (создан из blob-URL).
      // Относительный путь там разворачивается от blob, а не от страницы → fetch падает,
      // воркер молча умирает, и промис createModel НИКОГДА не завершается (вечная "распаковка").
      // Поэтому всегда передаём АБСОЛЮТНЫЙ URL.
      const abs = new URL(u, location.href).href;
      try {
        log('0. Скачиваю файл модели: ' + abs);
        await this.fetchWithProgress(abs);
        if (this.abort) { this.loading = false; showLoad(false); return null; }
        log('Файл скачан, начинаю распаковку...');
        // 2. createModel принимает ТОЛЬКО строку-URL — файл уже в кэше, скачается мгновенно
        setLoadText('РАСПАКОВКА МОДЕЛИ...');
        setLoadPct(100);
        log('1. Начинаю распаковку (в Web Worker)...');
        startMemWatch();
        const m = await Vosk.createModel(abs);
        stopMemWatch();
        log('2. УСПЕХ: модель загружена.');
        // ошибки воркера распаковки — ловим и показываем
        if (m && m.worker) {
          m.worker.onerror = (e) => addLog('ОШИБКА WORKER', (e && e.message) ? e.message : String(e), 'error');
        }
        this.model = m;
        this.loading = false;
        showLoad(false);
        return m;
      } catch (e) {
        stopMemWatch();
        const msg = (e && e.message) ? e.message : String(e);
        addLog('ОШИБКА: ' + msg, '', 'error');
        lastErr = msg;
      }
    }
    this.loading = false;
    showLoad(false);
    showErr('Не удалось загрузить модель Vosk.<br>' + lastErr);
    return null;
  },

  // скачивание с прогрессом: fetch + reader + Content-Length.
  // ВАЖНО: буфер НЕ собираем — файл всё равно скачает воркер Vosk.
  // Читаем чанки только ради процентов (иначе лишние ~39 МБ в куче телефона).
  async fetchWithProgress(url) {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = parseInt(res.headers.get('Content-Length') || '0', 10);
    const reader = res.body.getReader();
    let got = 0;
    const t0 = Date.now();
    let slow = false;
    for (;;) {
      if (this.abort) { try { reader.cancel(); } catch (_) {} return null; }
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      setLoadPct(total > 0 ? Math.floor(got / total * 100) : Math.min(95, Math.floor(got / 45000000 * 100)));
      if (!slow && Date.now() - t0 > 60000) {
        slow = true;
        setLoadText('ЗАГРУЗКА ИДЁТ ДОЛГО. ПОЖАЛУЙСТА, ПОДОЖДИТЕ...');
      }
    }
    return got;
  },

  async start() {
    if (typeof Vosk === 'undefined') {
      showErr('Библиотека Vosk не загрузилась.<br>Проверь интернет и обнови страницу.');
      return;
    }
    this.want = true;
    S.interim = '';

    const model = await this.loadModel();
    if (!model || !this.want) return;

    // 1. Микрофон → PCM 16 кГц моно. noiseSuppression ВЫКЛ — он съедает тихий голос
    const AC = window.AudioContext || window.webkitAudioContext;
    this.actx = new AC({ sampleRate: 16000 });
    if (this.actx.state === 'suspended') await this.actx.resume();
    // Safari часто игнорирует 16000 Гц. Vosk ресемплит AudioBuffer сам, но предупредим честно.
    if (this.actx.sampleRate !== 16000) {
      log('ВНИМАНИЕ: браузер дал ' + this.actx.sampleRate + ' Гц вместо 16000 — Vosk ресемплит сам');
    }

    // ОДИН микрофон: если анализатор уже захватил поток — переиспользуем его.
    // Два getUserMedia параллельно конфликтуют на Android и жгут батарею.
    if (Audio.stream && Audio.stream.active) {
      this.stream = Audio.stream;
      this.ownStream = false;
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: NOISE_SUPPRESS, autoGainControl: true }
      });
      this.ownStream = true;
    }
    this.src = this.actx.createMediaStreamSource(this.stream);

    // 1.1. УСИЛЕНИЕ: телефонный микрофон тихий — Vosk «не расслышит» слабый сигнал.
    // GainNode ×2 поднимает уровень до распознавателя (на выход не идёт — sink = 0).
    this.gain = this.actx.createGain();
    this.gain.gain.value = 2.0;

    // 2. Распознаватель Vosk (16 кГц)
    this.rec = new model.KaldiRecognizer(16000);
    this.base = words.length + dropped;
    this.rec.on('result', (m) => this.onFinal(m));
    this.rec.on('partialresult', (m) => this.onPartial(m));

    // 3. Захват PCM — ScriptProcessor: просто, надёжно, без внешних модулей.
    // 2048 вместо 4096: при 16 кГц это 128 мс на чанк — буквы появляются быстрее.
    this.proc = this.actx.createScriptProcessor(2048, 1, 1);
    this.proc.onaudioprocess = (e) => {
      if (this.rec) { try { this.rec.acceptWaveform(e.inputBuffer); } catch (_) {} }
    };
    this.src.connect(this.gain);
    this.gain.connect(this.proc);
    this.sink = this.actx.createGain();
    this.sink.gain.value = 0;
    this.proc.connect(this.sink);
    this.sink.connect(this.actx.destination);

    elStatus.textContent = 'ОНЛАЙН';
    elStatus.classList.remove('off');
    elStatus.classList.add('on');
  },

  // промежуточный результат: буквы появляются НА ЛЕТУ
  onPartial(m) {
    const text = (m && m.result && m.result.partial) ? m.result.partial : '';
    if (!text) return;
    S.interim = text;
    const list = text.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    trimEmptyTail();
  },

  // финальный результат: слово зафиксировано, сдвигаем базу
  onFinal(m) {
    const text = (m && m.result && m.result.text) ? m.result.text : '';
    const list = text.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    this.base += list.length;
    S.interim = '';
    trimEmptyTail();
    // МОЗГИ: отвечаем на сказанную фразу
    const phrase = list.join(' ').trim();
    if (phrase) askBrain(phrase);
  },

  // выключение микрофона — рвём распознаватель, аудиограф, поток
  stop() {
    this.want = false;
    S.interim = '';
    if (this.rec) { try { this.rec.remove(); } catch (_) {} this.rec = null; }
    if (this.proc) { try { this.proc.onaudioprocess = null; this.proc.disconnect(); } catch (_) {} this.proc = null; }
    if (this.src) { try { this.src.disconnect(); } catch (_) {} this.src = null; }
    if (this.sink) { try { this.sink.disconnect(); } catch (_) {} this.sink = null; }
    if (this.gain) { try { this.gain.disconnect(); } catch (_) {} this.gain = null; }
    // поток гасим ТОЛЬКО если он наш — чужой (поток анализатора) ещё нужен шару
    if (this.stream && this.ownStream) { try { this.stream.getTracks().forEach((t) => t.stop()); } catch (_) {} }
    this.stream = null;
    if (this.actx) { try { this.actx.close(); } catch (_) {} this.actx = null; }
  },

  // ПАУЗА на время «ДУМАЮ»: Vosk молотит тишину и жрёт CPU, AudioContext крутится впустую.
  // Гасим обработку звука и усыпляем контекст — главный поток свободен для анимации.
  pause() {
    if (!this.actx || this.paused) return;
    this.paused = true;
    try { if (this.proc) this.proc.onaudioprocess = null; } catch (_) {}
    try { if (this.actx.state === 'running') this.actx.suspend(); } catch (_) {}
    console.log('[NEXUS] AudioContext.suspend() — обработка звука остановлена');
  },

  // ВОЗОБНОВЛЕНИЕ: ответ получен — снова слушаем микрофон.
  resume() {
    if (!this.actx || !this.paused) return;
    this.paused = false;
    try { if (this.actx.state === 'suspended') this.actx.resume(); } catch (_) {}
    console.log('[NEXUS] AudioContext.resume() — обработка звука возобновлена');
    try {
      if (this.proc) this.proc.onaudioprocess = (e) => {
        if (this.rec) { try { this.rec.acceptWaveform(e.inputBuffer); } catch (_) {} }
      };
    } catch (_) {}
  }
};

/* ==================== РАСПОЗНАВАНИЕ РЕЧИ ТЕЛЕФОНА (Web Speech API) ====================
   Встроенный движок браузера/телефона. На русском точнее Vosk.
   Включается кнопкой РАСП. Требует интернет (распознаёт на сервере). */
const PhoneSTT = {
  want: false,
  paused: false,
  rec: null,
  base: 0,

  start() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showErr('Телефон не поддерживает распознавание речи.<br>Открой в Chrome или Safari.');
      return false;
    }
    this.want = true;
    this.paused = false;
    this.base = words.length + dropped;
    S.interim = '';
    const rec = new SR();
    rec.lang = 'ru-RU';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => this.onResult(e);
    rec.onerror = (e) => {
      if (e && (e.error === 'not-allowed' || e.error === 'service-not-allowed')) {
        showErr('Микрофон запрещён. Разреши доступ в настройках браузера.');
        this.want = false;
      }
    };
    rec.onend = () => { if (this.want && !this.paused) { try { rec.start(); } catch (_) {} } };
    this.rec = rec;
    try { rec.start(); } catch (_) {}
    elStatus.textContent = 'ОНЛАЙН';
    elStatus.classList.remove('off');
    elStatus.classList.add('on');
    return true;
  },

  onResult(e) {
    let finalText = '', interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i];
      const txt = r[0] ? r[0].transcript : '';
      if (r.isFinal) finalText += txt + ' ';
      else interim += txt + ' ';
    }
    const fin = finalText.trim().split(/\s+/).filter(Boolean);
    const ip = interim.trim().split(/\s+/).filter(Boolean);
    // финальные + промежуточные (кроме последнего — оно ещё меняется)
    const list = fin.concat(ip.slice(0, Math.max(0, ip.length - 1)));
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    if (ip.length) setWordText(this.base + list.length, ip[ip.length - 1]);
    trimEmptyTail();
    // финальные слова — сдвигаем базу и отвечаем
    if (fin.length) {
      this.base += fin.length;
      const phrase = fin.join(' ').trim();
      if (phrase) askBrain(phrase);
    }
  },

  stop() {
    this.want = false;
    this.paused = false;
    S.interim = '';
    if (this.rec) { try { this.rec.stop(); } catch (_) {} this.rec = null; }
  },

  pause() { this.paused = true; if (this.rec) { try { this.rec.stop(); } catch (_) {} } },
  resume() { this.paused = false; if (this.want && this.rec) { try { this.rec.start(); } catch (_) {} } }
};

/* ==================== РАСПОЗНАВАНИЕ «ОБЛАКО» (Web Speech API, сервер браузера) ====================
   Третий режим кнопки РАСП. Требует интернет. interimResults=true — слова летят в шар на лету. */
const CloudSTT = {
  want: false,
  paused: false,
  rec: null,
  base: 0,

  start() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showErr('ОБЛАКО: браузер не поддерживает Web Speech API.<br>Открой в Chrome или Safari.');
      return false;
    }
    this.want = true;
    this.paused = false;
    this.base = words.length + dropped;
    S.interim = '';
    const rec = new SR();
    rec.lang = 'ru-RU';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => this.onResult(e);
    rec.onerror = (e) => {
      const code = (e && e.error) ? e.error : 'unknown';
      showErr('ОБЛАКО ошибка: ' + code);
      log('Облако ошибка: ' + code);
      if (code === 'not-allowed' || code === 'service-not-allowed') this.want = false;
    };
    rec.onend = () => { if (this.want && !this.paused) { try { rec.start(); } catch (_) {} } };
    this.rec = rec;
    try { rec.start(); } catch (_) {}
    elStatus.textContent = 'ОНЛАЙН';
    elStatus.classList.remove('off');
    elStatus.classList.add('on');
    return true;
  },

  onResult(e) {
    let finalText = '', interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i];
      const txt = r[0] ? r[0].transcript : '';
      if (r.isFinal) finalText += txt + ' ';
      else interim += txt + ' ';
    }
    const fin = finalText.trim().split(/\s+/).filter(Boolean);
    const ip = interim.trim().split(/\s+/).filter(Boolean);
    const list = fin.concat(ip.slice(0, Math.max(0, ip.length - 1)));
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    if (ip.length) setWordText(this.base + list.length, ip[ip.length - 1]);
    trimEmptyTail();
    if (fin.length) {
      this.base += fin.length;
      const phrase = fin.join(' ').trim();
      if (phrase) askBrain(phrase);
    }
  },

  stop() {
    this.want = false;
    this.paused = false;
    S.interim = '';
    if (this.rec) { try { this.rec.stop(); } catch (_) {} this.rec = null; }
  },

  pause() { this.paused = true; if (this.rec) { try { this.rec.stop(); } catch (_) {} } },
  resume() { this.paused = false; if (this.want && this.rec) { try { this.rec.start(); } catch (_) {} } }
};

/* ==================== ЧАСТИЦЫ (НЕЙРОСЕТЬ) ==================== */
const P = [];
const LINK = 62;          // ОПТИМИЗАЦИЯ FPS: 75 → 62 (линии только между близкими точками)
let PCOUNT = 300;

const PALETTE = ['#7df9ff', '#00e5ff', '#ff2bd6', '#b6ff3d', '#8b5cff', '#ffffff'];

function initParticles() {
  PCOUNT = W < 700 ? 170 : (W < 1200 ? 210 : 250);   // ОПТИМИЗАЦИЯ FPS: 250/300/340 → 170/210/250
  P.length = 0;
  const cx = W * 0.5, cy = H * 0.5;
  const R = Math.min(W, H) * 0.32;   // радиус шара
  for (let i = 0; i < PCOUNT; i++) {
    // равномерное распределение по диску → частицы образуют ФОРМУ ШАРА
    const a = Math.random() * Math.PI * 2;
    const r = R * Math.sqrt(Math.random());
    const hx = cx + Math.cos(a) * r;
    const hy = cy + Math.sin(a) * r;
    // ОПТИМИЗАЦИЯ: cos/sin фазы и индекс цвета считаем ОДИН раз при рождении
    const ph = Math.random() * Math.PI * 2;
    const ci = (Math.random() * PALETTE.length) | 0;
    P.push({
      x: hx,
      y: hy,
      hx, hy,
      vx: (Math.random() - 0.5) * 40,
      vy: (Math.random() - 0.5) * 40,
      c: PALETTE[ci],
      ci,
      ph,
      cph: Math.cos(ph),
      sph: Math.sin(ph)
    });
  }
}

function updateParticles(dt) {
  const cx = W * 0.5, cy = H * 0.5;
  const lvl = S.level;
  const damp = Math.pow(0.30, dt);
  const now = performance.now() * 0.001;

  // ОПТИМИЗАЦИЯ: вся тригонометрия считается ОДИН раз на кадр (было — на каждую частицу).
  // Фаза каждой частицы разворачивается через предрассчитанные cph/sph:
  //   cos(a+ph) = cos(a)*cph - sin(a)*sph
  const w1c = Math.cos(now * 0.7),  w1s = Math.sin(now * 0.7);
  const w2c = Math.cos(now * 0.91), w2s = Math.sin(now * 0.91);
  const spc = Math.cos(now * 0.5),  sps = Math.sin(now * 0.5);

  const maxR = Math.min(W, H) * 0.33;
  const push = lvl * 210 * dt;

  for (let i = 0; i < P.length; i++) {
    const p = P[i];

    // 1. ПРУЖИНА К ДОМАШНЕЙ ТОЧКЕ — упругое возвращение на место
    const dx = p.hx - p.x, dy = p.hy - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const inv = 1 / d;
    const pull = 62 + d * 6.0;          // жёсткая пружина: шар держит форму
    p.vx += dx * inv * pull * dt;
    p.vy += dy * inv * pull * dt;

    // 2. ЛОКАЛЬНОЕ БЛУЖДАНИЕ — без trig на частицу (разложение фазы)
    p.vx += (w1c * p.cph - w1s * p.sph) * 11 * dt;
    p.vy += (w2c * p.cph - w2s * p.sph) * 11 * dt;

    // 2.5 ВИХРЬ — направленное вращение вокруг центра
    const rx = p.x - cx, ry = p.y - cy;
    const rd = Math.sqrt(rx * rx + ry * ry) || 1;
    const spin = 24 + 14 * (spc * p.sph + sps * p.cph);
    p.vx += (-ry / rd) * spin * dt;
    p.vy += ( rx / rd) * spin * dt;

    // 3. ГОЛОС — лёгкое ДЫХАНИЕ (rd уже посчитан — лишний sqrt убран)
    p.vx += (rx / rd) * push;
    p.vy += (ry / rd) * push;

    p.vx *= damp;
    p.vy *= damp;

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // 4. ОГРАНИЧИТЕЛЬ ОТ ЦЕНТРА — облако держит форму шара (мягкий, без рывков)
    const ox = p.x - cx, oy = p.y - cy;
    const od = Math.sqrt(ox * ox + oy * oy) || 1;
    if (od > maxR) {
      const back = Math.min(700, ((od - maxR) / maxR) * 950);
      p.vx -= (ox / od) * back * dt;
      p.vy -= (oy / od) * back * dt;
    }

    // МЯГКИЙ ОТСКОК ОТ СТЕН — за экран не улетают
    if (p.x < 0)      { p.x = 0; p.vx =  Math.abs(p.vx) * 0.75; }
    else if (p.x > W) { p.x = W; p.vx = -Math.abs(p.vx) * 0.75; }
    if (p.y < 0)      { p.y = 0; p.vy =  Math.abs(p.vy) * 0.75; }
    else if (p.y > H) { p.y = H; p.vy = -Math.abs(p.vy) * 0.75; }
  }
}

/* ==================== СЛОВА И БУКВЫ ==================== */
const letters = [];   // все буквы на сцене
const words   = [];   // группы-слова
const MAX_LINES = 5;

function fontSize() {
  return Math.max(13, Math.min(29, Math.min(W / 28, H / 20)));
}

function edgePoint() {
  // буква рождается в ЛЮБОЙ случайной точке экрана — хаотично, как нейрон
  return { x: W * (0.03 + Math.random() * 0.94), y: H * (0.03 + Math.random() * 0.94) };
}

function spawnLetter(ch, kind) {
  const e = edgePoint();
  const dx = W * 0.5 - e.x, dy = H * 0.5 - e.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const sp = 110 + Math.random() * 170;
  return {
    ch,
    x: e.x, y: e.y,
    vx: (dx / d) * sp,
    vy: (dy / d) * sp,
    tx: W * 0.5, ty: H * 0.5,
    rot: (Math.random() - 0.5) * 1.1,
    vr: (Math.random() - 0.5) * 2.2,
    alpha: 0,
    settled: false,
    kind: kind || 'user',          // 'user' — слова Босса, 'ai' — ответ шара
    life: 5 + Math.random() * 2,   // буква живёт 5–7 сек, потом тает
    dying: false
  };
}

let dropped = 0;      // сколько слов убрано с начала (переполнение строк)
let sessionBase = 0;  // абсолютный индекс первого слова текущей сессии распознавания

// --- ответы шара: фраза целиком, слова по порядку, место — случайное ---
let phraseSeq = 0;              // номер фразы ответа

// --- очередь букв: появляются ПО ОДНОЙ, в порядке слышания ---
const letterQueueStep = 0.10;   // сек между буквами (эффект живой печати)
let queueTimer = 0;

function ensureWord(absI, kind) {
  const rel = absI - dropped;
  if (rel < 0) return null;
  while (words.length <= rel) {
    words.push({ text: '', target: '', letters: [], settled: false, shown: 0, kind: 'user' });
  }
  const g = words[rel];
  if (kind) g.kind = kind;
  return g;
}

// приводит слово к тексту: недостающие буквы ставит в очередь,
// уже показанные — исправляет, лишние — убирает
function setWordText(absI, raw, kind) {
  const clean = String(raw).replace(/[^\p{L}\p{N}\-]/gu, '').toUpperCase();
  const g = ensureWord(absI, kind);
  if (!g || g.target === clean) return;

  g.target = clean;
  g.text = clean;
  g.settled = false;

  // ИСПРАВЛЕНИЕ: распознавание уточнило слово — меняем букву на месте
  for (let k = 0; k < g.letters.length; k++) {
    if (k < clean.length && g.letters[k].ch !== clean[k]) {
      g.letters[k].ch = clean[k];
      g.letters[k].alpha = 0.15;   // короткая вспышка — видно, что буква исправилась
    }
  }

  // слово укоротилось — лишние буквы убираем
  while (g.letters.length > clean.length) {
    const l = g.letters.pop();
    const idx = letters.indexOf(l);
    if (idx >= 0) letters.splice(idx, 1);
  }

  g.shown = Math.min(g.shown, g.letters.length);
  layout();
}

// буквы сыплются строго по одной, в порядке слышания
function pumpQueue(dt) {
  queueTimer -= dt;
  if (queueTimer > 0) return;
  queueTimer = letterQueueStep;

  for (const g of words) {
    if (g.shown < g.target.length) {
      const l = spawnLetter(g.target[g.shown], g.kind);
      l.owner = g;                 // к какому слову принадлежит буква
      g.letters.push(l);
      letters.push(l);
      g.shown++;
      layout();
      S.flash = Math.min(1, S.flash + 0.12);
      return;   // ровно одна буква за шаг
    }
  }
}

// пустые хвостовые группы — убираем
function trimEmptyTail() {
  while (words.length) {
    const g = words[words.length - 1];
    if (g.target === '' && g.letters.length === 0) words.pop();
    else break;
  }
}

// принудительный выпуск слова (кнопка ТЕСТ)
function addWords(text, kind) {
  const parts = String(text).split(/\s+/).filter(Boolean);
  const base = words.length + dropped;
  const ph = (kind === 'ai') ? (++phraseSeq) : 0;   // вся фраза ответа — один номер
  parts.forEach((w, i) => {
    setWordText(base + i, w, kind);
    const g = ensureWord(base + i, kind);
    if (g && ph) g.phrase = ph;                     // помечаем слово номером фразы
  });
  S.flash = Math.min(1, S.flash + 0.45);
  S.shake = Math.min(1, S.shake + 0.30);
}

function removeOldestWord() {
  const w = words.shift();
  if (!w) return;
  dropped++;
  for (const l of w.letters) {
    const i = letters.indexOf(l);
    if (i >= 0) letters.splice(i, 1);
  }
}

function computeLines(kind) {
  const F = fontSize();
  const adv = F * 0.84;
  const spaceW = F * 0.62;
  const maxW = Math.min(W * 0.88, 1100);

  const lines = [];
  let cur = [], curW = 0;

  for (const w of words) {
    if (w.kind !== kind) continue;         // раскладываем только слова этого типа (user / ai)
    const width = w.target.length * adv;   // ФИНАЛЬНАЯ ширина — блок не «растёт» по мере печати
    const add = (cur.length ? spaceW : 0) + width;
    if (curW + add > maxW && cur.length) {
      lines.push({ items: cur, width: curW });
      cur = [{ w, width, space: spaceW }];
      curW = width;
    } else {
      cur.push({ w, width, space: spaceW });
      curW += add;
    }
  }
  if (cur.length) lines.push({ items: cur, width: curW });
  return lines;
}

// раскладывает готовые строки в горизонтальную полосу, выровненную по центру
function placeLines(lines, startY, lineH, adv) {
  lines.forEach((ln, li) => {
    let x = W * 0.5 - ln.width / 2;        // ГОРИЗОНТАЛЬ — строго по центру
    const y = startY + li * lineH;
    ln.items.forEach((tk, ti) => {
      if (ti > 0) x += tk.space;
      const startX = x;
      for (const l of tk.w.letters) {
        l.tx = x + adv / 2;
        l.ty = y;
        x += adv;
      }
      // место под ещё не рождённые буквы — слово не «растёт» вправо
      x = startX + tk.w.target.length * adv;
    });
  });
}

function layout() {
  if (!words.length) return;

  let userLines = [], aiLines = [];
  for (let guard = 0; guard < 60; guard++) {
    userLines = computeLines('user');
    aiLines   = computeLines('ai');
    if (userLines.length + aiLines.length <= MAX_LINES || words.length <= 1) break;
    removeOldestWord();
  }
  const F = fontSize();
  const adv = F * 0.84;
  const lineH = F * 1.34;
  const cy = H * 0.5;                      // центр экрана — там шар

  // СЛОВА БОССА — НАД шаром, блок растёт ВВЕРХ от центра
  if (userLines.length) {
    const totalH = userLines.length * lineH;
    let startY = (cy - 46) - totalH + lineH;   // низ блока — чуть выше шара
    startY = Math.max(16, startY);             // не вылезаем за верх экрана
    placeLines(userLines, startY, lineH, adv);
  }

  // ОТВЕТ ШАРА — ПОД шаром, блок растёт ВНИЗ от центра
  if (aiLines.length) {
    const totalH = aiLines.length * lineH;
    let startY = cy + 46;                      // верх блока — чуть ниже шара
    const bottomLimit = H - 40;
    if (startY + totalH > bottomLimit) startY = bottomLimit - totalH;
    startY = Math.max(cy + 20, startY);
    placeLines(aiLines, startY, lineH, adv);
  }
}

// буква отжила своё — она больше НЕ рисуется, но её МЕСТО в слове сохраняется.
// Так остальные буквы и слова стоят на месте и не съезжают в освободившийся слот.
function killLetter(l) {
  const i = letters.indexOf(l);
  if (i >= 0) letters.splice(i, 1);
  l.gone = true;   // слот остаётся в g.letters — раскладка НЕ пересчитывается
}

function updateLetters(dt) {
  const lvl = S.level;
  const K = 34, DAMP = 7.5;
  const rotDecay = Math.pow(0.30, dt);
  const dead = [];

  for (let i = 0; i < letters.length; i++) {
    const l = letters[i];

    l.vx += (l.tx - l.x) * K * dt;
    l.vy += (l.ty - l.y) * K * dt;
    l.vx -= l.vx * DAMP * dt;
    l.vy -= l.vy * DAMP * dt;

    const jitter = lvl * 110 * dt;
    l.x += l.vx * dt + (Math.random() - 0.5) * jitter;
    l.y += l.vy * dt + (Math.random() - 0.5) * jitter;

    l.rot += l.vr * dt;
    l.vr *= rotDecay;
    l.rot *= rotDecay;

    // ЖИЗНЬ БУКВЫ: 5–7 сек, затем плавно растворяется
    if (!l.dying) {
      l.life -= dt;
      if (l.life <= 0) l.dying = true;
    }
    if (l.dying) {
      l.alpha -= dt * 0.7;
      if (l.alpha <= 0.02) { dead.push(l); continue; }
    } else {
      l.alpha += (1 - l.alpha) * Math.min(1, dt * 3.4);
    }

    if (!l.settled) {
      const dx = l.tx - l.x, dy = l.ty - l.y;
      if (dx * dx + dy * dy < 16 && Math.abs(l.vx) < 70 && Math.abs(l.vy) < 70) {
        l.settled = true;
      }
    }
  }

  // отжившие буквы убираем со сцены
  if (dead.length) { for (const l of dead) killLetter(l); }

  // слово собралось → вспышка
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.settled) continue;
    let ok = true;
    for (const l of w.letters) { if (l.gone) continue; if (!l.settled) { ok = false; break; } }
    if (ok) {
      w.settled = true;
      S.flash = Math.min(1, S.flash + 0.45);
      S.shake = Math.min(1, S.shake + 0.30);
    }
  }
}

/* ==================== ОТРИСОВКА ==================== */
const grid = new Map();

function drawLinks() {
  grid.clear();
  const cell = LINK;
  const inv = 1 / cell;

  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    // ОПТИМИЗАЦИЯ: числовой ключ вместо строки (было — тысячи строк на кадр → GC-тормоза)
    const key = ((p.x * inv) | 0) * 4096 + ((p.y * inv) | 0);
    let a = grid.get(key);
    if (!a) { a = []; grid.set(key, a); }
    a.push(i);
  }

  const b0 = [], b1 = [], b2 = [], b3 = [];
  const L2 = LINK * LINK;
  const MAXLINKS = 1800;   // ОПТИМИЗАЦИЯ FPS: 3200 → 1800 — жёсткий потолок линий
  let linkCount = 0;

  outer:
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const gx = (p.x * inv) | 0, gy = (p.y * inv) | 0;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const arr = grid.get((gx + ox) * 4096 + (gy + oy));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k];
          if (j <= i) continue;
          const q = P[j];
          const dx = p.x - q.x, dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > L2) continue;
          const t = 1 - d2 / L2;   // ОПТИМИЗАЦИЯ: без sqrt — квадратичное затухание
          const bucket = t > 0.75 ? b3 : t > 0.5 ? b2 : t > 0.25 ? b1 : b0;
          bucket.push(p.x, p.y, q.x, q.y);
          if (++linkCount >= MAXLINKS) break outer;
        }
      }
    }
  }

  const buckets = [b0, b1, b2, b3];
  const alphas  = [0.045, 0.09, 0.17, 0.30];
  const boost = 0.55 + S.level * 1.1;

  for (let b = 0; b < 4; b++) {
    const arr = buckets[b];
    if (!arr.length) continue;
    ctx.globalAlpha = Math.min(1, alphas[b] * boost);
    ctx.strokeStyle = b >= 2 ? '#7df9ff' : '#2b6cff';
    ctx.lineWidth = b >= 2 ? 1.05 : 0.65;
    ctx.beginPath();
    for (let k = 0; k < arr.length; k += 4) {
      ctx.moveTo(arr[k], arr[k + 1]);
      ctx.lineTo(arr[k + 2], arr[k + 3]);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawParticles() {
  ctx.globalCompositeOperation = 'lighter';
  const lvl = S.level;
  // ОПТИМИЗАЦИЯ: одна тригонометрия на кадр + группировка по цвету (6 заливок вместо 340)
  const ct = Math.cos(S.t * 3), st = Math.sin(S.t * 3);
  const base = 1.1 + lvl * 2.4;
  ctx.globalAlpha = 0.55 + lvl * 0.45;
  for (let c = 0; c < PALETTE.length; c++) {
    ctx.fillStyle = PALETTE[c];
    ctx.beginPath();
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p.ci !== c) continue;
      const s = base + (st * p.cph + ct * p.sph) * 0.35;
      ctx.rect(p.x - s * 0.5, p.y - s * 0.5, s, s);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawCore() {
  const cx = W * 0.5, cy = H * 0.5;
  const pulse = 0.5 + 0.5 * Math.sin(S.t * 2.1);
  const r = 40 + pulse * 16 + S.level * 120 + S.bass * 60;

  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(180,255,255,' + (0.20 + S.level * 0.35) + ')');
  g.addColorStop(0.35, 'rgba(0,229,255,' + (0.10 + S.level * 0.22) + ')');
  g.addColorStop(1, 'rgba(0,0,0,0)');

  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

function drawLetters() {
  if (!letters.length) return;
  const F = fontSize();
  ctx.font = '600 ' + F + 'px "Consolas","SF Mono",ui-monospace,monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lvl = S.level;
  for (let i = 0; i < letters.length; i++) {
    const l = letters[i];
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(l.rot);
    // ОПТИМИЗАЦИЯ: shadowBlur (самая тяжёлая функция Canvas) заменён на
    // двухпроходное свечение через 'lighter' — выглядит так же, работает в разы быстрее.
    const ai = l.kind === 'ai';
    ctx.globalAlpha = l.alpha * 0.32;
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = ai ? (l.settled ? '#ffb300' : '#ff6a00') : (l.settled ? '#00e5ff' : '#ff2bd6');
    ctx.save();
    ctx.scale(1.45, 1.45);
    ctx.fillText(l.ch, 0, 0);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = l.alpha;
    ctx.fillStyle = ai ? (l.settled ? '#fff3d0' : '#ffd27a') : (l.settled ? '#eafcff' : '#9df4ff');
    ctx.fillText(l.ch, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawInterim() {
  if (!S.interim) return;
  ctx.font = '400 ' + Math.max(12, fontSize() * 0.42) + 'px "Consolas",monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.42;
  // ОПТИМИЗАЦИЯ: без shadowBlur — свечение через 'lighter'
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = 'rgba(182,255,61,0.35)';
  ctx.fillText(S.interim.toUpperCase(), W * 0.5, H - 92);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#b6ff3d';
  ctx.fillText(S.interim.toUpperCase(), W * 0.5, H - 92);
  ctx.globalAlpha = 1;
}

function drawFlash() {
  if (S.flash < 0.01) return;
  const cx = W * 0.5, cy = H * 0.5;
  const R = Math.max(W, H) * 0.8;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
  g.addColorStop(0, 'rgba(200,255,255,' + (0.50 * S.flash) + ')');
  g.addColorStop(0.35, 'rgba(0,229,255,' + (0.16 * S.flash) + ')');
  g.addColorStop(1, 'rgba(0,0,0,0)');

  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.fillRect(-60, -60, W + 120, H + 120);
  ctx.globalCompositeOperation = 'source-over';
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  if (S.shake > 0.003) {
    const s = S.shake * 17;
    ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
  }

  // шлейф
  ctx.fillStyle = 'rgba(3,5,10,0.30)';
  ctx.fillRect(-60, -60, W + 120, H + 120);

  drawLinks();
  drawParticles();
  drawCore();
  drawLetters();
  drawInterim();
  drawFlash();
}

/* ==================== ЦИКЛ ==================== */
let last = performance.now();
let fpsAcc = 0, fpsFrames = 0;

function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.05) dt = 0.05;
  if (dt <= 0) dt = 1 / 60;

  S.t += dt;

  Audio.read();

  // сглаживание громкости
  S.level += (S.raw - S.level) * Math.min(1, dt * 13);

  // затухание эффектов
  S.flash *= Math.pow(0.02, dt);
  S.shake *= Math.pow(0.008, dt);

  updateParticles(dt);
  pumpQueue(dt);
  updateLetters(dt);
  draw();

  // FPS
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) {
    S.fps = Math.round(fpsFrames / fpsAcc);
    fpsAcc = 0; fpsFrames = 0;
    elFps.textContent = S.fps;
  }

  // HUD
  const pct = Math.round(S.level * 100);
  elLevel.textContent = pct + '%';
  elBar.style.width = pct + '%';
  elWords.textContent = words.length;

  // ожидание
  const idleOn = words.length === 0 && S.level < 0.07;
  elIdle.classList.toggle('hide', !idleOn);

  requestAnimationFrame(frame);
}

/* ==================== ВЗАИМОДЕЙСТВИЕ ==================== */
function burst(x, y) {
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const dx = p.x - x, dy = p.y - y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    if (d < 260) {
      const f = (1 - d / 260) * 420;
      p.vx += (dx / d) * f;
      p.vy += (dy / d) * f;
    }
  }
  S.flash = Math.min(1, S.flash + 0.75);
  S.shake = Math.min(1, S.shake + 0.55);
}

window.addEventListener('pointerdown', (e) => {
  // кнопки НЕ должны рождать взрыв — иначе частицы разлетаются по всему экрану
  if (e.target && e.target.closest && e.target.closest('button')) return;
  burst(e.clientX, e.clientY);
});

/* ==================== МОЗГИ ШАРА ==================== */
let brainBusy = false;

function showAnswer(text, thinking) {
  if (!elAnswer) return;
  elAnswer.textContent = text;
  elAnswer.classList.add('show');
  elAnswer.classList.toggle('think', !!thinking);
}

/* ---- СТРИМИНГ ОТВЕТА: буквы летят по мере генерации, а не через 10 сек ---- */
let aiStreamBase = 0;
let aiStreamPh = 0;

function aiStreamStart() {
  aiStreamBase = words.length + dropped;   // фиксированная база для всей фразы
  aiStreamPh = ++phraseSeq;                // вся фраза — один номер (для раскладки блоком)
}

// fullText — ВЕСЬ накопленный текст. Слова обновляются на месте (setWordText идемпотентна).
function aiStreamPush(fullText) {
  const raw = String(fullText || '').trim();
  // JSON-команда управления окнами — не сыпем её в частицы шара
  if (raw.charAt(0) === '{' || raw.charAt(0) === '[' || raw.slice(0, 3) === '```') return;
  const parts = raw.split(/\s+/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    setWordText(aiStreamBase + i, parts[i], 'ai');
    const g = ensureWord(aiStreamBase + i, 'ai');
    if (g) g.phrase = aiStreamPh;
  }
}

function sttPause() {
  if (STT_ENGINE === 'phone') PhoneSTT.pause();
  else if (STT_ENGINE === 'cloud') CloudSTT.pause();
  else STT.pause();
}
function sttResume() {
  if (STT_ENGINE === 'phone') PhoneSTT.resume();
  else if (STT_ENGINE === 'cloud') CloudSTT.resume();
  else STT.resume();
}

/* ==================== ОЗВУЧКА ШАРА (TTS) ====================
   Голос идёт с нашего сервера (VIVO) → edge-tts. Бесплатно, без ключей.
   Если сервер не ответил — читаем голосом телефона (speechSynthesis). */
let voiceOn = localStorage.getItem('voiceOn') !== '0';
const TTS_URL = 'https://shtab-boss.duckdns.org:8443/tts';
let ttsAudio = null;

function phoneSpeak(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ru-RU';
    u.rate = 0.95;
    u.pitch = 0.9;
    window.speechSynthesis.speak(u);
  } catch (e) {}
}

async function speakText(text) {
  if (!voiceOn) return;
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#_`]/g, '')
    .replace(/\[.*?\]/g, '')
    .trim();
  if (!clean) return;
  if (ttsAudio) { try { ttsAudio.pause(); ttsAudio.currentTime = 0; } catch (e) {} }
  if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  try {
    const res = await fetch(TTS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tts: true, text: clean, voice: 'ru-RU-DmitryNeural', rate: '+0%', volume: '+0%', pitch: '+0Hz' })
    });
    const ct = res.headers.get('Content-Type') || '';
    if (!res.ok || ct.indexOf('audio') < 0) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    if (blob.size < 200) throw new Error('пустое аудио');
    ttsAudio = new Audio(URL.createObjectURL(blob));
    ttsAudio.preload = 'auto';
    try { ttsAudio.setAttribute('playsinline', ''); } catch (e) {}
    await ttsAudio.play();
  } catch (e) {
    console.log('[NEXUS] TTS сервер не ответил (' + (e && e.message) + ') → голос телефона');
    phoneSpeak(clean);
  }
}

function setVoiceUI(on) {
  voiceOn = on;
  localStorage.setItem('voiceOn', on ? '1' : '0');
  const b = document.getElementById('btnVoice');
  if (b) { b.textContent = on ? '🔊 ГОЛОС' : '🔇 ГОЛОС'; b.classList.toggle('on', on); }
  if (!on) {
    if (ttsAudio) { try { ttsAudio.pause(); } catch (e) {} }
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  }
}
function toggleVoice() { setVoiceUI(!voiceOn); }

async function askBrain(phrase) {
  if (brainBusy) return;
  if (!window.Brain) return;
  brainBusy = true;
  showAnswer('ДУМАЮ...', true);
  // ПАУЗА: пока мозг думает — Vosk молотит тишину и жрёт CPU. Стоп.
  try { sttPause(); console.log('[NEXUS] STT.pause() — распознавание остановлено на время ответа'); } catch (_) {}
  const t0 = performance.now();
  let firstMs = 0;
  let got = false;
  aiStreamStart();
  let reply = '';
  try {
    reply = await Brain.askStream(phrase, (full) => {
      if (!got) {
        got = true;
        firstMs = Math.round(performance.now() - t0);
        if (elAnswer) elAnswer.classList.remove('show');   // гасим «ДУМАЮ» на первом токене
        console.log('[NEXUS] первый токен через ' + firstMs + ' мс');
      }
      aiStreamPush(full);   // буквы летят СРАЗУ, по мере генерации
    });
    const ms = Math.round(performance.now() - t0);
    if (elBrainMs) elBrainMs.textContent = ms + ' мс · 1-й ' + (firstMs || ms) + ' мс';
    if (!got) {   // стрима не было — выводим целиком
      if (elAnswer) elAnswer.classList.remove('show');
      aiStreamPush(reply);
    }
    // HOLOGRAPHIC UI: если ИИ вернул JSON-команду — управляем окнами
    const cmd = window.NexusWindows ? window.NexusWindows.parse(reply) : null;
    if (cmd) {
      const label = window.NexusWindows.run(cmd);
      if (label) showAnswer(label, false);
      S.flash = Math.min(1, S.flash + 0.35);
      try { sttResume(); } catch (_) {}
      brainBusy = false;
      return;
    }
    S.flash = Math.min(1, S.flash + 0.35);
    speakText(reply);   // 🔊 озвучка ответа шара
  } catch (e) {
    showAnswer('Не смог ответить.', false);
  }
  // ВОЗОБНОВЛЕНИЕ: ответ получен — снова слушаем микрофон.
  try { sttResume(); console.log('[NEXUS] STT.resume() — распознавание возобновлено'); } catch (_) {}
  brainBusy = false;
}

function showErr(html) {
  elErr.innerHTML = html;
  elErr.classList.add('show');
  setTimeout(() => elErr.classList.remove('show'), 7000);
}

/* ==================== НАСТРОЙКИ УДАЛЕНЫ ====================
   Распознавание локальное (Vosk) — API-ключи и модалка больше не нужны. */

// кнопка НЕ исчезает — меняет текст и состояние
function setMicUI(on) {
  S.listening = on;
  elStart.classList.toggle('on', on);
  elStart.querySelector('.start-txt').textContent = on ? 'ОСТАНОВИТЬ СЛУХ' : 'АКТИВИРОВАТЬ СЛУХ';
  elStart.querySelector('.start-ico').textContent = on ? '■' : '◉';
  elStatus.textContent = on ? 'ОНЛАЙН' : 'ОФФЛАЙН';
  elStatus.classList.toggle('off', !on);
  elStatus.classList.toggle('on', on);
  elHint.classList.toggle('gone', on);
}

elStart.addEventListener('click', async () => {
  // повторное нажатие — выключаем микрофон
  if (S.listening) {
    if (STT_ENGINE === 'phone') PhoneSTT.stop();
    else if (STT_ENGINE === 'cloud') CloudSTT.stop();
    else STT.stop();
    setMicUI(false);
    S.flash = Math.min(1, S.flash + 0.45);
    return;
  }

  elStart.disabled = true;
  try {
    await Audio.start();
    if (STT_ENGINE === 'phone') {
      if (!PhoneSTT.start()) { elStart.disabled = false; return; }
    } else if (STT_ENGINE === 'cloud') {
      if (!CloudSTT.start()) { elStart.disabled = false; return; }
    } else {
      await STT.start();
    }
    setMicUI(true);
    S.flash = 1;
    S.shake = 0.8;
  } catch (err) {
    showErr('Не удалось получить доступ к микрофону.<br>' + (err && err.message ? err.message : ''));
  }
  elStart.disabled = false;
});

// ТЕСТ — принудительно выпускает слово, чтобы проверить сборку букв
elTest.addEventListener('click', () => {
  const demo = ['ПРИВЕТ', 'БОСС', 'НЕЙРОСЕТЬ', 'СЛЫШУ', 'ТЕБЯ', 'НЕКСУС'];
  addWords(demo[(Math.random() * demo.length) | 0]);
});

// ШУМОДАВ — переключатель подавления шума (включи, если вокруг шумно)
const elNs = document.getElementById('ns');
if (elNs) {
  elNs.addEventListener('click', () => {
    NOISE_SUPPRESS = !NOISE_SUPPRESS;
    elNs.textContent = 'ШУМОДАВ: ' + (NOISE_SUPPRESS ? 'ВКЛ' : 'ВЫКЛ');
    log('Шумодав: ' + (NOISE_SUPPRESS ? 'ВКЛ' : 'ВЫКЛ') + ' — перезапусти слух, чтобы применить');
  });
}

/* ==================== КНОПКА РАСП (движок распознавания) ==================== */
const elRec = document.getElementById('btnSttMode');

// применить режим к движку и кнопке (без запуска движка)
function applySttMode() {
  const mode = STT_MODES[sttModeIndex];
  STT_ENGINE = mode === 'VOSK' ? 'vosk' : (mode === 'ТЕЛЕФОН' ? 'phone' : 'cloud');
  if (elRec) elRec.textContent = 'РАСП: ' + mode;
}

// переключение движка по кругу: VOSK → ТЕЛЕФОН → ОБЛАКО → VOSK
async function switchSttMode() {
  const wasListening = S.listening;

  // 1. остановить текущий активный движок
  try {
    if (STT_ENGINE === 'vosk') STT.stop();
    else if (STT_ENGINE === 'phone') PhoneSTT.stop();
    else if (STT_ENGINE === 'cloud') CloudSTT.stop();
  } catch (_) {}

  // 2. следующий режим по кругу
  sttModeIndex = (sttModeIndex + 1) % STT_MODES.length;
  applySttMode();

  // 3. сохранить выбор
  try { localStorage.setItem('sttMode', STT_MODES[sttModeIndex]); } catch (_) {}
  log('Распознавание: ' + STT_MODES[sttModeIndex]);

  // 4. если слух был активен — запустить выбранный движок заново
  if (wasListening) {
    try {
      await Audio.start();
      if (STT_ENGINE === 'phone') PhoneSTT.start();
      else if (STT_ENGINE === 'cloud') CloudSTT.start();
      else await STT.start();
    } catch (err) {
      showErr('Не удалось перезапустить движок.<br>' + (err && err.message ? err.message : ''));
    }
  }
}

// восстановить сохранённый режим при загрузке
try {
  const saved = localStorage.getItem('sttMode');
  const idx = STT_MODES.indexOf(saved);
  if (idx >= 0) sttModeIndex = idx;
} catch (_) {}
applySttMode();

if (elRec) elRec.addEventListener('click', () => { switchSttMode(); });

/* ==================== КНОПКА ИИ (API Штаба) ==================== */
function setBrainUI(txt, isOn) {
  if (elBrain) {
    elBrain.textContent = txt;
    elBrain.classList.toggle('on', !!isOn);
    elBrain.classList.toggle('off', !isOn);
  }
}
if (window.Brain) {
  Brain.onState((s) => {
    if (s === 'loading') { setBrainUI('СВЯЗЬ', false); if (elAi) elAi.textContent = 'ИИ: СВЯЗЬ...'; }
    else if (s === 'ready') { setBrainUI('API', true); if (elAi) elAi.textContent = 'ИИ: ВКЛ'; log('Мозг: API Штаба подключён'); }
    else if (s === 'off') { setBrainUI('СКРИПТ', false); if (elAi) elAi.textContent = 'ИИ: ВЫКЛ'; log('Мозг: скриптовый режим'); }
    else if (s.indexOf('error:') === 0) { setBrainUI('ОШИБКА', false); if (elAi) elAi.textContent = 'ИИ: ВЫКЛ'; log('Мозг ошибка: ' + s.slice(6)); showErr('API Штаба: ' + s.slice(6)); }
  });
}
if (elAi) {
  elAi.addEventListener('click', async () => {
    if (!window.Brain) { showErr('Модуль brain.js не загрузился'); return; }
    if (Brain.ready) {   // уже включено — выключаем
      Brain.disable();
      setBrainUI('СКРИПТ', false);
      elAi.textContent = 'ИИ: ВЫКЛ';
      showAnswer('Мозг выключен — работаю на скриптах.', false);
      return;
    }
    elAi.disabled = true;
    elAi.textContent = 'ИИ: СВЯЗЬ...';
    const ok = await Brain.loadLLM();
    elAi.disabled = false;
    elAi.textContent = ok ? 'ИИ: ВКЛ' : 'ИИ: ВЫКЛ';
    if (!ok) showAnswer('API Штаба не ответил — работаю на скриптах.', false);
  });
}

/* ==================== СТАРТ ==================== */
resize();
initParticles();
if (window.NexusWindows) window.NexusWindows.init();
setVoiceUI(voiceOn);   // 🔊 кнопка голоса показывает сохранённое состояние
requestAnimationFrame(frame);

})();
