import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

// D4: web 5273 and API 4100, so Net Dojo can run beside Kube Dojo on its own ports.
export const WEB_PORT = 5273;
export const API_TARGET = 'http://127.0.0.1:4100';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: WEB_PORT,
    strictPort: true,
    // DNS rebinding: only loopback names may reach the dev server (docs/ARCHITECTURE.md threat table).
    allowedHosts: ['127.0.0.1', 'localhost'],
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        // No ws: true. Vite skips allowedHosts on upgrades and changeOrigin rewrites Host, so a ws proxy
        // would bypass both Host checks (security review r1). The phase 4 terminal must check Origin itself.
      },
    },
  },
});
