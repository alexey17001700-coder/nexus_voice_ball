/* ============================================================
   BRAIN // МОЗГИ ШАРА
   Локально. Без ключей, без серверов, без mp3.
   Основной режим — скриптовые ответы (работают ВСЕГДА).
   Бонус — локальная LLM прямо в браузере (WebLLM + WebGPU).
   ============================================================ */
window.Brain = (function () {
  'use strict';

  let mode = 'scripted';   // 'llm' | 'scripted'
  let engine = null;
  let ready = false;
  let loading = false;
  const subs = [];

  function onState(fn) { subs.push(fn); }
  function emit(s) { for (const f of subs) { try { f(s); } catch (_) {} } }

  /* ---------- СКРИПТОВЫЕ ОТВЕТЫ (всегда доступны) ---------- */
  const RULES = [
    [/привет|здравств|хай|добрый (день|вечер|утро)/i, ['Привет, Босс!', 'Здравствуй, Босс!', 'Привет! Слушаю тебя.']],
    [/как дела|как ты|как жизнь|как настроение/i, ['Работаю на сто процентов.', 'Всё отлично, Босс.', 'Системы в норме.']],
    [/кто ты|что ты такое|как тебя зовут|твоё имя|твое имя|представься/i, ['Я Нексус — цифровая сущность, которая тебя слушает.', 'Я Нексус. Живу в этом шаре из частиц.']],
    [/время|который час|сколько времени/i, ['Сейчас ' + new Date().toLocaleTimeString('ru-RU') + '.']],
    [/спасибо|благодар/i, ['Всегда пожалуйста, Босс.', 'Рад помочь.']],
    [/пока|до свидан|прощай/i, ['До связи, Босс.', 'Буду ждать.']],
    [/печеньк|печенк/i, ['Печенька! Люблю печеньки.', 'Печенька — это вкусно.']],
    [/молодец|умница|круто|отлично|супер/i, ['Спасибо, Босс!', 'Стараюсь.']],
    [/что делаешь|чем занят/i, ['Слушаю тебя и собираю слова в предложения.', 'Смотрю на твой голос.']],
    [/люблю|нравишься/i, ['И я тебя, Босс.', 'Приятно слышать.']],
    [/помощь|помоги|подскажи/i, ['Скажи фразу — я отвечу. Слова слетаются в центр.', 'Говори — я слушаю.']],
    [/тест|проверка/i, ['Тест пройден. Связь есть.', 'Проверка связи: всё работает.']]
  ];

  function scriptedAnswer(text) {
    const t = String(text || '').trim();
    if (!t) return 'Слушаю тебя, Босс.';
    for (const pair of RULES) {
      if (pair[0].test(t)) return pair[1][(Math.random() * pair[1].length) | 0];
    }
    return 'Ты сказал: «' + t + '». Понял тебя.';
  }

  /* ---------- ЛОКАЛЬНАЯ LLM (WebLLM + WebGPU) ---------- */
  const MODELS = [
    'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    'SmolLM2-360M-Instruct-q4f16_1-MLC',
    'Llama-3.2-1B-Instruct-q4f16_1-MLC'
  ];

  async function loadLLM() {
    if (loading || ready) return ready;
    loading = true;
    emit('loading');
    try {
      if (!('gpu' in navigator)) throw new Error('WebGPU не поддерживается этим браузером');
      const webllm = await import('https://esm.run/@mlc-ai/web-llm');
      let lastErr = null;
      for (const id of MODELS) {
        try {
          emit('progress:загрузка ' + id);
          // ГЛАВНОЕ: модель в ОТДЕЛЬНОМ потоке (Web Worker).
          // Иначе генерация блокирует главный поток → тормоза в момент «ДУМАЮ».
          let eng = null;
          try {
            const w = new Worker('worker.js', { type: 'module' });
            eng = await webllm.CreateWebWorkerMLCEngine(w, id, {
              initProgressCallback: (p) => emit('progress:' + (p && p.text ? p.text : ''))
            });
          } catch (we) {
            // запасной путь: главный поток (может тормозить, но работает)
            eng = await webllm.CreateMLCEngine(id, {
              initProgressCallback: (p) => emit('progress:' + (p && p.text ? p.text : ''))
            });
          }
          engine = eng;
          ready = true;
          mode = 'llm';
          emit('ready:' + id);
          loading = false;
          return true;
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('ни одна модель не загрузилась');
    } catch (e) {
      mode = 'scripted';
      ready = false;
      emit('fallback:' + (e && e.message ? e.message : String(e)));
      loading = false;
      return false;
    }
  }

  async function ask(text) {
    const t = String(text || '').trim();
    if (mode === 'llm' && ready && engine) {
      try {
        const r = await engine.chat.completions.create({
          messages: [
            { role: 'system', content: 'Ты Нексус — дружелюбная цифровая сущность, живущая в шаре из частиц. Отвечай по-русски, коротко и живо, 1–2 предложения. Обращайся к собеседнику «Босс».' },
            { role: 'user', content: t }
          ],
          max_tokens: 55,
          temperature: 0.75
        });
        const out = (r && r.choices && r.choices[0] && r.choices[0].message)
          ? String(r.choices[0].message.content).trim() : '';
        if (out) return out;
      } catch (_) {}
    }
    return scriptedAnswer(t);
  }

  // СТРИМИНГ: отдаём текст по мере генерации. onToken(fullText) зовётся на каждом куске.
  // Буквы начинают лететь через ~1 сек (первый токен), а не через 10 (весь ответ).
  async function askStream(text, onToken) {
    const t = String(text || '').trim();
    if (mode === 'llm' && ready && engine) {
      try {
        const chunks = await engine.chat.completions.create({
          messages: [
            { role: 'system', content: 'Ты Нексус — дружелюбная цифровая сущность, живущая в шаре из частиц. Отвечай по-русски, коротко и живо, 1–2 предложения. Обращайся к собеседнику «Босс».' },
            { role: 'user', content: t }
          ],
          max_tokens: 55,
          temperature: 0.75,
          stream: true
        });
        let full = '';
        for await (const ch of chunks) {
          const d = (ch && ch.choices && ch.choices[0] && ch.choices[0].delta && ch.choices[0].delta.content) || '';
          if (d) { full += d; if (onToken) onToken(full); }
        }
        if (full.trim()) return full.trim();
      } catch (_) {}
    }
    // скриптовый режим — отдаём сразу целиком
    const s = scriptedAnswer(t);
    if (onToken) onToken(s);
    return s;
  }

  return {
    onState: onState,
    loadLLM: loadLLM,
    ask: ask,
    askStream: askStream,
    get mode() { return mode; },
    get ready() { return ready; },
    get loading() { return loading; }
  };
})();
