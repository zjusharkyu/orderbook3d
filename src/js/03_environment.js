/* 03_environment · 环境：背景穹顶、星空、尘埃、地面、地面价格标尺、最新价折线 */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG } = OB;

  // ------------------------------------------------------------------
  //  BackgroundDome · 渐变背景穹顶（跟随相机，永远在远处）
  // ------------------------------------------------------------------
  class BackgroundDome {
    constructor(cfg) {
      const c = cfg.colors;
      this.uniforms = {
        uTop: { value: new THREE.Color(c.bgTop) },
        uMid: { value: new THREE.Color(c.bgMid) },
        uBottom: { value: new THREE.Color(c.bgBottom) },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          varying vec3 vDir;
          void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uBottom;
          varying vec3 vDir;
          void main() {
            float h = vDir.y;
            vec3 col = mix(uBottom, uMid, smoothstep(-0.45, 0.02, h));
            col = mix(col, uTop, smoothstep(0.02, 0.75, h));
            gl_FragColor = vec4(col, 1.0);
          }`,
        side: THREE.BackSide, depthWrite: false,
      });
      this.mesh = new THREE.Mesh(new THREE.SphereGeometry(280, 32, 20), mat);
      this.mesh.renderOrder = -10;
      this.mesh.frustumCulled = false;
    }
    update(camPos) { this.mesh.position.copy(camPos); }
  }

  // ------------------------------------------------------------------
  //  Starfield · 星空穹顶（跟随相机的上半球，缓慢闪烁）
  // ------------------------------------------------------------------
  class Starfield {
    constructor(cfg, count = 900) {
      const pos = new Float32Array(count * 3), phase = new Float32Array(count), size = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const theta = Math.random() * Math.PI * 2;
        const cosPhi = 1 - Math.random() * 0.86;          // 只在上半球，避开地平线附近
        const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
        const r = 190 + Math.random() * 60;
        pos[i * 3] = r * sinPhi * Math.cos(theta);
        pos[i * 3 + 1] = r * cosPhi;
        pos[i * 3 + 2] = r * sinPhi * Math.sin(theta);
        phase[i] = Math.random() * Math.PI * 2;
        size[i] = 1 + Math.pow(Math.random(), 3) * 2.6;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      this.uniforms = { uTime: { value: 0 }, uPixelRatio: { value: 1 } };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute float aPhase; attribute float aSize;
          uniform float uTime; uniform float uPixelRatio;
          varying float vA; varying vec3 vC;
          void main() {
            vA = 0.55 + 0.45 * sin(uTime * (0.5 + fract(aPhase) * 0.9) + aPhase);
            vC = mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.78, 0.92), fract(aPhase * 7.3));
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uPixelRatio;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          varying float vA; varying vec3 vC;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.05, d) * vA * 0.85;
            gl_FragColor = vec4(vC, a);
          }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      this.points = new THREE.Points(geo, mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = -9;
    }
    update(camPos, time, dpr) {
      this.points.position.copy(camPos);
      this.uniforms.uTime.value = time;
      this.uniforms.uPixelRatio.value = dpr;
    }
  }

  // ------------------------------------------------------------------
  //  Dust · 隧道内漂浮尘埃（缓慢上升、随时间摆动）
  // ------------------------------------------------------------------
  class Dust {
    constructor(cfg, count = 320) {
      const pos = new Float32Array(count * 3), speed = new Float32Array(count), phase = new Float32Array(count), size = new Float32Array(count);
      const half = 24;
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() * 2 - 1) * half;
        pos[i * 3 + 1] = Math.random() * 9;
        pos[i * 3 + 2] = -cfg.maxSeconds * cfg.sliceDepth - 6 + Math.random() * (cfg.maxSeconds * cfg.sliceDepth + 8);
        speed[i] = 0.15 + Math.random() * 0.35;
        phase[i] = Math.random() * Math.PI * 2;
        size[i] = 1 + Math.pow(Math.random(), 2) * 2.5;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      this.uniforms = { uTime: { value: 0 }, uPixelRatio: { value: 1 }, uColor: { value: new THREE.Color('#9fb4ff') } };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute float aSpeed; attribute float aPhase; attribute float aSize;
          uniform float uTime; uniform float uPixelRatio;
          varying float vA;
          void main() {
            vec3 p = position;
            p.y = mod(p.y + uTime * aSpeed, 9.0);
            p.x += sin(uTime * 0.25 + aPhase) * 0.5;
            p.z += cos(uTime * 0.2 + aPhase * 1.3) * 0.4;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = clamp(aSize * uPixelRatio * (26.0 / -mv.z), 1.0, 5.0);
            gl_Position = projectionMatrix * mv;
            vA = 0.5 + 0.5 * sin(uTime * 1.4 + aPhase * 3.0);
          }`,
        fragmentShader: `
          uniform vec3 uColor; varying float vA;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d) * (0.18 + 0.32 * vA);
            gl_FragColor = vec4(uColor, a);
          }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      this.points = new THREE.Points(geo, mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = 4;
    }
    update(camX, time, dpr) {
      this.points.position.x = camX;
      this.uniforms.uTime.value = time;
      this.uniforms.uPixelRatio.value = dpr;
    }
  }


  // ==================================================================
  //  FloorGrid · 地面
  //  半透明深色湿面（透出下方镜像倒影，掠射角更透）+ 随时间滚动的网格 + 中轴微光。
  // ==================================================================
  class FloorGrid {
    constructor(cfg) {
      this.cfg = cfg;
      const c = cfg.colors;
      this.uniforms = {
        uScroll: { value: 0 },
        uCell: { value: cfg.sliceDepth },
        uCellX: { value: 1 },        // x 方向格宽 = 一个最小变动价位（与积木列对齐）
        uPhaseX: { value: 0.5 },     // x 方向格线相位（落在相邻积木之间）
        uColor: { value: new THREE.Color(c.grid) },
        uFogColor: { value: new THREE.Color(c.bgMid) },
        uFogNear: { value: 18 },
        uFogFar: { value: 70 },
        uCenterX: { value: 0 },
        uReflect: { value: cfg.reflection ? 1 : 0 },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          varying vec3 vW;
          void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: `
          uniform float uScroll; uniform float uCell; uniform float uCellX; uniform float uPhaseX; uniform float uFogNear; uniform float uFogFar; uniform float uCenterX; uniform float uReflect;
          uniform vec3 uColor; uniform vec3 uFogColor;
          varying vec3 vW;
          float gridLine(vec2 c, float w) {
            vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
            return 1.0 - min(min(g.x, g.y) * w, 1.0);
          }
          void main() {
            // 格线落在积木之间：x 方向按价位格宽、相位来自档位位置；z 方向按每秒切片边界
            vec2 c = vec2((vW.x - uPhaseX) / uCellX, -vW.z / uCell - uScroll + 0.5);
            float minor = gridLine(c, 1.0);
            float major = gridLine(c / 5.0, 2.2);
            float fog = smoothstep(uFogNear, uFogFar, distance(vW, cameraPosition));
            vec3 V = normalize(cameraPosition - vW);
            float fres = pow(1.0 - max(V.y, 0.0), 3.0);                 // 掠射角：反射更强 → 地面更透
            float line = max(minor * 0.22, major * 0.45);
            vec3 base = uFogColor * 0.5;
            vec3 col = mix(base, uColor * (0.8 + major * 0.8), line);
            float alpha = mix(mix(0.86, 0.34, fres * uReflect), 1.0, line);   // 倒影开启时地面更透，掠射角最透
            float cx = (vW.x - uCenterX) / uCell;
            float glow = exp(-cx * cx * 0.08) * 0.14;
            col += uColor * glow;
            alpha += glow * 0.5;
            col = mix(col, uFogColor, fog);
            alpha = mix(alpha, 1.0, fog);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
          }`,
        transparent: true, depthWrite: true, extensions: { derivatives: true },
      });
      const geo = new THREE.PlaneGeometry(1600, 1600);
      geo.rotateX(-Math.PI / 2);
      this.mesh = new THREE.Mesh(geo, mat);
      this.mesh.position.y = -0.02;
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 1;
    }
    setReflection(on) { this.uniforms.uReflect.value = on ? 1 : 0; }
    update(scroll, fogNear, fogFar, centerX, cellX, phaseX) {
      const u = this.uniforms;
      u.uScroll.value = scroll;
      u.uFogNear.value = fogNear;
      u.uFogFar.value = fogFar;
      u.uCenterX.value = centerX;
      if (cellX) u.uCellX.value = cellX;
      if (phaseX != null) u.uPhaseX.value = phaseX;
    }
  }

  // ------------------------------------------------------------------
  //  FloorPriceRuler · 地面价格标尺
  //  价格标签平铺在最新一切片前方的地面上，文字顺时针转 90°、沿时间轴方向阅读（像路面标线），
  //  无边框、高亮发光；只在当前有挂单档位的价格列显示；如有成交，在成交价处（前方一排）
  //  同样显示价格，按主动买 / 卖着色。位置按价格固定在世界坐标，不随镜头滑动，淡入淡出。
  // ------------------------------------------------------------------
  class FloorPriceRuler {
    constructor(cfg) {
      this.cfg = cfg;
      this.group = new THREE.Group();
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI / 2);                 // 平躺
      this.geo = geo;
      this.items = new Map();                    // price → { mesh, target }        档位标签
      this.trades = new Map();                   // side|price → { mesh, target, life }  成交价标签
      this.pool = [];
      this._tex = new Map();
      this.zFront = 0.65;                        // 档位标签条起始深度（最新切片前方）
      this.len = 2.0;                            // 标签沿 z（阅读方向）的长度
      this.tradeGap = 0.3;                       // 成交价标签条与档位标签条的间距
      this.tradeLife = 2.0;                      // 成交价标签在最后一笔成交后保持的秒数
      this.rotY = -Math.PI / 2;                  // 当前文字朝向（左侧视角：阅读方向 +z，字头朝 +x）
      this.flipped = false;                      // 镜头转到右侧时翻转为 +π/2（字头朝 -x）
    }
    _texture(text, color) {
      const key = color + text;
      let tex = this._tex.get(key);
      if (tex) return tex;
      if (this._tex.size > 400) { for (const t of this._tex.values()) t.dispose(); this._tex.clear(); }
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 128;                 // 2 的幂尺寸，便于 mipmap
      const g = cv.getContext('2d');
      g.textAlign = 'center'; g.textBaseline = 'middle';
      // 按文字实际宽度自适应字号：保证整段文字落在画布安全边距内，放大后也不会被裁切
      let fs = 84;
      const maxW = cv.width - 20;
      for (;;) {
        g.font = `bold ${fs}px Consolas, "Microsoft YaHei", Menlo, monospace`;
        if (g.measureText(text).width <= maxW || fs <= 36) break;
        fs -= 2;
      }
      g.fillStyle = color;                             // 无光晕、无描边，边界清晰
      g.fillText(text, cv.width / 2, cv.height / 2 + 2);
      tex = new THREE.CanvasTexture(cv);
      tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 8;
      this._tex.set(key, tex);
      return tex;
    }
    _acquire() {
      if (this.pool.length) return this.pool.pop();
      const m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.y = this.rotY;                      // 文字顺时针转 90°：阅读方向沿 +z，字头朝 +x；随镜头侧向翻转
      m.renderOrder = 2;
      m.frustumCulled = false;
      return m;
    }
    /** 放置：x 为价格列位置，z0 为标签条起始深度；H 为跨价格列的宽度（字高方向），L 为阅读方向长度 */
    _place(mesh, x, z0, H, L) {
      mesh.position.set(x, 0.015, z0 + L / 2);
      mesh.scale.set(L, 1, H);
    }
    _spawn(map, key, text, color, x, z0, H, L, life) {
      const mesh = this._acquire();
      mesh.material.map = this._texture(text, color);
      mesh.material.needsUpdate = true;
      mesh.material.opacity = 0;
      this._place(mesh, x, z0, H, L);
      this.group.add(mesh);
      const it = { mesh, target: 1, life, key };
      map.set(key, it);
      return it;
    }
    /** 用最新切片的盘口与成交更新标签：有档位的价格才显示；成交价处同样显示 */
    setBook(snap, xOf, levelWidth, tick) {
      if (!snap) return;
      const H = levelWidth * 0.92;
      const wanted = new Map();
      for (const lv of snap.bids) if (lv.price > 0 && lv.size > 0) wanted.set(lv.price, 'bid');
      for (const lv of snap.asks) if (lv.price > 0 && lv.size > 0) wanted.set(lv.price, 'ask');
      for (const [price, side] of wanted) {
        let it = this.items.get(price);
        if (!it) it = this._spawn(this.items, price, fmtPrice(price, tick), side === 'bid' ? '#8f9bb0' : '#a88c9e', xOf(price), this.zFront, H, this.len, Infinity);
        it.target = 1;
      }
      for (const [price, it] of this.items) if (!wanted.has(price)) it.target = 0;
      // 成交价标签：放在档位标签前方一排，颜色按主动买（绿）/ 卖（红）；持续成交则常亮，停止后淡出
      // 同一价位同时有主动买与主动卖时，卖方标签再向前错开一排，避免重叠
      // （颜色亮度控制在辉光阈值之下，保证文字边界清晰、不发虚）
      const z0 = this.zFront + this.len + this.tradeGap;
      const trades = snap.trades || [];
      const buyPrices = new Set(trades.filter(t => t.side === 'buy' && t.price > 0 && t.size > 0).map(t => t.price));
      for (const tr of trades) {
        if (!(tr.price > 0) || !(tr.size > 0)) continue;
        const side = tr.side === 'buy' ? 'buy' : 'sell';
        const key = side + '|' + tr.price;
        const L = this.len * 0.9;
        const zRow = (side === 'sell' && buyPrices.has(tr.price)) ? z0 + L + 0.2 : z0;
        let it = this.trades.get(key);
        if (!it) it = this._spawn(this.trades, key, fmtPrice(tr.price, tick), side === 'buy' ? '#6aa87f' : '#a86f7c', xOf(tr.price), zRow, H, L, this.tradeLife);
        else this._place(it.mesh, xOf(tr.price), zRow, H, L);
        it.life = this.tradeLife;
        it.target = 1;
      }
    }
    clear() {
      for (const [k, it] of this.items) { this.group.remove(it.mesh); this.pool.push(it.mesh); }
      for (const [k, it] of this.trades) { this.group.remove(it.mesh); this.pool.push(it.mesh); }
      this.items.clear(); this.trades.clear();
    }
    update(dt, camera, center) {
      // 随镜头侧向翻转：镜头位于隧道中心右侧时文字转为字头朝右、阅读方向反转，便于从右侧阅读（带滞回、平滑过渡）
      if (camera && center) {
        const dx = camera.position.x - center.x, dz = camera.position.z - center.z;
        const vx = dx / (Math.hypot(dx, dz) || 1);
        if (!this.flipped && vx > 0.45) this.flipped = true;
        else if (this.flipped && vx < 0.3) this.flipped = false;
        this.rotY += ((this.flipped ? Math.PI / 2 : -Math.PI / 2) - this.rotY) * (1 - Math.exp(-dt * 7));
      }
      const k2 = 1 - Math.exp(-dt * 6);
      for (const it of this.items.values()) { it.mesh.rotation.y = this.rotY; this._fade(this.items, it.key, it, k2); }
      for (const it of this.trades.values()) {
        it.mesh.rotation.y = this.rotY;
        if (it.life !== Infinity) { it.life -= dt; if (it.life <= 0) it.target = 0; }
        this._fade(this.trades, it.key, it, k2);
      }
    }
    _fade(map, key, it, k2) {
      const m = it.mesh.material;
      m.opacity += (it.target - m.opacity) * k2;
      if (it.target === 0 && m.opacity < 0.02) { this.group.remove(it.mesh); this.pool.push(it.mesh); map.delete(key); }
    }
  }

  // ------------------------------------------------------------------
  //  PriceLine · 最新价折线
  //  把每个切片的最新价按时间连成一条折线，悬浮高度 = 1 手挂单积木高度的一半，
  //  十字双面带（平铺 + 竖直）任意视角可见；白色加亮加粗，由旧到新渐暗，最新点带白色标记。
  // ------------------------------------------------------------------
  class PriceLine {
    constructor(cfg) {
      this.cfg = cfg;
      this.maxSegs = 96;
      this.halfW = 0.18;
      const n = this.maxSegs * 12;
      this.pos = new Float32Array(n * 3);
      this.col = new Float32Array(n * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
      this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 1, depthWrite: false }));
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 3;
      this.marker = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthWrite: false }));
      this.marker.frustumCulled = false;
      this.marker.renderOrder = 3;
      this.group = new THREE.Group();
      this.group.add(this.mesh);
      this.group.add(this.marker);
    }
    /** pts：[{ x, y, z, c }] 由旧到新，c 为亮度 0..1 */
    update(pts) {
      const P = this.pos, C = this.col, hw = this.halfW;
      const segs = Math.max(0, Math.min(pts.length - 1, this.maxSegs));
      const start = Math.max(0, pts.length - 1 - segs);
      let vi = 0;
      const put = (x, y, z, c) => { P[vi * 3] = x; P[vi * 3 + 1] = y; P[vi * 3 + 2] = z; C[vi * 3] = c; C[vi * 3 + 1] = c; C[vi * 3 + 2] = c; vi++; };
      for (let i = start; i < start + segs; i++) {
        const a = pts[i], b = pts[i + 1];
        let dx = b.x - a.x, dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
        const nx = -dz * hw, nz = dx * hw;               // xz 平面内的垂线 → 平铺带
        put(a.x + nx, a.y, a.z + nz, a.c); put(a.x - nx, a.y, a.z - nz, a.c); put(b.x + nx, b.y, b.z + nz, b.c);
        put(b.x + nx, b.y, b.z + nz, b.c); put(a.x - nx, a.y, a.z - nz, a.c); put(b.x - nx, b.y, b.z - nz, b.c);
        put(a.x, a.y + hw, a.z, a.c); put(a.x, a.y - hw, a.z, a.c); put(b.x, b.y + hw, b.z, b.c);   // 竖直带
        put(b.x, b.y + hw, b.z, b.c); put(a.x, a.y - hw, a.z, a.c); put(b.x, b.y - hw, b.z, b.c);
      }
      this.mesh.geometry.setDrawRange(0, vi);
      this.mesh.geometry.attributes.position.needsUpdate = true;
      this.mesh.geometry.attributes.color.needsUpdate = true;
      const l = pts[pts.length - 1];
      if (l) { this.marker.position.set(l.x, l.y, l.z); this.marker.visible = true; this.mesh.visible = true; }
      else { this.marker.visible = false; this.mesh.visible = false; }
    }
  }


  OB.BackgroundDome = BackgroundDome;
  OB.Starfield = Starfield;
  OB.Dust = Dust;
  OB.FloorGrid = FloorGrid;
  OB.FloorPriceRuler = FloorPriceRuler;
  OB.PriceLine = PriceLine;
})(window.OB = window.OB || {});
