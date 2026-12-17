import { defineConfig, type Plugin } from 'vite';

/**
 * Content-Security-Policy: the browser refuses to load or send anything to
 * any server other than this site. This enforces "no third-party requests at
 * runtime" (CLAUDE.md). It matters because @mediapipe/tasks-vision 1.4.0 has a
 * built-in usage logger that POSTs to https://odml.pa.googleapis.com/v1/log
 * every 60 s; with connect-src 'self' that request is blocked before it leaves.
 *
 * 'wasm-unsafe-eval' lets the bundled MediaPipe wasm compile; blob: covers the
 * recorder's download link and MediaPipe internals; mediastream: is the camera.
 */
function csp(dev: boolean): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    // Vite injects <style> tags in dev; built CSS is a file.
    `style-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
    "img-src 'self' data: blob:",
    "media-src 'self' blob: mediastream:",
    "font-src 'self'",
    // Dev server hot reload uses a websocket on the same host.
    `connect-src 'self' blob: data:${dev ? ' ws: wss:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}

function contentSecurityPolicy(): Plugin {
  let dev = false;
  return {
    name: 'taut-csp',
    configResolved(config) {
      dev = config.command === 'serve' && !config.isProduction;
    },
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(dev) },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

// GitHub Pages serves the site from https://karim-atx.github.io/Music-Taut/,
// so every asset path must start with /Music-Taut/.
export default defineConfig({
  base: '/Music-Taut/',
  plugins: [contentSecurityPolicy()],
  build: {
    target: 'es2022',
  },
  // The hand detection worker is an ES module worker (src/tracking/handLandmarker.ts).
  worker: {
    format: 'es',
  },
});
