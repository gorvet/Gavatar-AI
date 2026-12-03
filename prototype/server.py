"""Local Kokoro synthesis and Gemini proxy. Secrets never reach the browser."""
import base64
import ctypes
import io
import json
import os
import pathlib
import re
import threading
import urllib.error
import urllib.request
import wave
import zipfile
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import espeakng_loader
import numpy as np
import onnxruntime as ort

sys.path.insert(0, str(pathlib.Path(__file__).parent / '.voice-runtime'))
from local_asr import ASR
# Piper voices found in models/piper. 'piper-mx' is Mexican Spanish (neutral Latin American); 'piper' is
# Daniela, Argentine. A file below 1 MB is a failed or partial download and is skipped.
PIPER_FILES = {'piper-mx': 'es_MX-claude-high.onnx', 'piper': 'es_AR-daniela-high.onnx'}
PIPER_VOICES = {}
PIPER_ERROR = None
try:
    from piper import PiperVoice
    for engine_id, file_name in PIPER_FILES.items():
        voice_path = pathlib.Path(__file__).parent / 'models/piper' / file_name
        if voice_path.is_file() and voice_path.stat().st_size > 1_000_000:
            try:
                PIPER_VOICES[engine_id] = PiperVoice.load(str(voice_path))
            except Exception:
                pass
except Exception:
    PIPER_ERROR = 'Piper todavía no está listo. Comprueba la instalación y los modelos locales.'
DEFAULT_ENGINE = os.environ.get('ARIA_DEFAULT_VOICE') or next((name for name in ('piper-mx', 'piper') if name in PIPER_VOICES), 'kokoro')
VOICE_LABELS = {'piper-mx': 'Piper México (Claude)', 'piper': 'Piper Daniela (Argentina)', 'kokoro': 'Kokoro Dora'}

SOURCE = pathlib.Path(os.environ.get('KOKORO_SOURCE', str(pathlib.Path.home() / 'Documents/ChatGPT/video ia/book-reel')))
MODEL_DIR = SOURCE / 'tts-models'
ENV_FILE = pathlib.Path(os.environ.get('GEMINI_ENV_FILE', 'C:/xampp/htdocs/gastos-diarios/.env'))
LOCK = threading.Lock()


def read_config():
    config = {}
    if ENV_FILE.is_file():
        for line in ENV_FILE.read_text(encoding='utf-8-sig').splitlines():
            match = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$', line)
            if match:
                value = match[2]
                if len(value) > 1 and value[0] == value[-1] and value[0] in ('"', "'"):
                    value = value[1:-1]
                else:
                    value = value.split(' #', 1)[0].strip()
                config[match[1]] = value
    key = os.environ.get('GEMINI_API_KEY') or config.get('GEMINI_API_KEY') or config.get('GEMINI_APIKEY') or config.get('GOOGLE_API_KEY')
    # Flash Lite is a model with a free-tier offering. Actual quota belongs to
    # the existing Google project; this proxy does not enable/change billing.
    model = os.environ.get('GEMINI_MODEL', 'gemini-flash-lite-latest')
    return key, model


KEY, MODEL = read_config()
VOCAB = json.loads((MODEL_DIR / 'vocab.json').read_text(encoding='utf-8'))['vocab']
with zipfile.ZipFile(MODEL_DIR / 'ef_dora.pt') as archive:
    storage = next(name for name in archive.namelist() if name.endswith('/data/0'))
    VOICE = np.frombuffer(archive.read(storage), dtype=np.float32).reshape(-1, 1, 256)
LIB = ctypes.CDLL(espeakng_loader.get_library_path())
LIB.espeak_Initialize.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
LIB.espeak_Initialize.restype = ctypes.c_int
LIB.espeak_SetVoiceByName.argtypes = [ctypes.c_char_p]
LIB.espeak_TextToPhonemes.argtypes = [ctypes.POINTER(ctypes.c_char_p), ctypes.c_int, ctypes.c_int]
LIB.espeak_TextToPhonemes.restype = ctypes.c_char_p
LIB.espeak_Initialize(1, 0, espeakng_loader.get_data_path().encode(), 0)
# es-419 = Latin American Spanish (seseo, yeismo). The plain 'es' voice is Castilian: it says the z / c of cielo as a theta.
LIB.espeak_SetVoiceByName(os.environ.get('KOKORO_ESPEAK_VOICE', 'es-419').encode())
OPTIONS = ort.SessionOptions()
OPTIONS.intra_op_num_threads = 4
SESSION = ort.InferenceSession(str(MODEL_DIR / 'kokoro-quantized.onnx'), sess_options=OPTIONS, providers=['CPUExecutionProvider'])


