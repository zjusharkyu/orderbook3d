/* 07_tunnel · 订单簿隧道（OrderBookTunnel） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG, InstancedBlocks, makeBlockMaterial } = OB;

  // ==================================================================
  //  OrderBookTunnel · 订单簿隧道
  //  坐标约定：x = 价格（线性），y = 量（高度），z = 时间（最新切片在 anchorZ，
  //  越旧越往 -z）。切片一旦生成就不再改变（“固定不变”），只随时间远去，
  //  到达 maxSeconds 时淡出并被移除。时间轴 = 数据时钟（由 App 按回放速度推进）。
  // ==================================================================
  class OrderBookTunnel {
    constructor(cfg) {
      this.cfg = cfg;
      this.slices = [];            // { t, mid, bids, asks, trades }
      this.time = 0;               // 数据时钟（秒）
      this.anchorZ = 0;            // 最新切片的 z
      this.basePrice = null;       // x = (price - basePrice) / tick * levelWidth
      this.tick = 0.5;
      this.levelWidth = 1;
      this.blockWidth = 0.86;
      this.heightRefSize = 8;
      this.tradeRefSize = 0.5;
      this.priceX = 0;
      this.lastSnap = null;
      this._colorCache = new Map();
      this._stack = { buy: 0, sell: 0 };
      this._tradeColor = { buy: new THREE.Color(cfg.colors.buy), sell: new THREE.Color(cfg.colors.sell) };
      // 倒影容器：y 轴镜像（负缩放会翻转绕序，倒影材质用 BackSide）
      this.mirrorGroup = new THREE.Group();
      this.mirrorGroup.scale.y = -1;
      const mk = (kind, cap, order) => new InstancedBlocks(cap, makeBlockMaterial(cfg, kind, false), makeBlockMaterial(cfg, kind, true), order);
      this.pools = { bid: mk('bid', 2400, 2), ask: mk('ask', 2400, 2), buy: mk('buy', 800, 3), sell: mk('sell', 800, 3) };
      for (const p of Object.values(this.pools)) this.mirrorGroup.add(p.mirror);
      this.setReflection(cfg.reflection);
    }
    /** 需要加入场景的对象：[倒影容器, 4 个主体网格] */
    get objects() {
      const P = this.pools;
      return [this.mirrorGroup, P.bid.mesh, P.ask.mesh, P.buy.mesh, P.sell.mesh];
    }
    /** 切换数据源：清空隧道并套用该行情的刻度、缩放参数 */
    configure(meta) {
      this.slices.length = 0;
      this.basePrice = null;
      this.lastSnap = null;
      this.tick = meta.tick;
      this.levelWidth = meta.levelWidth;
      this.blockWidth = meta.blockWidth;
      this.heightRefSize = meta.heightRefSize;
      this.tradeRefSize = meta.tradeRefSize;
      this._colorCache.clear();
      this.priceX = 0;
    }
    xOf(price) { return (price - this.basePrice) / this.tick * this.levelWidth; }
    heightOf(size) { return this.cfg.heightMax * Math.sqrt(size / (size + this.heightRefSize)); }
    setReflection(on) { for (const p of Object.values(this.pools)) p.setReflection(on); this.mirrorGroup.visible = on; }
    setTime(t) { for (const p of Object.values(this.pools)) p.setTime(t); }
    /** 同一价格档位在所有切片中使用同一色调的微变，形成沿时间方向的“色纹” */
    colorFor(price, side) {
      const key = side + price;
      let c = this._colorCache.get(key);
      if (!c) {
        if (this._colorCache.size > 4000) this._colorCache.clear();
        const s = Math.sin(price * 12.9898) * 43758.5453;
        const f = s - Math.floor(s);
        c = new THREE.Color(this.cfg.colors[side]);
        c.offsetHSL((f - 0.5) * 0.04, 0, (f - 0.5) * 0.14);
        this._colorCache.set(key, c);
      }
      return c;
    }
    /** 接收一帧盘口切片，t 为数据时钟（秒）；省略则用当前时钟 */
    addSnapshot(snap, t = this.time) {
      if (this.basePrice === null) this.basePrice = snap.mid;
      if (snap.tickSize) this.tick = snap.tickSize;
      this.slices.push({
        t, mid: snap.mid, last: snap.last != null ? snap.last : snap.mid,
        bids: snap.bids || [], asks: snap.asks || [], trades: snap.trades || [],
      });
      this.lastSnap = snap;
      this.priceX = this.xOf(snap.mid);
    }
    /** 用于滚动的显示时间：平滑连续，或每秒步进一次 */
    get dispTime() {
      if (this.cfg.scrollMode === 'step') {
        const f = this.time - Math.floor(this.time);
        return Math.floor(this.time) + smoothstep(0, 0.45, f);
      }
      return this.time;
    }
    get newestT() {
      const n = this.slices.length;
      return n ? this.slices[n - 1].t : this.time;
    }
    advance(dt) { this.time += dt; }
    update(dt) { this.advance(dt); this.build(); }
    /** 把所有切片写入实例化积木池 */
    build() {
      const cfg = this.cfg, D = cfg.sliceDepth, T = this.dispTime;
      while (this.slices.length && T - this.slices[0].t > cfg.keepSeconds) this.slices.shift();
      const P = this.pools;
      for (const k in P) P[k].begin();
      const maxAge = cfg.maxSeconds, fadeS = cfg.fadeSeconds;
      const fogStart = maxAge * 0.5, fogEnd = maxAge * 1.1;
      const n = this.slices.length;
      const bw = this.blockWidth * this.levelWidth, bd = cfg.blockDepth * D;
      for (let i = 0; i < n; i++) {
        const s = this.slices[i];
        const age = T - s.t;
        if (age < -0.05 || age > maxAge) continue;
        const z = this.anchorZ - age * D;
        const grow = easeOutCubic(clamp((this.time - s.t) / cfg.birthSeconds, 0, 1));   // 出生生长
        const fade = age > maxAge - fadeS ? clamp((maxAge - age) / fadeS, 0, 1) : 1;     // 远端消散
        const fog = smoothstep(fogStart, fogEnd, age) * 0.6;
        const ageN = clamp(age / maxAge, 0, 1);
        const glow = i === n - 1 ? 1 : 0;                                               // 最新一排高亮
        for (let j = 0; j < s.bids.length; j++) {
          const lv = s.bids[j];
          if (!(lv.price > 0) || !(lv.size > 0)) continue;
          const h = this.heightOf(lv.size) * grow;
          if (h > 0.001) P.bid.push(this.xOf(lv.price), h / 2, z, bw, h, bd, this.colorFor(lv.price, 'bid'), fade, glow, fog, ageN);
        }
        for (let j = 0; j < s.asks.length; j++) {
          const lv = s.asks[j];
          if (!(lv.price > 0) || !(lv.size > 0)) continue;
          const h = this.heightOf(lv.size) * grow;
          if (h > 0.001) P.ask.push(this.xOf(lv.price), h / 2, z, bw, h, bd, this.colorFor(lv.price, 'ask'), fade, glow, fog, ageN);
        }
        if (s.trades.length) {
          let stackY = 0;                                   // 成交方块在买卖盘之间的中轴上依次向上堆叠
          const cx = this.xOf(s.mid);
          for (let j = 0; j < s.trades.length; j++) {
            const tr = s.trades[j];
            if (!(tr.size > 0)) continue;
            const side = tr.side === 'buy' ? 'buy' : 'sell';
            const sz = 0.18 + 0.27 * Math.sqrt(tr.size / (tr.size + this.tradeRefSize));
            const y0 = stackY;
            stackY += sz + 0.05;
            P[side].push(cx, (y0 + sz / 2) * grow, z, sz, sz * grow, sz, this._tradeColor[side], fade * 0.95, 1, fog, ageN);
          }
        }
      }
      for (const k in P) P[k].end();
    }
  }


  OB.OrderBookTunnel = OrderBookTunnel;
})(window.OB = window.OB || {});
