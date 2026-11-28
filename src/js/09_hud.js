/* 09_hud · HUD、性能统计（Perf）、加载进度（Loader） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG } = OB;

  // ==================================================================
  //  Hud · 顶部价格、铭牌时钟、底部方向、工具按钮、设置面板、时间轴、快捷键
  // ==================================================================
  class Hud {
    constructor(cfg, app) {
      this.cfg = cfg; this.app = app;
      const $ = id => document.getElementById(id);
      this.$ = $;
      this.priceEl = $('price'); this.deltaEl = $('delta'); this.symbolEl = $('symbol');
      this.arrowUp = $('arrowUp'); this.arrowDown = $('arrowDown');
      this.fpsEl = $('fps'); this.clockEl = $('plateClock'); this.timeline = $('timeline');
      this.prevMid = null;
      this._t = 0;
      $('setMaxSeconds').value = cfg.maxSeconds; $('vMaxSeconds').textContent = cfg.maxSeconds + ' 秒';
      $('setLevels').value = cfg.sources.sim.levels; $('vLevels').textContent = cfg.sources.sim.levels;
      document.querySelectorAll('#segMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === cfg.scrollMode));
      this.bindTools(); this.bindSettings(); this.bindKeys();
    }
    /** 行情切换：更新合约名、时间轴范围与面板可见性（左上铭牌只显示时间与倍速） */
    onFeed(meta, startTime, speed) {
      const $ = this.$;
      this.meta = meta;
      this.symbolEl.textContent = meta.symbol;
      $('rowTimeline').style.display = meta.replay ? '' : 'none';
      $('rowSource').style.display = this.app.replay.available ? '' : 'none';
      $('rowLevels').style.display = meta.replay ? 'none' : '';
      if (meta.replay) {
        this.timeline.max = meta.count - 1;
        this.timeline.value = Math.floor(startTime);
        $('tlStart').textContent = this.app.feed.clockOf(0);
        $('tlEnd').textContent = this.app.feed.clockOf(meta.count - 1);
      }
      document.querySelectorAll('#segSource button').forEach(b => b.classList.toggle('on', (b.dataset.src === 'real') === !!meta.replay));
      this.setSpeed(speed);
      this.prevMid = null;
      this.deltaEl.textContent = '';
    }
    setSpeed(speed) {
      document.querySelectorAll('#segSpeed button').forEach(b => b.classList.toggle('on', +b.dataset.speed === speed));
      this._speed = speed;
      this.renderClock(this._clock || '--:--:--');
    }
    renderClock(text) {
      this._clock = text;
      const ended = this.app.feed && this.app.feed.ended;
      this.clockEl.innerHTML = `${text}<small>${ended ? '已收盘' : this._speed + '×'}</small>`;
    }
    setClock(text) { if (text !== this._clock) this.renderClock(text); }
    setTimeline(v) { if (document.activeElement !== this.timeline) this.timeline.value = Math.floor(v); }
    /** prevPrice：显式指定用于计算涨跌的上一价格（回看时传入前一条记录） */
    onSnapshot(s, prevPrice) {
      const tick = this.app.tunnel.tick;
      const price = s.last != null ? s.last : s.mid;
      this.priceEl.textContent = fmtPrice(price, tick);
      this.priceEl.classList.add('tick');
      clearTimeout(this._t);
      this._t = setTimeout(() => this.priceEl.classList.remove('tick'), 160);
      const prev = prevPrice != null ? prevPrice : (this.prevMid != null ? this.prevMid : price);
      const d = price - prev;
      this.deltaEl.className = d > 0 ? 'up' : d < 0 ? 'down' : '';
      this.deltaEl.textContent = d === 0 ? '· 平盘' : (d > 0 ? '▲ +' : '▼ ') + fmtPrice(Math.abs(d), tick);
      this.arrowUp.classList.toggle('active', d > 0);
      this.arrowDown.classList.toggle('active', d < 0);
      clearTimeout(this._t2);
      this._t2 = setTimeout(() => { this.arrowUp.classList.remove('active'); this.arrowDown.classList.remove('active'); }, 900);
      this.prevMid = price;
    }
    setFps(fps, dpr, n, blocks, bloom) {
      if (this.fpsEl.classList.contains('hidden')) return;
      this.fpsEl.innerHTML = `${fps.toFixed(0)} 帧/秒 · 分辨率 ${dpr.toFixed(2)}x${bloom ? ' · 辉光开' : ''}<br>${n} 个切片 · ${blocks} 块积木`;
    }
    bindTools() {
      const $ = this.$, app = this.app;
      $('btnZoomIn').addEventListener('click', () => app.rig.zoomBy(0.82));
      $('btnZoomOut').addEventListener('click', () => app.rig.zoomBy(1.22));
      $('btnFull').addEventListener('click', () => this.toggleFullscreen());
      $('btnPause').addEventListener('click', () => app.setPaused(!app.paused));
      $('btnSettings').addEventListener('click', () => $('panel').classList.toggle('open'));
    }
    toggleFullscreen() {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    }
    bindSettings() {
      const $ = this.$, app = this.app, cfg = this.cfg;
      $('setMaxSeconds').addEventListener('input', e => {
        cfg.maxSeconds = +e.target.value;
        $('vMaxSeconds').textContent = cfg.maxSeconds + ' 秒';
        app.applyConfig();
      });
      $('setLevels').addEventListener('input', e => {
        cfg.sources.sim.levels = +e.target.value;
        $('vLevels').textContent = cfg.sources.sim.levels;
        app.applyConfig();
      });
      document.querySelectorAll('#segMode button').forEach(b => b.addEventListener('click', () => {
        cfg.scrollMode = b.dataset.mode;
        document.querySelectorAll('#segMode button').forEach(x => x.classList.toggle('on', x === b));
      }));
      document.querySelectorAll('#segSpeed button').forEach(b => b.addEventListener('click', () => app.setSpeed(+b.dataset.speed)));
      document.querySelectorAll('#segSource button').forEach(b => b.addEventListener('click', () => app.setSource(b.dataset.src === 'real' ? 'real' : 'sim')));
      $('timeline').addEventListener('input', e => app.seek(+e.target.value));
      const bindSwitch = (el, initial, onChange) => {
        el.classList.toggle('on', initial);
        el.addEventListener('click', () => { const v = !el.classList.contains('on'); el.classList.toggle('on', v); onChange(v); });
      };
      bindSwitch($('setFollow'), cfg.followPrice, v => { cfg.followPrice = v; app.rig.followPrice = v; });
      bindSwitch($('setAutoRotate'), cfg.autoRotate, v => { cfg.autoRotate = v; app.rig.autoRotate = v; });
      bindSwitch($('setSway'), cfg.idleSway, v => { cfg.idleSway = v; app.rig.idleSway = v; });
      bindSwitch($('setBloom'), cfg.postfx.bloom, v => { cfg.postfx.bloom = v; app.sceneMgr.postfx.enabled = v; });
      bindSwitch($('setReflect'), cfg.reflection, v => { cfg.reflection = v; app.setReflection(v); });
      bindSwitch($('setPerf'), false, v => this.fpsEl.classList.toggle('hidden', !v));
      $('btnReset').addEventListener('click', () => app.rig.reset());
    }
    setBloomSwitch(on) { this.$('setBloom').classList.toggle('on', on); }
    bindKeys() {
      window.addEventListener('keydown', e => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT')) return;
        switch (e.code) {
          case 'Space': e.preventDefault(); this.app.setPaused(!this.app.paused); break;
          case 'KeyR': this.app.rig.reset(); break;
          case 'KeyF': this.toggleFullscreen(); break;
          case 'Equal': case 'NumpadAdd': this.app.rig.zoomBy(0.85); break;
          case 'Minus': case 'NumpadSubtract': this.app.rig.zoomBy(1.18); break;
          case 'Escape': this.$('panel').classList.remove('open'); break;
        }
      });
    }
  }
  // ==================================================================
  //  Perf · 帧率统计 + 自适应（先降分辨率到 1.0，再关辉光，再继续降分辨率）
  // ==================================================================
  class Perf {
    constructor(app) { this.app = app; this.ema = 16.7; this.acc = 0; this.frames = 0; this.cool = 5; this.fps = 0; }
    update(dt) {
      this.ema += (clamp(dt, 0, 1) * 1000 - this.ema) * 0.05;
      this.acc += clamp(dt, 0, 1); this.frames++;
      if (this.acc >= 1) {
        this.fps = this.frames / this.acc;
        const P = this.app.tunnel.pools;
        this.app.hud.setFps(this.fps, this.app.sceneMgr.dpr, this.app.tunnel.slices.length, P.bid.n + P.ask.n, this.app.sceneMgr.postfx.enabled);
        this.frames = 0; this.acc = 0;
      }
      this.cool -= dt;
      if (this.cool > 0 || !CONFIG.adaptiveDpr) return;
      const sm = this.app.sceneMgr;
      if (this.ema > 30) {
        if (sm.dpr > 1.0) { sm.setDpr(sm.dpr - 0.25); this.cool = 3; }
        else if (sm.postfx.enabled) { sm.postfx.enabled = false; this.app.hud.setBloomSwitch(false); this.cool = 3; }
        else if (sm.dpr > 0.75) { sm.setDpr(sm.dpr - 0.25); this.cool = 3; }
      } else if (this.ema < 15) {
        if (!sm.postfx.enabled && CONFIG.postfx.bloom) { sm.postfx.enabled = true; this.app.hud.setBloomSwitch(true); this.cool = 8; }
        else if (sm.dpr < sm.maxDpr) { sm.setDpr(sm.dpr + 0.25); this.cool = 8; }
      }
    }
  }

  // ------------------------------------------------------------------
  //  Loader · 加载进度
  // ------------------------------------------------------------------
  class Loader {
    constructor(el) {
      this.el = el;
      this.bar = el.querySelector('.bar'); this.status = el.querySelector('.status');
    }
    set(p, text) {
      this.bar.style.width = (p * 100).toFixed(0) + '%';
      if (text) this.status.textContent = `${text} · ${(p * 100).toFixed(0)}%`;
    }
    async done() {
      this.set(1, '完成');
      await sleep(250);
      this.el.classList.add('hide');
      await sleep(750);
      this.el.remove();
    }
  }


  OB.Hud = Hud;
  OB.Perf = Perf;
  OB.Loader = Loader;
})(window.OB = window.OB || {});