def synthesize(text):
    chunks = re.split(r'(?<=[.!?;])\s+', text)
    audio = []
    with LOCK:
        for chunk in chunks:
            # Bound inference length even for a sentence without punctuation.
            words = chunk.split()
            for offset in range(0, len(words), 32):
                part = ' '.join(words[offset:offset + 32])
                pointer = ctypes.c_char_p(part.encode('utf-8'))
                phonemes = []
                while pointer.value:
                    result = LIB.espeak_TextToPhonemes(ctypes.byref(pointer), 1, 2)
                    if result:
                        phonemes.append(result.decode('utf-8'))
                tokens = [VOCAB[c] for c in ' '.join(phonemes) + '.' if c in VOCAB][:480]
                if not tokens:
                    continue
                style = VOICE[min(len(tokens), len(VOICE)) - 1].astype(np.float32)
                segment = SESSION.run(None, {'input_ids': np.array([[0, *tokens, 0]], dtype=np.int64), 'style': style, 'speed': np.array([1.0], dtype=np.float32)})[0].ravel()
                audio.extend([segment, np.zeros(1800, dtype=np.float32)])
    if not audio:
        raise ValueError('El texto no contiene palabras que se puedan pronunciar.')
    output = io.BytesIO()
    with wave.open(output, 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes((np.clip(np.concatenate(audio), -1, 1) * 32767).astype('<i2').tobytes())
    return output.getvalue()


def synthesize_local(text, engine):
    if engine == 'kokoro':
        return synthesize(text)
    voice = PIPER_VOICES.get(engine)
    if voice is None:
        raise ValueError('La voz seleccionada no está disponible. Elige otra en «Voz local».')
    output = io.BytesIO()
    with LOCK:
        with wave.open(output, 'wb') as wav:
            voice.synthesize_wav(text, wav)
    return output.getvalue()


def ask_gemini(data):
    if not KEY:
        raise ValueError('No se encontró una clave de Gemini en la configuración local.')
    contents = []
    for entry in data.get('history', [])[-8:]:
        if isinstance(entry, dict) and entry.get('role') in ('user', 'model') and isinstance(entry.get('text'), str):
            contents.append({'role': entry['role'], 'parts': [{'text': entry['text'][:1000]}]})
    parts = []
    if data.get('audio'):
        mime = data.get('mime', '').split(';')[0]
        if mime not in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav'):
            raise ValueError('Formato de audio no compatible.')
        audio = data['audio']
        if not isinstance(audio, str) or len(audio) > 8_000_000:
            raise ValueError('El audio es demasiado largo. Graba una pregunta más breve.')
        base64.b64decode(audio, validate=True)
        parts.append({'inlineData': {'mimeType': mime, 'data': audio}})
        parts.append({'text': 'Transcribe mi audio en transcript y responde a mi pregunta en reply. Si no hay voz comprensible, pídeme repetirla y no inventes una transcripción.'})
    else:
        text = str(data.get('text', '')).strip()[:1000]
        if not text:
            raise ValueError('Escribe o graba una pregunta.')
        parts.append({'text': text})
    contents.append({'role': 'user', 'parts': parts})
    payload = {
        'systemInstruction': {'parts': [{'text': 'Eres ARIA, Agente de Razonamiento e Inteligencia Adaptativa, la asistente virtual de Juanka. Trátalo de tú y llámalo Juanka. Conversa en español natural. Contesta en una o dos frases breves, máximo 350 caracteres, sin Markdown. No afirmes realizar acciones que no puedes hacer. Devuelve transcript (las palabras del usuario) y reply (tu respuesta).'}]},
        'contents': contents,
        'generationConfig': {'temperature': 0.65, 'maxOutputTokens': 500, 'responseMimeType': 'application/json', 'responseSchema': {'type': 'OBJECT', 'properties': {'transcript': {'type': 'STRING'}, 'reply': {'type': 'STRING'}}, 'required': ['transcript', 'reply']}}
    }
    request = urllib.request.Request(f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent', data=json.dumps(payload).encode(), headers={'Content-Type': 'application/json', 'x-goog-api-key': KEY}, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=50) as response:
            result = json.load(response)
    except urllib.error.HTTPError as error:
        # Do not propagate upstream URLs, payloads, or credentials into logs/UI.
        messages = {400: 'Gemini rechazó la solicitud o la clave.', 403: 'La clave no tiene acceso a Gemini desde este proyecto o región.', 404: 'El modelo de Gemini configurado no está disponible.', 429: 'Gemini alcanzó su cuota. Espera antes de volver a intentarlo.'}
        raise ValueError(messages.get(error.code, f'Gemini no pudo responder (HTTP {error.code}).')) from None
    candidates = result.get('candidates', [])
    if not candidates:
        raise ValueError('Gemini no devolvió una respuesta. Prueba con otra pregunta.')
    text = ''.join(part.get('text', '') for part in candidates[0].get('content', {}).get('parts', []) if not part.get('thought'))
    answer = json.loads(text)
    reply = str(answer.get('reply', '')).strip()[:450]
    if not reply:
        raise ValueError('Gemini devolvió una respuesta vacía.')
    return {'transcript': str(answer.get('transcript', data.get('text', '')))[:1000], 'reply': reply}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, code, body, kind='application/json'):
        if isinstance(body, dict):
            body = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path == '/api/health':
            self.respond(200, {'kokoro': True, 'piper': bool(PIPER_VOICES), 'voices': [*PIPER_VOICES, 'kokoro'], 'gemini': bool(KEY), 'model': MODEL, 'voice': VOICE_LABELS.get(DEFAULT_ENGINE, DEFAULT_ENGINE), 'ttsEngine': DEFAULT_ENGINE})
        else:
            self.respond(404, {'error': 'Ruta desconocida.'})

    def do_POST(self):
        origin = self.headers.get('Origin', '')
        if origin and origin not in ('http://127.0.0.1:5173', 'http://localhost:5173'):
            return self.respond(403, {'error': 'Origen no permitido.'})
        try:
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 8_100_000:
                return self.respond(413, {'error': 'Solicitud demasiado grande.'})
            data = json.loads(self.rfile.read(length))
            if self.path == '/api/asr/load':
                ASR.load()
                self.respond(200, {'ready': True, 'engine': 'moonshine-native'})
            elif self.path == '/api/asr/start':
                self.respond(200, ASR.start())
            elif self.path == '/api/asr/chunk':
                self.respond(200, ASR.chunk(data))
            elif self.path == '/api/asr/stop':
                self.respond(200, ASR.stop(data.get('session')))
            elif self.path == '/api/asr/transcribe':
                self.respond(200, ASR.transcribe(data))
            elif self.path == '/api/tts':
                text = str(data.get('text', '')).strip()
                if not text or len(text) > 500:
                    raise ValueError('Escribe entre 1 y 500 caracteres.')
                self.respond(200, synthesize_local(text, data.get('engine', DEFAULT_ENGINE)), 'audio/wav')
            elif self.path == '/api/chat':
                self.respond(200, ask_gemini(data))
            else:
                self.respond(404, {'error': 'Ruta desconocida.'})
        except ValueError as error:
            self.respond(400, {'error': str(error) if not isinstance(error, json.JSONDecodeError) else 'Respuesta con formato no válido.'})
        except Exception:
            self.respond(500, {'error': 'No se pudo completar la operación. Comprueba la conexión o vuelve a intentarlo.'})


if __name__ == '__main__':
    print(f'Voz local: {VOICE_LABELS.get(DEFAULT_ENGINE, DEFAULT_ENGINE)} (disponibles: {", ".join([*PIPER_VOICES, "kokoro"])}). Moonshine nativo disponible. Servicio: http://127.0.0.1:8765', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8765), Handler).serve_forever()
