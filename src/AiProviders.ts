// Provider-independent AI plumbing: provider registry, API keys, model list cache and HTTP calls.
const AI_MAX_OUTPUT_TOKENS = 16384;
const AI_MODEL_CACHE_SECONDS = 21600;
const AI_KEY_PROPERTIES: Record<string, string> = { anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', xai: 'XAI_API_KEY', openrouter: 'OPENROUTER_API_KEY', custom: 'CUSTOM_AI_API_KEY' };
// Checked in order, so the longer sk-ant- and sk-or- prefixes win over sk-.
const AI_KEY_PREFIXES = [['sk-ant-', 'anthropic'], ['AIza', 'gemini'], ['AQ.', 'gemini'], ['sk-or-', 'openrouter'], ['xai-', 'xai'], ['sk-proj-', 'openai'], ['sk-', 'openai']];
const AI_PROVIDER_LABELS: Record<string, string> = { anthropic: 'Anthropic', gemini: 'Google Gemini', openrouter: 'OpenRouter', xai: 'xAI', openai: 'OpenAI' };
// 64x32 JPEG showing "OK"; the connection test sends it so models that cannot read images fail before saving.
const AI_TEST_IMAGE_BASE64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAgAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD06iismHWJZI7e6e0VbC5dUilEuX+Y4Riu3ABJHcnkcdcAGtRWZo+r/wBrQwzQwbY2gSSRt+QjsobYOPmIB5PGOPfGnQAUUUUAFFFFABWTDo8scdvavdq1hbOrxRCLD/KcopbdggEDsDwOeudaigDJ0TRRosUcNvODCIESSMJgNIoA8wc8EgcjnPB9c61FFABRRRQAUUUUAf/Z';

function aiProvider_(id: string): AiProvider {
  // Resolved lazily because Apps Script does not guarantee file load order for top-level constants.
  const providers: Record<string, AiProvider> = { anthropic: AI_PROVIDER_ANTHROPIC_, gemini: AI_PROVIDER_GEMINI_, openai: AI_PROVIDER_OPENAI_, xai: AI_PROVIDER_XAI_, openrouter: AI_PROVIDER_OPENROUTER_, custom: AI_PROVIDER_CUSTOM_ };
  if (!Object.prototype.hasOwnProperty.call(providers, id)) throw aiConfigError_();
  return providers[id];
}

// Pure: no UrlFetchApp, properties or sheets. Returns '' when the key matches no known prefix.
function aiDetectProvider_(key: unknown): string {
  const value = String(key || '').trim();
  const match = AI_KEY_PREFIXES.find((rule) => value.indexOf(rule[0]) === 0);
  return match ? match[1] : '';
}

function aiBaseUrlError_(): AppError { return appError_('VALIDATION_ERROR', 'URL ต้องขึ้นต้นด้วย https:// และต้องไม่ใช่ localhost หรือที่อยู่ IP ภายใน'); }

function aiConfigError_(): AppError { return appError_('CONFIG_ERROR', 'การตั้งค่า AI ไม่ถูกต้อง กรุณาตรวจสอบการตั้งค่า'); }

// Keys are the signed-in user's own (UserProperties): in the hosted app every user runs the same project, so a script property
// would be one key shared by everyone. There is no fallback to Script Properties (docs/design/hosted-app.md 2-3).
function aiApiKey_(provider: string): string { return PropertiesService.getUserProperties().getProperty(AI_KEY_PROPERTIES[provider]) || ''; }

function aiProviderSummaries_(): AiProviderSummary[] {
  // Only the registration state and the last four characters ever leave the server.
  return Object.keys(AI_KEY_PROPERTIES).map((id) => {
    const key = aiApiKey_(id);
    return { id: id, label: aiProvider_(id).label, registered: !!key, last4: key ? key.slice(-4) : '' };
  });
}

function aiRegisterKey_(payload: { key: string; provider?: string; baseUrl?: string } | undefined): AiKeyRegistration {
  const key = String(payload && payload.key || '').trim();
  if (!key || key.length > 500 || /\s/.test(key)) throw appError_('VALIDATION_ERROR', 'API key ไม่ถูกต้อง');
  // The prefix decides the provider; the manual choice is used only when no prefix matches. A custom URL always wins because its key may look like any provider's.
  const custom = String(payload && payload.provider || '') === 'custom';
  const detected = custom ? '' : aiDetectProvider_(key);
  const chosen = detected || String(payload && payload.provider || '');
  if (!chosen) throw appError_('AI_PROVIDER_UNKNOWN', 'ระบุผู้ให้บริการจาก API key ไม่ได้ กรุณาเลือกผู้ให้บริการ');
  if (!Object.prototype.hasOwnProperty.call(AI_KEY_PROPERTIES, chosen)) throw appError_('AI_PROVIDER_UNSUPPORTED', 'ยังไม่รองรับผู้ให้บริการนี้ (' + (AI_PROVIDER_LABELS[chosen] || chosen) + ')');
  const provider = aiProvider_(chosen).id;
  const baseUrl = custom ? aiCustomBaseUrl_(payload!.baseUrl) : '';
  if (custom && !baseUrl) throw aiBaseUrlError_();
  // Listing models proves the key works before it replaces the stored one.
  try {
    aiListModels_(provider, true, key, baseUrl);
  } catch (error) {
    // The owner is registering their own key, so a rejected key is reported as a wrong key rather than as an admin problem.
    if (error && ['AI_REQUEST', 'AI_AUTH', 'AI_FORBIDDEN'].indexOf((error as AppError).code) >= 0) throw appError_('AI_KEY_INVALID', 'API key ไม่ถูกต้อง กรุณาตรวจสอบ API key');
    throw error;
  }
  PropertiesService.getUserProperties().setProperty(AI_KEY_PROPERTIES[provider], key);
  return { id: provider, label: aiProvider_(provider).label, registered: true, last4: key.slice(-4), detected: !!detected, baseUrl: baseUrl };
}

function aiSettingsFromRows_(settings: SettingsMap): AiConfig {
  // Spreadsheets created before multi-provider support only have the anthropic_* rows.
  if (!Object.prototype.hasOwnProperty.call(settings, 'ai_provider')) return { provider: 'anthropic', model: String(settings.anthropic_model || '').trim(), effort: String(settings.anthropic_effort || '').trim(), thinking: 'adaptive', baseUrl: '' };
  return { provider: String(settings.ai_provider || '').trim(), model: String(settings.ai_model || '').trim(), effort: String(settings.ai_effort || '').trim(), thinking: String(settings.ai_thinking || '').trim(), baseUrl: String(settings.ai_custom_base_url || '').trim() };
}

function aiAuditModel_(config: AiConfig): string { return config.provider + ':' + config.model; }

function aiDiagnostic_(provider: string, status: number, parsed: Partial<AiGeneration>): void {
  if (console && console.log) console.log('AI diagnostic ' + JSON.stringify({ provider: provider, status: status, errorType: parsed.errorType || '', stopReason: parsed.stopReason || '', model: parsed.model || '', usage: parsed.usage || {} }));
}

// Only the custom provider needs a base URL; it is checked again here so a hand-edited sheet value cannot point at a local host.
function aiRequestBaseUrl_(providerId: string, baseUrl: unknown): string {
  if (providerId !== 'custom') return '';
  const allowed = aiCustomBaseUrl_(baseUrl);
  if (!allowed) throw aiConfigError_();
  return allowed;
}

function aiFetch_(request: AiHttpRequest): { status: number; body: AiResponseBody } {
  const response = UrlFetchApp.fetch(request.url, request.options);
  let body: AiResponseBody = {};
  try { body = JSON.parse(response.getContentText()); } catch (error) {}
  return { status: response.getResponseCode(), body: body || {} };
}

function aiGenerate_(config: AiConfig, input: AiInput): AiGeneration {
  const provider = aiProvider_(config.provider);
  const key = aiApiKey_(config.provider);
  if (!key) throw appError_('AI_KEY_MISSING', 'ยังไม่ได้ลงทะเบียน API key ของคุณ กรุณาใส่ API key ของคุณเองใน บัญชีของฉัน');
  const baseUrl = aiRequestBaseUrl_(config.provider, config.baseUrl);
  const response = aiFetch_(provider.buildRequest(key, Object.assign({}, config, { baseUrl: baseUrl }), input));
  const parsed = provider.parseResponse(response.body);
  aiDiagnostic_(config.provider, response.status, parsed);
  if (response.status < 200 || response.status >= 300) throw receiptApiError_(response.status);
  if (parsed.truncated) throw appError_('AI_TRUNCATED', 'ผลวิเคราะห์ยาวเกินกำหนด กรุณาลองใหม่หรือกรอกข้อมูลเอง');
  return parsed;
}

function aiModelCacheKey_(provider: string, key: string, baseUrl: string): string {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key + '|' + baseUrl, Utilities.Charset.UTF_8);
  return 'ai_models_' + provider + '_' + digest.slice(0, 8).map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0')).join('');
}

