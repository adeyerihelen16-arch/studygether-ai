import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Expose ONLY the two public Supabase client variables (URL & anon key)
  // even when deployments supply SUPABASE_URL / SUPABASE_ANON_KEY without the VITE_ prefix.
  // Never expose service role keys, Flutterwave keys, or Gemini keys to the browser.
  const publicSupabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || '';
  const publicSupabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
  const publicSiteUrl = env.VITE_SITE_URL || env.SITE_URL || '';
  const publicApiBaseUrl = env.VITE_API_BASE_URL || '';

  return {
    define: {
      __SG_SUPABASE_URL__: JSON.stringify(publicSupabaseUrl),
      __SG_SUPABASE_ANON_KEY__: JSON.stringify(publicSupabaseAnonKey),
      __SG_SITE_URL__: JSON.stringify(publicSiteUrl),
      __SG_API_BASE_URL__: JSON.stringify(publicApiBaseUrl),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', '@supabase/supabase-js'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
