"""Moonshine sessions restricted to the local voice service."""
import base64
import pathlib
import threading
import time
import uuid
import numpy as np


class LocalASR:
    def __init__(self):
        self.lock = threading.RLock()
        self.transcriber = None
        self.sessions = {}

    def load(self):
        with self.lock:
            if self.transcriber is None:
                from moonshine_voice import Transcriber, ModelArch
                self.transcriber = Transcriber(pathlib.Path(__file__).parent / 'models/moonshine-native', ModelArch.TINY_STREAMING, update_interval=0.5)

    def start(self):
        self.load()
        with self.lock:
            for key, state in list(self.sessions.items()):
                if time.monotonic() - state['used'] > 90:
                    state['stream'].close()
                    del self.sessions[key]
            if len(self.sessions) >= 3:
                raise ValueError('Hay demasiadas sesiones de micrófono abiertas.')
            state = {'used': time.monotonic(), 'lines': {}}
            stream = self.transcriber.create_stream()
            def listener(event):
                line = getattr(event, 'line', None)
                if line is not None:
                    state['lines'][line.line_id] = {'text': line.text, 'complete': line.is_complete}
                if getattr(event, 'error', None):
                    raise RuntimeError('Moonshine no pudo procesar el audio local.')
            stream.add_listener(listener)
            stream.start()
            state['stream'] = stream
            key = uuid.uuid4().hex
            self.sessions[key] = state
            return {'session': key}

    @staticmethod
    def audio(data):
        rate = int(data.get('sampleRate', 16000))
        if not 8000 <= rate <= 96000:
            raise ValueError('Frecuencia de audio no válida.')
        raw = base64.b64decode(data.get('audio', ''), validate=True)
        if len(raw) % 4 or len(raw) > rate * 4 * 35:
            raise ValueError('Bloque de audio no válido.')
        audio = np.frombuffer(raw, dtype='<f4')
        if not np.isfinite(audio).all():
            raise ValueError('El audio contiene muestras no válidas.')
        return np.clip(audio, -1, 1).tolist(), rate

    def chunk(self, data):
        audio, rate = self.audio(data)
        with self.lock:
            state = self.sessions.get(data.get('session'))
            if state is None:
                raise ValueError('La sesión de escucha terminó. Activa el micrófono de nuevo.')
            state['used'] = time.monotonic()
            state['stream'].add_audio(audio, rate)
            if data.get('final'):
                state['stream'].stop()
            lines = list(state['lines'].values())
            text = ' '.join(line['text'] for line in lines).strip()
            # Model line boundaries can occur mid-request. Only the microphone's
            # sustained silence ends the user's turn, preserving multi-sentence speech.
            if data.get('final') and not text:
                state['stream'].close()
                del self.sessions[data['session']]
                return {'text': '', 'complete': False, 'restart': True}
            return {'text': text, 'complete': bool(data.get('final') and text)}

    def stop(self, key):
        with self.lock:
            state = self.sessions.pop(key, None)
            if state:
                state['stream'].close()
        return {'stopped': True}

    def transcribe(self, data):
        self.load()
        audio, rate = self.audio(data)
        with self.lock:
            result = self.transcriber.transcribe_without_streaming(audio, rate)
            return {'text': ' '.join(line.text for line in result.lines).strip()}


ASR = LocalASR()
