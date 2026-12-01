import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');

  return {
    // 5174 so it can run beside the app on 5173
    server: {
      port: 5174,
      /**
       * The panel talks to a same-origin /api, which is what it does in production too.
       * In dev that origin is Vite, so it forwards to the backend here — one code path
       * instead of a build that only works with a hardcoded localhost URL.
       */
      proxy: { '/api': { target: env.VITE_DEV_API || 'http://localhost:3580', changeOrigin: true } },
    },
    build: { target: 'es2022' },
  };
});
