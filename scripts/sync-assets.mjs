// 把 third_party/soundfonts 里的第三方音色库复制到 public/soundfonts（构建输入，不入库）。
// 由 predev / prebuild 自动调用；也可手动 `npm run assets`。
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'third_party', 'soundfonts');
const DST = join(ROOT, 'public', 'soundfonts');

if (!existsSync(SRC)) {
  console.warn('[assets] third_party/soundfonts 不存在，跳过复制');
  process.exit(0);
}
mkdirSync(DST, { recursive: true });
let copied = 0;
for (const name of readdirSync(SRC)) {
  // 音色库（.sf2/.sf3）连同伴随的许可文本（*.LICENSE.txt）一起同步
  if (!/\.(sf2|sf3|LICENSE\.txt)$/i.test(name)) continue;
  const s = join(SRC, name);
  const d = join(DST, name);
  if (existsSync(d) && statSync(d).size === statSync(s).size) continue;
  copyFileSync(s, d);
  copied++;
  console.log(`[assets] ${name} -> public/soundfonts/`);
}
if (!copied) console.log('[assets] public/soundfonts 已是最新');