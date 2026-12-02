// Copies the files the site serves into dist/ (the folder Amplify publishes).
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const name of ['index.html', 'favicon.ico', 'src', 'fonts']) cpSync(join(root, name), join(dist, name), { recursive: true });
console.log('dist/ ready');
