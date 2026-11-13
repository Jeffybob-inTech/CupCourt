import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function validatePublishableKey(key: string | undefined) {
  if (!key) return;
  let role: unknown;
  if (key.split('.').length === 3) {
    try {
      role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role;
    } catch {
      throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY is malformed.');
    }
  }
  if (key.startsWith('sb_secret_') || (role && role !== 'anon')) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must be a public publishable key or legacy anon key.');
  }
}

export default defineConfig(({ mode }) => {
  validatePublishableKey(loadEnv(mode, process.cwd()).VITE_SUPABASE_PUBLISHABLE_KEY);
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['cup-icon.svg', 'cup-192.png', 'cup-512.png'],
        workbox: {
          navigateFallback: '/index.html',
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,png,webp,woff2,svg}'],
        },
        manifest: {
          id: '/',
          name: 'Cup Court · Unfiltered',
          short_name: 'Cup Court',
          description: 'A shared-phone party card game.',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          background_color: '#15112b',
          theme_color: '#15112b',
          icons: [
            { src: '/cup-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/cup-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ],
        },
      }),
    ],
  };
});
