import { fileURLToPath } from 'node:url';
const resolve = (_: string, file: string) => fileURLToPath(new URL(file, import.meta.url));
import { defineConfig } from 'vite';

// Served from GitHub Pages at https://<user>.github.io/lss_owlbear_inr/
export default defineConfig({
    base: process.env.BASE_PATH || '/lss_owlbear_inr/',
    build: {
        rollupOptions: {
            input: {
                popover: resolve(__dirname, 'index.html'),
                background: resolve(__dirname, 'background.html'),
                bind: resolve(__dirname, 'bind.html'),
                callback: resolve(__dirname, 'callback.html'),
                dup: resolve(__dirname, 'dup.html'),
                lib: resolve(__dirname, 'lib.html'),
            },
        },
    },
});
