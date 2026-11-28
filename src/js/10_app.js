/* 10_app · 应用组装、数据时钟、主循环与对外接口（App / window.OrderBook3D） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG, ReplayFeed, SimulatedFeed, SceneManager, CameraRig, FloorGrid, FloorPriceRuler, PriceLine, OrderBookTunnel, LabelLayer, Hud, Perf, Loader, Starfield, Dust } = OB;

  // ==================================================================
  //  App · 组装、数据时钟、主循环
  // ==================================================================
  class App {
    constructor() {
      this.paused = false;
      this.speed = 1;
      this.visTime = 0;
      this._pending = null;
      this._frame = this._frame.bind(this);
      this.labelState = {
        camX: 0, anchorZ: 0, farZ: 0, spanZ: 30, dist: 30, heightMax: CONFIG.heightMax,
        wallMid: { bid: 0, ask: 0 }, wallTop: { bid: 0, ask: 0 }, wallLeft: -8, wallRight: 8,
        timeX: 0, volX: 0, volZ: -5, hasAxes: false, w: 1, h: 1, project: null,
      };
      this._tmpV = new THREE.Vector3();
    }
    async init() {
      const t0 = performance.now();
      const loader = new Loader(document.getElementById('loader'));
      const canvas = document.getElementById('gl');
      const step = async (p, text, delay = 60) => { loader.set(p, text); await sleep(delay); await nextFrame(); };

      await step(0.05, '初始化渲染器');
      this.sceneMgr = new SceneManager(canvas, CONFIG);
      await step(0.15, '构建场景组件');
      this.rig = new CameraRig(this.sceneMgr.camera, canvas, CONFIG);
      this.grid = new FloorGrid(CONFIG);
      this.sceneMgr.scene.add(this.grid.mesh);
      this.ruler = new FloorPriceRuler(CONFIG);
      this.sceneMgr.scene.add(this.ruler.group);
      this.priceLine = new PriceLine(CONFIG);
      this.sceneMgr.scene.add(this.priceLine.group);
      this.tunnel = new OrderBookTunnel(CONFIG);
      for (const o of this.tunnel.objects) this.sceneMgr.scene.add(o);
      if (CONFIG.stars) { this.stars = new Starfield(CONFIG); this.sceneMgr.scene.add(this.stars.points); }
      if (CONFIG.dust) { this.dust = new Dust(CONFIG); this.sceneMgr.scene.add(this.dust.points); }
      this.labels = new LabelLayer(document.getElementById('labels'), document.getElementById('lines'), this.sceneMgr.camera);
      this.labelState.project = v => this.labels.screenPos(v);
      await step(0.28, '编译着色器', 20);
      this.rig.update(0.016, 0);
      this.sceneMgr.renderer.compile(this.sceneMgr.scene, this.sceneMgr.camera);
      this.sceneMgr.renderer.compile(this.sceneMgr.postfx.quadScene, this.sceneMgr.postfx.quadCam);
      // 行情源
      this.replay = new ReplayFeed(window.__TICK_DATA__);
      this.sim = new SimulatedFeed(CONFIG.sources.sim);
      if (this.replay.available) {
        loader.set(0.40, '解压真实行情');
        await nextFrame();
        await this.replay.load();
      }
      await step(0.55, '预填历史行情');
      await this.setSource(this.replay.available ? 'real' : 'sim');
      await step(0.92, '构建标注');
      this.hud = new Hud(CONFIG, this);
      this.setupLabels();
      this.perf = new Perf(this);
      this.hud.onFeed(this.meta, this.tunnel.time, this.speed);
      this.hud.onSnapshot(this.tunnel.lastSnap || { mid: 0, last: 0 });
      this.last = performance.now();
      loader.set(1, '完成');
      const elapsed = performance.now() - t0;
      if (elapsed < 900) await sleep(900 - elapsed);
      this.rig.intro(performance.now() / 1000);
      requestAnimationFrame(this._frame);
      loader.done();
    }
    /** 切换数据源（真实行情 / 模拟行情）；清空隧道并预填历史 */
    async setSource(kind) {
      if (kind === 'real') {
        if (!this.replay.available) kind = 'sim';
        else await this.replay.load();
      }
      if (this.feed) this.feed.stop();
      this.kind = kind;
      this.feed = kind === 'real' ? this.replay : this.sim;
      this.meta = this.feed.meta();
      this.tunnel.configure(this.meta);
      const start = this.meta.replay ? Math.min(CONFIG.sources.real.startOffset, this.meta.count - 2) : 0;
      this.tunnel.time = start;
      const hist = this._prefill(Math.floor(start));
      this.speed = this.meta.speed;
      this.feed.seek(start);
      this.feed.start((s, t) => this.onSnapshot(s, t));
      this.rig.deadZone = this.meta.followDeadZone != null ? this.meta.followDeadZone : 5;
      this.rig.setPriceX(this.tunnel.priceX);
      this.rig.snapToPrice();
      this.labelState.hasAxes = false;
      if (this.labels) this.labels.resetPositions();
      if (this.hud) {
        this.hud.onFeed(this.meta, start, this.speed);
        this._showLatest(hist);
        this.hud.setClock(this.feed.clockOf(Math.floor(start)));
      }
    }
    _prefill(endIndex) {
      this.tunnel.slices.length = 0;
      this.tunnel.basePrice = null;
      const hist = this.feed.history(endIndex, CONFIG.keepSeconds);
      for (const h of hist) this.tunnel.addSnapshot(h.snap, h.t);
      if (!this.meta.replay) for (const p of this.sim.prefill(Math.ceil(CONFIG.maxSeconds) + 2)) this.tunnel.addSnapshot(p.snap, p.t);
      return hist;
    }
    /** 刷新 HUD 价格与价格刻度：涨跌以预填历史的倒数第二条为基准 */
    _showLatest(hist) {
      if (!this.hud) return;
      const prevSnap = hist && hist.length > 1 ? hist[hist.length - 2].snap : null;
      const prev = prevSnap ? (prevSnap.last != null ? prevSnap.last : prevSnap.mid) : null;
      this.hud.prevMid = null;
      this.hud.onSnapshot(this.tunnel.lastSnap || { mid: 0, last: 0 }, prev);
      this.ruler.clear();
      this._syncRuler();
    }
    /** 用最新切片的盘口刷新地面价格标尺（只在有档位的价格列显示） */
    _syncRuler() {
      const T = this.tunnel;
      if (this.ruler && T.lastSnap) this.ruler.setBook(T.lastSnap, p => T.xOf(p), T.levelWidth, T.tick);
    }
    setSpeed(v) { this.speed = v; if (this.hud) this.hud.setSpeed(v); }
    /** 回看：跳转到数据时钟 t（仅真实行情）。最新价、涨跌、价格刻度随之一并刷新 */
    seek(t) {
      if (!this.meta || !this.meta.replay) return;
      t = clamp(t, 0, this.meta.count - 1);
      this.feed.seek(t);
      this.tunnel.time = t;
      // 记录镜头当前对准的价格：预填会重置基准价，之后把镜头换算到新基准下，保证镜头对准的价格（价格轴）不动
      const T = this.tunnel;
      const camPrice = T.basePrice != null ? T.basePrice + this.rig.followX * T.tick / T.levelWidth : null;
      const hist = this._prefill(Math.floor(t));
      if (camPrice != null) this.rig.followX = (camPrice - T.basePrice) / T.tick * T.levelWidth;
      this.rig.setPriceX(T.priceX);
      this.rig.recenter(this.rig.deadZone * 6);   // 位移不超过 6 个死区时镜头不动，盘口在固定价格轴上跳到新价位
      this.labelState.hasAxes = false;
      if (this.labels) this.labels.resetPositions();
      if (this.hud) {
        this._showLatest(hist);
        this.hud.setClock(this.feed.clockOf(Math.floor(t)));
      }
      this._lastTimeline = -1;
    }
    /** 创建所有 3D 锚定标注。锚点随视角自适应：在各自的真实几何体（墙体墙顶 / 时间轴线 / 量轴线）
     *  上采样候选点，投影后挑选落在屏幕舒适区内的点，带滞回并平滑过渡，因此转动镜头时标签会贴着
     *  墙体与轴线自然滑动，而不是固定在某个世界坐标上。 */
    setupLabels() {
      const L = this.labels, cfg = CONFIG, A = LabelLayer.anchor;
      const V = () => new THREE.Vector3();
      // 候选点选择：上一次的选择仍在舒适区内则保持（滞回）；否则取舒适区内最靠近近端的；都不在则取离目标点最近的
      const pick = (S, cands, rect, prev, target) => {
        const w = S.w, h = S.h;
        const r = rect ? [rect[0] * w, rect[1] * h, rect[2] * w, rect[3] * h] : null;
        const tx = target[0] * w, ty = target[1] * h;
        let best = null, bestD = Infinity;
        for (const c of cands) {
          const s = S.project(c);
          c._inside = !!(s && r && s.x >= r[0] && s.x <= r[2] && s.y >= r[1] && s.y <= r[3]);
          if (!s) continue;
          const d = (s.x - tx) * (s.x - tx) + (s.y - ty) * (s.y - ty);
          if (d < bestD) { bestD = d; best = c; }
        }
        if (prev && prev._inside) return prev;
        if (r) for (const c of cands) if (c._inside) return c;
        return best;
      };
      const DEPTHS = [3, 5, 7, 9, 12, 15, 18, 21, 24];      // 候选深度（数据秒），由近到远
      // 买盘挂单 / 卖盘挂单：贴在各自墙体的墙顶之上，深度自适应
      const mkSide = side => {
        const cands = DEPTHS.map(V);
        let cur = null;
        return S => {
          if (!(S.wallTop[side] > 0)) return null;
          DEPTHS.forEach((d, i) => cands[i].set(S.wallMid[side], S.wallTop[side], S.anchorZ - d));
          cur = pick(S, cands, side === 'bid' ? [0.05, 0.3, 0.45, 0.76] : [0.55, 0.3, 0.95, 0.76], cur, side === 'bid' ? [0.24, 0.5] : [0.76, 0.5]);
          return cur;
        };
      };
      L.addText('buyOrders', '买盘挂单', 'lbl-side lbl-buy', mkSide('bid'));
      L.addText('sellOrders', '卖盘挂单', 'lbl-side lbl-sell', mkSide('ask'));
      // 时间轴：位于卖盘墙外侧上方，横向位置随镜头自适应（保证近端在画面内）；“时间”标签沿线取样
      const lineX = S => S.timeX, lineY = () => cfg.heightMax + 1.6;
      L.addLine('timeLine', A((v, S) => v.set(lineX(S), lineY(), S.farZ)), A((v, S) => v.set(lineX(S), lineY(), S.anchorZ - 0.3)));
      const timeCands = [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85].map(V);
      let timeCur = null;
      L.addText('time', '时间', 'lbl-tag', S => {
        timeCands.forEach((c, i) => c.set(lineX(S), lineY(), S.farZ + (0.15 + 0.1 * i) * S.spanZ));
        timeCur = pick(S, timeCands, null, timeCur, [0.7, 0.22]);
        return timeCur;
      }, 0, -20, false, true);
      L.addText('ago', cfg.maxSeconds + ' 秒前', 'lbl-small', A((v, S) => v.set(lineX(S), lineY(), S.farZ)), -10, -14);
      L.addText('now', '现在', 'lbl-small', A((v, S) => v.set(lineX(S), lineY(), S.anchorZ - 0.3)), 24, 10);
      // 委托量轴：位于卖盘墙外侧，深度随镜头自适应；“委托量”标签沿线取样，贴近画面右侧中部
      const volX = S => S.volX, volZ = S => S.volZ;
      L.addLine('volumeLine', A((v, S) => v.set(volX(S), 0, volZ(S))), A((v, S) => v.set(volX(S), cfg.heightMax + 0.8, volZ(S))));
      const volCands = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(V);
      let volCur = null;
      L.addText('volume', '委托量', 'lbl-tag', S => {
        volCands.forEach((c, i) => c.set(volX(S), (0.1 + 0.15 * i) * (cfg.heightMax + 0.8), volZ(S)));
        volCur = pick(S, volCands, null, volCur, [0.84, 0.5]);
        return volCur;
      }, 40, 0, false, true);
    }
    /** 时间轴横向位置：从卖盘墙外侧逐级向内试，取第一个让近端落在画面内的位置 */
    _pickTimeX(S) {
      const y = CONFIG.heightMax + 1.6, v = this._tmpV;
      for (const g of [1.6, 0.8, 0, -0.8, -1.6, -2.4]) {
        const s = S.project(v.set(S.wallRight + g, y, S.anchorZ - 0.3));
        if (s && s.x > 0.45 * S.w && s.x < 0.985 * S.w && s.y > 0.04 * S.h && s.y < 0.96 * S.h) return S.wallRight + g;
      }
      return S.wallRight + 0.8;
    }
    /** 委托量轴深度：由近到远试，取第一个让轴线中点落在画面右侧区域内的深度 */
    _pickVolZ(S) {
      const v = this._tmpV;
      for (const d of [1.4, 3, 5, 8, 11, 15, 19]) {
        const s = S.project(v.set(S.wallRight + 0.6, CONFIG.heightMax * 0.5, S.anchorZ - d));
        if (s && s.x > 0.55 * S.w && s.x < 0.97 * S.w && s.y > 0.1 * S.h && s.y < 0.9 * S.h) return S.anchorZ - d;
      }
      return S.anchorZ - 5;
    }
    applyConfig() {
      const old = this.rig.defaultDist;
      this.rig.updateTargetZ();
      if (Math.abs(this.rig.goal.dist - old) < 0.01) this.rig.goal.dist = this.rig.defaultDist;
      this.labels.setText('ago', CONFIG.maxSeconds + ' 秒前');
      this.sim.setLevels(CONFIG.sources.sim.levels);
    }
    setReflection(on) { CONFIG.reflection = on; this.tunnel.setReflection(on); this.grid.setReflection(on); }
    onSnapshot(snap, t) {
      if (this.paused) { this._pending = { snap, t: undefined }; return; }
      this.tunnel.addSnapshot(snap, t);
      this.hud.onSnapshot(snap);
      this._syncRuler();
    }
    setPaused(v) {
      this.paused = v;
      document.getElementById('btnPause').classList.toggle('on', v);
      document.getElementById('icoPause').classList.toggle('hidden', v);
      document.getElementById('icoPlay').classList.toggle('hidden', !v);
      if (!v) {
        if (this._pending) { this.tunnel.addSnapshot(this._pending.snap); this.hud.onSnapshot(this._pending.snap); this._pending = null; }
        this.last = performance.now();
      }
    }
    _frame(now) {
      requestAnimationFrame(this._frame);
      // rawDt 用于帧率统计；dt 限幅 1 秒，避免切回标签页时时间跳跃，同时保证 1 Hz 的切片间距正确
      const rawDt = (now - this.last) / 1000;
      const dt = clamp(rawDt, 0, 1.0);
      this.last = now;
      if (!this.paused) {
        this.visTime += dt;
        if (!this.feed.ended) {
          this.tunnel.advance(dt * this.speed);
          this.feed.update(this.tunnel.time);
        }
        this.tunnel.build();
        this.tunnel.setTime(this.visTime);
        this.rig.setPriceX(this.tunnel.priceX);
        this.rig.update(dt, this.visTime);
        const dist = this.rig.cur.dist;
        // 地面网格与积木对齐：x 方向格宽 = 价位宽度，格线相位落在相邻积木之间（取自最新切片的档位位置）
        const snap0 = this.tunnel.lastSnap, T0 = this.tunnel;
        const refLv = snap0 && (snap0.bids[0] || snap0.asks[0]);
        const phaseX = refLv ? T0.xOf(refLv.price) + T0.levelWidth / 2 : null;
        this.grid.update(this.tunnel.dispTime - this.tunnel.newestT, dist * 0.6, dist * 0.6 + this.rig.spanZ * 1.9, this.rig.target.x, T0.levelWidth, phaseX);
        this.ruler.update(dt, this.sceneMgr.camera, this.rig.target);
        // 最新价折线：每个切片的最新价按时间相连，悬浮高度 = 1 手挂单积木高度的一半；白色加亮，由旧到新渐暗
        const TL = this.tunnel, maxAge = CONFIG.maxSeconds, pts = [];
        const lineY = TL.heightOf(1) * 0.5;
        for (const s of TL.slices) {
          const age = TL.dispTime - s.t;
          if (age < -0.05 || age > maxAge) continue;
          pts.push({ x: TL.xOf(s.last), y: lineY, z: TL.anchorZ - age * TL.cfg.sliceDepth, c: 1.0 * (1 - clamp(age / maxAge, 0, 1) * 0.8) });
        }
        this.priceLine.update(pts);
        this.sceneMgr.background.update(this.sceneMgr.camera.position);
        if (this.stars) this.stars.update(this.sceneMgr.camera.position, this.visTime, this.sceneMgr.dpr);
        if (this.dust) this.dust.update(this.rig.target.x, this.visTime, this.sceneMgr.dpr);
        const S = this.labelState;
        S.camX = this.rig.target.x; S.anchorZ = this.tunnel.anchorZ;
        S.spanZ = this.rig.spanZ; S.farZ = S.anchorZ - S.spanZ; S.heightMax = CONFIG.heightMax;
        S.dist = this.rig.cur.dist;
        S.w = window.innerWidth; S.h = window.innerHeight;
        // 最新切片的真实墙体范围：标注沿墙体墙顶自适应落点
        const snap = this.tunnel.lastSnap, T = this.tunnel;
        if (snap && snap.bids.length && snap.asks.length) {
          const bx = snap.bids.map(l => T.xOf(l.price)), ax = snap.asks.map(l => T.xOf(l.price));
          S.wallMid.bid = (Math.min(...bx) + Math.max(...bx)) / 2;
          S.wallMid.ask = (Math.min(...ax) + Math.max(...ax)) / 2;
          S.wallTop.bid = Math.max(...snap.bids.map(l => T.heightOf(l.size))) + 0.45;
          S.wallTop.ask = Math.max(...snap.asks.map(l => T.heightOf(l.size))) + 0.45;
          S.wallLeft = Math.min(...bx) - 1.2; S.wallRight = Math.max(...ax) + 1.2;
        }
        // 时间轴 / 委托量轴的位置随镜头自适应，并做平滑避免跳变
        const tX = this._pickTimeX(S), vX = S.wallRight + 0.6, vZ = this._pickVolZ(S);
        if (!S.hasAxes) { S.timeX = tX; S.volX = vX; S.volZ = vZ; S.hasAxes = true; }
        else {
          const ka = 1 - Math.exp(-dt * 6);
          S.timeX += (tX - S.timeX) * ka; S.volX += (vX - S.volX) * ka; S.volZ += (vZ - S.volZ) * ka;
        }
        this.labels.update(S, dt);
        // 时钟与时间轴（每数据秒更新一次）
        const idx = Math.floor(this.tunnel.time);
        if (idx !== this._lastTimeline) {
          this._lastTimeline = idx;
          this.hud.setClock(this.feed.clockOf(idx));
          this.hud.setTimeline(this.tunnel.time);
        }
        if (this.feed.ended && !this._endedShown) { this._endedShown = true; this.hud.renderClock(this.hud._clock); }
        if (!this.feed.ended) this._endedShown = false;
        this.perf.update(rawDt);
      }
      this.sceneMgr.render(this.visTime);
    }
  }

  // ------------------------------------------------------------------
  //  启动 + 对外接口
  // ------------------------------------------------------------------
  function fatal(msg) {
    const el = document.getElementById('fatal');
    el.style.display = 'flex';
    el.textContent = msg;
  }
  const app = new App();
  window.OrderBook3D = {
    config: CONFIG,
    app,
    /** 推送一帧盘口切片（每秒一次），时间轴按数据时钟推进 */
    pushSnapshot(snap) { app.onSnapshot(snap); },
    /** 停掉内置行情的自动推送，改由外部 pushSnapshot 驱动 */
    useExternalFeed() { app.feed.stop(); },
    /** 替换为自定义行情源：{ start(onSnapshot), stop(), meta() } */
    setFeed(feed) { app.feed.stop(); app.feed = feed; app.meta = feed.meta ? feed.meta() : app.meta; app.tunnel.configure(app.meta); feed.start((s, t) => app.onSnapshot(s, t)); },
    /** 切换数据源：'real' | 'sim' */
    setSource(kind) { return app.setSource(kind === 'real' ? 'real' : 'sim'); },
    /** 回看到数据时钟 t（仅真实行情） */
    seek(t) { app.seek(t); },
    setSpeed(v) { app.setSpeed(v); },
    resetView() { app.rig.reset(); },
    pause(v) { app.setPaused(v === undefined ? !app.paused : !!v); },
    /** 各组件实例，便于单独修改 */
    components() { return { scene: app.sceneMgr, postfx: app.sceneMgr.postfx, camera: app.sceneMgr.camera, rig: app.rig, grid: app.grid, tunnel: app.tunnel, labels: app.labels, hud: app.hud, feed: app.feed, replay: app.replay, sim: app.sim }; },
  };

  window.addEventListener('error', e => fatal('页面出错：' + (e.message || e.error)));
  try {
    const test = document.createElement('canvas');
    if (!(test.getContext('webgl2') || test.getContext('webgl'))) { fatal('当前浏览器不支持 WebGL，无法渲染 3D 场景。'); return; }
    app.init().catch(err => fatal('初始化失败：' + (err && err.message || err)));
  } catch (err) {
    fatal('初始化失败：' + (err && err.message || err));
  }


})(window.OB = window.OB || {});
