import { request } from './transport.js';

function toText(content) {
  if (typeof content === 'string') return content;
  return (Array.isArray(content) ? content : [content]).map(part => {
    if (!['text', 'input_text', 'output_text'].includes(part?.type) || typeof part.text !== 'string') {
      throw new Error('El adaptador de Claude admite únicamente contenido de texto.');
    }
    return part.text;
  }).join('\n');
}

function toMessages(input) {
  if (typeof input === 'string') return [{ role: 'user', content: input }];
  const messages = [];
  function append(role, block) {
    if (messages.at(-1)?.role !== role) messages.push({ role, content: [] });
    messages.at(-1).content.push(block);
  }
  for (const item of input) {
    if (item.type === 'function_call') {
      append('assistant', { type: 'tool_use', id: item.callId, name: item.name, input: JSON.parse(item.arguments) });
    } else if (item.type === 'function_call_result') {
      append('user', { type: 'tool_result', tool_use_id: item.callId, content: toText(item.output) });
    } else if ((!item.type || item.type === 'message') && ['user', 'assistant'].includes(item.role)) {
      const text = toText(item.content);
      if (text) append(item.role, { type: 'text', text });
    } else {
      throw new Error('El adaptador de Claude recibió un elemento de conversación incompatible.');
    }
  }
  return messages;
}

function modelResponse(body) {
  if (!['end_turn', 'tool_use', 'stop_sequence'].includes(body.stop_reason) || !Array.isArray(body.content)) {
    throw new Error('Claude no completó la respuesta.');
  }
  const output = body.content.flatMap(block => {
    if (block.type === 'text' && block.text) {
      return [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: block.text }] }];
    }
    if (block.type === 'tool_use' && block.id && block.name && block.input) {
      return [{ type: 'function_call', callId: block.id, name: block.name, arguments: JSON.stringify(block.input), status: 'completed' }];
    }
    return [];
  });
  if (!output.length) throw new Error('Claude no devolvió texto ni herramientas.');
  const { input_tokens, output_tokens, cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } = body.usage ?? {};
  const inputTokens = Number.isFinite(input_tokens) ? input_tokens + cache_read_input_tokens + cache_creation_input_tokens : null;
  const outputTokens = Number.isFinite(output_tokens) ? output_tokens : null;
  const totalTokens = inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens;
  return {
    output, usage: { requests: 1, inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0, totalTokens: totalTokens ?? 0 },
    providerData: { gorvetUsage: { source: 'claude', inputTokens, outputTokens, totalTokens } },
  };
}

export function createClaudeProvider({ apiKey, workspaceId, send = request }) {
  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2026-10-21',
    'x-api-key': apiKey,
    ...(workspaceId ? { 'anthropic-workspace-id': workspaceId } : {}),
  };
  return {
    getModel(name) {
      return {
        name,
        async getResponse(modelRequest) {
          const { input, systemInstructions, modelSettings, signal, tools = [] } = modelRequest;
          const payload = { model: name, max_tokens: modelSettings?.maxTokens ?? 1400, messages: toMessages(input) };
          if (systemInstructions) payload.system = systemInstructions;
          if (tools.length) {
            payload.tools = tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }));
          }
          signal?.throwIfAborted();
          const response = await send('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: payload, signal, followRedirects: false });
          signal?.throwIfAborted();
          if (response.status !== 200) {
            const errors = {
              401: 'La clave de Anthropic no es válida.',
              403: 'La clave de Anthropic no tiene permiso para esta solicitud.',
              404: 'El modelo de Claude no está disponible.',
              429: 'Claude alcanzó su límite de uso. Espera y vuelve a intentarlo.',
            };
            throw new Error(errors[response.status] || 'No se pudo completar la solicitud a Claude.');
          }
          return modelResponse(JSON.parse(response.body));
        },
      };
    },
  };
}
