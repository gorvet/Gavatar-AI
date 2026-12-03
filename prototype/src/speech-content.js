export function displayedText(answer) {
  return String(answer?.body || answer?.reply || '').trim();
}

export function speechChunks(text, limit=450) {
  const chunks=[];
  let rest=String(text);
  while(rest.length>limit) {
    const window=rest.slice(0,limit);
    const sentences=[...window.matchAll(/[.!?;\n]\s+/g)];
    let end=sentences.length?sentences.at(-1).index+sentences.at(-1)[0].length:0;
    if(end<limit*.3)end=window.lastIndexOf(' ')+1;
    if(end<=0)end=limit;
    chunks.push(rest.slice(0,end));rest=rest.slice(end);
  }
  if(rest)chunks.push(rest);
  return chunks;
}

export function readsDisplayedText(text='') {
  const command=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[¿?¡!.,;:]/g,' ').replace(/\s+/g,' ').trim().replace(/^(?:aria|a r i a)\s+/,'');
  return /^(?:(?:(?:me lo |me la )?(?:puedes |podrias )?)(?:leer|lee|lees|leeme|leelo|leela|leelos|leelas|leermelo|leermela)|vuelve a leer|quiero que (?:lo |la )?leas)(?:\s+(?:(?:por favor|eso|esto|lo|el|la|texto|chiste|respuesta|resultado|que|me|mostraste|escribiste|pusiste|puesto|escrito|has|esta|hay|pantalla|en|voz|alta|completo|completa|otra|vez|de|nuevo|todo|ultimo|acabas|mostrar)\s*)+)?$/.test(command);
}
