const fs = require('node:fs');
const path = require('node:path');

const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..');
const webPublic = path.join(repoRoot, 'app', 'public');
const targetDir = path.join(desktopDir, 'src', 'shared');

const files = [
  ['vendor/livekit-client.umd.js', 'vendor/livekit-client.umd.js'],
  ['vendor/livekit-client.e2ee.worker.js', 'vendor/livekit-client.e2ee.worker.js'],
  ['vendor/chess.umd.js', 'vendor/chess.umd.js'],
  ['js/theme.js', 'js/theme.js'],
  ['js/ui-controls.js', 'js/ui-controls.js'],
  ['js/features.js', 'js/features.js'],
  ['js/e2ee.js', 'js/e2ee.js'],
  ['js/transport.js', 'js/transport.js'],
  ['js/turn-room.js', 'js/turn-room.js'],
  ['js/whiteboard.js', 'js/whiteboard.js'],
  ['js/chess.js', 'js/chess.js'],
  ['js/hub.js', 'js/hub.js'],
  ['js/clock.js', 'js/clock.js'],
  ['clocks/vintage.webp', 'clocks/vintage.webp'],
  ['clocks/bronze.webp', 'clocks/bronze.webp'],
  ['clocks/quartz.webp', 'clocks/quartz.webp'],
  ['clocks/school.webp', 'clocks/school.webp'],
  ['clocks/yinyang.webp', 'clocks/yinyang.webp'],
  ['clocks/oak.webp', 'clocks/oak.webp'],
  ['fonts/Vazirmatn-Regular.ttf', 'fonts/Vazirmatn-Regular.ttf'],
  ['fonts/Vazirmatn-Bold.ttf', 'fonts/Vazirmatn-Bold.ttf'],
];

for (const [srcRel, dstRel] of files) {
  const src = path.join(webPublic, srcRel);
  const dst = path.join(targetDir, dstRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing shared source asset: ${src}. Run "npm run copy-vendor" inside app/ first.`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  const kb = (fs.statSync(dst).size / 1024).toFixed(1);
  console.log(`Synced ${srcRel} -> desktop/src/shared/${dstRel} (${kb} KB)`);
}
