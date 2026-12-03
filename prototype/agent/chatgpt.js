import { createAriaChatGPTAuth } from './providers.js';

const command = process.argv[2];
try {
  if (!['login', 'status', 'models', 'logout'].includes(command)) {
    throw new Error('Usa npm run chatgpt -- login, status, models o logout.');
  }
  const auth = await createAriaChatGPTAuth();
  if (command === 'login') {
    const { inferenceAuthorized } = await auth.signIn({ newAccount: process.argv.includes('--new-account') });
    console.log(inferenceAuthorized ? 'ChatGPT conectado. Consulta el catálogo con npm run chatgpt -- models.' : 'La cuenta se conectó sin permiso para usar el plan.');
  }
  if (command === 'status') {
    const { connected, inferenceAuthorized } = await auth.status();
    console.log(JSON.stringify({ connected, inferenceAuthorized }));
  }
  if (command === 'models') {
    console.table(await auth.listModels({ signal: AbortSignal.timeout(30000) }));
  }
  if (command === 'logout') {
    const result = await auth.disconnect({ signal: AbortSignal.timeout(30000) });
    console.log(result.message || 'Sesión de ChatGPT desconectada de Gavatar AI.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
