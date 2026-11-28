/* 02_feeds · 行情源：真实行情回放（ReplayFeed）与模拟行情（SimulatedFeed） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG } = OB;

  // ------------------------------------------------------------------
  // 内嵌真实行情的解压：base64 → gzip 解压 → Int16Array
  // ------------------------------------------------------------------
  const FIELDS = 26;   // 每条记录的字段数（见 tools/pack_tick.mjs）
  async function decodeGzipInt16(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持 DecompressionStream，无法解压行情数据，请改用新版 Chrome / Edge / Firefox / Safari');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return new Int16Array(buf);
  }

  // ==================================================================
  //  ReplayFeed · 真实行情回放源
  //  内嵌一个交易日的数据；数据时钟 = 记录序号（每交易秒一条），按回放速度推进，支持回看。
  // ==================================================================
  class ReplayFeed {
    constructor(packed) {
      this.packed = packed;
      this.onSnapshot = null;
      this.data = null;
      this.cursor = -1;
      this.ended = false;
    }
    get available() { return !!this.packed && this.packed.day.count > 0; }
    get count() { return this.available ? this.packed.day.count : 0; }
    async load() {
      if (!this.available) throw new Error('没有内置的真实行情数据');
      if (this.data) return;
      this.data = await decodeGzipInt16(this.packed.day.gz);
      this.cursor = -1; this.ended = false;
    }
    meta() {
      const s = CONFIG.sources.real;
      return {
        symbol: CONFIG.contractLabel, tick: this.packed.tick,
        levels: 5, levelWidth: s.levelWidth, blockWidth: s.blockWidth, heightRefSize: s.heightRefSize, tradeRefSize: s.tradeRefSize,
        count: this.count, startOffset: s.startOffset, speed: s.speed, followDeadZone: s.followDeadZone, replay: true,
      };
    }
    /** 第 i 条记录 → 盘口切片（mid 取买卖一的中点，用于镜头跟随；last 为最新价） */
    _record(i) {
      const d = this.data, b = i * FIELDS, px = v => v / this.packed.scale, tick = this.packed.tick;
      const asks = [], bids = [];
      for (let k = 0; k < 5; k++) {
        const ap = px(d[b + 2 + k]), av = d[b + 7 + k];
        if (ap > 0 && av > 0) asks.push({ price: ap, size: av });
        const bp = px(d[b + 12 + k]), bv = d[b + 17 + k];
        if (bp > 0 && bv > 0) bids.push({ price: bp, size: bv });
      }
      const trades = [];
      const buyV = d[b + 22], sellV = d[b + 23];
      if (buyV > 0) trades.push({ price: px(d[b + 24]), size: buyV, side: 'buy' });
      if (sellV > 0) trades.push({ price: px(d[b + 25]), size: sellV, side: 'sell' });
      const last = px(d[b + 1]);
      const mid = asks.length && bids.length ? (asks[0].price + bids[0].price) / 2 : last;
      return { mid, last, tickSize: tick, bids, asks, trades };
    }
    /** 把数据时钟推进到 dataTime，推送途中经过的记录 */
    update(dataTime) {
      if (!this.data) return;
      const last = this.count - 1;
      const k = Math.min(Math.floor(dataTime), last);
      while (this.cursor < k) { this.cursor++; if (this.onSnapshot) this.onSnapshot(this._record(this.cursor), this.cursor); }
      if (this.cursor >= last) this.ended = true;
    }
    /** 结束于 endIndex（不含）之前的 count 条历史记录 */
    history(endIndex, count) {
      const out = [], n = this.count;
      for (let i = Math.max(0, Math.min(endIndex, n) - count); i < endIndex && i < n; i++) out.push({ snap: this._record(i), t: i });
      return out;
    }
    seek(t) { this.cursor = Math.max(-1, Math.floor(t) - 1); this.ended = false; }
    clockOf(i) {
      const n = this.count;
      const c = this.data[clamp(Math.floor(i), 0, n - 1) * FIELDS] + this.packed.clockOffset;
      return `${pad2(Math.floor(c / 3600))}:${pad2(Math.floor(c / 60) % 60)}:${pad2(c % 60)}`;
    }
    start(fn) { this.onSnapshot = fn; }
    stop() { this.onSnapshot = null; }
  }

  // ==================================================================
  //  SimulatedFeed · 模拟行情源
  //  维护一张持久化的限价订单簿（Map<价格, 量>），数据时钟每跨过一秒演化一次，
  //  产出“多档位盘口切片 + 这一秒的主动成交”。
  // ==================================================================
  class SimulatedFeed {
    constructor(cfg) {
      this.cfg = cfg;
      this.tick = cfg.tickSize;
      this.levels = cfg.levels;
      this.mid = cfg.initialPrice;
      this.momentum = 0;
      this.bids = new Map();
      this.asks = new Map();
      this.onSnapshot = null;
      this.lastInt = -1;
      this._seed();
    }
    _round(p) { return Math.round(p / this.tick) * this.tick; }
    _gauss() {
      let u = 0, v = 0;
      while (u === 0) u = Math.random();
      while (v === 0) v = Math.random();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }
    _randSize() { return 0.3 + Math.pow(Math.random(), 2.4) * 9; }
    _seed() {
      const m = this._round(this.mid);
      for (let i = 1; i <= this.levels * 2; i++) {
        this.bids.set(this._round(m - i * this.tick), this._randSize());
        this.asks.set(this._round(m + i * this.tick), this._randSize());
      }
    }
    meta() {
      const s = this.cfg;
      return {
        symbol: CONFIG.contractLabel, tick: this.tick, levels: this.levels,
        levelWidth: s.levelWidth, blockWidth: s.blockWidth, heightRefSize: s.heightRefSize, tradeRefSize: s.tradeRefSize,
        count: Infinity, startOffset: 0, speed: s.speed, followDeadZone: s.followDeadZone, replay: false,
      };
    }
    setLevels(n) { this.levels = n; }
    /** 生成 count 秒历史（时间戳为负数），用于开场预填 */
    prefill(count) { const out = []; for (let t = -count; t < 0; t++) out.push({ snap: this.step(), t }); return out; }
    history() { return []; }
    update(dataTime) {
      const k = Math.floor(dataTime);
      while (this.lastInt < k) { this.lastInt++; if (this.onSnapshot) this.onSnapshot(this.step(), this.lastInt); }
    }
    seek(t) { this.lastInt = Math.floor(t) - 1; }
    get ended() { return false; }
    clockOf() { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }
    start(fn) { this.onSnapshot = fn; }
    stop() { this.onSnapshot = null; }
    /** 推进一秒，返回一帧盘口切片 */
    step() {
      const t = this.tick;
      // 1) 中间价：带动量的随机游走 + 偶发跳变
      this.momentum = this.momentum * 0.72 + this._gauss() * t * 0.45;
      let d = this.momentum + this._gauss() * t * 0.35;
      if (Math.random() < 0.05) d += (Math.random() < 0.5 ? -1 : 1) * t * (2 + Math.random() * 3);
      this.mid = this._round(this.mid + d);
      // 2) 现有档位随机增减，部分被大块吃掉
      const mutate = book => {
        for (const [p, s] of book) {
          let ns = s * (0.78 + Math.random() * 0.5);
          if (Math.random() < 0.07) ns *= 0.15;
          if (ns < 0.25) book.delete(p); else book.set(p, ns);
        }
      };
      mutate(this.bids); mutate(this.asks);
      // 3) 清理被价格穿越的档位
      for (const p of this.bids.keys()) if (p >= this.mid) this.bids.delete(p);
      for (const p of this.asks.keys()) if (p <= this.mid) this.asks.delete(p);
      // 4) 补充新档位
      for (let i = 1; i <= this.levels * 2; i++) {
        const pb = this._round(this.mid - i * t), pa = this._round(this.mid + i * t);
        if (!this.bids.has(pb) && Math.random() < 0.35) this.bids.set(pb, this._randSize());
        if (!this.asks.has(pa) && Math.random() < 0.35) this.asks.set(pa, this._randSize());
      }
      // 5) 偶尔出现大墙
      if (Math.random() < 0.07) {
        const side = Math.random() < 0.5 ? this.bids : this.asks;
        const away = 2 + Math.floor(Math.random() * Math.max(1, this.levels - 1));
        const sign = side === this.bids ? -1 : 1;
        side.set(this._round(this.mid + sign * away * t), 16 + Math.random() * 22);
      }
      const bestBid = this.bids.size ? Math.max(...this.bids.keys()) : this._round(this.mid - t);
      const bestAsk = this.asks.size ? Math.min(...this.asks.keys()) : this._round(this.mid + t);
      // 6) 成交：主动买吃掉卖一（绿），主动卖砸到买一（红）
      const trades = [];
      const bias = Math.tanh(this.momentum / (t * 0.8)) * 0.3;
      const n = Math.random() < 0.2 ? 0 : 1 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const side = Math.random() < 0.5 + bias ? 'buy' : 'sell';
        const price = side === 'buy' ? bestAsk : bestBid;
        const size = 0.05 + Math.pow(Math.random(), 1.8) * 1.2;
        const book = side === 'buy' ? this.asks : this.bids;
        const left = (book.get(price) || 0) - size;
        if (left < 0.05) book.delete(price); else book.set(price, left);
        trades.push({ price, size, side });
      }
      const pick = (book, cmp) => [...book].sort((a, b) => cmp(a[0], b[0])).slice(0, this.levels).map(([price, size]) => ({ price, size }));
      return {
        mid: this.mid, last: this.mid, tickSize: this.tick,
        bids: pick(this.bids, (a, b) => b - a),
        asks: pick(this.asks, (a, b) => a - b),
        trades,
      };
    }
  }


  OB.FIELDS = FIELDS;
  OB.decodeGzipInt16 = decodeGzipInt16;
  OB.ReplayFeed = ReplayFeed;
  OB.SimulatedFeed = SimulatedFeed;
})(window.OB = window.OB || {});
