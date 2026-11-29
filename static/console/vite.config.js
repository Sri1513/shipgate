import { defineConfig } from 'vite';

// Spike Console build: output lands in static/console/build/, which the
// Forge manifest's `console` resource already points at. base './' keeps
// the built asset URLs relative so they resolve inside the Jira iframe.
export default defineConfig({
  base: './',
  build: {
    outDir: 'build',
    emptyOutDir: true,
  },
});
