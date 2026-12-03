import { defineConfig } from 'vite';
const isolation={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
export default defineConfig({server:{headers:isolation,proxy:{'/api/chat':'http://127.0.0.1:8766','/api/health':'http://127.0.0.1:8766','/api/tts':'http://127.0.0.1:8765','/api/asr':'http://127.0.0.1:8765'}},preview:{headers:isolation}});
