/**
 * CommonJS wrapper for ESM entry point.
 * LiteSpeed Passenger uses require() to load startup files,
 * which is incompatible with ES modules using top-level await.
 * This wrapper uses dynamic import() to bridge the gap.
 */
(async function () {
  await import('./src/server.js');
})();
