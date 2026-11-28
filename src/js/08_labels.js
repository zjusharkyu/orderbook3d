/* 08_labels · HTML/SVG 标注层（LabelLayer） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice } = OB;

  // ==================================================================
  //  LabelLayer · HTML/SVG 标注层
  //  每个标签有一个锚点函数 anchor(state) → Vector3（返回 null 则隐藏）。
  // ==================================================================
  class LabelLayer {
    constructor(root, svg, camera) {
      this.root = root; this.svg = svg; this.camera = camera;
      this.items = new Map(); this.lines = new Map();
      this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
      this._o = { x: 0, y: 0 };
      this.w = window.innerWidth; this.h = window.innerHeight;
    }
    static anchor(fn) { const v = new THREE.Vector3(); return s => { fn(v, s); return v; }; }
    /** hudSafe: 投影落在顶部价格 HUD 区域内时隐藏（避免文字重叠）；clamp: 超出画面时夹到边缘而不是隐藏 */
    addText(id, text, className, anchor, dx = 0, dy = 0, hudSafe = false, clamp = false) {
      const el = document.createElement('div');
      el.className = 'lbl ' + className;
      el.textContent = text;
      this.root.appendChild(el);
      this.items.set(id, { el, anchor, dx, dy, hudSafe, clamp, pos: new THREE.Vector3(), has: false });
      return el;
    }
    setText(id, text) {
      const it = this.items.get(id);
      if (it && it.el.textContent !== text) it.el.textContent = text;
    }
    /** 让所有标签下一帧直接吸附到新锚点（切换行情 / 回看时避免飞过整个画面） */
    resetPositions() { for (const it of this.items.values()) it.has = false; }
    addLine(id, a, b, className = '') {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      el.setAttribute('class', 'ln ' + className);
      this.svg.appendChild(el);
      this.lines.set(id, { el, a, b });
      return el;
    }
    /** 世界坐标 → 屏幕像素。先变换到视图空间判断是否在相机背后，再只乘投影矩阵 */
    _project(p, out) {
      const v = this._a.set(p.x, p.y, p.z).applyMatrix4(this.camera.matrixWorldInverse);
      if (v.z > -0.05) return false;              // 在相机背后
      v.applyMatrix4(this.camera.projectionMatrix);
      out.x = (v.x * 0.5 + 0.5) * this.w;
      out.y = (-v.y * 0.5 + 0.5) * this.h;
      return true;
    }
    /** 供锚点函数使用：返回屏幕坐标 {x,y} 或 null（在相机背后） */
    screenPos(p) { const o = { x: 0, y: 0 }; return this._project(p, o) ? o : null; }
    update(state, dt = 0.016) {
      this.w = window.innerWidth; this.h = window.innerHeight;
      const o = this._o, w = this.w, h = this.h;
      const k = 1 - Math.exp(-dt * 9);          // 锚点平滑：切换候选点时滑动而非跳动
      for (const it of this.items.values()) {
        const target = it.anchor(state);
        if (!target) {
          if (it.el.style.display !== 'none') it.el.style.display = 'none';
          it.has = false;
          continue;
        }
        if (!it.has) { it.pos.copy(target); it.has = true; } else it.pos.lerp(target, k);
        if (!this._project(it.pos, o)) {
          if (it.el.style.display !== 'none') it.el.style.display = 'none';
          continue;
        }
        if (it.clamp) {
          // 轴线贴近画面边缘时把标签夹回画面内；轴线完全出画则隐藏
          const fx = o.x + it.dx, fy = o.y + it.dy;
          if (fx < -120 || fx > w + 120 || fy < -120 || fy > h + 120) {
            if (it.el.style.display !== 'none') it.el.style.display = 'none';
            continue;
          }
          const hw = (it.el.offsetWidth || 0) / 2, hh = (it.el.offsetHeight || 0) / 2;
          o.x = clamp(fx, 8 + hw, w - 8 - hw); o.y = clamp(fy, 8 + hh, h - 8 - hh);
        }
        else if (o.x < -300 || o.x > w + 300 || o.y < -120 || o.y > h + 120
          || (it.hudSafe && o.y < 125 && Math.abs(o.x - w * 0.5) < 190)) {
          if (it.el.style.display !== 'none') it.el.style.display = 'none';
          continue;
        }
        if (it.el.style.display) it.el.style.display = '';
        const ox = it.clamp ? 0 : it.dx, oy = it.clamp ? 0 : it.dy;
        it.el.style.transform = `translate(${(o.x + ox).toFixed(1)}px, ${(o.y + oy).toFixed(1)}px) translate(-50%, -50%)`;
      }
      for (const ln of this.lines.values()) {
        const a = ln.a(state), b = ln.b(state);
        if (!a || !b || !this._project(a, o)) { ln.el.setAttribute('visibility', 'hidden'); continue; }
        const ax = o.x, ay = o.y;
        const vb = this._b.set(b.x, b.y, b.z).applyMatrix4(this.camera.matrixWorldInverse);
        if (vb.z > -0.05) { ln.el.setAttribute('visibility', 'hidden'); continue; }
        vb.applyMatrix4(this.camera.projectionMatrix);
        const bx = (vb.x * 0.5 + 0.5) * w, by = (-vb.y * 0.5 + 0.5) * h;
        ln.el.setAttribute('visibility', 'visible');
        ln.el.setAttribute('x1', ax.toFixed(1)); ln.el.setAttribute('y1', ay.toFixed(1));
        ln.el.setAttribute('x2', bx.toFixed(1)); ln.el.setAttribute('y2', by.toFixed(1));
      }
    }
  }


  OB.LabelLayer = LabelLayer;
})(window.OB = window.OB || {});
