import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Loader2, Send } from 'lucide-react';

interface ChatInputProps {
  disabled: boolean;
  onSend: (text: string) => void;
}

export function ChatInput({ disabled, onSend }: ChatInputProps) {
  const [text, setText] = useState('');
  const canSend = text.trim().length > 0 && !disabled;

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <form className="bb-chat-input-bar" onSubmit={handleSubmit}>
      <input
        type="text"
        className="bb-chat-input"
        placeholder="Ask BloodBee anything..."
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        aria-label="Ask BloodBee anything"
      />
      <button
        type="submit"
        className="bb-chat-send-btn"
        disabled={!canSend}
        aria-label="Send message"
      >
        {disabled ? <Loader2 size={17} className="animate-spin" /> : <Send size={16} />}
      </button>
    </form>
  );
}