function aiCreatedTime_(value: number | string): number { return typeof value === 'number' ? value * 1000 : Date.parse(value) || 0; }

function aiListModels_(providerId: string, refresh: boolean, candidateKey: string, customBaseUrl: unknown): AiModel[] {
  const provider = aiProvider_(providerId);
  const key = candidateKey || aiApiKey_(providerId);
  if (!key) throw appError_('AI_KEY_MISSING', 'ยังไม่ได้ลงทะเบียน API key ของผู้ให้บริการนี้');
  const baseUrl = aiRequestBaseUrl_(providerId, customBaseUrl);
  const cache = CacheService.getUserCache();
  const cacheKey = aiModelCacheKey_(providerId, key, baseUrl);
  if (!refresh) {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
  }
  let models: AiModel[] = [];
  let cursor = '';
  for (let page = 0; page < 20; page += 1) {
    const response = aiFetch_(provider.listRequest(key, { baseUrl: baseUrl }, cursor));
    if (response.status < 200 || response.status >= 300) {
      aiDiagnostic_(providerId, response.status, { errorType: response.body.error && (response.body.error.type || response.body.error.status) || '' });
      throw receiptApiError_(response.status);
    }
    const result = provider.parseList(response.body);
    models = models.concat(result.models);
    cursor = result.next;
    if (!cursor) break;
  }
  models.sort((left, right) => aiCreatedTime_(right.createdAt) - aiCreatedTime_(left.createdAt));
  // A very long list (OpenRouter) can exceed the 100KB cache item limit; it is then fetched again next time.
  try { cache.put(cacheKey, JSON.stringify(models), AI_MODEL_CACHE_SECONDS); } catch (error) {}
  return models;
}

