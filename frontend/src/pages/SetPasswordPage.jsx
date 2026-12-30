import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import FormField from '../components/ui/FormField';
import Button from '../components/ui/Button';
import { authService } from '../services/authService';

const Card = ({ title, children }) => (
  <div className="login-screen-container">
    <div className="login-card">
      <div className="login-header">
        <div className="login-logo-mark"><img src="/app-icon-192.png" alt="" className="login-logo-img" /></div>
        <h1 className="login-brand-title">{title}</h1>
      </div>
      {children}
      <p className="login-links"><Link to="/login">Go to sign in</Link></p>
    </div>
  </div>
);

/** Opened with the one-time link from an invitation. */
export const SetPasswordPage = () => {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
    if (password !== again) { setError('The two passwords are not the same.'); return; }
    setSaving(true);
    setError('');
    try {
      await authService.setPassword(token, password);
      // A full load, so nothing of an earlier user stays in memory
      window.location.replace('/');
    } catch (err) {
      setError(err.message || 'Could not save the password. Try again.');
      setSaving(false);
    }
  };

  if (!token) {
    return <Card title="This link is not complete"><p className="login-text">Open the whole link from your message, or ask for a new one.</p></Card>;
  }
  return (
    <Card title="Choose your password">
      {error && <div className="login-error-notice" role="alert"><AlertCircle size={18} className="error-notice-icon" /><span>{error}</span></div>}
      <form onSubmit={submit} className="login-form">
        <FormField id="new-password" label="Password" type="password" autoComplete="new-password" helperText="At least 8 characters" value={password} onChange={(event) => setPassword(event.target.value)} required />
        <FormField id="new-password-again" label="Password again" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} required />
        <Button type="submit" size="lg" isLoading={saving} className="login-submit-btn">Save and sign in</Button>
      </form>
    </Card>
  );
};

/** Asks for an email with a new link. */
export const ForgotPasswordPage = () => {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      await authService.requestPasswordLink(email.trim());
      setMessage('If this address has a login, an email with a link is on its way. The link works for 1 hour.');
    } catch (err) {
      setError(err.message || 'Could not send the email. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Card title="New password">
      {error && <div className="login-error-notice" role="alert"><AlertCircle size={18} className="error-notice-icon" /><span>{error}</span></div>}
      {message ? <p className="login-text login-done" role="status"><CheckCircle2 size={18} /> {message}</p> : (
        <form onSubmit={submit} className="login-form">
          <FormField id="forgot-email" label="Your email address" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          <Button type="submit" size="lg" isLoading={sending} className="login-submit-btn">Email me a link</Button>
        </form>
      )}
    </Card>
  );
};
