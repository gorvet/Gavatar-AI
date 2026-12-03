import { request } from './transport.js';
import { relevantSources } from './web-evidence.js';

const decode = (text) => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').replace(/&#x([a-f\d]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").trim();
const field = (xml, name) => decode(xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] || '');
export function parseSearch(xml) {
  const seen = new Set();
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((match) => ({ title: field(match[1], 'title'), url: field(match[1], 'link'), snippet: field(match[1], 'description') })).filter((item) => {
    try { const url = new URL(item.url); if (!['http:', 'https:'].includes(url.protocol) || seen.has(url.href)) return false; seen.add(url.href); return Boolean(item.title); } catch { return false; }
  }).slice(0, 5).map(item => ({ ...item, snippet: item.snippet.slice(0, 600) }));
}
export async function searchWeb(query, signal) {
  if (typeof query !== 'string' || !query.trim() || query.length > 300) throw new Error('La búsqueda necesita entre 1 y 300 caracteres.');
  const response = await request(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { signal });
  const links = [...response.body.matchAll(/<a\b([^>]*class="[^\"]*\bresult__a\b[^\"]*"[^>]*)>([\s\S]*?)<\/a>/gi)];
  const sources = [];
  for (let i=0; i<links.length && sources.length<5; i++) {
    const attrs = links[i][1], href = decode(attrs.match(/href="([^\"]+)"/i)?.[1] || '');
    try {
      const target = new URL(href, 'https://duckduckgo.com');
      const url = new URL(target.searchParams.get('uddg') || target.href);
      if (!['http:', 'https:'].includes(url.protocol) || /(^|\.)duckduckgo\.com$/.test(url.hostname)) continue;
      const region = response.body.slice(links[i].index, links[i+1]?.index || response.body.length);
      const snippet = decode(region.match(/<(?:a|div)\b[^>]*class="[^\"]*result__snippet[^\"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i)?.[1] || '');
      if (!sources.some(s=>s.url===url.href)) sources.push({ title: decode(links[i][2]), url: url.href, snippet: snippet.slice(0,600) });
    } catch {}
  }
  let relevant=relevantSources(query,sources);
  if (!relevant.length) {
    const fallback = await request(`https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`, { signal });
    if (fallback.status === 200) relevant=relevantSources(query,parseSearch(fallback.body));
  }
  if (!relevant.length) throw new Error('El buscador no devolvió fuentes relevantes para esta pregunta. No puedo verificar una respuesta. Puedes indicar una URL concreta.');
  return { query, sources:relevant.map((s,i)=>({...s,id:`S${i+1}`,kind:'search'})), retrievedAt: new Date().toISOString(), scope: 'Resultados y extractos del buscador; no se han leído las páginas completas.' };
}
