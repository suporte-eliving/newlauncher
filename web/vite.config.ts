import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL || 'http://localhost:3333',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('@phosphor-icons')) return 'phosphor';
            if (id.includes('motion') || id.includes('framer-motion')) return 'motion';
            if (id.includes('lucide-react')) return 'icons';
            if (id.includes('qrcode')) return 'qrcode';
            if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/')) {
              return 'react';
            }
          }
          if (id.includes('/src/pages/landing/') || id.includes('\\src\\pages\\landing\\')) {
            return 'landing-site';
          }
          if (id.includes('/src/pages/master/') || id.includes('\\src\\pages\\master\\')) {
            return 'master-panel';
          }
          if (id.includes('/src/pages/partner/') || id.includes('\\src\\pages\\partner\\')) {
            return 'partner-panel';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
});
