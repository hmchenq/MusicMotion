import { defineConfig } from 'vite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * 把根目录 LICENSE（MITNC-1.0）与 third_party 音色库许可文本注入 HTML 的
 * <script type="text/plain"> 节点，随页面/导出物一起分发（满足许可的 “随副本附带” 要求）。
 * 不显示在界面上，也不会被执行。
 */
function licenseNoticesPlugin() {
  return {
    name: 'musicmotion-license-notices',
    transformIndexHtml(html: string) {
      const safe = (s: string) => s.replace(/<\/script/gi, '<\\/script');
      const main = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
      let third = '';
      const dir = join(ROOT, 'third_party', 'soundfonts');
      if (existsSync(dir)) {
        for (const f of readdirSync(dir).filter((n) => /\.LICENSE\.txt$/i.test(n)).sort()) {
          third += `\n\n==================== ${f} ====================\n` + readFileSync(join(dir, f), 'utf8');
        }
      }
      const nodes =
        `<script id="mm-license" type="text/plain">\n${safe(main)}\n</script>\n` +
        (third
          ? `<script id="mm-third-party-license" type="text/plain">\n第三方素材许可（不适用 MITNC-1.0，各自遵循下列许可）：\n${safe(third)}\n</script>\n`
          : '');
      return html.replace('</body>', `${nodes}</body>`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [licenseNoticesPlugin()],
  server: { port: 5183, strictPort: false },
  build: { target: 'es2022', sourcemap: false },
  optimizeDeps: { exclude: ['spessasynth_core'] },
});