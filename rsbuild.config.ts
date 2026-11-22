import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import tailwindcss from '@tailwindcss/postcss';

export default defineConfig({
  plugins: [pluginReact()],
  source: { entry: { index: './src/main.tsx' } },
  // Express parses request bodies before serving frontend assets.
  dev: { lazyCompilation: false },
  html: { template: './index.html' },
  tools: {
    postcss: (_, { addPlugins }) => addPlugins(tailwindcss()),
  },
});
