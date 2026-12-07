// Google Gemini generateContent adapter. Pure request building and response parsing; no UrlFetchApp, properties or sheets.
const AI_PROVIDER_GEMINI_: AiProviderWithExclusions = {
  id: 'gemini',
  label: 'Google Gemini',
  // The models list has no input-modality field, so non-vision and non-chat families are excluded by name.
  excludedNameParts: ['embedding', 'aqa', 'tts', 'image', 'live', 'native-audio', 'robotics', 'computer-use', 'gemma'],

  // The key goes in a header so it never appears in a URL.
  headers: function (key) { return { 'x-goog-api-key': key }; },

  listRequest: function (key, options, cursor) {
    const query = 'pageSize=1000' + (cursor ? '&pageToken=' + encodeURIComponent(cursor) : '');
    return { url: 'https://generativelanguage.googleapis.com/v1beta/models?' + query, options: { method: 'get', headers: this.headers(key), muteHttpExceptions: true } };
  },

  parseList: function (body: GeminiModelList) {
    const excluded = this.excludedNameParts;
    const models = (body.models || []).filter((model) => model && typeof model.name === 'string' && (model.supportedGenerationMethods || []).indexOf('generateContent') >= 0).map((model) => {
      const id = (model!.name as string).replace(/^models\//, '');
      return { id: id, label: model!.displayName || id, createdAt: '', efforts: [], thinking: '' };
    }).filter((model) => !excluded.some((part) => model.id.toLowerCase().indexOf(part) >= 0));
    return { models: models, next: body.nextPageToken || '' };
  },

  buildRequest: function (key, config, input) {
    const parts: object[] = [];
    (input.images || (input.image ? [input.image] : [])).forEach((image) => parts.push({ inlineData: { mimeType: image.mimeType, data: image.base64 } }));
    parts.push({ text: input.text });
    const body = { systemInstruction: { parts: [{ text: input.system }] }, contents: [{ role: 'user', parts: parts }], generationConfig: { maxOutputTokens: input.maxTokens, responseMimeType: 'application/json' } };
    return { url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(config.model) + ':generateContent', options: { method: 'post', contentType: 'application/json', headers: this.headers(key), payload: JSON.stringify(body), muteHttpExceptions: true } };
  },

  parseResponse: function (body: GeminiResponse) {
    const candidate = (body.candidates || [])[0] || {};
    const text = ((candidate.content || {}).parts || []).filter((part) => part && !part.thought && typeof part.text === 'string').map((part) => part!.text as string).join('').trim();
    return { text: text, truncated: candidate.finishReason === 'MAX_TOKENS', stopReason: candidate.finishReason || '', model: body.modelVersion || '', usage: body.usageMetadata || {}, errorType: body.error && body.error.status || '' };
  }
};
