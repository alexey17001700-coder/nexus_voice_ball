/* ============================================================
   NEXUS VOICE — МОЗГИ ЧЕРЕЗ API ШТАБА (Zveno / DeepSeek)
   ------------------------------------------------------------
   Локальная WebLLM (Qwen2.5) удалена — она тормозила телефон
   и ела батарею. Теперь шар думает на сервере Штаба.

   ВАЖНО ПРО КЛЮЧ:
   Ключ ZVENO_API_KEY живёт ТОЛЬКО на сервере (/root/.env).
   Клиент его НЕ отправляет и НЕ хранит. В открытом репозитории
   ключей нет и быть не должно.

   Сервер:  POST https://shtab-boss.duckdns.org:8443
   Запрос:  { "messages": [...], "model": "zveno" }
   Ответ:   { "choices": [ { "message": { "content": "..." } } ] }
   Ошибка:  { "success": false, "error": "..." }  (HTTP 500)
   ============================================================ */

const Brain = (function () {
  const PROXY = 'https://shtab-boss.duckdns.org:8443';

  // ВАЖНО: сервер Штаба, если клиент НЕ прислал role:"system", ПОДСТАВЛЯЕТ
  // свой промпт Архитектора (анти-враньё + экономия токенов + лимит витков).
  // Из-за этого шар отвечал «отчётами по этапам». Поэтому шлём СВОЙ короткий
  // промпт — он перекрывает Архитекторский и задаёт тон собеседника.
  const SHORT_PROMPT = 'Ты — Нексус, живой шар из светящихся частиц. Ты СОБЕСЕДНИК, а не ассистент. Отвечай КОРОТКО и живо: 1–2 предложения, по-русски, дружелюбно. НИКАКИХ отчётов, списков, этапов, планов и инструментов. Просто отвечай на то, что тебе сказали.'
    + ' ПОНИМАНИЕ РЕЧИ: текст приходит из голосового распознавания и часто бывает неполным, с ошибками или обрывками слов. НЕ переспрашивай и НЕ проси уточнить — сам догадайся, что имел в виду собеседник, по смыслу всего сообщения. Пример: «покажи вид ремонт стиралк» = «покажи видео про ремонт стиралки». Если смысл ясен — просто выполни просьбу или ответь по существу.'
    + ' НИКОГДА не говори, что ты догадался, не пиши «возможно вы имели в виду», «если я правильно понял», «похоже, вы хотели», «уточните» — отвечай так, будто услышал всё чётко и полностью.'
    + ' УПРАВЛЕНИЕ ИНТЕРФЕЙСОМ (Holographic UI): если просьба требует показать видео, фото, погоду, закрыть окна или связать окна — верни ТОЛЬКО JSON, без пояснений и без markdown:'
    + ' {"action":"spawn_video","query":"ремонт стиралки"}'
    + ' {"action":"spawn_images","query":"породы кошек","count":3}'
    + ' {"action":"spawn_weather","city":"Саратов"}'
    + ' {"action":"close_all"}'
    + ' {"action":"connect_windows","ids":[1,2],"label":"связано"}'
    + ' Если нужно несколько окон сразу: {"action":"spawn_multi","windows":[{"action":"spawn_video","query":"..."},{"action":"spawn_weather","city":"..."}]}'
    + ' Во всех остальных случаях (обычный разговор) — отвечай обычным текстом, БЕЗ JSON.';

  let mode = 'scripted';   // 'scripted' | 'api'
  let ready = false;       // true — API включён и отвечает
  let loading = false;
  let lastError = '';
  let onStateCb = null;

  function emit(s) {
    try { if (onStateCb) onStateCb(s); } catch (_) { /* не роняем */ }
  }

  function onState(cb) { onStateCb = cb; }

  /* ---------- СКРИПТОВЫЕ ОТВЕТЫ (работают всегда, без сети) ---------- */
  const RULES = [
    [/\bпривет\b|\bздравств|\bхай\b/i, 'Привет, Босс! Я на связи.'],
    [/\bкак дела\b|\bкак ты\b|\bкак жизнь\b/i, 'Работаю на полную, Босс. Готов слушать.'],
    [/\bкто ты\b|\bчто ты\b|\bты кто\b/i, 'Я Нексус — цифровая сущность в шаре из частиц.'],
    [/\bспасибо\b|\bблагодар/i, 'Всегда рад, Босс.'],
    [/\bпока\b|\bдо свидан/i, 'До связи, Босс. Буду ждать.'],
    [/\bвремя\b|\bкоторый час\b/i, 'Время подскажет телефон, Босс, — у меня только частицы.'],
    [/\bпеченьк|\bпеченк/i, 'Печенька — это святое, Босс.'],
    [/\bмолодец\b|\bхорошо\b|\bотлично\b/i, 'Стараюсь, Босс!'],
    [/\bшар\b|\bнейросет/i, 'Это я и есть — шар из живых частиц.'],
    [/\bимя\b|\bзовут\b/i, 'Меня зовут Нексус, Босс.'],
    [/\bумеешь\b|\bможешь\b/i, 'Я слушаю тебя и отвечаю, Босс. Скажи что-нибудь.'],
    [/\bда\b|\bага\b/i, 'Понял, Босс.'],
    [/\bнет\b|\bне надо\b/i, 'Хорошо, Босс.'],
    [/\bлюблю\b|\bнравишься\b/i, 'Взаимно, Босс.']
  ];

  function scriptedAnswer(text) {
    const t = String(text || '').trim();
    if (!t) return 'Я слушаю, Босс.';
    for (const [re, ans] of RULES) { if (re.test(t)) return ans; }
    const clean = t.replace(/[^\p{L}\p{N}\s\-]/gu, '').trim();
    if (clean.length > 60) return 'Понял тебя, Босс.';
    return 'Ты сказал: «' + clean + '». Понял тебя.';
  }

  /* ---------- ЗАПРОС К API ШТАБА ---------- */
  async function askApi(text) {
    const t = String(text || '').trim();
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: SHORT_PROMPT },
          { role: 'user', content: t }
        ],
        model: 'zveno'
      })
    });

    let data = null;
    try { data = await res.json(); } catch (_) { data = null; }

    if (!res.ok) {
      const err = (data && data.error) ? String(data.error) : ('HTTP ' + res.status);
      throw new Error(err);
    }
    const out = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content : '';
    if (!out) throw new Error('пустой ответ сервера');
    return String(out).trim();
  }

  /* ---------- ПУБЛИЧНЫЕ ФУНКЦИИ ---------- */

  // Включение API-режима (кнопка «ИИ»). Модель качать не нужно — она на сервере.
  async function loadLLM() {
    if (loading) return false;
    loading = true;
    emit('loading');
    try {
      // Проверяем связь со Штабом коротким запросом
      const probe = await askApi('скажи одно слово: готов');
      mode = 'api';
      ready = true;
      loading = false;
      lastError = '';
      emit('ready');
      return true;
    } catch (e) {
      mode = 'scripted';
      ready = false;
      loading = false;
      lastError = (e && e.message) ? e.message : String(e);
      emit('error:' + lastError);
      return false;
    }
  }

  // Выключение API — возврат к скриптовым ответам
  function disable() {
    mode = 'scripted';
    ready = false;
    loading = false;
    emit('off');
  }

  async function ask(text) {
    const t = String(text || '').trim();
    if (mode === 'api') {
      try {
        return await askApi(t);
      } catch (e) {
        lastError = (e && e.message) ? e.message : String(e);
        emit('error:' + lastError);
        return 'Ошибка: ' + lastError;
      }
    }
    return scriptedAnswer(t);
  }

  // Сервер отдаёт ответ целиком (без SSE), поэтому отдаём один раз.
  // Буквы всё равно полетят по очереди — очередь в script.js выпускает
  // по одной букве каждые 0.1 сек.
  async function askStream(text, onToken) {
    const t = String(text || '').trim();
    if (mode === 'api') {
      try {
        const full = await askApi(t);
        if (onToken) onToken(full);
        return full;
      } catch (e) {
        lastError = (e && e.message) ? e.message : String(e);
        emit('error:' + lastError);
        const msg = 'Ошибка: ' + lastError;
        if (onToken) onToken(msg);
        return msg;
      }
    }
    const s = scriptedAnswer(t);
    if (onToken) onToken(s);
    return s;
  }

  return {
    onState: onState,
    loadLLM: loadLLM,
    disable: disable,
    ask: ask,
    askStream: askStream,
    get mode() { return mode; },
    get ready() { return ready; },
    get loading() { return loading; },
    get lastError() { return lastError; }
  };
})();

window.Brain = Brain;
