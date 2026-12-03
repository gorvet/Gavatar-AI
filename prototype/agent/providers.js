import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createChatGPTAuth, createChatGPTProvider, createGeminiProvider } from 'gorvet-agent-core';
import { createClaudeProvider } from './claude.js';
import { generate } from './transport.js';

export const createAriaChatGPTAuth = () => createChatGPTAuth({ appId: 'aria', appName: 'Gavatar AI' });

async function readEnv(file) {
  if (!file) return {};
  try {
    return parseEnv(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

export async function configureProvider() {
  const settings = { ...await readEnv(new URL('../.env', import.meta.url)), ...process.env };
  const provider = (settings.ARIA_PROVIDER || 'gemini').trim().toLowerCase();

  if (provider === 'chatgpt') {
    const model = settings.CHATGPT_MODEL?.trim();
    const effort = settings.CHATGPT_REASONING_EFFORT?.trim();
    const auth = process.platform === 'win32' && process.env.LOCALAPPDATA ? await createAriaChatGPTAuth() : null;
    return {
      provider, model, label: 'ChatGPT', secrets: [],
      modelSettings: effort === 'low' ? { reasoning: { effort } } : {},
      adapter: auth && createChatGPTProvider({ auth }),
      async configurationError() {
        if (!auth) return 'La sesión de ChatGPT requiere Windows con almacenamiento local.';
        if (effort && effort !== 'low') return 'CHATGPT_REASONING_EFFORT debe ser low o quedar vacío.';
        if (!model) return 'Indica CHATGPT_MODEL. Consulta el catálogo con npm run chatgpt -- models.';
        try {
          const status = await auth.status();
          if (!status.connected) return 'Conecta tu cuenta con npm run chatgpt -- login.';
          if (!status.inferenceAuthorized) return 'La cuenta de ChatGPT debe autorizar el uso del plan.';
          return null;
        } catch {
          return 'No se pudo leer la sesión local de ChatGPT. Ejecuta npm run chatgpt -- status.';
        }
      },
    };
  }

  if (provider === 'claude') {
    const apiKey = settings.ANTHROPIC_API_KEY?.trim();
    const model = settings.CLAUDE_MODEL?.trim();
    return {
      provider, model, label: 'Claude', secrets: apiKey ? [apiKey] : [], modelSettings: { maxTokens: 1400 },
      adapter: apiKey && createClaudeProvider({ apiKey, workspaceId: settings.ANTHROPIC_WORKSPACE_ID?.trim() }),
      configurationError: () => !apiKey || !model ? 'Configura ANTHROPIC_API_KEY y CLAUDE_MODEL en .env.' : null,
    };
  }

  if (provider !== 'gemini') {
    return { provider: null, configurationError: () => 'ARIA_PROVIDER debe ser gemini, chatgpt o claude.' };
  }

  const legacy = await readEnv(settings.GEMINI_ENV_FILE ?? 'C:/xampp/htdocs/gastos-diarios/.env');
  const apiKey = (settings.GEMINI_API_KEY || settings.GEMINI_APIKEY || settings.GOOGLE_API_KEY ||
    legacy.GEMINI_API_KEY || legacy.GEMINI_APIKEY || legacy.GOOGLE_API_KEY)?.trim();
  const model = settings.GEMINI_MODEL?.trim() || legacy.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  return {
    provider, model, label: 'Gemini', secrets: apiKey ? [apiKey] : [], modelSettings: { maxTokens: 1400 },
    adapter: apiKey && createGeminiProvider({
      apiKey,
      client: { models: { generateContent: ({ model: selected, contents, config }) => generate(apiKey, selected, contents, config) } },
    }),
    configurationError: () => apiKey ? null : 'Configura GEMINI_API_KEY en .env.',
  };
}
