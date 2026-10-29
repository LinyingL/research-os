import { mkdir, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
await Promise.all(['index.html', 'app.css'].map(name => copyFile('src/' + name, 'dist/' + name)));
await build({ entryPoints: ['src/app.js'], bundle: true, outfile: 'dist/app.js', format: 'iife', target: 'chrome109', minify: true,
  define: { __RESEARCHOS_TEST__: process.argv.includes('--test') ? 'true' : 'false' } });
