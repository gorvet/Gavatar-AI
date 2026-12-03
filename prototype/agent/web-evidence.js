import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from './transport.js';

export function publicAddress(ip) {
  if(ip.includes(':')) return !/^(::|fc|fd|fe8|fe9|fea|feb|ff)/i.test(ip) && !ip.toLowerCase().includes('::ffff:');
  const [a,b]=ip.split('.').map(Number);
  return !(a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a>=224||a===198&&(b===18||b===19));
}
export async function validatePublicUrl(input) {
  const url=new URL(input);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.port&&!['80','443'].includes(url.port)||url.hostname==='localhost'||url.hostname.endsWith('.local')) throw new Error('Solo puedo leer direcciones web públicas HTTP o HTTPS.');
  const host=url.hostname.replace(/^\[|\]$/g,'');
  const addresses=isIP(host)?[{address:host}]:await lookup(host,{all:true});
  if(!addresses.length||addresses.some(item=>!publicAddress(item.address))) throw new Error('La dirección no corresponde a una web pública.');
  url.hash='';return url;
}
export const normalize=(text)=>String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function relevantSources(query,sources) {
  const stop=new Set('aria busca buscame buscar informacion acerca sobre revisa revisar web pagina sitio necesito quiero dime dame fuentes fuente oficial oficiales que como cual cuales donde cuando para del las los una uno unos unas este esta esto ese esa eso por con sin tambien actual hoy ahora favor gracias cuanto cuanto cuesta tasas tasa tipo cambio'.split(' '));
  const words=[...new Set(normalize(query).match(/[a-z0-9]{3,}/g)||[])].filter(w=>!stop.has(w));
  if(!words.length) return sources;
  return sources.map(source=>({source,score:words.filter(word=>normalize(`${source.title} ${source.url} ${source.snippet}`).includes(word)).length})).filter(item=>item.score>=Math.min(2,words.length)).sort((a,b)=>b.score-a.score).map(item=>item.source);
}
function unescape(text) { const map={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',aacute:'á',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',ntilde:'ñ',uuml:'ü'}; return text.replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi,(whole,name)=>map[name]??whole); }
export function pageText(html) {
  return unescape(html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<\/(?:p|div|h[1-6]|li|tr|section|article)>|<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,' ')).replace(/[\t ]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
export async function readPage(input,signal) {
  let url=await validatePublicUrl(input), response;
  for(let hop=0;hop<5;hop++) {
    response=await request(url.href,{signal,followRedirects:false});
    if([301,302,303,307,308].includes(response.status)&&response.location){url=await validatePublicUrl(new URL(response.location,url).href);continue;}break;
  }
  if(response.status!==200)throw new Error(`No pude leer la web: respondió HTTP ${response.status||'sin conexión'}. No tengo datos verificables de esa página.`);
  const title=pageText(response.body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]||url.hostname);
  const text=pageText(response.body);
  if(text.length<100||/just a moment|access denied|verify you are human|checking your browser/i.test(title))throw new Error('La web bloqueó el acceso o no devolvió contenido legible. No voy a inferir su contenido.');
  const source={id:'S1',title,url:url.href,snippet:text.slice(0,600),text:text.slice(0,22000),kind:'page',retrievedAt:new Date().toISOString()};
  return {query:input,sources:[source],retrievedAt:source.retrievedAt,scope:'Contenido obtenido por HTTP de la URL indicada. Los datos que requieren JavaScript pueden no estar presentes.'};
}
export function groundedAnswer(raw,sources) {
  let data; try {data=JSON.parse(String(raw).replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{}
  const quotes=[];
  for(const claim of data?.quotes||[]) {
    const source=sources.find(s=>s.id===claim.sourceId);
    const quote=typeof claim.quote==='string'?claim.quote.trim():'';
    const hay=(source?.text||source?.snippet||'').replace(/\s+/g,' ');
    if(source&&quote.length>=12&&quote.length<=900&&hay.includes(quote.replace(/\s+/g,' '))) quotes.push({source,quote});
  }
  if(!quotes.length)return {title:'Contenido obtenido',reply:'Obtuve las fuentes, pero no pude verificar una respuesta concreta. En pantalla puedes revisar los extractos reales.',body:'No se pudo verificar una respuesta concreta. No se completó con información de memoria.\n\n'+sources.map(s=>`[${s.id}] ${s.title}\n${s.snippet}`).join('\n\n'),taskStatus:'partial'};
  return {title:'Información verificada en las fuentes',reply:('La fuente indica: '+quotes[0].quote).slice(0,450),body:quotes.map(({source,quote})=>`[${source.id}] ${source.title}\n«${quote}»`).join('\n\n'),taskStatus:'completed'};
}
