/* ============================================================
   WEBLLM WORKER — мозги шара в ОТДЕЛЬНОМ потоке.
   Зачем: CreateMLCEngine работает в ГЛАВНОМ потоке и на время
   генерации блокирует анимацию (тормоза в момент «ДУМАЮ»).
   Здесь модель живёт в воркере — главный поток свободен, шар летает.
   ============================================================ */
import * as webllm from 'https://esm.run/@mlc-ai/web-llm';

const handler = new webllm.WebWorkerMLCEngineHandler();
self.onmessage = (msg) => { handler.onmessage(msg); };
