// 把 dist/ 打包成单个可双击打开的 HTML（file:// 即可运行，无需本地服务器）：
//   - 内联 JS（module）与 CSS
//   - 内嵌示例曲 demo.mid（base64）
//   - 内嵌精简音色库 TimGM6mb.sf2（base64，约 8MB），保证离线也有声
// 用法：npm run build && node scripts/build-single.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const OUT_DIR = join(ROOT, 'release');
const OUT = join(OUT_DIR, 'MusicMotion.html');

const escScript = (s) => s.replace(/<\/script/gi, '<\\/script');
const b64 = (p) => readFileSync(p).toString('base64');

let html = readFileSync(join(DIST, 'index.html'), 'utf8');

// 1) 内联 JS：<script type="module" crossorigin src="./assets/index-xxx.js"></script>
const scriptRe = /<script\b[^>]*\bsrc="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/g;
let inlined = 0;
html = html.replace(scriptRe, (_m, rel) => {
  const code = escScript(readFileSync(join(DIST, rel), 'utf8'));
  inlined++;
  return `<script type="module">\n${code}\n</script>`;
});
if (inlined !== 1) throw new Error(`expected exactly 1 main module script, inlined ${inlined}`);

// 2) 内联 CSS：<link rel="stylesheet" ... href="./assets/xxx.css">
html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g, (_m, rel) => {
  const css = readFileSync(join(DIST, rel), 'utf8');
  return `<style>\n${css}\n</style>`;
});
// 去掉可能存在的 modulepreload（单文件里不需要）
html = html.replace(/<link\b[^>]*rel="modulepreload"[^>]*>\s*/g, '');

// 3) 内嵌数据节点：放在 </body> 之前
const demoPath = join(DIST, 'demo', 'demo.mid');
const sf2Path = join(DIST, 'soundfonts', 'TimGM6mb.sf2');
if (!existsSync(demoPath)) throw new Error('missing dist/demo/demo.mid');
if (!existsSync(sf2Path)) throw new Error('missing dist/soundfonts/TimGM6mb.sf2');

const dataNodes =
  `<script id="mm-inline-demo" type="text/plain">${b64(demoPath)}</script>\n` +
  `<!-- 第三方素材说明（不适用 MITNC-1.0）：下面的 #mm-inline-sf2 内嵌 TimGM6mb.sf2（TimGM6mb v1.1，Tim Brechbill，GPL-2.0-or-later）。\n` +
  `     该音色数据仍按 GPL-2.0-or-later 授权，MITNC-1.0 的排除条款不适用于它；许可全文见本页 #mm-third-party-license 或 third_party/soundfonts/TimGM6mb.sf2.LICENSE.txt。 -->\n` +
  `<script id="mm-inline-sf2" type="text/plain">${b64(sf2Path)}</script>\n`;
html = html.replace('</body>', `${dataNodes}</body>`);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, html, 'utf8');

// 4) 自检：不能残留对本地资源的引用
const leftover = [...html.matchAll(/(?:src|href)="(\.\/[^"]+|\/assets\/[^"]+)"/g)].map((m) => m[1]);
if (leftover.length) throw new Error('external refs remain: ' + leftover.join(', '));

const mb = (statSync(OUT).size / 1048576).toFixed(2);
console.log(`single-file HTML -> ${OUT} (${mb} MB, js inlined=${inlined})`);