import { useRef, useState } from 'react';
import { Mic, MicOff, Sparkles } from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';
import { BLOOD_GROUPS } from '../../types/bloodlink';
import type { SupportedLanguage } from '../../types/platform';
import { parseVoiceEmergencyTranscript } from '../../services/lifelinkLogic';
import { t } from '../../services/i18n';

interface VoiceRequestPanelProps {
  language: SupportedLanguage;
  onConfirmParsed: (draft: {
    bloodGroup: BloodGroup;
    units: number;
    hospitalName: string;
    urgency: 'Critical' | 'Urgent' | 'Scheduled';
  }) => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function VoiceRequestPanel({ language, onConfirmParsed }: VoiceRequestPanelProps) {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('O-');
  const [units, setUnits] = useState(2);
  const [hospitalName, setHospitalName] = useState('');
  const [urgency, setUrgency] = useState<'Critical' | 'Urgent' | 'Scheduled'>('Urgent');
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  const speechLang = language === 'te' ? 'te-IN' : language === 'hi' ? 'hi-IN' : 'en-IN';

  const applyTranscript = (text: string) => {
    setTranscript(text);
    const parsed = parseVoiceEmergencyTranscript(text);
    if (parsed.bloodGroup) setBloodGroup(parsed.bloodGroup);
    if (parsed.units) setUnits(parsed.units);
    if (parsed.hospitalName) setHospitalName(parsed.hospitalName);
    setUrgency(parsed.urgency);
  };

  const toggleListen = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }

    const SpeechCtor = (
      window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionInstance;
        webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
      }
    ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }
      ).webkitSpeechRecognition;

    if (!SpeechCtor) {
      setErrorMsg('Browser speech recognition is unavailable here — type or paste the sentence below to extract fields automatically.');
      return;
    }

    setErrorMsg(null);
    const rec = new SpeechCtor();
    rec.lang = speechLang;
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const text = ev.results?.[0]?.[0]?.transcript || '';
      if (text) applyTranscript(text);
    };
    rec.onerror = () => {
      setErrorMsg('Could not capture audio. Please type the request text below.');
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="ll-card">
      <div className="ll-card-head">
        <div className="ll-card-title">
          <Sparkles size={16} color="#c62828" />
          <span>{t(language, 'voiceTitle')}</span>
        </div>
        <button
          type="button"
          className={`ll-btn ${listening ? 'll-btn-danger' : 'll-btn-primary'}`}
          onClick={toggleListen}
        >
          {listening ? <MicOff size={14} /> : <Mic size={14} />}
          {listening ? t(language, 'voiceStop') : t(language, 'voiceStart')}
        </button>
      </div>
      <p className="ll-muted" style={{ marginTop: 4 }}>{t(language, 'voiceHint')}</p>
      {errorMsg && <div className="ll-alert-warn">{errorMsg}</div>}

      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <input
          type="text"
          className="ll-input"
          style={{ flex: 1, minWidth: 220 }}
          value={transcript}
          onChange={(e) => applyTranscript(e.target.value)}
          placeholder='Type or speak: "Need 2 units of O-negative at City Hospital"'
        />
        <button
          type="button"
          className="ll-btn ll-btn-outline"
          onClick={() => applyTranscript('I need 2 units of O-negative blood urgently at City Hospital.')}
        >
          Try Sample Phrase
        </button>
      </div>

      <div className="ll-form-grid" style={{ marginTop: 12 }}>
        <label className="ll-field">
          <span>Blood Group (verify)</span>
          <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}>
            {BLOOD_GROUPS.map((bg) => (
              <option key={bg} value={bg}>{bg}</option>
            ))}
          </select>
        </label>
        <label className="ll-field">
          <span>Units Required</span>
          <input
            type="number"
            min={1}
            max={20}
            className="ll-input"
            value={units}
            onChange={(e) => setUnits(Math.max(1, Number(e.target.value) || 1))}
          />
        </label>
        <label className="ll-field">
          <span>Hospital / Location</span>
          <input
            type="text"
            className="ll-input"
            value={hospitalName}
            onChange={(e) => setHospitalName(e.target.value)}
            placeholder="Verify hospital name"
          />
        </label>
        <label className="ll-field">
          <span>Urgency</span>
          <select className="ll-input" value={urgency} onChange={(e) => setUrgency(e.target.value as 'Critical' | 'Urgent' | 'Scheduled')}>
            <option value="Critical">Critical</option>
            <option value="Urgent">Urgent</option>
            <option value="Scheduled">Scheduled</option>
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <button
          type="button"
          className="ll-btn ll-btn-primary"
          disabled={!hospitalName.trim()}
          onClick={() => onConfirmParsed({ bloodGroup, units, hospitalName: hospitalName.trim(), urgency })}
        >
          Verify &amp; Create Emergency Request
        </button>
      </div>
    </div>
  );
}
