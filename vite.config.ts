import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {visualizer} from 'rollup-plugin-visualizer';
import {renderDeviceDiscovery} from './scripts/build-device-discovery.mjs';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'device-discovery-page',
        apply: 'serve',
        configureServer(server) {
          // The SPA fallback would start a second signed-in app in the hidden
          // call frame. Serve the same standalone document as a built release.
          const page = renderDeviceDiscovery(server.config.publicDir);
          server.middlewares.use((req, res, next) => {
            if (req.url?.split('?')[0] !== '/device-discovery.html') return next();
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(page);
          });
        },
      },
      ...(process.env.ANALYZE === 'true' ? [visualizer({ filename: './dist/stats.html', open: false, gzipSize: true, brotliSize: true })] : []),
      {
        name: 'random-device-adaptation',
        configureServer(server) {
          server.middlewares.use('/random-adaptive-media.js', (_req, res) => {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(fs.readFileSync(path.resolve(import.meta.dirname, 'src/services/adaptiveMedia.js')));
          });
        },
        closeBundle(error?: Error) {
          if (!error && fs.existsSync(path.resolve(import.meta.dirname, 'dist')))
            fs.copyFileSync(path.resolve(import.meta.dirname, 'src/services/adaptiveMedia.js'), path.resolve(import.meta.dirname, 'dist/random-adaptive-media.js'));
        }
      },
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /node_modules[\\/]react(?:-dom)?[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify —file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
