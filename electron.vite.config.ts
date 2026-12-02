import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

/** Inline `*.glb?inline` imports as base64 data URLs (the renderer has no file access and its CSP blocks data: fetches). */
function glbInline() {
  return {
    name: 'periphy-glb-inline',
    enforce: 'pre' as const,
    load(id: string) {
      if (!id.endsWith('.glb?inline')) return null;
      const bytes = readFileSync(id.slice(0, -'?inline'.length));
      return `export default ${JSON.stringify(`data:model/gltf-binary;base64,${bytes.toString('base64')}`)};`;
    }
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // 3D models (Blender exports) are inlined: import url from './assets/honeycomb.glb?inline' gives a base64 data URL.
    plugins: [react(), glbInline()]
  }
});
