import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { dedupe: ['react', 'react-dom', 'three'] },
  server: { watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022' },
});
