# third_party/ — 第三方素材（不适用 MITNC-1.0）

本目录下的文件归各自的作者所有，**不适用**本项目根目录 `LICENSE` 中的 MIT + NO CLAUDE License（MITNC-1.0），
而是分别遵循它们自己的许可。`LICENSE` 中的 Excluded Party 限制不适用于这些第三方素材。

| 文件 | 作者 / 版本 | 许可 | 许可文件 |
| --- | --- | --- | --- |
| `soundfonts/TimGM6mb.sf2` | TimGM6mb v1.1，Tim Brechbill | GPL-2.0-or-later | `soundfonts/TimGM6mb.sf2.LICENSE.txt` |
| `soundfonts/GeneralUser-GS.sf2` | GeneralUser GS v2.0.3，S. Christian Collins | GeneralUser GS License v2.0 | `soundfonts/GeneralUser-GS.sf2.LICENSE.txt` |

说明：

- 两个 `.sf2` 文件仍在仓库里，是为了让克隆后可以离线构建（`npm run build` 会由 `scripts/sync-assets.mjs` 复制到不入库的 `public/soundfonts/`）。
- **TimGM6mb.sf2 是 GPL-2.0-or-later**：它（以及内嵌了它的单文件 HTML 发布物中的该音色数据部分）仍然按 GPL 授权，任何人都可以按 GPL 使用这一音色数据，包括 MITNC-1.0 所排除的主体。若你以 MITNC-1.0 分发本项目并希望避免 GPL 素材混装，请自行从构建中移除该文件。
- **GeneralUser GS** 由 S. Christian Collins 以 GeneralUser GS License v2.0 发布：允许免费用于个人或商业音乐创作，并允许在软件项目中使用、修改与随软件再分发；该许可同样不禁止 MITNC-1.0 的排除主体使用该音色库。
- 更多依赖与说明见根目录 [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)。