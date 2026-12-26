# 第三方组件与素材许可说明

本项目**原创代码与原创素材**以 **MIT + NO CLAUDE License（MITNC-1.0，`LicenseRef-MITNC-1.0`）** 发布，全文见根目录 [`LICENSE`](LICENSE)。
它是 **源码可见许可（source-available），不是 OSI 认可的开源许可**：授权给除 Anthropic 及其关联方之外的所有人；被排除主体的定义、排除用途与终止条款见 `LICENSE` 第 2 节。

**MITNC-1.0 仅覆盖本项目作者（hmchenq）原创的部分。** 仓库中随附的第三方素材与依赖分别遵循它们自己的许可，MITNC-1.0 的排除条款不适用于这些第三方作品，也无法限制其原作者已授予任何人的权利。

## 随仓库分发的第三方素材（`third_party/`，不适用 MITNC-1.0）

| 文件 | 作品 / 作者 | 许可 | 说明 |
| --- | --- | --- | --- |
| `third_party/soundfonts/TimGM6mb.sf2` | TimGM6mb v1.1，Tim Brechbill | GPL-2.0-or-later | 6 MB 精简 General MIDI 音色库，原为 Timidity++ 默认音色。取自 Debian 软件包 `timgm6mb-soundfont` 1.3-5（上游：<https://github.com/arbruijn/TimGM6mb>）。许可全文：`third_party/soundfonts/TimGM6mb.sf2.LICENSE.txt`。**该文件（及单文件 HTML 中内嵌的该音色数据部分）仍按 GPL 授权，MITNC-1.0 的排除主体也可按 GPL 使用它。** |
| `third_party/soundfonts/GeneralUser-GS.sf2` | GeneralUser GS v2.0.3，S. Christian Collins | GeneralUser GS License v2.0 | 允许免费用于个人或商业音乐创作，并可在软件项目中自由使用、修改与随软件再分发（保留声明）。官网：<https://schristiancollins.com/generaluser.php>。许可全文：`third_party/soundfonts/GeneralUser-GS.sf2.LICENSE.txt`。**该许可不禁止任何主体使用本音色库。** |

`public/soundfonts/` 不入库，由 `scripts/sync-assets.mjs` 在 `npm run dev` / `npm run build` 前自动从 `third_party/soundfonts/` 同步；构建出的 `dist/`、单文件 HTML 与 exe 因而会包含上述音色库及其许可文本。若你不希望分发 GPL 音色库，请自行删除 `third_party/soundfonts/TimGM6mb.sf2` 并调整构建（例如改用不含它的音色或外部音源）。

## 原创素材

| 文件 | 作者 | 许可 | 说明 |
| --- | --- | --- | --- |
| `public/demo/demo.mid` | 由 `scripts/make-demo.mjs` 程序生成 | MITNC-1.0 | 无第三方版权。 |
| `app-icon.png`、`src-tauri/icons/*`、`docs/screenshots/*` | 本项目作者 | MITNC-1.0 | 由本项目脚本/程序生成或截取。 |

## 前端运行时依赖（`package.json` → `package-lock.json`）

这些依赖按各自的原许可分发，MITNC-1.0 不改变其许可；构建物中保留了必要的版权与许可声明。

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| [mediabunny](https://github.com/Vanilagy/mediabunny) | MPL-2.0 | MP4 封装（WebCodecs 输出） |
| @mediabunny/aac-encoder | MPL-2.0 | AAC 声轨编码备用实现 |
| [spessasynth_core](https://github.com/spessasus/SpessaSynth) | Apache-2.0 | SoundFont（SF2）离线合成 |
| [@tonejs/midi](https://github.com/Tonejs/Midi) | MIT | MIDI 解析 |
| [@tauri-apps/api](https://github.com/tauri-apps/tauri) | Apache-2.0 OR MIT | 桌面壳前端接口 |

开发/构建工具：Vite（MIT）、TypeScript（Apache-2.0）、Vitest（MIT）、puppeteer-core（Apache-2.0）、@tauri-apps/cli（Apache-2.0 OR MIT）。

> 注意：MPL-2.0 是文件级弱著佐权，若修改了 mediabunny 的源文件并分发，须按 MPL-2.0 提供该文件的源码；Apache-2.0 / MIT 组件须保留各自的版权与许可声明。这些都属于第三方依赖自身的义务，与 MITNC-1.0 并行。

## 桌面端（Rust，`src-tauri/Cargo.toml` → `Cargo.lock`）

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| [tauri](https://github.com/tauri-apps/tauri) v2 | Apache-2.0 OR MIT | 桌面窗口 / WebView2 壳 |
| [midir](https://github.com/Boddlnagg/midir) | MIT | Windows 原生 MIDI 输入输出（winmm） |
| serde / serde_json | Apache-2.0 OR MIT | 命令参数与事件序列化 |

完整间接依赖及版本以 `Cargo.lock` 为准，许可可在 crates.io 或 `cargo metadata` 查询。

## 许可文本的随附位置

- 仓库根目录 `LICENSE`（MITNC-1.0 全文）与 `third_party/soundfonts/*.LICENSE.txt`；
- 构建出的 `dist/index.html` 与单文件 HTML：内嵌 `#mm-license`（MITNC-1.0 全文）与 `#mm-third-party-license`（两个音色库的许可全文）；
- 单文件 HTML 另在 `<script id="mm-inline-sf2">` 上方附有该音色库的第三方许可说明；界面右下「许可」分组亦有简述。
- 桌面 exe 的前端页面同上（随 `dist/` 一并嵌入）；`dist/soundfonts/` 也带有 `*.LICENSE.txt`。