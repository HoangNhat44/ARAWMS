/*
 * File: aiAssistant.service.js
 * Description: Owner Executive AI Assistant orchestrating 0-token Fast Path, smart TTL cache,
 *              and Google Gemini Function Calling (5 read-only tools) with strict secret redaction.
 */
import { httpError } from '../../common/utils/httpError.js';
import { buildSystemInstruction } from './aiAssistant.systemPrompt.js';
import { buildCacheKey, getCachedEntry, setCachedEntry } from './aiAssistant.cache.js';
import { GEMINI_FUNCTION_DECLARATIONS, TOOL_EXECUTORS } from './aiAssistant.tools.js';
import { tryFastPath } from './aiAssistant.fastPath.js';

export const OWNER_QUICK_CHIPS = [
  'Tồn kho nguyên phụ liệu và thành phẩm hiện tại là bao nhiêu, giá trị ước tính thế nào?',
  '30 ngày qua từng sàn (Shopee, TikTok, Chat) có bao nhiêu đơn, tỷ lệ boom hàng bao nhiêu?',
  'Tỷ lệ khách mới và khách quay đầu tháng này như thế nào?',
  'Những sản phẩm nào đang bán chạy nhất và mặt hàng nào dưới ngưỡng an toàn?',
  'Chuẩn bị tới mùa đông thì xưởng nên tập trung sản xuất và nhập thêm sản phẩm/vải gì?',
];

export const getRoleSuggestions = () => OWNER_QUICK_CHIPS;

const MAX_TOOL_ROUNDS = 4;
const SLIDING_WINDOW_MESSAGES = 8; // 4 turns (user + model)

const redactSecret = (text, secret) => {
  let clean = String(text || '');
  if (secret) clean = clean.split(secret).join('[REDACTED]');
  return clean.replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
};

export const chatWithAssistant = async (
  { user, message, history = [], forceRefresh = false },
  deps = {}
) => {
  const fetchFn = deps.fetchImpl || globalThis.fetch;
  const tools = deps.toolExecutors || TOOL_EXECUTORS;
  const now = deps.now || new Date();

  const recentHistory = history.slice(-SLIDING_WINDOW_MESSAGES);
  const { key: cacheKey, ttlMs } = buildCacheKey({
    ownerId: user?._id || 'owner',
    message,
    history: recentHistory,
    now,
  });

  // 1. Check smart TTL cache first (unless forceRefresh = true)
  if (!forceRefresh) {
    const cached = getCachedEntry(cacheKey, now.getTime());
    if (cached) {
      return {
        ...cached,
        cached: true,
      };
    }
  }

  // 2. Try 0-token Fast Path for fixed statistical Quick Chips
  const fastResult = await tryFastPath({ message, history: recentHistory, tools });
  if (fastResult) {
    const payload = {
      reply: fastResult.reply,
      model: 'fast-path-0-token',
      cached: false,
      fastPath: true,
      toolsUsed: fastResult.toolsUsed,
      asOf: fastResult.asOf,
    };
    setCachedEntry(cacheKey, payload, ttlMs, now.getTime());
    return payload;
  }

  // 3. Call Google Gemini API with 5 Read-Only Function Calling Tools
  const apiKey = String(deps.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const model = String(deps.model ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim();

  if (!apiKey) {
    throw httpError(503, 'Trợ lý AI chưa được cấu hình khóa API (GEMINI_API_KEY) trên máy chủ.');
  }

  const systemInstruction = buildSystemInstruction(now);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [
    ...recentHistory.map((h) => ({
      role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: h.text }],
    })),
    { role: 'user', parts: [{ text: message }] },
  ];

  const toolsUsed = [];
  let latestAsOf = now.toISOString();

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const controller = new AbortController();
    const timeoutMs = deps.timeoutMs || 30000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    try {
      response = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 700,
          },
        }),
      });
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        throw httpError(504, 'Trợ lý AI phản hồi quá thời gian quy định. Vui lòng bấm Thử lại.');
      }
      throw httpError(502, 'Không thể kết nối tới dịch vụ Trợ lý AI lúc này. Vui lòng bấm Thử lại.');
    }
    clearTimeout(timer);

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 429) {
        throw httpError(429, 'Trợ lý AI đang chạm giới hạn lượt hỏi tạm thời. Vui lòng thử lại sau ít phút.');
      }
      const safeErr = redactSecret(data?.error?.message || 'Lỗi kết nối dịch vụ AI', apiKey);
      throw httpError(502, `Trợ lý AI tạm thời gặp sự cố (${safeErr}). Vui lòng bấm Thử lại.`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const functionCalls = parts.filter((p) => p?.functionCall?.name);

    if (functionCalls.length > 0) {
      // Append model tool-call turn
      contents.push({ role: 'model', parts });

      // Execute each requested read-only tool
      const functionResponseParts = [];
      for (const callPart of functionCalls) {
        const fnName = callPart.functionCall.name;
        const fnArgs = callPart.functionCall.args || {};
        const executor = tools[fnName];

        if (!executor) {
          functionResponseParts.push({
            functionResponse: {
              name: fnName,
              response: { error: `Công cụ ${fnName} không tồn tại hoặc không được phép sử dụng.` },
            },
          });
          continue;
        }

        try {
          const toolResult = await executor(fnArgs);
          if (!toolsUsed.includes(fnName)) toolsUsed.push(fnName);
          if (toolResult?.asOf) latestAsOf = toolResult.asOf;
          functionResponseParts.push({
            functionResponse: {
              name: fnName,
              response: { result: toolResult },
            },
          });
        } catch (toolErr) {
          functionResponseParts.push({
            functionResponse: {
              name: fnName,
              response: { error: toolErr?.message || 'Không thể tra cứu dữ liệu lúc này.' },
            },
          });
        }
      }

      contents.push({ role: 'user', parts: functionResponseParts });
      continue;
    }

    const replyText = parts
      .map((p) => p?.text || '')
      .join('')
      .trim();

    if (!replyText) {
      throw httpError(502, 'Trợ lý AI không trả về nội dung phù hợp. Vui lòng diễn đạt lại câu hỏi.');
    }

    const payload = {
      reply: replyText,
      model,
      cached: false,
      fastPath: false,
      toolsUsed,
      asOf: latestAsOf,
    };
    setCachedEntry(cacheKey, payload, ttlMs, now.getTime());
    return payload;
  }

  throw httpError(502, 'Trợ lý AI cần quá nhiều bước tra cứu dữ liệu. Vui lòng thu hẹp câu hỏi rồi thử lại.');
};
