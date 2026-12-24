// node_modules에서 브라우저가 쓰는 파일만 public/vendor로 복사한다. (npm run vendor)
import { cpSync, mkdirSync } from 'node:fs';
const files = {
  'bootstrap/dist/css/bootstrap.min.css': 'bootstrap.min.css',
  'bootstrap/dist/js/bootstrap.bundle.min.js': 'bootstrap.bundle.min.js',
  'mediabunny/dist/bundles/mediabunny.min.cjs': 'mediabunny.min.js',
  '@mediabunny/mp3-encoder/dist/bundles/mediabunny-mp3-encoder.min.js': 'mediabunny-mp3-encoder.min.js',
  'browser-id3-writer/dist/browser-id3-writer.mjs': 'browser-id3-writer.js',
  'signalsmith-stretch/SignalsmithStretch.js': 'signalsmith-stretch.js',
  'pretendard/dist/web/variable/woff2/PretendardVariable.woff2': 'PretendardVariable.woff2',
};
mkdirSync('public/vendor', { recursive: true });
for (const [from, to] of Object.entries(files)) cpSync(`node_modules/${from}`, `public/vendor/${to}`);
console.log(`${Object.keys(files).length}개 파일을 public/vendor로 복사했습니다.`);
