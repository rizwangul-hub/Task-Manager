import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { notificationService } from '../../services/notificationService';
import { useToast } from '../../hooks/useToast';

const ALERTS = [
  ['taskAssigned', 'A task is assigned to me', 'Also when I am removed from a task (bell only)'],
  ['mentions', 'Someone mentions me', 'With @my name in an update'],
  ['taskComments', 'Someone writes an update', 'On tasks I created or am assigned to'],
  ['taskStatusChanged', 'The status changes', 'On tasks I created or am assigned to'],
  ['taskDueDate', 'The due date changes', 'On tasks assigned to me'],
  ['overdueReminders', 'A task is due soon or overdue', 'On the reminder day of the task, and when the due day has passed. With email on, it also comes on WhatsApp while WhatsApp is connected']
];

const AlertPreferences = () => {
  const { toast } = useToast();
  const [preferences, setPreferences] = useState(null);
  const [channel, setChannel] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    notificationService.getPreferences()
      .then(({ data }) => { setPreferences(data.preferences); setChannel(data.emailChannel); })
      .catch((err) => setError(err.message || 'Could not load your alert settings.'));
  }, []);

  // Each switch saves at once
  const save = async (changes) => {
    const previous = preferences;
    setPreferences({ ...previous, ...changes, email: { ...previous.email, ...changes.email } });
    setSaving(true);
    try {
      const { data } = await notificationService.updatePreferences(changes);
      setPreferences(data.preferences);
    } catch (err) {
      setPreferences(previous);
      toast.error(err.message || 'Could not save your choice.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-card alert-preferences">
      <div className="card-header">
        <div className="card-header-title"><Bell size={18} className="card-title-icon" /><h3>What should you be told about?</h3></div>
      </div>
      {error && <p className="form-error-banner">{error}</p>}
      {!preferences && !error && <p>Loading...</p>}
      {preferences && (
        <>
          {channel && !channel.configured && <p className="form-error-banner">Email is not set up on the server, so only the bell works.</p>}
          <table>
            <thead><tr><th scope="col">Tell me when</th><th scope="col">Bell</th><th scope="col">Email</th></tr></thead>
            <tbody>
              {ALERTS.map(([key, label, detail]) => (
                <tr key={key}>
                  <th scope="row">{label}<small>{detail}</small></th>
                  <td><input type="checkbox" className="alert-switch" role="switch" aria-label={`${label}: bell`} checked={preferences[key]} disabled={saving} onChange={(event) => save({ [key]: event.target.checked })} /></td>
                  <td><input type="checkbox" className="alert-switch" role="switch" aria-label={`${label}: email`} checked={preferences.emailNotifications && preferences.email[key]} disabled={saving || !preferences.emailNotifications} onChange={(event) => save({ email: { [key]: event.target.checked } })} /></td>
                </tr>
              ))}
              <tr>
                <th scope="row">All emails<small>Switch off to get no alert emails at all</small></th>
                <td />
                <td><input type="checkbox" className="alert-switch" role="switch" aria-label="All emails" checked={preferences.emailNotifications} disabled={saving} onChange={(event) => save({ emailNotifications: event.target.checked })} /></td>
              </tr>
            </tbody>
          </table>
          <p className="alert-note">These choices are only yours. You are not told about changes you make yourself.</p>
        </>
      )}
    </div>
  );
};

export default AlertPreferences;
