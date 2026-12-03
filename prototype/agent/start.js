import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
const root = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.ARIA_PYTHON || path.join(os.homedir(),'Documents/ChatGPT/video ia/book-reel/.tts-venv/Scripts/python.exe');
const children = [];
async function running(port, endpoint='/api/health') { try { return (await fetch(`http://127.0.0.1:${port}${endpoint}`,{signal:AbortSignal.timeout(1500)})).ok; } catch { return false; } }
function launch(command,args) { const child=spawn(command,args,{cwd:root,stdio:'inherit',windowsHide:true});children.push(child);child.on('error',()=>console.error('No se pudo iniciar uno de los servicios. Revisa su instalación.')); }
if(!await running(8765)) {
  if(!existsSync(python)) console.error('No se encontró Python con Kokoro. Define ARIA_PYTHON con su ruta.');
  else launch(python,['server.py']);
}
if(!await running(8766)) launch(process.execPath,['agent/server.js']);
if(!await running(5173,'/')) launch(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5173','--strictPort']);
console.log('A.R.I.A: http://127.0.0.1:5173 · Ctrl+C detiene los servicios iniciados aquí.');
process.on('SIGINT',()=>{for(const child of children)child.kill();process.exit();});
