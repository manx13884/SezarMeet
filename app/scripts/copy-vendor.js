import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'node_modules', 'livekit-client', 'dist');
const dstDir = path.join(rootDir, 'public', 'vendor');

const filesToCopy = [
  'livekit-client.umd.js',
  'livekit-client.e2ee.worker.js',
];

fs.mkdirSync(dstDir, { recursive: true });

for (const file of filesToCopy) {
  const src = path.join(srcDir, file);
  const dst = path.join(dstDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required LiveKit asset: ${src}`);
  }
  fs.copyFileSync(src, dst);
  const sizeKb = (fs.statSync(dst).size / 1024).toFixed(1);
  console.log(`Copied ${file} -> public/vendor/${file} (${sizeKb} KB)`);
}
