import { defineConfig, type Plugin } from 'vite';

// ADR-028: /embed/{artifactId} is a second page. The API serves it from wwwroot in production; this does the same in dev.
const embedRoute: Plugin = {
  name: 'drp-embed-route',
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const incoming = request as unknown as { url?: string };
      if (incoming.url && /^\/(?:embed\/[^/?#]+|p\/drpl_[A-Za-z0-9_-]{43})(?:[?#].*)?$/.test(incoming.url)) incoming.url = '/embed.html';
      next();
    });
  },
};

export default defineConfig({
  plugins: [embedRoute],
  // Both pages are built into dist; paths are relative to this app's folder (the Vite root).
  build: { rollupOptions: { input: { main: 'index.html', embed: 'embed.html' } } },
  server: { proxy: { '/v1': 'http://127.0.0.1:5050', '/health': 'http://127.0.0.1:5050', '/docs': 'http://127.0.0.1:5050', '/.well-known': 'http://127.0.0.1:5050' } },
});
