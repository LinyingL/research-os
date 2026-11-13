import { mkdir, copyFile, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
await Promise.all(['index.html', 'app.css'].map(name => copyFile('src/' + name, 'dist/' + name)));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
await build({ entryPoints: ['src/app.js'], bundle: true, outfile: 'dist/app.js', format: 'iife', target: 'chrome109', minify: true,
  define: { __RESEARCHOS_TEST__: process.argv.includes('--test') ? 'true' : 'false', __RESEARCHOS_VERSION__: JSON.stringify(version) } });
