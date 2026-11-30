// 배포용 정적 파일을 dist/ 에 모은다 (게임 실행에 필요한 것만). 사용: node tools/build.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
const SKIP = new Set([path.join('assets', 'jin', 'src'), path.join('assets', 'soo', 'src'), path.join('assets', 'gyu', 'src')]); // 원본 GIF 는 게임이 쓰지 않음

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
function copy(rel) {
  if (SKIP.has(rel)) return;
  const from = path.join(root, rel), to = path.join(out, rel);
  if (fs.statSync(from).isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) if (!name.startsWith('.')) copy(path.join(rel, name));
  } else fs.copyFileSync(from, to);
}
for (const rel of ['index.html', 'src', 'assets']) copy(rel);

// 1) 효과음 wav → mp3 (크기 약 1/5). ffmpeg 가 없으면 wav 그대로 둔다
const { execFileSync } = require('child_process');
function wavs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? wavs(path.join(dir, e.name)) : e.name.endsWith('.wav') ? [path.join(dir, e.name)] : []);
}
let sfxExt = '.wav';
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  for (const wav of wavs(path.join(out, 'assets', 'sfx'))) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-q:a', '3', wav.replace(/\.wav$/, '.mp3')]);
    fs.rmSync(wav);
  }
  sfxExt = '.mp3';
} catch (e) {
  console.warn('ffmpeg 없음: 효과음을 wav 그대로 배포합니다');
}

// 2) 버전을 빌드할 때 한 번만 정한다. 같은 배포 안에서는 주소가 같아 브라우저에 받아 둔 파일을 다시 쓴다
//    (개발용 index.html 은 그대로 매번 Date.now())
const version = Date.now().toString(36);
const htmlPath = path.join(out, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
const stamp = "window.ASSET_VERSION = String(Date.now());";
if (!html.includes(stamp)) throw new Error('index.html 에서 ASSET_VERSION 줄을 찾지 못함');
html = html.replace(stamp, `window.ASSET_VERSION = '${version}'; window.SFX_EXT = '${sfxExt}';`);
html = html.replace(/(assets\/fonts\/[^']+\.woff2)'/g, `$1?v=${version}'`);
fs.writeFileSync(htmlPath, html);

// 3) 캐시: 게임 파일은 모두 ?v= 가 붙어 있으니 1년 보관, index.html 은 매번 확인 (새 배포를 바로 받도록)
fs.writeFileSync(path.join(out, '_headers'), [
  '/', '  Cache-Control: no-cache',
  '/index.html', '  Cache-Control: no-cache',
  '/src/*', '  Cache-Control: public, max-age=31536000, immutable',
  '/assets/*', '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
console.log('dist/ ready (version ' + version + ', sfx ' + sfxExt + ')');
