import React, { useState } from 'react';
import { CheckCircle2, Download } from 'lucide-react';
import IosInstallModal from './IosInstallModal';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { askToInstall } from '../../utils/installPrompt';

/** Install button for the login page. Hidden inside the installed app. */
const InstallApp = () => {
  const { canPrompt, isInstalled, isStandalone, isIOS, isSafari, isPhone } = usePwaInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [showSteps, setShowSteps] = useState(false);

  if (isStandalone) return null;
  if (isInstalled) {
    return <p className="install-done" role="status"><CheckCircle2 size={18} /> Installed. Open Task Manager from your {isPhone ? 'home screen' : 'desktop or Start menu'}.</p>;
  }

  const install = () => {
    if (canPrompt) askToInstall().catch(() => setShowSteps(true));
    else if (isIOS) setShowIosGuide(true);
    else setShowSteps(true);
  };

  return (
    <div className="install-app">
      <button type="button" onClick={install}>
        <img src="/app-icon-192.png" alt="" width="44" height="44" />
        <span><strong>Install the app</strong><small>Opens full screen from its own icon</small></span>
        <Download size={20} />
      </button>
      {showSteps && !canPrompt && (
        <p role="status">
          {isPhone
            ? <>Open your browser&apos;s menu (<strong>⋮</strong>) and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</>
            : <>In Chrome or Edge, press the install icon at the right end of the address bar.</>}
          {' '}If it is not there, the app may already be installed: look for its icon.
        </p>
      )}
      <IosInstallModal isOpen={showIosGuide} onClose={() => setShowIosGuide(false)} isSafari={isSafari} />
    </div>
  );
};

export default InstallApp;
