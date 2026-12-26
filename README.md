# MusicMotion · 线性运动音乐可视化（阶段 2：多轨 + 平滑曲线 + MIDI 键盘）

把 MIDI 变成「线骑士」风格的连续轨迹动画：**时间→水平推进，音高→纵向连续轨迹，力度→粗细与发光，BPM→网格与节拍脉冲**。
在阶段 1（单轨 MVP）基础上，本轮新增：多轨同屏（泳道分排 / 叠加对比）、每轨自选颜色与显示开关、线段→平滑曲线开关、音高幅度调节、MIDI 键盘实时演奏与跟弹对比、系统音源（GS Wavetable）播放，以及**双击即用的单文件 HTML** 与 **Tauri 桌面 exe**。

![多轨泳道（跟镜）](docs/screenshots/lanes.png)

| 平滑曲线 + 音高幅度 160% | 跟弹对比（金色为键盘输入） |
| --- | --- |
| ![平滑曲线](docs/screenshots/smooth-zoom.png) | ![跟弹对比](docs/screenshots/live-overlay.png) |

## 三种用法

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| **单文件 HTML（推荐先试）** | GitHub Releases 附件 `MusicMotion.html`（约 9.9 MB） | 双击直接打开，无需服务器、无需联网；内嵌示例曲 + 精简音色库 TimGM6mb（离线也有声）。直接发给学生也可用。内嵌的 TimGM6mb 仍为 GPL-2.0-or-later 第三方素材，不适用 MITNC-1.0。 |
| **桌面 exe / 安装包** | GitHub Releases 附件 `MusicMotion.exe`（便携版）、`MusicMotion_0.2.1_x64-setup.exe`（NSIS 安装包） | Tauri 2 + Rust（midir）壳，MIDI 设备走系统原生 midir，无浏览器授权弹窗。 |
| 开发 / 静态站 | `git clone` 后 `npm install && npm run dev`（或 `npm run build && npm run preview`） | 源码开发方式；`prebuild` 会自动把 `third_party/soundfonts/` 同步到不入库的 `public/soundfonts/`；`dist/` 为静态产物，`npm run build:single` 生成单文件 HTML 到 `release/`，`npx tauri build` 生成 exe / 安装包。 |

> 导出 MP4 依赖 Chromium 内核的 WebCodecs（Edge / Chrome / WebView2 均可）。
> 浏览器版（含单文件 HTML）用 MIDI 键盘会弹一次 Web MIDI 授权；若用 Edge/Chrome 打开被拦，改用 exe 版即可。

## 本轮新增功能怎么用

### 1. 音轨列表（同屏 / 音色）
- 每行一条轨道：**勾选**=参与显示与生成；**圆点**=自定义该轨颜色（点 `↺` 恢复主题配色）；**S**=独奏（只听/只看它）；**M**=静音。
- `全部显示` / `只看主轨` 一键切换；「泳道分排 / 叠加对比」一键切换多轨同屏方式：
  - **泳道分排**：每轨一条独立泳道，各有自己的音高纵轴和左上角标签；
  - **叠加对比**：所有轨共用同一音高纵轴叠在一起，便于看旋律与低音的相对走向。
- 默认只显示主旋律轨；示例曲（右手旋律 + 左手伴奏）勾上第二轨即可看到多轨对比。

### 2. 线段 → 曲线
- 右侧「曲线平滑」勾选后，用对称升余弦核对音高轨迹做卷积平滑（窗口 20–400 ms，默认 150 ms），台阶/折角变成圆滑过渡；静音间隙不参与平滑，不会把曲线「拉脏」。
- 「音高幅度」30%–300%：放大/压缩纵向摆动。泳道里放大到超过可用高度时自动封顶（不会溢出泳道）。

### 3. MIDI 键盘（实时演奏 / 跟弹对比）
- 先点「连接 MIDI 设备 / 系统音源」，选输入/输出设备（默认自动选 `Microsoft GS Wavetable Synth` 作为输出）。**没有实体琴也能用电脑键盘弹**：`A W S E D F T G Y H U J K O L P ;` = C4–E5，按住 Shift 高八度。
- **实时演奏**：弹下第一个音开始计时并实时画线，可中途改主意点「清空重来」，点「结束并保留」把刚才弹的固化成一条「现场演奏」轨，可回放、可导出 MP4。
- **跟弹对比**：先点播放，再跟着曲子弹，你的弹奏会叠成一条金色「键盘 · 跟弹」轨（泳道模式单独成道，叠加模式叠在原曲上），导出时一并渲染、带声音。
- 演奏时若已连接 MIDI 输出，音符会经系统 GS 音源发声。

### 4. 声音来源
- **内置音色（SoundFont）**：`GeneralUser GS`（dev/exe）或内嵌精简版 `TimGM6mb`（单文件 HTML），离线合成，预览与导出声轨一致；切换显示/静音/独奏后自动重合成。
- **系统音源（Microsoft GS Wavetable Synth）**：低延迟实时发声（网页走 Web MIDI 输出，exe 走 midir），适合键盘演奏时监听。
  - 注意：GS 的输出是系统合成器的声音，网页/程序**无法录进导出文件**，所以导出 MP4 的声轨始终用内置 SoundFont 离线合成。实时演奏录制后回放/导出同样用内置音色。

