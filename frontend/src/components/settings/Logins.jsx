import React, { useCallback, useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import Button from '../ui/Button';
import ErrorState from '../ui/ErrorState';
import FormField from '../ui/FormField';
import LoadingState from '../ui/LoadingState';
import Modal from '../ui/Modal';
import { userService } from '../../services/userService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';

const ROLES = {
  Member: 'Sees only their own tasks and the boards you share with them',
  Manager: 'Sees and changes every board and task',
  Admin: 'Like a Manager, and also changes logins, contacts and imports'
};
const stateOf = (user) => (!user.isActive ? 'Off' : user.lastLogin ? 'On' : 'On, not used yet');

const EditLogin = ({ user, onClose, onSaved }) => {
  const { toast } = useToast();
  const [email, setEmail] = useState(user.email);
  const [alertEmail, setAlertEmail] = useState(user.alertEmail || '');
  const [role, setRole] = useState(user.role);
  const [isActive, setIsActive] = useState(user.isActive);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const isNewEmail = email.trim().toLowerCase() !== user.email;
  const isChanged = isNewEmail || alertEmail.trim().toLowerCase() !== (user.alertEmail || '') || role !== user.role || isActive !== user.isActive;

  const run = async (name, action) => {
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message || 'That did not work. Try again.');
    }
    setBusy('');
  };

  const save = (event) => {
    event.preventDefault();
    void run('save', async () => {
      const { data } = await userService.updateLogin(user._id, { email: email.trim(), alertEmail: alertEmail.trim(), role, isActive });
      toast.success(`Login of ${data.user.name} saved.`);
      onSaved(data.user);
    });
  };

  const sendLink = () => run('link', async () => {
    const { message } = await userService.sendPasswordLink(user._id);
    toast.success(message);
  });

  return (
    <Modal isOpen onClose={onClose} title={`Login of ${user.name}`} maxWidth="480px">
      <form className="login-manager" onSubmit={save}>
        {error && <p className="modal-form-error" role="alert">{error}</p>}
        <FormField id="edit-login-email" label="Sign-in email" type="email" required value={email} disabled={Boolean(busy)} onChange={(event) => setEmail(event.target.value)} helperText="Their own address. They sign in with it, and links to choose a password go there." />
        <FormField id="edit-login-alerts" label="Send alerts to" type="email" placeholder="The sign-in email" value={alertEmail} disabled={Boolean(busy)} onChange={(event) => setAlertEmail(event.target.value)} helperText="Fill this in only when alerts go to another address. Several people can use the same one." />
        <FormField id="edit-login-role" label="What this person may do" as="select" value={role} disabled={Boolean(busy)} onChange={(event) => setRole(event.target.value)} helperText={ROLES[role]}>
          {Object.keys(ROLES).map((name) => <option key={name}>{name}</option>)}
        </FormField>
        <label className="login-switch">
          <input type="checkbox" checked={isActive} disabled={Boolean(busy)} onChange={(event) => setIsActive(event.target.checked)} /> This person can sign in
        </label>
        {isNewEmail && <p className="login-note">Their password stays the same. They are signed out and use the new address from now on.</p>}
        <div className="modal-actions-right">
          {user.isActive && (
            <Button variant="secondary" icon={Mail} isLoading={busy === 'link'} disabled={Boolean(busy) || isChanged} title={isChanged ? 'Save your changes first' : undefined} onClick={sendLink}>Email a password link</Button>
          )}
          <Button type="submit" isLoading={busy === 'save'} disabled={Boolean(busy) || !isChanged}>Save</Button>
        </div>
      </form>
    </Modal>
  );
};

/** Everyone who can sign in, for Admins. */
const Logins = () => {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      userService.invalidateCache();
      const { data } = await userService.getUsers();
      setUsers(data.users);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load the logins.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!users) return <LoadingState message="Loading the logins..." />;
  return (
    <section className="logins">
      <h3>Logins</h3>
      <p>Everyone who can sign in. Each person signs in with their own email address and password. Alerts can go to another address, also a shared one.</p>
      <ul>
        {users.map((user) => (
          <li key={user._id} className={user.isActive ? '' : 'is-off'}>
            <div><strong>{user.name}</strong><span>{user.email}</span>{user.alertEmail && <span>Alerts: {user.alertEmail}</span>}</div>
            <span>{user.role}</span>
            <span>{stateOf(user)}</span>
            {user._id === me?._id ? <span>You</span> : <Button size="sm" variant="secondary" aria-label={`Edit login of ${user.name}, ${user.email}`} onClick={() => setEditing(user)}>Edit</Button>}
          </li>
        ))}
      </ul>
      {editing && (
        <EditLogin
          key={editing._id}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setUsers((current) => current.map((user) => (user._id === saved._id ? saved : user)));
            // Stay open after turning a login on, so its password link can be sent
            setEditing(saved.isActive && !editing.isActive ? saved : null);
          }}
        />
      )}
    </section>
  );
};

export default Logins;
