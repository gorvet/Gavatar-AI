let loading, current, epoch=0;
async function request(route,data={}) {
  const response=await fetch(`/api/asr/${route}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(25000)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'No se pudo procesar el audio local.');
  return result;
}
function encode(audio) {
  const bytes=new Uint8Array(audio.buffer,audio.byteOffset,audio.byteLength);
  let value='';for(let i=0;i<bytes.length;i+=16384)value+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(value);
}
export async function loadLocalSpeech(onProgress=()=>{}) {
  if(!loading)loading=request('load').catch(error=>{loading=null;throw error;});
  await loading;onProgress(1);return true;
}
export async function stopLocalSpeech() {
  epoch++;
  const state=current;current=null;
  if(!state)return;
  state.active=false;state.node?.disconnect();state.source?.disconnect();
  state.stream?.getTracks().forEach(track=>track.stop());
  void state.context?.close();
  await state.queue.catch(()=>{});
  if(state.session)await request('stop',{session:state.session}).catch(()=>{});
}
export async function startLocalSpeech(handlers) {
  await stopLocalSpeech();const token=epoch;
  await loadLocalSpeech(handlers.onProgress);
  if(token!==epoch)return;
  const state={active:true,queue:Promise.resolve(),pending:0,speech:0,quiet:0,finalizing:false};current=state;
  try {
    state.stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(token!==epoch){state.stream.getTracks().forEach(track=>track.stop());return;}
    state.session=(await request('start')).session;
    if(token!==epoch){await request('stop',{session:state.session});return;}
    state.context=new AudioContext();await state.context.audioWorklet.addModule('/pcm-worklet.js');
    state.source=state.context.createMediaStreamSource(state.stream);
    state.node=new AudioWorkletNode(state.context,'aria-pcm');
    state.node.port.onmessage=({data:audio})=>{
      if(!state.active||state.finalizing)return;
      let power=0;for(const value of audio)power+=value*value;
      const duration=audio.length/state.context.sampleRate;
      if(Math.sqrt(power/audio.length)>.012){state.speech+=duration;state.quiet=0;}else if(state.speech)state.quiet+=duration;
      const final=state.speech>=.4&&state.quiet>=1.2;
      if(final)state.finalizing=true;
      if(++state.pending>30){state.active=false;handlers.onError?.(new Error('La transcripción local no alcanza el ritmo del audio. Vuelve a activar la escucha.'));return;}
      state.queue=state.queue.then(async()=>{
        if(!state.active)return;
        const result=await request('chunk',{session:state.session,audio:encode(audio),sampleRate:state.context.sampleRate,final});
        if(!state.active||token!==epoch)return;
        if(result.text)handlers.onText?.(result.text);
        if(result.complete&&result.text){state.finalizing=true;handlers.onLine?.(result.text);}
        else if(final){
          if(result.restart)state.session=(await request('start')).session;
          state.finalizing=false;state.speech=state.quiet=0;
        }
      }).catch(error=>{if(state.active){state.active=false;handlers.onError?.(error);}}).finally(()=>{state.pending--;});
    };
    state.source.connect(state.node);state.node.connect(state.context.destination);await state.context.resume();
  }catch(error){if(current===state)await stopLocalSpeech();throw error;}
}
export async function transcribeLocalBuffer(audio,sampleRate=16000) {
  await loadLocalSpeech();return (await request('transcribe',{audio:encode(audio),sampleRate})).text;
}
