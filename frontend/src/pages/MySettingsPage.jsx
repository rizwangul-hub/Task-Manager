import React, { useState } from 'react';
import PageContainer from '../components/layout/PageContainer';
import Button from '../components/ui/Button';
import AlertPreferences from '../components/settings/AlertPreferences';
import { authService } from '../services/authService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';

/** Settings for members: their own login and alerts. */
const MySettingsPage = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [sending, setSending] = useState(false);

  const changePassword = async () => {
    setSending(true);
    try {
      await authService.requestPasswordLink(user.email);
      toast.success(`A link is on its way to ${user.email}.`);
    } catch (err) {
      toast.error(err.message || 'Could not send the email.');
    } finally {
      setSending(false);
    }
  };

  return (
    <PageContainer title="Settings">
      <section className="settings-card my-login">
        <div><strong>{user.name}</strong><small>{user.email}</small></div>
        <Button variant="secondary" size="sm" isLoading={sending} onClick={changePassword}>Change password by email</Button>
      </section>
      <AlertPreferences />
    </PageContainer>
  );
};

export default MySettingsPage;