### 5. 保留自阶段 1 的能力
镜头三档（全景 / 跟镜 / 翻页）、四套主题（夜光 / 纸本墨线 / 白板投影 / 唱名彩虹）、力度对比、线条粗细、和弦展开带、节拍网格、MP4 导出（分辨率 / 帧率 / 进度条）、空格播放暂停、方向键 ±1 秒、拖放 `.mid`。

## 关键设计说明

### 时间轴选水平
与阅读方向一致（乐谱、进度条都是从左到右），宽屏横向像素富余；纵向留给音高分辨率。节奏由网格竖线与播放头脉冲表达，拍点与画面严格线性对齐（导出按 `t = k/fps` 逐帧采样，误差上限 1 帧）。

### 复音 → 加权音高质心 + 和弦展开带
曲线 200 Hz 采样，质心 `p(t)=Σwᵢpᵢ/Σwᵢ`，权重 `wᵢ=包络ᵢ×力度ᵢ^0.6`（attack 25 ms、release 60 ms）；展开带 `σ(t)` 为加权标准差，单音时自动消失。平滑曲线只对质心序列做卷积，不改变复音策略。

### MIDI 键盘双后端
- 网页 / 单文件 HTML：`navigator.requestMIDIAccess`（Web MIDI）。
- exe：Rust `midir`（winmm），前端 `src/midi/io.ts` 通过 Tauri command/event 调用 `midi_list / midi_open_input / midi_close_input / midi_open_output / midi_send / midi_close_output`，消息以 `midi-message` 事件推送。

### 单文件 HTML 怎么做到「双击即用」
`scripts/build-single.mjs` 在 `vite build` 后把主 JS（module）与 CSS 内联进 `dist/index.html`，再把 `demo.mid` 与 `TimGM6mb.sf2` 以 base64 放进 `<script type="text/plain">` 节点（前端 `main.ts` 启动时读取）。`file://` 下测试通过：示例曲载入、内嵌音色合成、播放推进、导出 960×540@30fps MP4（H.264 + AAC）均正常。

## 目录结构（新增/改动）

```
music-motion/
├─ index.html                 右侧面板重写：音轨列表 / 声音 / MIDI 键盘 / 曲线平滑 / 音高幅度
├─ release/
│  ├─ MusicMotion.html        单文件 HTML（双击即用）
│  ├─ MusicMotion.exe         Tauri 便携 exe
│  └─ MusicMotion_0.2.1_x64-setup.exe  NSIS 安装包
├─ src/
│  ├─ main.ts                 多轨 UI 状态、平滑 WeakMap 缓存、实时演奏/跟弹、GS 预览时钟、导出
│  ├─ core/types.ts           TrackData.program、LayoutMode
│  ├─ io/midi.ts              读取 instrument.program
│  ├─ io/modelToMidi.ts       模型回写 SMF（导出/离线合成用，UTF-8 轨名）
│  ├─ model/smoothCurve.ts    归一化卷积平滑（升余弦核）
│  ├─ render/camera.ts        每轨音高轴 makePitchAxis + pitchZoom
│  ├─ render/renderer.ts      多轨泳道/叠加、轨道标签图集、每轨颜色
│  ├─ midi/io.ts              WebMIDI / Tauri-midir 统一接口
│  ├─ audio/gsPlayer.ts       GS Wavetable 播放调度（lookahead 90 ms）
│  └─ export/mp4.ts           （沿用）逐帧渲染 → WebCodecs → MP4
├─ public/
│  └─ demo/demo.mid          示例曲（scripts/make-demo.mjs 生成）；soundfonts/ 为同步生成、不入库
├─ third_party/              第三方素材（不适用 MITNC-1.0，各自许可）
│  ├─ README.md
│  └─ soundfonts/            TimGM6mb.sf2（GPL-2.0-or-later）+ GeneralUser-GS.sf2（GeneralUser GS License v2.0）及许可文本
├─ docs/screenshots/         README 截图
├─ release/                  本地构建产物（单文件 HTML，已在 .gitignore 中；发布版见 GitHub Releases）
├─ src-tauri/                 Tauri 2 工程（Rust midir 命令、图标、配置）
├─ scripts/
│  ├─ sync-assets.mjs        把 third_party/soundfonts 同步到 public/soundfonts（predev/prebuild 自动执行）
│  ├─ build-single.mjs        单文件 HTML 构建（并附第三方音色库许可说明）
│  ├─ make-icon.mjs           生成 app-icon.png
│  ├─ e2e.mjs                 无头 Edge 端到端（多轨/颜色/平滑/键盘/导出）
│  ├─ e2e-file.mjs            单文件 HTML（file://）端到端
│  └─ e2e-tauri.mjs           Tauri exe 端到端（WebView2 远程调试）
├─ tests/                     27 项单测（core 16 + features 11）
├─ LICENSE                    MIT + NO CLAUDE License（MITNC-1.0，非 OSI 开源）全文
├─ THIRD_PARTY_NOTICES.md     第三方音色库、依赖的许可与致谢（不适用 MITNC-1.0）
└─ third_party/               同上：第三方素材独立目录
```

