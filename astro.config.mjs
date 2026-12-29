import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { config } from './src/config.ts';

// https://astro.build/config
export default defineConfig({
  site: config.siteUrl,
  compressHTML: true,
  integrations: [sitemap()],
  vite: {
    plugins: [tailwindcss()],
    build: { cssTarget: ['safari16.4', 'chrome111', 'firefox114'] },
  },
});
