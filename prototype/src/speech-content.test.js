import test from 'node:test';
import assert from 'node:assert/strict';
import { displayedText, speechChunks, readsDisplayedText } from './speech-content.js';
test('speaks the visible content instead of the model summary',()=>{
  assert.equal(displayedText({body:'El chiste completo, incluido el remate.',reply:'Te cuento un chiste.'}),'El chiste completo, incluido el remate.');
});
test('long texts are preserved without truncation across TTS requests',()=>{
  const text='¿Qué le dice una pared a otra? Nos vemos en la esquina. '.repeat(30);
  const chunks=speechChunks(text);
  assert.equal(chunks.join(''),text);
  assert.ok(chunks.every(chunk=>chunk.length<=450));
});
test('read commands reuse the displayed answer, not a new model response',()=>{
  for(const command of ['Aria, léelo','Lee el chiste','Léeme el texto en pantalla','¿Puedes leer lo que me acabas de mostrar?','¿Me lo puedes leer?','Quiero que lo leas','Lee lo que has puesto en pantalla'])assert.ok(readsDisplayedText(command),command);
  for(const command of ['Lee esta web https://example.com','Cuéntame un chiste','Lee un archivo nuevo'])assert.equal(readsDisplayedText(command),false,command);
});
