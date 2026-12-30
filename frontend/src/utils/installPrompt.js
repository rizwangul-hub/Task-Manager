// The browser offers the install window once, often before the login page is on screen.
// main.jsx loads this file first, so the offer is kept until someone presses Install.
let state = { prompt: null, isInstalled: false };
const listeners = new Set();
const set = (changes) => {
  state = { ...state, ...changes };
  listeners.forEach((listener) => listener());
};

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  set({ prompt: event, isInstalled: false });
});
window.addEventListener('appinstalled', () => set({ prompt: null, isInstalled: true }));

export const getInstallState = () => state;
export const onInstallChange = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the browser's install window. It can be used only once. */
export const askToInstall = async () => {
  const { prompt } = state;
  if (!prompt) return;
  set({ prompt: null });
  await prompt.prompt();
};
