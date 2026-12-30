import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TimerContext } from './timerContextDef';
import { taskService } from '../services/taskService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { formatMinutesToHours } from '../utils/date';

/** The person's one running timer, shared by the top bar, the board and the task window. */
export const TimerProvider = ({ children }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const userId = user?._id;
  const [timer, setTimer] = useState(null);
  const [busy, setBusy] = useState(false);
  // Screens listen to this to refresh the total of the task that was stopped
  const [lastStopped, setLastStopped] = useState(null);

  // The server sends how long it has run, so a wrong clock on this device does not matter
  const receive = useCallback((value) => setTimer(value && { task: value.task, startedAt: Date.now() - value.elapsedMs }), []);
  const load = useCallback(() => taskService.getTimer().then((res) => receive(res.data.timer)).catch(() => {}), [receive]);

  useEffect(() => {
    if (!userId) return undefined;
    load();
    // It may have been started or stopped on another device
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      setTimer(null);
    };
  }, [userId, load]);

  const run = useCallback(async (request) => {
    setBusy(true);
    try {
      const { data } = await request();
      receive(data.timer);
      const { stopped } = data;
      if (stopped?.minutes) {
        setLastStopped(stopped);
        toast.success(`${formatMinutesToHours(stopped.minutes)} saved on "${stopped.title}".${stopped.isCapped ? ' A timer saves at most 24 hours; please check the time.' : ''}`);
      } else if (stopped) {
        toast.info('Under 30 seconds, so no time was saved.');
      }
    } catch (err) {
      toast.error(err.message || 'Could not change the timer.');
      load();
    } finally {
      setBusy(false);
    }
  }, [receive, load, toast]);

  const value = useMemo(() => ({
    timer,
    busy,
    lastStopped,
    start: (taskId) => run(() => taskService.startTimer(taskId)),
    stop: () => run(() => taskService.stopTimer())
  }), [timer, busy, lastStopped, run]);

  return <TimerContext.Provider value={value}>{children}</TimerContext.Provider>;
};

export default TimerProvider;
