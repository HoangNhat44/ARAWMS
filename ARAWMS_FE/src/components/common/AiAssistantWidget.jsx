/*
 * File: AiAssistantWidget.jsx
 * Description: Owner Executive AI Assistant floating button ("Chat with AI") & sleek rounded chat card across all Owner pages.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Spin, Tag, Tooltip } from 'antd';
import { ArrowUpRight, MessageSquare, Plus, RefreshCw, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import aiAssistantService from '../../services/aiAssistantService';
import '../../styles/aiAssistant.css';

const STORAGE_KEY_PREFIX = 'arawms_owner_ai_chat_v1_';
const MAX_STORED_MESSAGES = 40;
const SLIDING_WINDOW_MESSAGES = 8; // 4 turns

const DEFAULT_QUICK_CHIPS = [
  'Tồn kho nguyên phụ liệu và thành phẩm hiện tại là bao nhiêu, giá trị ước tính thế nào?',
  '30 ngày qua từng sàn (Shopee, TikTok, Chat) có bao nhiêu đơn, tỷ lệ boom hàng bao nhiêu?',
  'Tỷ lệ khách mới và khách quay đầu tháng này như thế nào?',
  'Những sản phẩm nào đang bán chạy nhất và mặt hàng nào dưới ngưỡng an toàn?',
  'Chuẩn bị tới mùa đông thì xưởng nên tập trung sản xuất và nhập thêm sản phẩm/vải gì?',
];

const formatAsOf = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

function renderFormattedLine(line, lineIdx) {
  const segments = String(line || '').split(/(\*\*[^*]+\*\*)/g);
  return (
    <React.Fragment key={lineIdx}>
      {segments.map((seg, i) =>
        seg.startsWith('**') && seg.endsWith('**') && seg.length > 4 ? (
          <strong key={i}>{seg.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{seg}</React.Fragment>
        )
      )}
    </React.Fragment>
  );
}

function FormattedReply({ text }) {
  const lines = String(text || '').split('\n');
  return (
    <div className="arawms-ai-formatted">
      {lines.map((line, idx) =>
        line.trim() ? (
          <div key={idx} className="arawms-ai-line">
            {renderFormattedLine(line, idx)}
          </div>
        ) : (
          <div key={idx} style={{ height: 6 }} />
        )
      )}
    </div>
  );
}

export default function AiAssistantWidget() {
  const { user } = useAuth();
  const storageKey = useMemo(
    () => `${STORAGE_KEY_PREFIX}${user?._id || user?.id || 'owner'}`,
    [user?._id, user?.id]
  );

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [suggestions, setSuggestions] = useState(DEFAULT_QUICK_CHIPS);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastError, setLastError] = useState('');
  const [lastFailedPayload, setLastFailedPayload] = useState(null);

  const listRef = useRef(null);
  const suggestionsLoaded = useRef(false);

  const isOwner = user?.roleCode === 'OWNER';

  useEffect(() => {
    if (!isOwner) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setMessages(parsed.slice(-MAX_STORED_MESSAGES));
      }
    } catch {
      // Ignore corrupted localStorage
    }
  }, [isOwner, storageKey]);

  useEffect(() => {
    if (!isOwner) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
    } catch {
      // Ignore storage quota errors
    }
  }, [isOwner, storageKey, messages]);

  useEffect(() => {
    if (!open || !isOwner || suggestionsLoaded.current) return;
    suggestionsLoaded.current = true;
    aiAssistantService
      .getSuggestions()
      .then((res) => {
        const items = res?.data?.suggestions || res?.suggestions;
        if (Array.isArray(items) && items.length > 0) setSuggestions(items);
      })
      .catch(() => {});
  }, [open, isOwner]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, loading, lastError, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!isOwner) return null;

  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');

  const sendMessage = async (rawText, { forceRefresh = false, reuseExistingUserBubble = false } = {}) => {
    const text = String(rawText ?? input).trim();
    if (!text || loading || text.length > 2000) return;

    const baseMessages = reuseExistingUserBubble
      ? messages
      : [...messages, { id: `u-${Date.now()}`, role: 'user', text }];

    const priorMessages = reuseExistingUserBubble ? messages.slice(0, -1) : messages;
    const historyForApi = priorMessages
      .filter((m) => m.role === 'user' || m.role === 'model')
      .slice(-SLIDING_WINDOW_MESSAGES)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages(baseMessages);
    if (!reuseExistingUserBubble) setInput('');
    setLastError('');
    setLastFailedPayload(null);
    setLoading(true);

    try {
      const res = await aiAssistantService.chat(text, historyForApi, { forceRefresh });
      const data = res?.data || res || {};
      const reply = data.reply || 'Trợ lý AI chưa trả về nội dung.';
      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: reply,
          asOf: data.asOf || new Date().toISOString(),
          cached: Boolean(data.cached),
        },
      ]);
    } catch (err) {
      const errMsg =
        err?.response?.data?.message ||
        err?.message ||
        'Không thể kết nối tới Trợ lý AI. Vui lòng thử lại.';
      setLastError(errMsg);
      setLastFailedPayload({ text, forceRefresh });
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshData = () => {
    if (!lastUserMessage || loading) return;
    sendMessage(lastUserMessage.text, { forceRefresh: true, reuseExistingUserBubble: true });
  };

  const handleNewConversation = () => {
    setMessages([]);
    setLastError('');
    setLastFailedPayload(null);
    setInput('');
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <>
      {open && (
        <section className="arawms-ai-window" role="dialog" aria-label="Trợ lý AI Điều hành ARAWMS">
          <header className="arawms-ai-header">
            <div className="arawms-ai-header-left">
              <div className="arawms-ai-avatar">
                <Sparkles size={17} />
                <span className="arawms-ai-online-dot" />
              </div>
              <div className="arawms-ai-heading-text">
                <div className="arawms-ai-title">Trợ lý AI Điều hành</div>
                <div className="arawms-ai-subtitle">Chủ cửa hàng · Dữ liệu trực tiếp</div>
              </div>
            </div>
            <div className="arawms-ai-header-actions">
              {lastUserMessage && (
                <Tooltip title="Làm mới số liệu (bỏ qua bộ nhớ đệm)">
                  <button
                    type="button"
                    className="arawms-ai-round-btn"
                    disabled={loading}
                    onClick={handleRefreshData}
                    aria-label="Làm mới số liệu"
                  >
                    <RefreshCw size={14} />
                  </button>
                </Tooltip>
              )}
              <Tooltip title="Cuộc trò chuyện mới">
                <button
                  type="button"
                  className="arawms-ai-round-btn"
                  disabled={loading}
                  onClick={handleNewConversation}
                  aria-label="Cuộc trò chuyện mới"
                >
                  <Plus size={15} />
                </button>
              </Tooltip>
              <Tooltip title="Đóng">
                <button
                  type="button"
                  className="arawms-ai-round-btn"
                  onClick={() => setOpen(false)}
                  aria-label="Đóng khung chat"
                >
                  <X size={15} />
                </button>
              </Tooltip>
            </div>
          </header>

          <div className="arawms-ai-messages" ref={listRef}>
            {messages.length === 0 ? (
              <div className="arawms-ai-empty-state">
                <div className="arawms-ai-welcome">
                  Xin chào <strong>{user.fullName || 'Chủ cửa hàng'}</strong>! Chọn nhanh một câu hỏi hoặc nhắn trực tiếp để xem số liệu tồn kho, đơn hàng theo sàn, công nợ và gợi ý nhập hàng.
                </div>
                <div className="arawms-ai-suggestions">
                  {suggestions.map((q, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="arawms-ai-chip"
                      disabled={loading}
                      onClick={() => sendMessage(q)}
                    >
                      <span>{q}</span>
                      <ArrowUpRight size={14} className="arawms-ai-chip-arrow" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`arawms-ai-msg-wrap ${m.role}`}>
                  <div className={`arawms-ai-bubble ${m.role}`}>
                    {m.role === 'model' ? <FormattedReply text={m.text} /> : m.text}
                  </div>
                  {m.role === 'model' && m.asOf && (
                    <div className="arawms-ai-meta">
                      <span>Cập nhật {formatAsOf(m.asOf)}</span>
                      {m.cached && (
                        <Tag bordered={false} style={{ margin: 0, fontSize: 10.5, lineHeight: '16px', borderRadius: 999 }}>
                          Bộ nhớ đệm
                        </Tag>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="arawms-ai-typing">
                <Spin size="small" />
                <span>Đang tổng hợp số liệu và phân tích...</span>
              </div>
            )}

            {lastError && (
              <Alert
                type="error"
                showIcon
                style={{ borderRadius: 14 }}
                message={lastError}
                action={
                  lastFailedPayload && (
                    <Button
                      size="small"
                      danger
                      shape="round"
                      icon={<RotateCcw size={12} />}
                      onClick={() =>
                        sendMessage(lastFailedPayload.text, {
                          forceRefresh: lastFailedPayload.forceRefresh,
                          reuseExistingUserBubble: true,
                        })
                      }
                    >
                      Thử lại
                    </Button>
                  )
                }
              />
            )}
          </div>

          {messages.length > 0 && (
            <div className="arawms-ai-quick-bar">
              {suggestions.slice(0, 4).map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="arawms-ai-quick-pill"
                  disabled={loading}
                  onClick={() => sendMessage(q)}
                >
                  {q.length > 38 ? `${q.slice(0, 38)}…` : q}
                </button>
              ))}
            </div>
          )}

          <footer className="arawms-ai-footer">
            <div className="arawms-ai-composer">
              <Input.TextArea
                variant="borderless"
                className="arawms-ai-textarea"
                autoSize={{ minRows: 1, maxRows: 4 }}
                maxLength={2000}
                value={input}
                disabled={loading}
                placeholder="Hỏi về tồn kho, doanh thu, công nợ, mùa vụ..."
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                type="button"
                className="arawms-ai-send-btn"
                disabled={loading || !input.trim()}
                onClick={() => sendMessage()}
                aria-label="Gửi câu hỏi"
              >
                <Send size={15} />
              </button>
            </div>
          </footer>
        </section>
      )}

      <Tooltip title="Trợ lý AI điều hành cho Chủ doanh nghiệp" placement="left">
        <button
          type="button"
          className={`arawms-ai-fab${open ? ' is-open' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-label="Chat with AI"
          aria-expanded={open}
        >
          <span className="arawms-ai-fab-icon">
            {open ? <X size={18} /> : <MessageSquare size={17} />}
            {!open && <Sparkles size={11} className="arawms-ai-fab-sparkle" />}
          </span>
          <span>{open ? 'Thu gọn' : 'Chat with AI'}</span>
        </button>
      </Tooltip>
    </>
  );
}
