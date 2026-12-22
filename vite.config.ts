import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import basicSsl from '@vitejs/plugin-basic-ssl';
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

/**
 * Dev server only: the detection worker loads MediaPipe's wasm glue from
 * public/wasm/ with import(). The dev server marks that request "?import" and
 * refuses to serve a public file as a module, so the worker failed and
 * detection quietly fell back to the main thread in `npm run dev`. Serve
 * those files as the plain static files they are, as the production build does.
 */
function servePublicWasmModules(): Plugin {
  return {
    name: 'taut-public-wasm-modules',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /\/wasm\/[^/?]+\.js\?import$/.test(req.url)) req.url = req.url.replace(/\?import$/, '');
        next();
      });
    },
  };
}

/**
 * Two pages: the landing page at / and the app at /play/. In the source the
 * app keeps index.html (so `npm run dev` still opens it at the root) and the
 * landing page is landing/index.html. The build puts each at its address;
 * every asset path is absolute, so the files can move.
 */
function landingAtRoot(): Plugin {
  return {
    name: 'taut-landing-at-root',
    apply: 'build',
    closeBundle() {
      mkdirSync('dist/play', { recursive: true });
      renameSync('dist/index.html', 'dist/play/index.html');
      renameSync('dist/landing/index.html', 'dist/index.html');
      if (readdirSync('dist/landing').length === 0) rmSync('dist/landing', { recursive: true });
    },
  };
}

// GitHub Pages serves the site from https://karim-atx.github.io/Music-Taut/,
// so every asset path must start with /Music-Taut/.
//
// `npm run dev:phone` (mode "phone", dev only): serves the dev copy over HTTPS
// on your local network, so a phone can open it and use its camera (phones only
// allow the camera on secure pages). It uses a self-signed certificate, so the
// phone shows a warning once. Never used by `npm run build`.
export default defineConfig(({ mode }) => {
  const phone = mode === 'phone';
  return {
    base: '/Music-Taut/',
    plugins: [contentSecurityPolicy(), servePublicWasmModules(), landingAtRoot(), ...(phone ? [basicSsl({ name: 'taut-dev-phone' })] : [])],
    ...(phone ? { server: { host: true, port: 5174, strictPort: true } } : {}),
    build: {
      target: 'es2022',
      rolldownOptions: { input: ['index.html', 'landing/index.html'] },
    },
    // The hand detection worker is an ES module worker (src/tracking/handLandmarker.ts).
    worker: {
      format: 'es',
    },
  };
});
