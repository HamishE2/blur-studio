import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({base:'./', plugins:[tailwindcss()], resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}}, esbuild:{jsx:'automatic'}, build:{assetsInlineLimit:10000000,cssCodeSplit:false,modulePreload:false,rollupOptions:{output:{inlineDynamicImports:true}}}});
