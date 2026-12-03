"""Regression check for installed voice models and local microphone-turn handling."""
import base64
import io
import json
import pathlib
import sys
import time
import urllib.request
import wave

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / '.voice-runtime'))
import numpy as np
from local_asr import ASR


def crc32c(data):
    table = []
    for value in range(256):
        for _ in range(8):
            value = (value >> 1) ^ (0x82F63B78 if value & 1 else 0)
        table.append(value)
    value = 0xFFFFFFFF
    for byte in data:
        value = table[(value ^ byte) & 255] ^ (value >> 8)
    return base64.b64encode(((value ^ 0xFFFFFFFF).to_bytes(4, 'big'))).decode()


folder = ROOT / 'models/moonshine-native'
manifest = json.loads((folder / 'manifest.json').read_text())
for item in manifest['groups'][0]['files']:
    raw = (folder / item['name']).read_bytes()
    assert len(raw) == item['size'], item['name']
    assert crc32c(raw) == item['checksum'], item['name']
print('Moonshine: eight published model checksums passed.', flush=True)

audio = np.fromfile(ROOT / 'qa/speech-es.f32', dtype='<f4')
payload = lambda samples: {'audio': base64.b64encode(samples.astype('<f4').tobytes()).decode(), 'sampleRate': 16000}
started = time.monotonic()
text = ASR.transcribe(payload(audio))['text']
assert 'Madrid' in text and 'informaci' in text, text
print('Complete Spanish transcription passed in', round(time.monotonic()-started, 2), 'seconds.', flush=True)
for _ in range(2):
    key = ASR.start()['session']
    for offset in range(0, len(audio), 6400):
        result = ASR.chunk({'session': key, **payload(audio[offset:offset+6400])})
        assert not result['complete'], 'Internal line boundary must not end the user turn.'
    result = ASR.chunk({'session': key, **payload(np.zeros(19200, np.float32)), 'final': True})
    assert result['complete'] and 'Madrid' in result['text'], result
    ASR.stop(key)
assert not ASR.sessions
print('Two consecutive streaming turns passed; no leaked sessions.', flush=True)

req = urllib.request.Request('http://127.0.0.1:8765/api/tts', data=json.dumps({'text': 'Hola, soy Aria.', 'engine': 'piper'}).encode(), headers={'Content-Type': 'application/json'})
with urllib.request.urlopen(req, timeout=30) as response:
    wav = wave.open(io.BytesIO(response.read()))
    assert wav.getnframes() > wav.getframerate() // 2
print('Explicit Piper synthesis returned nonempty WAV.', flush=True)
