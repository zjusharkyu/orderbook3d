# 贡献指南

感谢你对 OrderBook Tunnel 的兴趣！

## 开发环境

- Node.js ≥ 18（仅用于构建脚本，无任何 npm 依赖）
- 一个支持 WebGL2 的现代浏览器（Chrome / Edge / Firefox / Safari）

```bash
git clone <your-fork>
cd orderbook-tunnel
npm run setup     # 下载 three.js r159 UMD 版到 vendor/（仓库已内置，可跳过）
npm run build     # 生成 dist/orderbook3d.html
```

直接用浏览器打开 `dist/orderbook3d.html` 即可预览（无需服务器）。

## 代码结构

- `src/js/` 按组件拆分为命名空间模块（`window.OB`），构建时按文件名顺序内联进一个 `<script>`，**不需要打包器**。新增组件时：
  1. 新建 `src/js/NN_name.js`，文件名序号决定加载顺序（只能依赖序号更小的模块）；
  2. 用 `(function (OB) { ... })(window.OB = window.OB || {});` 包裹，需要的依赖用 `const { ... } = OB;` 引入；
  3. 在文件末尾把本模块的导出挂到 `OB` 上，并在 `10_app.js` 中组装。
- 所有模型 / 纹理 / 文字均由代码生成，**不要引入外部图片、模型或字体文件**。
- 着色器统一使用 sRGB 数值直接着色（`THREE.ColorManagement.enabled = false`），调色时所见即所配。
- 中文界面；代码与界面中不要出现具体合约、交易所等业务信息（合约名统一用 `CONFIG.contractLabel`）。

## 验证

提交前请至少运行一次无头浏览器冒烟测试（需要本机安装 Microsoft Edge）：

```bash
npm run shot -- file:///绝对路径/dist/orderbook3d.html tools/plans/smoke.json
```

脚本会收集控制台错误并按计划执行加载、回看、暂停、切换数据源等操作。若涉及视觉改动，可运行 `tools/plans/screens.json` 重新生成 `docs/screenshots/`。

## 提交规范

- 提交信息使用“类型: 简述”，类型包括 `feat` / `fix` / `docs` / `refactor` / `perf` / `chore`。
- 一个 Pull Request 只做一件事；请附带改动前后的截图或说明。
- 性能是硬约束：普通笔记本核显需保持流畅，新增渲染特性请说明绘制调用与像素开销。
