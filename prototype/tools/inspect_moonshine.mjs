import { loadMoonshineModule, TextToSpeech, ModelArch, modelArchToString } from '@moonshine-ai/moonshine-wasm';
const mod=await loadMoonshineModule();
console.log('VERSION',mod.version());
console.log('VOICES',JSON.stringify(await TextToSpeech.voices({language:'es',voice:'piper_',module:mod})));
process.exit();
