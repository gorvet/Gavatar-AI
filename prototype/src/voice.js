import { startLocalSpeech, stopLocalSpeech, loadLocalSpeech, transcribeLocalBuffer } from './local-speech.js';
import { displayedText, speechChunks, readsDisplayedText } from './speech-content.js';
const $ = (id) => document.getElementById(id);

// Spoken once when a voice conversation starts, before she begins listening.
const GREETING = 'Hola, soy ARIA, tu Agente de Razonamiento e Inteligencia Adaptativa. ¿Por dónde empezamos?';

export function createVoiceControls() {
  let context, analyser, stream, input, playback, recorder, timeout, controller, silenceCheck;
  let greeted = false, lastSpoken = '', acknowledgementResolve, speechResolve, lastAnswer;
  let samples, bins, mode = 'idle', busy = false, kokoro = false, agentReady = false, generation = 0, conversing = false;
  const history = [];
  let ttsEngine='piper';
  const ENGINE_NAMES={'piper-mx':'Piper · México (Claude)',piper:'Piper · Daniela (Argentina)',kokoro:'Kokoro · Dora (fonética latina)'};
  const engineName=()=>ENGINE_NAMES[ttsEngine]||ttsEngine;
  const acknowledgementCache = new Map();
  const status = (text) => { status.last = text; $('voice-status').textContent = text; };
  const state = { level: 0, mode: 'idle', open: 0, wide: 0, round: 0, teeth: 0 };
  function showResult(answer) {
    $('result-title').textContent = answer.title || 'Resultado';
    $('result-body').textContent = answer.body || answer.reply;
    $('result-sources').replaceChildren();
    for (const source of answer.sources || []) {
      let url; try { url = new URL(source.url); } catch { continue; }
      if (!['https:', 'http:'].includes(url.protocol)) continue;
      const item = document.createElement('li');
      const link = document.createElement('a'); link.href = url.href; link.textContent = source.title || url.hostname; link.target = '_blank'; link.rel = 'noopener noreferrer';
      const domain = document.createElement('span'); domain.className = 'source-domain'; domain.textContent = url.hostname;
      const excerpt = document.createElement('p'); excerpt.textContent = source.snippet || '';
      item.append(link, domain, excerpt); $('result-sources').append(item);
    }
    $('sources-section').hidden = !$('result-sources').children.length;
    const actualPage=(answer.sources||[]).some(source=>source.kind==='page');
    $('sources-title').textContent=actualPage?'Páginas obtenidas':'Fuentes consultadas en el buscador';
    document.querySelector('.source-note').textContent=actualPage?'Contenido recibido directamente por HTTP. Los datos que requieren JavaScript pueden no estar presentes.':'Extractos reales del buscador; no se ha leído la página completa.';
    $('workspace').hidden = false; document.querySelector('.stage').classList.add('has-results');
  }
  $('close-result').addEventListener('click', () => { $('workspace').hidden = true; document.querySelector('.stage').classList.remove('has-results'); $('message').focus(); });
  function ui() {
    state.mode = mode;
    $('mic').textContent = mode === 'mic' ? 'Apagar micrófono' : 'Animar con mi voz';
    $('mic').setAttribute('aria-pressed', String(mode === 'mic'));
    $('mic').disabled = busy || mode === 'recording';
    $('conversation').textContent = conversing ? 'Terminar conversación' : 'Conversar con mi voz';
    $('conversation').setAttribute('aria-pressed', String(conversing));
    $('conversation').disabled = !agentReady;
    $('say').disabled = !kokoro || busy || mode === 'recording';
    $('send').disabled = !agentReady || busy || mode === 'recording';
    $('stop').hidden = mode === 'idle' && !busy;
  }
  async function ensureContext() {
    context ??= new AudioContext();
    await context.resume();
  }
  function createAnalyser() {
    const node = context.createAnalyser();
    node.fftSize = 2048; node.smoothingTimeConstant = .4;
    samples = new Float32Array(node.fftSize); bins = new Float32Array(node.frequencyBinCount);
    return node;
  }
  function disconnectInput() {
    clearTimeout(timeout); clearInterval(silenceCheck);
    if (recorder?.state === 'recording') { recorder.onstop = null; recorder.stop(); }
    recorder = null;
    stream?.getTracks().forEach((track) => track.stop()); stream = null;
    input?.disconnect(); input = null;
    analyser?.disconnect(); analyser = null;
    state.level = 0; $('level').value = 0;
  }
  function stop() { conversing = false; halt(); }
  function halt() {
    generation++;
    acknowledgementResolve?.(); acknowledgementResolve=null;
    speechResolve?.(); speechResolve=null;
    void stopLocalSpeech();
    controller?.abort(); controller = null;
    if (playback) { playback.onended = null; playback.stop(); playback.disconnect(); playback = null; }
    disconnectInput();
    mode = 'idle'; busy = false;
    status(conversing ? status.last : 'Audio detenido.'); ui();
  }
  async function openMic() {
    await ensureContext();
    const token = generation;
    const acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (token !== generation) { acquired.getTracks().forEach((track) => track.stop()); return false; }
    stream = acquired;
    analyser = createAnalyser();
    input = context.createMediaStreamSource(stream); input.connect(analyser);
    // No connection to destination: the microphone never echoes locally.
    return true;
  }
  function errorMessage(error) {
    if (error.name === 'NotAllowedError') return 'Permiso de micrófono denegado. Puedes habilitarlo en el navegador o escribir una pregunta.';
    if (error.name === 'NotFoundError') return 'No se encontró un micrófono. Puedes escribir una pregunta.';
    if (error.name === 'NotReadableError') return 'El micrófono está ocupado o no se puede abrir.';
    return error.message || 'No se pudo completar la prueba de voz.';
  }
  const words = (text) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((word) => word.length > 2);
  // The microphone can pick up her own reply from the speakers: most of the words heard were just said.
  function isEcho(transcript) {
    const heard = words(transcript || '');
    if (heard.length < 3 || !lastSpoken) return false;
    const spoken = new Set(words(lastSpoken));
    return heard.filter((word) => spoken.has(word)).length / heard.length >= .6;
  }
  async function post(path, payload, binary = false) {
    if(path==='/api/tts')payload={...payload,engine:ttsEngine};
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller?.signal });
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'El servicio de voz no está disponible.'); }
    if (binary) return response.arrayBuffer();
    if (!response.headers.get('Content-Type')?.includes('ndjson')) return response.json();
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', answer;
    function consume(line) {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (event.type === 'activity') status(event.text);
      if (event.type === 'sources') showResult({title:'Fuentes encontradas',body:'La búsqueda terminó. A.R.I.A está preparando el resumen.',sources:event.sources});
      if (event.type === 'error') throw new Error(event.error);
      if (event.type === 'result') answer = event;
    }
    try {
      while (true) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const lines = buffer.split('\n'); buffer = lines.pop(); for (const line of lines) consume(line); }
      buffer += decoder.decode(); consume(buffer);
    } finally { reader.releaseLock(); }
    if (!answer) throw new Error('La tarea terminó sin un resultado. Vuelve a intentarlo.');
    return answer;
  }
  async function speak(text, token) {
    lastSpoken = text;
    for (const chunk of speechChunks(text)) {
      if(token!==generation)return;
      mode='thinking';busy=true;status(`Generando voz local con ${engineName()}…`);ui();
      const data = await post('/api/tts', { text:chunk }, true);
      const buffer = await context.decodeAudioData(data);
      if (token !== generation) return;
      analyser = createAnalyser();
      playback = context.createBufferSource(); playback.buffer = buffer;
      playback.connect(analyser); analyser.connect(context.destination);
      mode = 'playing'; busy = false; status(`Hablando con ${engineName()}`); ui();
      await new Promise(resolve=>{
        speechResolve=resolve;
        playback.onended=()=>{
          speechResolve=null;playback?.disconnect();playback=null;analyser?.disconnect();analyser=null;
          state.level=0;resolve();
        };
        playback.start();
      });
    }
    if(token!==generation)return;
    mode='idle';busy=false;ui();
    if (conversing) setTimeout(() => { if (conversing && mode === 'idle' && !busy) listen(); }, 900 + (context?.outputLatency || 0) * 1000);
    else status('Lista para otra pregunta.');
  }
  async function acknowledge(token) {
    const text='Claro, dame un momento.';
    let data=acknowledgementCache.get(text);
    if(!data){data=await post('/api/tts',{text},true);acknowledgementCache.set(text,data);}
    const buffer=await context.decodeAudioData(data.slice(0));
    if(token!==generation)return;
    analyser=createAnalyser(); playback=context.createBufferSource();playback.buffer=buffer;
    playback.connect(analyser);analyser.connect(context.destination);mode='playing';busy=true;ui();
    await new Promise(resolve=>{
      acknowledgementResolve=resolve;
      playback.onended=()=>{acknowledgementResolve=null;playback?.disconnect();playback=null;analyser?.disconnect();analyser=null;state.level=0;if(token===generation){mode='thinking';busy=true;ui();}resolve();};
      playback.start();
    });
  }
  async function run(payload, directSpeech = false) {
    halt(); const token = generation;
    busy = true; controller = new AbortController(); ui();
    try {
      await ensureContext();
      if (directSpeech) await speak(payload.text, token);
      else if(readsDisplayedText(payload.text)) {
        if(!lastAnswer)throw new Error('Todavía no hay un resultado para leer.');
        $('dialogue').hidden=false;$('transcript').textContent=payload.text;
        $('reply').textContent=displayedText(lastAnswer);
        showResult(lastAnswer);
        await speak(displayedText(lastAnswer),token);
      }
      else {
        status('ARIA está preparando la tarea…');
        const shouldAcknowledge=kokoro&&(payload.audio || /busca|búsqueda|investiga|averigua|consulta/i.test(payload.text||''));
        const acknowledgement=shouldAcknowledge?acknowledge(token).catch(()=>{}):Promise.resolve();
        const answer = await post('/api/chat', { ...payload, history });
        await acknowledgement;
        if (token !== generation) return;
        if (conversing && isEcho(answer.transcript)) {
          busy = false; mode = 'idle'; status('Me escuché a mí misma; sigo atenta a ti. Con audífonos funciona mejor.'); ui();
          setTimeout(() => { if (conversing && mode === 'idle' && !busy) listen(); }, 700);
          return;
        }
        const spoken=displayedText(answer);
        lastAnswer=answer;
        $('dialogue').hidden = false; $('transcript').textContent = answer.transcript; $('reply').textContent = spoken;
        showResult(answer);
        history.push({ role: 'user', text: answer.transcript }, { role: 'model', text: JSON.stringify({ reply: answer.reply, body: answer.body, sources: answer.sources }) });
        if (history.length > 8) history.splice(0, history.length - 8);
        await speak(spoken, token);
      }
    } catch (error) {
      if (token !== generation || error.name === 'AbortError') return;
      conversing = false; halt(); status(errorMessage(error)); ui();
    }
  }
  $('mic').addEventListener('click', async () => {
    if (mode === 'mic') return stop();
    stop(); const token = generation; busy = true; ui(); status('Solicitando micrófono…');
    try {
      if (!await openMic()) return;
      if (token !== generation) return;
      mode = 'mic'; busy = false;
      status('Tu voz mueve la boca. El audio permanece en este navegador.'); ui();
    } catch (error) { if (token !== generation) return; busy = false; disconnectInput(); status(errorMessage(error)); ui(); }
  });
  // Hands-free turn: record until the person stops talking, send, answer aloud, listen again.
  async function listen() {
    halt(); const token = generation; busy = true; ui(); status('Preparando transcripción local con Moonshine…');
    try {
      let handedOff=false;
      await loadLocalSpeech((fraction,bytes)=>{if(token===generation)status(`Cargando Moonshine local: ${Math.round(fraction*100)} %`);});
      if (token !== generation) return;
      await startLocalSpeech({
        onText:text=>{if(token===generation){$('heard-text').textContent=text;status('Te escucho · transcripción local');}},
        onLine:async text=>{
          if(token!==generation||handedOff||!text.trim())return;
          handedOff=true;
          await stopLocalSpeech();
          if(token!==generation)return;
          $('heard-text').textContent=text;
          if(isEcho(text)){handedOff=false;status('Descarté el eco de mi voz.');setTimeout(()=>{if(conversing)listen();},400);return;}
          run({text,localTranscript:true});
        },
        onError:error=>{if(token===generation){stop();status(errorMessage(error));}}
      });
      if(token!==generation){await stopLocalSpeech();return;}
      mode='recording';busy=false;status('Te escucho · Moonshine transcribe el audio en este equipo.');ui();
    } catch (error) { if (token !== generation) return; conversing = false; disconnectInput(); mode = 'idle'; busy = false; status(errorMessage(error)); ui(); }
  }
  $('conversation').addEventListener('click', () => {
    if (conversing) return stop();
    conversing = true;
    if (kokoro && !greeted) { greeted = true; $('message').value = GREETING; run({ text: GREETING }, true); }
    else listen();
  });
  $('stop').addEventListener('click', stop);
  $('say').addEventListener('click', () => { const text = $('message').value.trim(); if (!text) return status('Escribe algo para probar la voz.'); run({ text }, true); });
  $('text-form').addEventListener('submit', (event) => { event.preventDefault(); const text = $('message').value.trim(); if (!text) return status('Escribe una pregunta.'); run({ text }); });
  window.addEventListener('pagehide', stop);
  fetch('/api/health').then((response) => { if (!response.ok) throw new Error(); return response.json(); }).then((data) => {
    kokoro = data.kokoro||data.piper; agentReady = data.ready ?? data.gemini;
    if (data.providerLabel) $('conversation').textContent = 'Conversar con ' + data.providerLabel;
    ttsEngine=data.ttsEngine||(data.piper?'piper':'kokoro');$('voice-engine').value=ttsEngine;
    // The local service reports which Piper voices it loaded; an option for a missing model stays disabled.
    const available=new Set([...(data.voices||[]),ttsEngine,'kokoro']);
    for(const option of $('voice-engine').options)option.disabled=!available.has(option.value)&&!(option.value==='piper'&&data.piper);
    status(agentReady && data.core ? 'A.R.I.A lista · búsqueda web disponible.' : data.configurationError || 'Falta configurar el servicio de A.R.I.A.'); ui();
  }).catch(() => { status('Servicio local desconectado. Puedes probar el micrófono.'); ui(); });
  $('voice-engine').addEventListener('change',event=>{stop();ttsEngine=event.target.value;voiceBase.frames=0;acknowledgementCache.clear();status(`Voz seleccionada: ${engineName()}`);});
  window.ariaLocalSpeech={load:loadLocalSpeech,transcribe:transcribeLocalBuffer};
  // Lip shape from the voice spectrum, not from loudness alone: the first formant (energy
  // centre between 250 and 1000 Hz) tracks jaw opening, the second (1-3.2 kHz) separates
  // spread vowels (e, i) from rounded ones (o, u), and hiss above 3.5 kHz marks s / f / sh.
  const voiceBase = { f1: 0, f2: 0, frames: 0 };
  function viseme(level) {
    analyser.getFloatFrequencyData(bins);
    const hz = context.sampleRate / analyser.fftSize;
    const band = (low, high) => {
      let sum = 0, weighted = 0;
      for (let i = Math.floor(low / hz); i <= Math.ceil(high / hz); i++) { const power = 10 ** (bins[i] / 10); sum += power; weighted += power * i * hz; }
      return { sum, centre: sum ? weighted / sum : 0 };
    };
    const f1 = band(250, 1000), f2 = band(1000, 3200), hiss = band(3500, 9000);
    const fricative = hiss.sum / (f1.sum + f2.sum + hiss.sum + 1e-12);
    const voiced = level * (1 - fricative);
    // Every voice and every TTS engine has its own typical formants (Piper's second formant sits ~300 Hz
    // below Kokoro's), so the shape is judged against a running average of this voice. Fixed thresholds
    // made a low voice read as permanently rounded lips and the mouth stayed pinched while speaking.
    if (level > .15 && fricative < .35) {
      const rate = Math.max(.02, 1 / (voiceBase.frames + 1));
      voiceBase.f1 = voiceBase.frames ? voiceBase.f1 + (f1.centre - voiceBase.f1) * rate : f1.centre;
      voiceBase.f2 = voiceBase.frames ? voiceBase.f2 + (f2.centre - voiceBase.f2) * rate : f2.centre;
      voiceBase.frames = Math.min(voiceBase.frames + 1, 200);
    }
    const f1Base = voiceBase.frames ? voiceBase.f1 : 480, f2Base = voiceBase.frames ? voiceBase.f2 : 1650;
    const clamp01 = (value) => Math.min(1, Math.max(0, value));
    const jaw = clamp01(.35 + (f1.centre - f1Base) / 280);
    const spread = clamp01((f2.centre - f2Base - 100) / 450);
    const pursed = clamp01((f2Base - f2.centre - 140) / 320);
    const round = Math.min(1, voiced * pursed * (1 - .5 * jaw) * 1.15);
    const wide = Math.min(1, voiced * spread * .85 + .15 * level * fricative);
    // A is tall, O small and round, E/I wide and low: rounding and spreading both close the jaw.
    const open = Math.min(1, level * (.3 + .7 * jaw) * (1 - .5 * fricative) * 1.6) * (1 - .45 * round) * (1 - .3 * wide);
    const teeth = Math.min(1, Math.max(0, .25 * open + wide + .9 * fricative - .5 * round));
    return { open, wide, round, teeth };
  }
  return {
    state,
    tick() {
      let level = 0, open = 0, wide = 0, round = 0, teeth = 0;
      if (analyser && samples && (mode === 'playing' || mode === 'mic')) {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0; for (const value of samples) sum += value * value;
        level = Math.min(1, Math.max(0, (Math.sqrt(sum / samples.length) - .009) * 12));
        if (level > .03) ({ open, wide, round, teeth } = viseme(level));
      }
      const follow = (key, target) => { state[key] += (target - state[key]) * (target > state[key] ? .28 : .18); };
      follow('level', level); follow('open', open); follow('wide', wide); follow('round', round); follow('teeth', teeth);
      $('level').value = state.level;
      return state;
    },
    stop
  };
}
