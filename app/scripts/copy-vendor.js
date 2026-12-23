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

// Wrap self-contained chess.js CJS build into a CSP-safe browser global (window.ChessJS)
const chessSrc = path.join(rootDir, 'node_modules', 'chess.js', 'dist', 'cjs', 'chess.js');
const chessDst = path.join(dstDir, 'chess.umd.js');
if (!fs.existsSync(chessSrc)) {
  throw new Error(`Missing required chess.js asset: ${chessSrc}`);
}
const chessCode = fs.readFileSync(chessSrc, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '');
const wrapped = `/* chess.js browser wrapper (BSD-2-Clause) — local vendor bundle, zero external CDN */\n(function (global) {\n  var exports = {};\n  var module = { exports: exports };\n${chessCode}\n  global.ChessJS = module.exports;\n})(typeof window !== 'undefined' ? window : globalThis);\n`;
fs.writeFileSync(chessDst, wrapped, 'utf8');
console.log(`Built chess.umd.js -> public/vendor/chess.umd.js (${(fs.statSync(chessDst).size / 1024).toFixed(1)} KB)`);
