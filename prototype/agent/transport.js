import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Windows uses its system trust/proxy configuration. Credentials travel through
// stdin, never through command arguments, files, or browser responses.
export function request(url, { method = 'GET', headers = {}, body, signal, followRedirects = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.env.ARIA_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./transport.ps1', import.meta.url))], { windowsHide: true, encoding: 'utf8', maxBuffer: 12 * 1024 * 1024, timeout: 30000, signal }, (error, stdout) => {
      if (error) return reject(new Error(signal?.aborted ? 'Tarea cancelada.' : 'No se pudo contactar con el servicio externo.'));
      try { resolve(JSON.parse(stdout.replace(/^\uFEFF/, ''))); } catch { reject(new Error('El servicio devolvió una respuesta no válida.')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ url, method, headers, followRedirects, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }));
  });
}

export async function generate(apiKey, model, contents, config = {}, signal) {
  const { systemInstruction, tools, toolConfig, abortSignal, httpOptions, ...generationConfig } = config;
  const payload = { contents, generationConfig };
  if (systemInstruction) payload.systemInstruction = typeof systemInstruction === 'string' ? { parts: [{ text: systemInstruction }] } : systemInstruction;
  if (tools) payload.tools = JSON.parse(JSON.stringify(tools, (key, value) => key === '$schema' ? undefined : value));
  if (toolConfig) payload.toolConfig = toolConfig;
  if (process.env.ARIA_DEBUG_TRANSPORT === '1') console.error('Gemini request:', model, JSON.stringify(payload).length, (tools || []).flatMap(t => (t.functionDeclarations || []).map(f => f.name)));
  const options = {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: payload, signal: signal ?? abortSignal,
  };
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let response = await request(endpoint,options);
  if (response.status===0 && !options.signal?.aborted) response=await request(endpoint,options);
  if (response.status !== 200) {
    const messages = { 429: 'Gemini alcanzó su cuota. Espera y vuelve a intentarlo.', 403: 'La clave no tiene acceso a este modelo de Gemini.', 404: 'El modelo de Gemini no está disponible.', 400: 'Gemini rechazó la solicitud.' };
    console.error('Gemini transport:', response.status, response.kind || 'HTTP');
    throw new Error(messages[response.status] || 'No se pudo contactar con Gemini.');
  }
  return JSON.parse(response.body);
}