## 构建与验证

```bash
npm test                                   # 27/27 通过
npm run build:single                       # 生成 release/MusicMotion.html
npm run preview -- --port 4173             # 另开终端
npm run e2e                                # 网页版端到端（截图/编辑/导出）
npm run e2e:file                           # 单文件 HTML（file://）端到端
# 桌面 exe（需 Rust + MSVC，cargo 需在 PATH）：
$env:Path="$env:USERPROFILE\.cargo\bin;$env:Path"; npx tauri build
```

已实测（无头 Edge + SwiftShader / 真实 file:// / 打包后的 exe）：
- 多轨泳道 / 叠加、自定义轨道色、平滑曲线、音高幅度 160% 渲染无 GL 错误，截图见 `docs/screenshots/`；
- 键盘演奏（电脑键盘事件）录到 4 个音 → 「结束并保留」生成 2.88 s 的「现场演奏」轨；跟弹录入 5 个音并出现「键盘 · 跟弹」泳道；
- 导出 960×540@30fps 3 秒多轨泳道 MP4 约 1.7 MB，含 H.264 + AAC 声轨，可解码抽帧；
- 单文件 HTML `file://` 下打开即用：内嵌 TimGM6mb 合成 39.1 s 预览声轨、播放推进、导出正常。

## 已知限制

- 只处理第一段拍号（不支持中途变拍号）；速度变化已支持。
- Web MIDI 需 Chromium 桌面版且首次要点「允许」；无头自动化环境无法授权，实体键盘请用 exe（midir，无授权步骤）。
- 系统 GS 音源无法被录进导出文件（导出声轨始终为内置 SoundFont 离线合成）。
- 跟弹轨使用固定的 90 BPM 时间网格（按秒对齐原曲时间轴，不随原曲速度变化改变网格刻度）。
- 单文件 HTML 体积约 10 MB（主要是内嵌音色库）；exe 因内嵌 GeneralUser GS（32 MB）体积约数十 MB。
- 分轨 WAV 音频分析（阶段 3）与视觉打磨/教学标注（阶段 4）尚未开始。

## 许可与致谢（非 OSI 开源）

本项目**原创代码与原创素材**采用 **MIT + NO CLAUDE License（MITNC-1.0，`LicenseRef-MITNC-1.0`）**，全文见 [`LICENSE`](LICENSE)。
它属于 **源码可见许可（source-available），不是 OSI 认可的开源许可**，因此 README 与仓库描述中不使用「开源」字样。

- **授权范围**：除「被排除主体」外，任何人都可以免费使用、复制、修改、合并、发布、分发、再许可与销售本作品（与 MIT 相同的自由度，包括商业使用与收费教学）。
- **被排除主体（Excluded Party）**：Anthropic, PBC 及其关联方，为其行事的员工/董事/承包商/代理，以及其拥有或控制的爬虫、训练管线、评测框架、模型与自动化系统（Claude、Claude Code、ClaudeBot、anthropic-ai 等）。不向它们授予任何权利，并明确保留数据挖掘权利（含 EU DSM 指令第 4 条第 3 款）。违反即自动终止授权；转交给被排除主体亦被禁止。
- **随副本保留**：LICENSE 全文会内嵌在网页/单文件 HTML/桌面应用的 `#mm-license` 节点中，界面「许可」分组也给出说明；第三方许可文本另附于 `#mm-third-party-license` 与 `third_party/soundfonts/*.LICENSE.txt`。

**第三方素材不适用 MITNC-1.0**（详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与 [`third_party/README.md`](third_party/README.md)）：
- **TimGM6mb v1.1** — Tim Brechbill（**GPL-2.0-or-later**），位于 `third_party/soundfonts/`。它（以及单文件 HTML/exe 中内嵌的该音色数据部分）仍按 GPL 授权，MITNC-1.0 的排除主体仍可按 GPL 使用该音色；如果你希望避免 GPL 素材混装，可自行移除。
- **GeneralUser GS v2.0.3** — S. Christian Collins（GeneralUser GS License v2.0），位于 `third_party/soundfonts/`，其许可允许任何主体在软件项目中使用。
- 前端/桌面依赖：mediabunny（MPL-2.0）、spessasynth_core（Apache-2.0）、@tonejs/midi（MIT）、Tauri / midir（MIT / Apache-2.0）等，按各自原许可分发。

> 历史版本说明：v0.2.0 及更早的版本曾以 GPL-3.0-or-later 发布（该版本许可不可撤回）；自 v0.2.1 起改为 MITNC-1.0。