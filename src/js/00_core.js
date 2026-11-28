/* ======================================================================
 *  OrderBook Tunnel · 订单簿 3D 隧道            (Three.js r159 · 单文件)
 *
 *  隐喻：坐在汽车最后一排往后看。汽车向前开（时间流逝），最新一排订单簿
 *  切片出现在车尾（现在），旧的切片原地不动、逐渐远去，最远的一排
 *  （如 30 秒前）淡出消失。镜头左右平移 = 价格涨跌。
 *
 *  数据：默认回放内嵌的真实行情（data/tick/*.csv 由 tools/pack_tick.mjs 在构建时
 *  打包为每交易秒一条记录的压缩二进制），也可切换为内置模拟行情，或通过
 *  OrderBook3D.pushSnapshot() 推送实时数据。
 *
 *  源码按组件拆分为 src/js/ 下的模块（构建时按文件名顺序内联进一个 <script>，
 *  各模块通过全局命名空间 OB 互相引用，无需打包器）：
 *    00_core.js         工具函数与全局设置
 *    01_config.js       CONFIG 全局配置（尺寸、颜色、相机、后期、数据源参数）
 *    02_feeds.js        ReplayFeed 真实行情回放 / SimulatedFeed 模拟行情
 *    03_environment.js  BackgroundDome 背景穹顶、Starfield 星空、Dust 尘埃、
 *                       FloorGrid 地面、FloorPriceRuler 地面价格标尺、PriceLine 最新价折线
 *    04_postfx.js       PostFX 电影级后期、SceneManager 渲染器/场景/相机
 *    05_camera.js       CameraRig 轨道相机（拖动旋转、缩放、死区价格跟随、入场运镜）
 *    06_blocks.js       InstancedBlocks 实例化积木池（含镜像倒影）与积木着色器
 *    07_tunnel.js       OrderBookTunnel 隧道本体（切片生成 → 生长 → 滚动 → 消散）
 *    08_labels.js       LabelLayer HTML/SVG 标注层（3D 锚点自适应落点）
 *    09_hud.js          Hud 界面、Perf 性能统计、Loader 加载进度
 *    10_app.js          App 组装、数据时钟、主循环、对外接口 window.OrderBook3D
 *
 *  外部数据接口：
 *    OrderBook3D.useExternalFeed()          // 停掉内置行情的自动推送
 *    OrderBook3D.pushSnapshot({             // 每秒调用一次（时间轴按数据时钟推进）
 *      mid: 3183.2, last: 3183.2,           // mid 用于镜头跟随，last 为显示的最新价（可省略）
 *      bids: [{ price, size }, ...],        // 买盘，按价格从高到低
 *      asks: [{ price, size }, ...],        // 卖盘，价格从低到高
 *      trades: [{ price, size, side: 'buy' | 'sell' }]   // 这一秒的主动成交
 *    });
 * ====================================================================== */
/* 00_core · 工具函数与全局设置 */
(function (OB) {
  'use strict';

  // three.js 自 r152 起会把十六进制颜色转成线性空间；本应用全部使用自定义着色器，
  // 直接按 sRGB 数值着色，因此关闭颜色管理，保证“所见即所配”。
  THREE.ColorManagement.enabled = false;

  // ------------------------------------------------------------------
  // 工具函数
  // ------------------------------------------------------------------
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
  const pad2 = n => (n < 10 ? '0' : '') + n;
  function fmtPrice(p, tick) {
    const dec = tick >= 1 ? 0 : tick >= 0.1 ? 1 : tick >= 0.01 ? 2 : 3;
    return p.toFixed(dec);
  }

  OB.clamp = clamp;
  OB.smoothstep = smoothstep;
  OB.easeOutCubic = easeOutCubic;
  OB.sleep = sleep;
  OB.nextFrame = nextFrame;
  OB.pad2 = pad2;
  OB.fmtPrice = fmtPrice;
})(window.OB = window.OB || {});
