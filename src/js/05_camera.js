/* 05_camera · 轨道相机（CameraRig） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG } = OB;

  // ==================================================================
  //  CameraRig · 轨道相机
  //  左键/单指拖动旋转，滚轮/双指缩放，双击复位；开场入场运镜；静止呼吸微动；
  //  target.x 平滑跟随价格坐标（价格涨 → 镜头右移），target.z 锚定在隧道上。
  // ==================================================================
  class CameraRig {
    constructor(camera, dom, cfg) {
      this.camera = camera; this.dom = dom; this.cfg = cfg;
      const c = cfg.camera;
      this.goal = { yaw: c.yaw, pitch: c.pitch, dist: 10 };
      this.cur = { yaw: c.yaw, pitch: c.pitch, dist: 10 };
      this.target = new THREE.Vector3(0, c.targetY, 0);
      this.timeAnchorZ = 0;          // 最新切片所在的 z
      this.spanZ = 1;
      this.priceX = 0;               // 当前价格在世界坐标中的 x
      this.followX = 0;              // 镜头实际跟随到的 x
      this.followPrice = cfg.followPrice;
      this.deadZone = 5;          // 价格在 ±deadZone 内漂移时镜头不动，价格轴保持固定
      this.dzBoost = 0;           // 死区的临时放大系数（回看后由 recenter 设置，随时间衰减）
      this.autoRotate = cfg.autoRotate;
      this.idleSway = cfg.idleSway;
      this.idle = 0; this.lastInteract = -10;
      this.introT = 0;
      this.pointers = new Map();
      this.pinchDist = 0;
      this.updateTargetZ();
      this.goal.dist = this.cur.dist = this.defaultDist;
      this.bind();
    }
    updateTargetZ() {
      const c = this.cfg.camera;
      this.spanZ = this.cfg.maxSeconds * this.cfg.sliceDepth;
      this.target.z = this.timeAnchorZ - this.spanZ * c.targetZFactor;
      // 距离 = 基础距离 + 隧道长度 × 系数：短隧道不至于贴得太近，长隧道能看全
      this.defaultDist = c.baseDist + this.spanZ * c.distFactor;
    }
    setPriceX(x) { this.priceX = x; }
    /** 立即吸附到当前价格（切换行情时使用） */
    snapToPrice() { this.followX = this.priceX; }
    /** 回看时：价格位移在阈值内保持镜头不动（价格轴不动，盘口相对跳到新价位），超过才平滑追上；
     *  回看后死区暂时放大并缓慢收回，让镜头先停住几秒再开始跟随 */
    recenter(snapThreshold) {
      if (Math.abs(this.priceX - this.followX) > snapThreshold) this.followX = this.priceX;
      this.dzBoost = 4;
    }
    reset() {
      const c = this.cfg.camera;
      this.goal.yaw = c.yaw; this.goal.pitch = c.pitch; this.goal.dist = this.defaultDist;
      this.followX = this.priceX;
    }
    /** 开场：从远处高位缓缓推入 */
    intro(time) {
      if (!this.cfg.intro) return;
      this.cur.dist = this.defaultDist * 2.1;
      this.cur.pitch = clamp(this.cfg.camera.pitch + 0.32, this.cfg.camera.minPitch, this.cfg.camera.maxPitch);
      this.cur.yaw = this.cfg.camera.yaw - 0.35;
      this.introT = 3.0;
      this.lastInteract = time;
    }
    zoomBy(f) {
      const c = this.cfg.camera;
      this.goal.dist = clamp(this.goal.dist * f, c.minDist, c.maxDist);
    }
    bind() {
      const el = this.dom, cc = this.cfg.camera;
      const interact = () => { this.lastInteract = performance.now() / 1000; this.introT = 0; };
      el.addEventListener('pointerdown', e => {
        el.setPointerCapture(e.pointerId);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.pinchDist = this.pointers.size === 2 ? this._pinch() : 0;
        interact();
      });
      el.addEventListener('pointermove', e => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (this.pointers.size === 1) {
          this.goal.yaw -= dx * 0.0055;
          this.goal.pitch = clamp(this.goal.pitch + dy * 0.0045, cc.minPitch, cc.maxPitch);
        } else if (this.pointers.size === 2) {
          const d = this._pinch();
          if (this.pinchDist > 0) this.zoomBy(this.pinchDist / d);
          this.pinchDist = d;
        }
      });
      const up = e => { this.pointers.delete(e.pointerId); this.pinchDist = 0; };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('wheel', e => { e.preventDefault(); this.zoomBy(Math.exp(e.deltaY * 0.0012)); interact(); }, { passive: false });
      el.addEventListener('dblclick', () => { this.reset(); interact(); });
      el.addEventListener('contextmenu', e => e.preventDefault());
    }
    _pinch() {
      const [a, b] = [...this.pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    update(dt, time) {
      const g = this.goal, c = this.cur;
      if (this.autoRotate) g.yaw += dt * 0.1;
      // 入场推入用更柔和的缓动
      let k = 1 - Math.exp(-dt * 7);
      if (this.introT > 0) { this.introT -= dt; k = 1 - Math.exp(-dt * 1.6); }
      c.yaw += (g.yaw - c.yaw) * k;
      c.pitch += (g.pitch - c.pitch) * k;
      c.dist += (g.dist - c.dist) * k;
      // 静止 2 秒后镜头轻微呼吸
      const idleTarget = (this.idleSway && time - this.lastInteract > 2) ? 1 : 0;
      this.idle += (idleTarget - this.idle) * (1 - Math.exp(-dt * 0.8));
      const swayY = Math.sin(time * 0.37) * 0.012 * this.idle;
      const swayP = Math.cos(time * 0.29) * 0.006 * this.idle;
      // 死区跟随：价格在 ±deadZone 内漂移时镜头不动（价格轴与档位在画面里固定，盘口相对移动），
      // 超出死区才缓慢把镜头拉回到死区边缘；关闭跟随时镜头横向完全固定
      let goalX = this.followX;
      if (this.followPrice) {
        this.dzBoost = Math.max(0, this.dzBoost - dt * 0.25);
        const d = this.priceX - this.followX, dz = this.deadZone * (1 + this.dzBoost);
        if (d > dz) goalX = this.priceX - dz;
        else if (d < -dz) goalX = this.priceX + dz;
      }
      this.followX += (goalX - this.followX) * (1 - Math.exp(-dt * this.cfg.followSpeed));
      this.target.x = this.followX;
      const yaw = c.yaw + swayY, pitch = clamp(c.pitch + swayP, 0.02, 1.5);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      this.camera.position.set(
        this.target.x + Math.sin(yaw) * cp * c.dist,
        this.target.y + sp * c.dist,
        this.target.z + Math.cos(yaw) * cp * c.dist);
      this.camera.lookAt(this.target);
      this.camera.updateMatrixWorld();
      this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    }
  }


  OB.CameraRig = CameraRig;
})(window.OB = window.OB || {});
