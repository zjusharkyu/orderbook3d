# OrderBook Tunnel · 订单簿 3D 隧道

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Three.js r159](https://img.shields.io/badge/three.js-r159-ff69b4.svg)](vendor/three.min.js)
[![No dependencies](https://img.shields.io/badge/dependencies-none-brightgreen.svg)](package.json)

把合约订单簿的盘口切片做成一条随时间向后延伸的 **3D 隧道**——像坐在汽车最后一排往后看：汽车向前开（时间流逝），最新一排订单簿切片出现在车尾，旧的切片原地不动、逐渐远去，最远的一排（默认 30 秒前）淡出消失。镜头左右平移 = 价格涨跌。

单文件网页（Three.js 内联、真实行情内嵌、离线可用），所有模型 / 纹理 / 文字均由代码生成，不依赖任何外部图片、模型或字体。

![全景概览](docs/screenshots/overview.png)

## 特性

- **x 轴 = 价格，y 轴 = 委托量，z 轴 = 时间**：左侧蓝色积木是买盘挂单，右侧粉色是卖盘挂单，高度即挂单量；每秒一帧切片。
- **真实行情回放**：内嵌一个交易日的 Level-2 快照（每秒一帧），支持 1×–8× 倍速、拖动时间轴回看任意时刻；也可切换为内置模拟行情或接入实时数据。
- **主动成交**：中轴上的绿 / 红方块 = 这一秒的主动买入 / 卖出，大小按手数。
- **最新价折线**：每个切片的最新价按时间连成一条白色折线，悬浮在 1 手积木半高处，最新点带标记。
- **地面价格标尺**：价格标签平铺在最新切片前方的地面上，文字顺时针旋转 90° 沿时间轴阅读（像路面标线），无框无辉光、边界清晰；只显示有挂单档位的价格列，成交价处同样显示（按主动买 / 卖着色）；镜头转到右侧时标签自动翻转。
- **价格轴固定、盘口相对移动**：镜头采用死区跟随——价格小幅漂移时镜头不动，买卖盘在固定的价格轴上左右移动；超出死区才缓慢跟随。回看时镜头对准的价格不变，盘口直接跳到新价位。
- **电影级画面**：自写后期管线（MSAA → 提亮 → 高斯辉光 → ACES 调色、暗角、色差、颗粒）、半透明湿地地面透出积木倒影、星空与漂浮尘埃、沿时间轴扫过的呼吸光带、开场推入运镜与镜头呼吸。
- **流畅**：约 15 个绘制调用，上千块积木通过 `InstancedMesh` 一次画完；帧率过低时自动降分辨率、再关辉光。

| 地面价格标尺与最新价折线 | 右侧视角（标签自动翻转） |
| --- | --- |
| ![地面价格标尺](docs/screenshots/floor-price-ruler.png) | ![右侧视角](docs/screenshots/right-side-view.png) |

| 高俯视角 | 设置面板 |
| --- | --- |
| ![高俯视角](docs/screenshots/price-line-high-angle.png) | ![设置面板](docs/screenshots/settings.png) |

更多截图见 [docs/screenshots](docs/screenshots)。

## 快速开始

**直接使用**：用浏览器打开仓库根目录的 [`orderbook3d.html`](orderbook3d.html)（或 [`dist/orderbook3d.html`](dist/orderbook3d.html)，两者相同）即可——无需服务器、无需联网。页面显示加载进度并预填 30 秒历史，打开即是完整的隧道。

**从源码构建**（Node.js ≥ 18，无任何 npm 依赖）：

```bash
npm run setup     # 下载 three.js r159 到 vendor/（仓库已内置，可跳过）
npm run build     # 生成 orderbook3d.html（根目录与 dist/ 各一份）
```

## 操作

| 操作 | 说明 |
| --- | --- |
| 拖动 | 旋转视角 |
| 滚轮 / 双指 | 缩放 |
| 双击 / `R` | 重置视角 |
| `空格` | 暂停 / 继续 |
| `F` | 全屏 |
| ⚙ 设置 | 数据源、回放速度、时间轴、显示时长（10–60 秒）、滚动模式、镜头跟随、辉光、地面倒影、性能显示 |

## 接入自己的数据

把同格式的 Level-2 快照 CSV 放进 `data/tick/`，执行 `npm run build`：构建脚本会取第一个交易日，压缩成每交易秒一条记录的二进制（约 150 KB）内联进单文件；最小变动价位与合约乘数均从数据推断，不会写入任何合约 / 交易所信息。格式细节见 [docs/data-format.md](docs/data-format.md)。

接入**实时**行情：

```js
OrderBook3D.useExternalFeed();          // 停掉内置行情
setInterval(() => {
  OrderBook3D.pushSnapshot({            // 每秒推送一帧
    mid: 3183.2, last: 3183.2,
    bids: [{ price: 3183.0, size: 12 }],       // 价格从高到低
    asks: [{ price: 3183.2, size: 8 }],        // 价格从低到高
    trades: [{ price: 3183.2, size: 5, side: 'buy' }],
  });
}, 1000);
```

其余接口：`OrderBook3D.config`（全部配置，`contractLabel` 为界面显示的合约名）、`setSource('real' | 'sim')`、`seek(秒)`、`setSpeed(n)`、`resetView()`、`pause()`、`components()`（各组件实例）。

## 架构

源码按组件拆分为 `src/js/` 下的命名空间模块，构建时按文件名顺序内联进一个 `<script>`，无需打包器：

| 模块 | 组件与职责 |
| --- | --- |
| `00_core.js` | 工具函数、全局设置 |
| `01_config.js` | `CONFIG`：尺寸、颜色、相机、后期、数据源参数 |
| `02_feeds.js` | `ReplayFeed` 真实行情回放（gzip 解压、数据时钟、回看）· `SimulatedFeed` 模拟行情 |
| `03_environment.js` | `BackgroundDome` 背景穹顶 · `Starfield` 星空 · `Dust` 尘埃 · `FloorGrid` 地面（与积木对齐的网格、湿面倒影） · `FloorPriceRuler` 地面价格标尺 · `PriceLine` 最新价折线 |
| `04_postfx.js` | `PostFX` 电影级后期 · `SceneManager` 渲染器 / 场景 / 相机 / 自适应分辨率 |
| `05_camera.js` | `CameraRig` 轨道相机：拖动旋转、缩放、死区价格跟随、入场运镜、呼吸微动 |
| `06_blocks.js` | `InstancedBlocks` 实例化积木池（含共享矩阵的镜像倒影）· 积木着色器 |
| `07_tunnel.js` | `OrderBookTunnel` 隧道本体：切片生成 → 生长 → 滚动 → 远端消散 |
| `08_labels.js` | `LabelLayer` HTML/SVG 标注层（3D 锚点自适应落点、随视角滑动） |
| `09_hud.js` | `Hud` 界面与设置面板 · `Perf` 性能统计 · `Loader` 加载进度 |
| `10_app.js` | `App` 组装、数据时钟、主循环、`window.OrderBook3D` 对外接口 |

```
orderbook-tunnel/
├── src/
│   ├── template.html      # 单文件模板（占位符由构建脚本替换）
│   ├── style.css          # 中文游戏 HUD 样式
│   └── js/                # 按组件拆分的模块（见上表）
├── tools/
│   ├── build.mjs          # 构建：内联样式 / 数据 / three.js / 模块 → dist/orderbook3d.html
│   ├── pack_tick.mjs      # CSV → 每交易秒一条记录的压缩二进制
│   ├── fetch_three.mjs    # 下载 three.js r159 UMD 版
│   ├── cdp_shot.mjs       # 无头浏览器截图 / 冒烟测试（开发用）
│   └── plans/             # cdp_shot 的执行计划
├── data/
│   ├── packed.json        # 已打包的行情数据（去业务信息）
│   └── tick/              # 放置原始 CSV（不入库）
├── orderbook3d.html       # 最终产物：单文件网页（根目录，双击即用）
├── dist/orderbook3d.html  # 构建产物（与根目录相同）
├── docs/                  # 数据格式、截图
├── CONTRIBUTING.md
├── LICENSE
└── package.json
```

## 性能

整个场景约 15 个绘制调用（4 个实例化积木池 + 4 个倒影副本 + 地面 + 背景 + 星空 + 尘埃 + 地面标签与折线，再加 4 个低分辨率后期 pass）。像素比上限 1.75；帧率持续低于约 30 FPS 时先自动降低渲染分辨率，再关闭辉光。

## 发布到 GitHub

本仓库已按标准项目结构整理完毕，首次发布只需：

```bash
cd git                         # 本目录即仓库根目录（可按需重命名为 orderbook-tunnel）
git init
git add .
git commit -m "feat: 订单簿 3D 隧道 v1.0.0"
git branch -M main
git remote add origin git@github.com:<your-name>/orderbook-tunnel.git
git push -u origin main
```

发布前可把 `package.json` 中的 `homepage` / `repository` / `bugs` 改为你的仓库地址。`dist/orderbook3d.html` 已包含在仓库中，也可以在 GitHub Releases 中作为附件发布。

## 许可证

[MIT](LICENSE) © 2026 OrderBook Tunnel contributors
