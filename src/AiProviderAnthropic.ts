// Anthropic Messages API adapter. Pure request building and response parsing; no UrlFetchApp, properties or sheets.
const AI_PROVIDER_ANTHROPIC_: AiProvider = {
  id: 'anthropic',
  label: 'Anthropic',

  headers: function (key) { return { 'x-api-key': key, 'anthropic-version': '2023-06-01' }; },

  listRequest: function (key, options, cursor) {
    const query = 'limit=1000' + (cursor ? '&after_id=' + encodeURIComponent(cursor) : '');
    return { url: 'https://api.anthropic.com/v1/models?' + query, options: { method: 'get', headers: this.headers(key), muteHttpExceptions: true } };
  },

  parseList: function (body: AnthropicModelList) {
    const models = (body.data || []).filter((model) => model && model.id && model.lifecycle === 'active' && model.capabilities && model.capabilities.image_input && model.capabilities.image_input.supported === true).map((model) => {
      const effort = model!.capabilities!.effort || {};
      const adaptive = model!.capabilities!.thinking && model!.capabilities!.thinking.types && model!.capabilities!.thinking.types.adaptive;
      return {
        id: model!.id!,
        label: model!.display_name || model!.id!,
        createdAt: model!.created_at || '',
        efforts: effort.supported ? (['low', 'medium', 'high'] as const).filter((level) => effort[level] && effort[level]!.supported) : [],
        thinking: adaptive && adaptive.supported ? 'adaptive' : ''
      };
    });
    return { models: models, next: body.has_more && body.last_id ? body.last_id : '' };
  },

  buildRequest: function (key, config, input) {
    const content = [];
    (input.images || (input.image ? [input.image] : [])).forEach((image) => content.push({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } }));
    content.push({ type: 'text', text: input.text });
    const body: AnthropicRequestBody = { model: config.model, max_tokens: input.maxTokens, system: input.system, messages: [{ role: 'user', content: content }] };
    if (config.thinking === 'adaptive') body.thinking = { type: 'adaptive' };
    if (config.effort) body.output_config = { effort: config.effort };
    return { url: 'https://api.anthropic.com/v1/messages', options: { method: 'post', contentType: 'application/json', headers: this.headers(key), payload: JSON.stringify(body), muteHttpExceptions: true } };
  },

  parseResponse: function (body: AnthropicMessage) {
    const text = (body.content || []).filter((block) => block && (!block.type || block.type === 'text') && typeof block.text === 'string').map((block) => block!.text as string).join('').trim();
    return { text: text, truncated: body.stop_reason === 'max_tokens', stopReason: body.stop_reason || '', model: body.model || '', usage: body.usage || {}, errorType: body.error && body.error.type || '' };
  }
};
