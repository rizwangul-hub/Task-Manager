import React, { useState } from 'react';
import { Copy, KeyRound, Mail } from 'lucide-react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import FormField from '../ui/FormField';
import { contactService } from '../../services/contactService';
import { useToast } from '../../hooks/useToast';

const ROLES = {
  Member: 'Sees only their own tasks and the boards you share with them',
  Manager: 'Sees and changes every board and task'
};

/** Give a contact a login, send a new password link, or turn the login off. Mount it fresh for each contact. */
const LoginModal = ({ contact: opened, onClose, onChanged }) => {
  const { toast } = useToast();
  const [contact, setContact] = useState(opened);
  const [role, setRole] = useState(opened.user?.role || 'Member');
  const [loginEmail, setLoginEmail] = useState(opened.email || '');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const login = contact.user;
  const isAdmin = login?.role === 'Admin';

  const run = async (name, action) => {
    setBusy(name);
    setError('');
    try {
      const { data } = await action();
      setContact(data.contact);
      onChanged(data.contact);
      return data;
    } catch (err) {
      setError(err.message || 'That did not work. Try again.');
      return null;
    } finally {
      setBusy('');
    }
  };

  const give = async (sendEmail) => {
    const isNew = !login;
    const data = await run(sendEmail ? 'email' : 'link', () => contactService.giveLogin(contact._id, { role, sendEmail, ...(isNew ? { loginEmail: loginEmail.trim() } : {}) }));
    if (!data) return;
    setLink(data.link || '');
    if (sendEmail && data.link) {
      if (data.emailed) toast.success(`Email sent to ${data.contact.user.email}.`);
      else toast.error('The email could not be sent. Copy the link and send it yourself.');
    } else if (isNew) {
      toast.success(data.link ? 'Login made. Send them the link.' : 'This person already had a login. It now belongs to this contact.');
    }
  };

  const change = (changes) => run('change', () => contactService.updateLogin(contact._id, changes));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied.');
    } catch {
      toast.info('Select the link and copy it.');
    }
  };

  const roleField = (
    <FormField
      id="login-role"
      label="What this person may do"
      as="select"
      value={role}
      disabled={Boolean(busy)}
      helperText={ROLES[role]}
      onChange={async (event) => {
        const next = event.target.value;
        setRole(next);
        if (login && !await change({ role: next })) setRole(login.role);
      }}
    >
      {Object.keys(ROLES).map((name) => <option key={name}>{name}</option>)}
    </FormField>
  );

  return (
    <Modal isOpen onClose={onClose} title={`Login for ${contact.fullName}`} maxWidth="480px">
      <div className="login-manager">
        {error && <p className="modal-form-error" role="alert">{error}</p>}
        {!login && (
          <>
            <FormField
              id="login-email"
              label="Sign-in email"
              type="email"
              required
              value={loginEmail}
              disabled={Boolean(busy)}
              onChange={(event) => setLoginEmail(event.target.value)}
              helperText={`${contact.fullName}'s own address. They choose their own password.${contact.email && loginEmail.trim().toLowerCase() !== contact.email ? ` Alerts go to ${contact.email}.` : ''}`}
            />
            {roleField}
          </>
        )}
        {login && (
          <>
            <p>
              Signs in with <strong>{login.email}</strong>.{' '}
              {login.alertEmail && <>Alerts go to {login.alertEmail}. </>}
              {!login.isActive ? 'This login is turned off.' : login.lastLogin
                ? `Last signed in on ${new Date(login.lastLogin).toLocaleDateString()}.`
                : 'Has not signed in yet.'}
            </p>
            {isAdmin ? <p>This is an Admin login. It cannot be changed here.</p> : roleField}
          </>
        )}

        {link && (
          <div className="login-link">
            <label htmlFor="login-link">Link to choose a password. It works once, for 7 days.</label>
            <div>
              <input id="login-link" readOnly value={link} onFocus={(event) => event.target.select()} />
              <Button size="sm" icon={Copy} onClick={copy}>Copy</Button>
            </div>
            <small>Send it only to {contact.fullName}. Whoever has the link can use this login.</small>
          </div>
        )}

        {!isAdmin && (loginEmail.trim() || login) && (
          <div className="modal-actions-right">
            {login && (
              <Button variant="ghost" isLoading={busy === 'change'} disabled={Boolean(busy)} onClick={() => { setLink(''); change({ isActive: !login.isActive }); }}>
                {login.isActive ? 'Turn login off' : 'Turn login on'}
              </Button>
            )}
            {(!login || login.isActive) && (
              <>
                <Button variant="secondary" icon={Mail} isLoading={busy === 'email'} disabled={Boolean(busy)} onClick={() => give(true)}>
                  {login ? 'Email a link' : 'Make and email'}
                </Button>
                <Button icon={KeyRound} isLoading={busy === 'link'} disabled={Boolean(busy)} onClick={() => give(false)}>
                  {login ? 'New link' : 'Make login'}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default LoginModal;
