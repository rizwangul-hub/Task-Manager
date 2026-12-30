import { useSyncExternalStore } from 'react';
import { getInstallState, onInstallChange } from '../utils/installPrompt';

const agent = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = isIOS && !/CriOS|FxiOS|EdgiOS/i.test(agent);
const isPhone = isIOS || /Android/i.test(agent);

export const usePwaInstall = () => {
  const { prompt, isInstalled } = useSyncExternalStore(onInstallChange, getInstallState);
  return {
    canPrompt: Boolean(prompt),
    isInstalled,
    // Already open as an app
    isStandalone: window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    isIOS,
    isSafari,
    isPhone
  };
};

export default usePwaInstall;
