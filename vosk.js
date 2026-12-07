/* ==================== VOSK STT — ЛОКАЛЬНОЕ РАСПОЗНАВАНИЕ (БЕЗ КЛЮЧЕЙ) ====================
   Этот файл ПЕРЕОПРЕДЕЛЯЕТ методы объекта STT из script.js.
   Сам script.js не тронут — визуал, частицы, буквы работают как были.
   Требует подключения библиотеки:
     <script src="https://cdn.jsdelivr.net/npm/vosk-browser@0.0.5/dist/vosk.js"></script>
   Модель: vosk-model-small-ru-0.22 (русский, ~45 МБ) — лежит в models/.
*/
(function () {
  if (typeof STT === 'undefined') return;

  /* --- ключ Яндекса больше не нужен: нейтрализуем проверку --- */
  STT.getKey = function () { return 'local'; };
  STT.setKey = function () {};

  /* --- состояние модели --- */
  STT.model = null;
  STT.rec = null;
  STT.loading = false;
  STT.proc = null;

  /* --- кандидаты путей к модели: пробуем по очереди, пока один не откроется --- */
  STT.MODEL_URLS = [
    'models/vosk-model-small-ru-0.22.zip',
    'models/vosk-model-small-ru-0.22.tar.gz',
    'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip'
  ];

  /* --- загрузка модели (один раз, дальше кэш в памяти) --- */
  STT.loadModel = async function () {
    if (this.model) return this.model;
    if (this.loading) return null;
    this.loading = true;
    try { if (elStatus) elStatus.textContent = 'ЗАГРУЗКА МОДЕЛИ...'; } catch (_) {}

    let lastErr = '';
    for (const u of this.MODEL_URLS) {
      try {
        const m = await Vosk.createModel(u);
        this.model = m;
        this.loading = false;
        return m;
      } catch (e) {
        lastErr = (e && e.message) ? e.message : String(e);
      }
    }
    this.loading = false;
    showErr('Не удалось загрузить модель Vosk.<br>' + lastErr);
    return null;
  };

  /* --- включение микрофона + локальное распознавание --- */
  STT.start = async function () {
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

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
    });
    this.src = this.actx.createMediaStreamSource(this.stream);

    // 2. Распознаватель Vosk (16 кГц)
    this.rec = new model.KaldiRecognizer(16000);
    this.base = words.length + dropped;

    this.rec.on('result', (m) => this.onFinal(m));
    this.rec.on('partialresult', (m) => this.onPartial(m));

    // 3. Захват PCM — ScriptProcessor (просто и надёжно, без внешних модулей)
    this.proc = this.actx.createScriptProcessor(4096, 1, 1);
    this.proc.onaudioprocess = (e) => {
      if (this.rec) { try { this.rec.acceptWaveform(e.inputBuffer); } catch (_) {} }
    };
    this.src.connect(this.proc);
    this.sink = this.actx.createGain();
    this.sink.gain.value = 0;
    this.proc.connect(this.sink);
    this.sink.connect(this.actx.destination);

    try {
      elStatus.textContent = 'ОНЛАЙН';
      elStatus.classList.remove('off');
      elStatus.classList.add('on');
    } catch (_) {}
  };

  /* --- промежуточный результат: буквы появляются НА ЛЕТУ --- */
  STT.onPartial = function (m) {
    const text = (m && m.result && m.result.partial) ? m.result.partial : '';
    if (!text) return;
    S.interim = text;
    const list = text.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    trimEmptyTail();
  };

  /* --- финальный результат: слово зафиксировано, сдвигаем базу --- */
  STT.onFinal = function (m) {
    const text = (m && m.result && m.result.text) ? m.result.text : '';
    const list = text.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < list.length; i++) setWordText(this.base + i, list[i]);
    this.base += list.length;
    S.interim = '';
    trimEmptyTail();
  };

  /* --- выключение микрофона: рвём распознаватель, аудиограф, поток --- */
  STT.stop = function () {
    this.want = false;
    S.interim = '';
    if (this.rec) { try { this.rec.remove(); } catch (_) {} this.rec = null; }
    if (this.proc) { try { this.proc.onaudioprocess = null; this.proc.disconnect(); } catch (_) {} this.proc = null; }
    if (this.src) { try { this.src.disconnect(); } catch (_) {} this.src = null; }
    if (this.sink) { try { this.sink.disconnect(); } catch (_) {} this.sink = null; }
    if (this.stream) { try { this.stream.getTracks().forEach((t) => t.stop()); } catch (_) {} this.stream = null; }
    if (this.actx) { try { this.actx.close(); } catch (_) {} this.actx = null; }
  };

  /* --- настройки больше не нужны: глушим модалку с ключом --- */
  try { openSettings = function () {}; } catch (_) {}

  /* --- версия в пульте --- */
  try {
    const ev = document.getElementById('hud-ver');
    if (ev) ev.textContent = 'v1.8';
  } catch (_) {}
})();
