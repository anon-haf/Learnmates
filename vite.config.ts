import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import path from 'path';

const runningUnderVercelDev = Boolean(process.env.VERCEL && process.env.PORT);

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiBase = env.API_BASE_URL || 'https://api.learnmates.org';
  const apiSecret = env.API_SHARED_SECRET || '';

  return {
    plugins: [
      react(),
      svgr({
        // Import SVGs as React components only when the `?react` suffix is used.
        // Plain `import x from './foo.svg'` still returns the URL — no breaking changes.
        include: '**/*.svg?react',
        svgrOptions: {
          // Use currentColor + inherit sizing so it drops in next to the parent's text color.
          icon: true,
        },
      }),
    ],
    server: {
      port: 5173,
      strictPort: true,
      proxy: runningUnderVercelDev
        ? undefined
        : {
            '/api/ask': {
              target: apiBase,
              changeOrigin: true,
              rewrite: (requestPath: string) => requestPath.replace(/^\/api/, ''),
              configure: (proxy) => {
                proxy.on('proxyReq', (proxyReq, req) => {
                  if (req.headers['x-learnmates-feature'] === 'topical-explanation') {
                    proxyReq.path = '/ask/topical-explanation';
                  }
                });
              },
              headers: {
                'X-API-Key': apiSecret,
              },
            },
          },
    },
    optimizeDeps: {
      exclude: ['lucide-react'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            // Shared by the whole app. Left unassigned, Rollup folded clsx into the
            // pdf.js chunk, so every page had to download pdf.js to get it.
            if (/\/node_modules\/(clsx|class-variance-authority)\//.test(id)) {
              return 'react-vendor';
            }
            if (id.includes('react-dom') || id.includes('react-router-dom') || id.includes('/node_modules/react/')) {
              return 'react-vendor';
            }
            if (id.includes('framer-motion') || id.includes('motion-dom')) {
              return 'motion-vendor';
            }
            if (id.includes('@supabase/')) {
              return 'supabase-vendor';
            }
            if (id.includes('pdf-lib') || id.includes('@pdf-lib/')) {
              return 'pdf-lib-vendor';
            }
            if (id.includes('pdfjs-dist') || id.includes('react-pdf')) {
              return 'pdfjs-vendor';
            }
            if (id.includes('katex')) {
              return 'katex-vendor';
            }
            if (id.includes('lucide-react') || id.includes('phosphor-react') || id.includes('@phosphor-icons/')) {
              return 'icons-vendor';
            }
            return undefined;
          },
        },
      },
    },
  };
});
