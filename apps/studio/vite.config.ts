import { defineConfig } from 'vite';
export default defineConfig({ server: { proxy: { '/v1': 'http://127.0.0.1:5050', '/health': 'http://127.0.0.1:5050', '/docs': 'http://127.0.0.1:5050', '/.well-known': 'http://127.0.0.1:5050' } } });
