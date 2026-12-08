# Phase 4 计划书：原生音频惰性解码与 HTML 解析复用（首屏渲染加速）

> **目标**：消除词典原文排版首屏不必要的 `<audio>`/`<source>` 提前读取和 Speex WASM 解码开销，同时消除同一词条先后走 `renderDefinition` 与 `prepareNativeDefinition` 产生的重复 `parse5` 解析。

---

## Stage 4A（后端 · Codex `gpt-6.2-sol` `max`）

### 任务目标
1. 将 `src/native-render.js` 中 `<audio src>` 与嵌套 `<source>` 标签的音频资源解析改为惰性描述，确保关闭自动朗读且未点击播放时，首屏排版准备阶段 **0 次调用 `audioURL`**、**0 次触发 `decodeSpeex` / WASM 加载**。
2. 抽取共享的只读 `parse5` 片段解析缓存/入口，使 `render.js` 与 `native-render.js` 可复用同一解析结果而不破坏各自的安全过滤规则。

### 允许修改的文件范围
- `src/native-render.js`
- `src/render.js`
- `src/speex.js`（仅限必要边界调整，保持独立 WASM 懒加载与纯净解码）
- `tests/phase3-performance.test.mjs`、`tests/regressions.test.mjs`、`tests/features.test.mjs` 及新增专项单测

### 具体设计要求
1. **原生 `<audio>` / `<source>` 惰性播放描述**：
   - 目前 `sound://` 链接已做到准备阶段 0 次调用 `audioURL`，但原生 `<audio src="...">` 与嵌套 `<source src="...">` 在 `src/native-render.js:522-542` 准备阶段就会提前调用 `audioURL`（进而触发 `decodeSpeex`）。
   - 将两种原生音频元素编译为受控本地播放控件/描述（携带按序排列的候选本地音频资源路径与 MIME 类型），在准备阶段不读取 MDD 字节、不解码 Speex。
   - 当用户点击播放（含键盘 Enter/Space 操作）或开启自动朗读触发首音播放时，才按候选顺序惰性解析 `audioURL` 并播放；保留父窗口音频播放权限与资源释放语义（`ResourceScope.close` 仍释放全部 Blob URL）。
2. **共享只读 parse5 解析**：
   - 在纯浏览器安全模块内提供共享片段解析辅助（或允许 `renderDefinition` / `prepareNativeDefinition` 接收预解析只读片段），保证各自的白名单过滤、脚本移除、外联拦截和文本提取语义 **100% 不变**，且绝不把可变 AST 跨路径污染。

### 验收标准
- 新增回归单测覆盖：
  1. 包含 `sound://`、`<audio src="a.spx">` 与 `<audio><source src="b.spx"><source src="c.mp3"></audio>` 的词条，在关闭自动朗读完成排版准备后：`audioURL` 调用次数为 **0**、`decodeSpeex`/WASM 初始化次数为 **0**；
  2. 点击对应播放控件（及多 `<source>` 首项失败回退次项）后，按需解码并正常触发播放；
  3. 共享解析路径下，`parseFragment` 对同一词条仅执行 1 次，且安全过滤测试（XSS/script/外联图片/style）全部维持通过。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

## Stage 4B（前端 · AGY `gemini-4-neon` `xhigh`）

### 任务目标
在 `src/definition-view.js` 与 `src/popup-controller.js` 中接入 Stage 4A 的惰性音频播放控件与共享解析优化，并优化多词条文字预览的首屏挂载节奏。

### 允许修改的文件范围
- `src/definition-view.js`
- `src/popup-controller.js`
- `src/appearance.js`（仅限原生音频受控播放按钮在浅色/保色深色主题下的样式适配）
- `tests/phase4-ui.test.mjs`、`tests/phase5-ui.test.mjs`、`tests/phase6-ui.test.mjs` 及新增首屏渲染/音频交互单测

### 具体设计要求
1. **首条优先挂载与分帧构建**：
   - `displayResults` 在渲染最多 12 条文字预览时，首条同步挂载保障首绘即时可见，其余条目分帧挂载（在无 `requestAnimationFrame` 的 Node/测试环境中保持可控退化且受 `isCurrent()` 保护，切换查询时立即放弃剩余帧）。
2. **惰性音频交互与自动朗读兼容**：
   - 保持自动朗读仅在用户显式开启偏好时触发首个音频，且沿用自动朗读遭遇播放策略阻止时的静默处理逻辑；手动点击播放时显示清晰的加载/失败状态提示。
   - 确认新编译的受控音频播放按钮具备可聚焦键盘操作（`button` / `aria-label`），在词典原色、浅色与保色深色模式下视觉清晰一致。
3. 复用单次 HTML 解析结果传入 `renderDefinition` 与 `prepareNativeDefinition`。

### 验收标准
- 新增 UI 单测验证：关闭自动朗读时展示含 `<audio>`/`<source>` 的词条不触发音频加载；开启自动朗读或手动点击时正常播放；多条结果渲染在取消后立即停止挂载后续条目。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。
