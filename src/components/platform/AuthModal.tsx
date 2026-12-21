import { useState } from 'react';
import { Building2, HeartHandshake, Shield, UserRound, X } from 'lucide-react';
import type { AuthUser, SupportedLanguage, UserRole } from '../../types/platform';
import { loginApi, registerApi } from '../../services/platformApi';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  language: SupportedLanguage;
  backendConnected: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS: Array<{ role: UserRole; label: string; name: string; email: string; icon: typeof UserRound; desc: string }> = [
  { role: 'donor', label: 'Donor Workspace', name: 'Aarav N. (DEMO)', email: 'donor@lifelink.demo', icon: HeartHandshake, desc: 'Eligibility, QR badge & emergency alerts' },
  { role: 'patient', label: 'Patient / Requester', name: 'Maya P. (DEMO)', email: 'patient@lifelink.demo', icon: UserRound, desc: 'Voice requests, live responses & timeline' },
  { role: 'blood_bank', label: 'Blood Bank Staff', name: 'Metro Central Bank (DEMO)', email: 'bank@lifelink.demo', icon: Building2, desc: 'Batch CRUD, FEFO expiry & transfers' },
  { role: 'admin', label: 'Administrator', name: 'Dr. Kavya (Admin DEMO)', email: 'admin@lifelink.demo', icon: Shield, desc: 'Command center, verification & audit logs' },
];

export function AuthModal({
  open,
  onClose,
  language,
  backendConnected,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Exclude<UserRole, 'admin'>>('donor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        const res = await loginApi(email, password);
        onAuthenticated({ ...res.user, token: res.token, isDemo: false });
      } else {
        const res = await registerApi({
          fullName,
          email,
          phone: phone || undefined,
          password,
          role,
          preferredLanguage: language,
        });
        onAuthenticated({ ...res.user, token: res.token, isDemo: false });
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Live authentication failed — you can explore any role using Demo Mode below.',
      );
    } finally {
      setBusy(false);
    }
  };

  const enterDemo = (item: (typeof DEMO_ACCOUNTS)[number]) => {
    onAuthenticated({
      id: `demo-${item.role}`,
      fullName: item.name,
      email: item.email,
      role: item.role,
      preferredLanguage: language,
      isDemo: true,
    });
    onClose();
  };

  return (
    <div className="ll-modal-backdrop" role="dialog" aria-modal="true" aria-label="Sign in to LifeLink 360">
      <div className="ll-modal-card">
        <div className="ll-card-head">
          <div>
            <h3 style={{ margin: 0 }}>LifeLink 360 Access</h3>
            <p className="ll-muted" style={{ margin: '2px 0 0', fontSize: '0.78rem' }}>
              {backendConnected ? 'Connected to live PostgreSQL Auth' : 'Offline preview — instant Demo Roles available'}
            </p>
          </div>
          <button type="button" className="ll-icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="ll-demo-roles">
          <div className="ll-muted" style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Quick Demo Workspaces (Simulated Data)
          </div>
          <div className="ll-demo-role-grid">
            {DEMO_ACCOUNTS.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.role} type="button" className="ll-role-tile" onClick={() => enterDemo(item)}>
                  <Icon size={18} color="#c62828" />
                  <div>
                    <strong>{item.label}</strong>
                    <span>{item.desc}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="ll-tab-row">
          <button type="button" className={`ll-tab-btn ${mode === 'login' ? 'active' : ''}`} onClick={() => setMode('login')}>
            Sign In
          </button>
          <button type="button" className={`ll-tab-btn ${mode === 'register' ? 'active' : ''}`} onClick={() => setMode('register')}>
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="ll-stack-sm">
          {error && <div className="ll-alert-warn">{error}</div>}
          {mode === 'register' && (
            <label className="ll-field">
              <span>Full Name</span>
              <input className="ll-input" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </label>
          )}
          <label className="ll-field">
            <span>Email</span>
            <input className="ll-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {mode === 'register' && (
            <>
              <label className="ll-field">
                <span>Phone</span>
                <input className="ll-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
              <label className="ll-field">
                <span>Role</span>
                <select className="ll-input" value={role} onChange={(e) => setRole(e.target.value as Exclude<UserRole, 'admin'>)}>
                  <option value="donor">Blood Donor</option>
                  <option value="patient">Patient / Requester</option>
                  <option value="blood_bank">Blood Bank Staff</option>
                </select>
              </label>
            </>
          )}
          <label className="ll-field">
            <span>Password</span>
            <input className="ll-input" type="password" required minLength={mode === 'register' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button type="submit" className="ll-btn ll-btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign In with Live API' : 'Register Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
