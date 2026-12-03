import test from 'node:test';
import assert from 'node:assert/strict';
import {groundedAnswer,relevantSources,pageText,validatePublicUrl} from './web-evidence.js';
test('an unrelated search result cannot back a Remotion answer',()=>{
  assert.deepEqual(relevantSources('qué es Remotion',[{title:'YouTube',url:'https://youtube.com',snippet:'Share videos online.'}]),[]);
});
test('invented rates and citations never become an answer',()=>{
  const sources=[{id:'S1',title:'Fuente',url:'https://example.com',text:'No se publican cotizaciones en esta página.',snippet:'No se publican cotizaciones.'}];
  const result=groundedAnswer(JSON.stringify({quotes:[{sourceId:'S1',quote:'El dólar cotiza a 450 pesos.'}]}),sources);
  assert.equal(result.taskStatus,'partial');assert.ok(!result.body.includes('450'));
});
test('only an exact quote from the fetched source is accepted',()=>{
  const source={id:'S1',title:'Fuente',text:'Esta página contiene ejemplos de documentación.',snippet:'Ejemplos de documentación.'};
  const result=groundedAnswer(JSON.stringify({quotes:[{sourceId:'S1',quote:'Esta página contiene ejemplos de documentación.'}]}),[source]);
  assert.equal(result.taskStatus,'completed');assert.ok(result.body.includes(source.text));
});
test('script content does not appear as page evidence',()=>{
  assert.equal(pageText('<html><script>Invented rate: 900</script><p>Datos publicados</p></html>'),'Datos publicados');
});
test('private and credential-bearing URLs are rejected',async()=>{
  for(const url of ['http://127.0.0.1/','http://192.168.1.1/','http://[::1]/','https://user:password@example.com/'])await assert.rejects(validatePublicUrl(url));
});
