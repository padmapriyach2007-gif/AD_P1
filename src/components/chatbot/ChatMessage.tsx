import { Fragment } from 'react';
import { Bot } from 'lucide-react';

export interface ChatbotMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

function renderInlineFormatting(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function FormattedContent({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: Array<{ type: 'p' | 'ul' | 'ol'; items: string[] }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('- ') || line.startsWith('• ')) {
      const text = line.slice(2).trim();
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'ul') last.items.push(text);
      else blocks.push({ type: 'ul', items: [text] });
    } else if (/^\d+\.\s+/.test(line)) {
      const text = line.replace(/^\d+\.\s+/, '').trim();
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'ol') last.items.push(text);
      else blocks.push({ type: 'ol', items: [text] });
    } else {
      blocks.push({ type: 'p', items: [line] });
    }
  }

  return (
    <>
      {blocks.map((block, idx) => {
        if (block.type === 'ul') {
          return (
            <ul key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineFormatting(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineFormatting(item)}</li>
              ))}
            </ol>
          );
        }
        return <p key={idx}>{renderInlineFormatting(block.items[0])}</p>;
      })}
    </>
  );
}

export function ChatMessage({ message }: { message: ChatbotMessageItem }) {
  const isUser = message.role === 'user';
  const formattedTime = new Date(message.timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className={`bb-chat-msg-row ${isUser ? 'user' : 'assistant'}`}>
      {!isUser && (
        <div className="bb-chat-msg-bot-badge" aria-hidden="true">
          <Bot size={15} />
        </div>
      )}
      <div className="bb-chat-msg-col">
        <div className={`bb-chat-bubble ${isUser ? 'user' : 'assistant'}`}>
          {isUser ? <p>{message.content}</p> : <FormattedContent content={message.content} />}
        </div>
        <span className="bb-chat-time">{formattedTime}</span>
      </div>
    </div>
  );
}
