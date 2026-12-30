import React, { useEffect, useState } from 'react';

/** The start screen. index.html shows the same one (with its styles) before the app's code has loaded. */
const AppLoading = () => {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), 8000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="app-loading" role="status">
      <img src="/app-icon-192.png" alt="" width="96" height="96" />
      <strong>Task Manager</strong>
      <div className="app-loading-bar" />
      <span>{isSlow ? 'Still loading. Check your internet connection.' : 'Loading your work...'}</span>
    </div>
  );
};

export default AppLoading;
