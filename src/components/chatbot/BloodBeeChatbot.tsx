import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import type { BloodFacility, BloodGroup } from '../../types/bloodlink';
import { sendAssistantChatApi } from '../../services/api';
import { ChatWindow } from './ChatWindow';
import type { ChatbotMessageItem } from './ChatMessage';
import '../../styles/chatbot.css';

const WELCOME_MESSAGE =
  "Hello! Welcome to BloodBee AI. I'm here to help you with blood banks, blood availability, donors, hospitals, emergency blood requests, and healthcare information. How can I help you today?";
const CHAT_STORAGE_KEY = 'bloodbee_ai_chat_history_v1';

function createWelcomeMessage(): ChatbotMessageItem {
  return {
    id: 'welcome',
    role: 'assistant',
    content: WELCOME_MESSAGE,
    timestamp: new Date().toISOString(),
  };
}

interface BloodBeeChatbotProps {
  activeTab: string;
  locationLabel: string;
  selectedBloodGroup: BloodGroup | null;
  facilities: BloodFacility[];
  activeRequestsCount: number;
}

function buildLocalFallbackResponse(
  query: string,
  facilities: BloodFacility[],
  locationLabel: string,
): string {
  const ql = query.toLowerCase();

  if (/\b(emergency|urgent|bleeding|accident|icu|critical)\b/i.test(ql)) {
    return [
      '🩸 **Urgent Blood Support — Please Act Immediately**',
      '',
      'If this is a **life-threatening emergency**, please contact your **local emergency services** and go to the **nearest Emergency Department** right away.',
      '',
      '**Steps to create an Emergency Request in BLOODBEE:**',
      '1. Click **Request Blood** or open the **Emergency** tab.',
      '2. Enter the required blood group, units, urgency level, and hospital location.',
      '3. Submit to notify nearby blood banks and consented donors, and call the hospital blood bank directly to confirm stock. 🏥',
    ].join('\n');
  }

  if (/\b(compatib|blood group|o\+|o-|a\+|a-|b\+|b-|ab\+|ab-|plasma|platelet)\b/i.test(ql)) {
    return [
      '🩸 **Blood Group & Component Compatibility**',
      '',
      '- **Red Blood Cells (PRBC / Whole Blood):** **O-** is the emergency universal red-cell donor; **AB+** is the universal red-cell recipient.',
      '- **Plasma (FFP):** Follows reverse ABO rules — **AB** is the universal plasma donor and **O** is the universal plasma recipient.',
      '- **Platelets:** ABO-identical platelets are preferred; alternatives require clinician approval.',
      '',
      '⚠️ *Final transfusion compatibility must always be confirmed by qualified hospital personnel via laboratory grouping and crossmatching.*',
    ].join('\n');
  }

  if (/\b(donor|register|eligib|90 day|donate)\b/i.test(ql)) {
    return [
      '❤️ **Donor Registration & 90-Day Eligibility**',
      '',
      '- Whole-blood donations require a **90-day** interval between donations.',
      '- Open the **Donor** tab to register your blood group, location, last donation date, and notification consent.',
      '- *Form checks are preliminary only — final eligibility is determined by medical screening at the blood bank.*',
    ].join('\n');
  }

  if (/\b(nearby|blood bank|hospital|availab|stock|inventory)\b/i.test(ql)) {
    if (facilities.length > 0) {
      const lines = [
        `🏥 **Facilities Loaded Near ${locationLabel || 'Your Location'} (${facilities.length} found):**`,
        '',
      ];
      for (const f of facilities.slice(0, 4)) {
        const dist = typeof f.distanceKm === 'number' ? ` (${f.distanceKm.toFixed(1)} km)` : '';
        lines.push(
          `- **${f.name}**${dist} — Status: \`${f.inventoryState.toUpperCase()}\``,
        );
      }
      lines.push('', 'Click any facility card or map marker for directions and contact details.');
      return lines.join('\n');
    }
    return '🏥 Use the map search bar or **Current GPS** button to discover nearby hospitals and blood banks. Live backend server is currently unreachable, so only general guidance is shown.';
  }

  return (
    '🩸 **BloodBee AI** is ready to help! Ask about nearby blood banks, blood availability (`VERIFIED STOCK` / `INVENTORY UNAVAILABLE` / `NOT YET REGISTERED`), blood group compatibility, donor registration, or emergency blood requests.'
  );
}

export function BloodBeeChatbot({
  activeTab,
  locationLabel,
  selectedBloodGroup,
  facilities,
  activeRequestsCount,
}: BloodBeeChatbotProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatbotMessageItem[]>(() => {
    try {
      const saved = window.localStorage.getItem(CHAT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatbotMessageItem[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [createWelcomeMessage()];
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-50)));
    } catch {
      // ignore storage errors
    }
  }, [messages]);

  const handleClearChat = () => {
    setError(null);
    setMessages([createWelcomeMessage()]);
  };

  const handleBackupChat = () => {
    const lines = [
      `BloodBee AI Chat Backup — ${new Date().toISOString()}`,
      '='.repeat(54),
      '',
    ];
    for (const m of messages) {
      const who = m.role === 'user' ? 'You' : 'BloodBee AI';
      lines.push(`[${m.timestamp}] ${who}:`);
      lines.push(m.content);
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bloodbee-ai-chat-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSend = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isLoading) return;

    setError(null);
    const userMsg: ChatbotMessageItem = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsLoading(true);

    try {
      const res = await sendAssistantChatApi({
        message: trimmed,
        history: messages.slice(-10).map((m) => ({ role: m.role, content: m.content })),
        clientContext: {
          activeTab,
          locationLabel,
          selectedBloodGroup: selectedBloodGroup ?? undefined,
          activeRequestsCount,
          nearbyFacilities: facilities.slice(0, 10).map((f) => ({
            name: f.name,
            kind: f.kind,
            address: f.address,
            inventoryState: f.inventoryState,
            compatibleUnitsAvailable: f.compatibleUnitsAvailable,
            distanceKm: f.distanceKm,
          })),
        },
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          timestamp: res.timestamp || new Date().toISOString(),
        },
      ]);
    } catch {
      setError('Backend AI service is unreachable; showing offline BloodBee guidance.');
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: buildLocalFallbackResponse(trimmed, facilities, locationLabel),
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="bb-chatbot-root">
      {isOpen && (
        <ChatWindow
          messages={messages}
          isLoading={isLoading}
          error={error}
          onSend={handleSend}
          onClearChat={handleClearChat}
          onBackupChat={handleBackupChat}
          onMinimize={() => setIsOpen(false)}
          onClose={() => setIsOpen(false)}
          onClearError={() => setError(null)}
        />
      )}

      <button
        type="button"
        className="bb-chatbot-launcher"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? 'Close BloodBee AI Assistant' : 'Open BloodBee AI Assistant'}
        title="BloodBee AI Assistant"
      >
        <Bot size={31} strokeWidth={2.1} />
      </button>
    </div>
  );
}