function aiValidatedConfig_(payload: Partial<ReceiptModelTarget> | undefined, customBaseUrl: unknown): AiConfig {
  const provider = aiProvider_(String(payload && payload.provider || '')).id;
  const modelId = String(payload && payload.model || '').trim();
  const effort = String(payload && payload.effort || '').trim();
  const baseUrl = aiRequestBaseUrl_(provider, customBaseUrl);
  const model = aiListModels_(provider, false, '', baseUrl).find((item) => item.id === modelId);
  if (!model) throw appError_('CONFIG_ERROR', 'ไม่พบโมเดลนี้ในรายการ กรุณาอัปเดตรายการโมเดล');
  if (model.efforts.length ? model.efforts.indexOf(effort) < 0 : effort) throw aiConfigError_();
  return { provider: provider, model: model.id, effort: effort, thinking: model.thinking || '', baseUrl: baseUrl };
}

function aiConnectionTest_(config: AiConfig): AiConnectionTest {
  const result = aiGenerate_(config, { system: receiptSystemPrompt_(appGeneralSettings_()), text: 'Reply exactly OK.', image: { mimeType: 'image/jpeg', base64: AI_TEST_IMAGE_BASE64 }, maxTokens: AI_MAX_OUTPUT_TOKENS });
  return { provider: config.provider, model: config.model, effort: config.effort, usage: result.usage, stopReason: result.stopReason };
}
