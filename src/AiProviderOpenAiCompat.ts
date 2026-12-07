// OpenAI-compatible chat/completions adapters (OpenAI, xAI, OpenRouter, custom URL). Pure request building and response parsing; no UrlFetchApp, properties or sheets.
function aiOpenAiCompatProvider_(spec: OpenAiCompatSpec): OpenAiCompatProvider {
  return {
    id: spec.id,
    label: spec.label,
    baseUrl: spec.baseUrl || '',
    excludedNameParts: spec.excludedNameParts || [],

    headers: function (key) { return { Authorization: 'Bearer ' + key }; },

    // None of these list APIs page, so next is always empty.
    listRequest: function (key, options, cursor) {
      return { url: (options.baseUrl || this.baseUrl) + spec.listPath, options: { method: 'get', headers: this.headers(key), muteHttpExceptions: true } };
    },

    parseList: function (body: AiResponseBody) {
      const excluded = this.excludedNameParts;
      const models = ((body[spec.listField] || []) as (OpenAiCompatModel | null)[]).filter((model) => model && typeof model.id === 'string' && (!spec.imageInput || (spec.imageInput(model) || []).indexOf('image') >= 0)).map((model) => (
        { id: model!.id as string, label: model!.name || model!.id as string, createdAt: typeof model!.created === 'number' ? model!.created : '', efforts: [], thinking: '' }
      )).filter((model) => !excluded.some((part) => model.id.toLowerCase().indexOf(part) >= 0));
      return { models: models, next: '' };
    },

    buildRequest: function (key, config, input) {
      const content: object[] = [];
      (input.images || (input.image ? [input.image] : [])).forEach((image) => content.push({ type: 'image_url', image_url: { url: 'data:' + image.mimeType + ';base64,' + image.base64 } }));
      content.push({ type: 'text', text: input.text });
      const body: Record<string, unknown> = { model: config.model, messages: [{ role: 'system', content: input.system }, { role: 'user', content: content }] };
      body[spec.maxTokensField] = input.maxTokens;
      if (spec.jsonMode) body.response_format = { type: 'json_object' };
      return { url: (config.baseUrl || this.baseUrl) + '/chat/completions', options: { method: 'post', contentType: 'application/json', headers: this.headers(key), payload: JSON.stringify(body), muteHttpExceptions: true } };
    },

    parseResponse: function (body: OpenAiCompatResponse) {
      const choice = (body.choices || [])[0] || {};
      const content = (choice.message || {}).content;
      const text = (Array.isArray(content) ? (content as ({ text?: unknown } | null)[]).filter((part) => part && typeof part.text === 'string').map((part) => part!.text as string).join('') : String(content || '')).trim();
      return { text: text, truncated: choice.finish_reason === 'length', stopReason: choice.finish_reason || '', model: body.model || '', usage: body.usage || {}, errorType: body.error && (body.error.type || body.error.code) || '' };
    }
  };
}

// OpenAI's list has no modality field, so non-chat and non-vision families are excluded by name.
const AI_PROVIDER_OPENAI_ = aiOpenAiCompatProvider_({ id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', listPath: '/models', listField: 'data', maxTokensField: 'max_completion_tokens', jsonMode: true,
  excludedNameParts: ['embedding', 'whisper', 'tts', 'dall-e', 'gpt-image', 'moderation', 'davinci', 'babbage', 'audio', 'realtime', 'transcribe', 'search', 'sora', 'codex'] });
const AI_PROVIDER_XAI_ = aiOpenAiCompatProvider_({ id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1', listPath: '/language-models', listField: 'models', maxTokensField: 'max_tokens', jsonMode: true,
  imageInput: (model) => model.input_modalities });
const AI_PROVIDER_OPENROUTER_ = aiOpenAiCompatProvider_({ id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', listPath: '/models', listField: 'data', maxTokensField: 'max_tokens', jsonMode: true,
  imageInput: (model) => (model.architecture || {}).input_modalities });
// A custom server may not support response_format, so the prompt alone asks for JSON.
const AI_PROVIDER_CUSTOM_ = aiOpenAiCompatProvider_({ id: 'custom', label: 'URL ที่กำหนดเอง', listPath: '/models', listField: 'data', maxTokensField: 'max_tokens', jsonMode: false });

// Pure: returns the normalized https base URL, or '' when the URL is not allowed (non-https, credentials, local or private hosts).
function aiCustomBaseUrl_(value: unknown): string {
  const match = /^https:\/\/([^/?#@\s]+)(\/[^?#\s]*)?$/i.exec(String(value || '').trim());
  if (!match) return '';
  const host = match[1].toLowerCase().replace(/:\d+$/, '');
  if (!host || host === 'localhost' || /\.localhost$/.test(host) || host.charAt(0) === '[' || host.indexOf(':') >= 0) return '';
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ip) {
    const a = Number(ip[1]);
    const b = Number(ip[2]);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return '';
  } else if (/^\d+$/.test(host.replace(/\./g, ''))) return '';
  return 'https://' + match[1].toLowerCase() + String(match[2] || '').replace(/\/+$/, '');
}
