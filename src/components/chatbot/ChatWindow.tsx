import { useEffect, useRef } from 'react';
import { AlertCircle, Bot, Download, Minus, Trash2, X } from 'lucide-react';
import { ChatInput } from './ChatInput';
import { ChatMessage, type ChatbotMessageItem } from './ChatMessage';

const SUGGESTED_QUESTIONS = [
  'Find Nearby Blood Banks',
  'Check Blood Availability',
  'Blood Group Compatibility',
  'Register as a Donor',
  'Emergency Blood Request',
  'Hospital Information',
];

interface ChatWindowProps {
  messages: ChatbotMessageItem[];
  isLoading: boolean;
  error: string | null;
  onSend: (text: string) => void;
  onClearChat: () => void;
  onBackupChat: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onClearError: () => void;
}

export function ChatWindow({
  messages,
  isLoading,
  error,
  onSend,
  onClearChat,
  onBackupChat,
  onMinimize,
  onClose,
  onClearError,
}: ChatWindowProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  return (
    <section className="bb-chat-window" aria-label="BloodBee AI Assistant">
      <header className="bb-chat-header">
        <div className="bb-chat-header-info">
          <div className="bb-chat-avatar" aria-hidden="true">
            <Bot size={21} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="bb-chat-title-row">
              <span>BloodBee AI Assistant</span>
              <span className="bb-chat-online-dot" title="Online" />
            </div>
            <div className="bb-chat-subtitle">Your Smart Blood Bank &amp; Healthcare Assistant</div>
          </div>
        </div>
        <div className="bb-chat-header-actions">
          <button
            type="button"
            className="bb-chat-icon-btn"
            onClick={onBackupChat}
            aria-label="Backup chat history"
            title="Backup chat history"
          >
            <Download size={15} />
          </button>
          <button
            type="button"
            className="bb-chat-icon-btn"
            onClick={onClearChat}
            aria-label="Clear chat"
            title="Clear chat"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            className="bb-chat-icon-btn"
            onClick={onMinimize}
            aria-label="Minimize chat"
            title="Minimize"
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            className="bb-chat-icon-btn"
            onClick={onClose}
            aria-label="Close chat"
            title="Close"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="bb-chat-body" ref={bodyRef}>
        {messages.map((msg) => (
          <ChatMessage key={msg.id} message={msg} />
        ))}

        {isLoading && (
          <div className="bb-chat-msg-row assistant" aria-live="polite">
            <div className="bb-chat-msg-bot-badge" aria-hidden="true">
              <Bot size={15} />
            </div>
            <div className="bb-chat-typing" aria-label="BloodBee AI is typing">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="bb-chat-error" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <AlertCircle size={14} />
            {error}
          </span>
          <button
            type="button"
            onClick={onClearError}
            style={{ border: 'none', background: 'transparent', color: '#991b1b', cursor: 'pointer', fontWeight: 700 }}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="bb-chat-suggestions" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="bb-chat-chip"
            disabled={isLoading}
            onClick={() => onSend(q)}
          >
            {q}
          </button>
        ))}
      </div>

      <ChatInput disabled={isLoading} onSend={onSend} />
    </section>
  );
}
