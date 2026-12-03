import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root=new URL('../',import.meta.url);
await mkdir(new URL('public/vendor/',root),{recursive:true});
await cp(new URL('node_modules/@moonshine-ai/moonshine-wasm/dist/',root),new URL('public/vendor/moonshine/',root),{recursive:true});
console.log('Moonshine WASM preparado para ejecución local.');
