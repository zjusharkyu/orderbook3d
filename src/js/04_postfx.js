/* 04_postfx · 电影级后期管线（PostFX）与渲染器/场景/相机（SceneManager） */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG, BackgroundDome } = OB;

  // ==================================================================
  //  PostFX · 电影级后期管线
  //  场景 → (MSAA) 场景纹理 → 提亮 → 1/4 分辨率横向/纵向高斯模糊 → 合成到屏幕
  //  合成阶段做 ACES 色调映射、轻微提饱和、暗部偏蓝、暗角、色差、胶片颗粒。
  // ==================================================================
  const QUAD_VERT = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const BRIGHT_FRAG = `
    uniform sampler2D tDiffuse; uniform float uThreshold; uniform float uKnee;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = max(max(c.r, c.g), c.b);
      float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
      soft = soft * soft / (4.0 * uKnee + 1e-4);
      float contrib = max(soft, l - uThreshold) / max(l, 1e-4);
      gl_FragColor = vec4(c * contrib, 1.0);
    }`;
  const BLUR_FRAG = `
    uniform sampler2D tDiffuse; uniform vec2 uDir;
    varying vec2 vUv;
    void main() {
      vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.2270270270;
      sum += (texture2D(tDiffuse, vUv + uDir * 1.0).rgb + texture2D(tDiffuse, vUv - uDir * 1.0).rgb) * 0.1945945946;
      sum += (texture2D(tDiffuse, vUv + uDir * 2.0).rgb + texture2D(tDiffuse, vUv - uDir * 2.0).rgb) * 0.1216216216;
      sum += (texture2D(tDiffuse, vUv + uDir * 3.0).rgb + texture2D(tDiffuse, vUv - uDir * 3.0).rgb) * 0.0540540541;
      sum += (texture2D(tDiffuse, vUv + uDir * 4.0).rgb + texture2D(tDiffuse, vUv - uDir * 4.0).rgb) * 0.0162162162;
      gl_FragColor = vec4(sum, 1.0);
    }`;
  const COMPOSITE_FRAG = `
    uniform sampler2D tDiffuse; uniform sampler2D tBloom;
    uniform float uBloom; uniform float uTime; uniform float uExposure; uniform float uVignette; uniform float uGrain; uniform float uAberration;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * r2 * uAberration * 6.0;                 // 边缘轻微色差
      vec3 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;
      col += texture2D(tBloom, uv).rgb * uBloom;
      col *= uExposure;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, 1.22) + vec3(0.010, 0.014, 0.030) * (1.0 - l);   // 提饱和 + 暗部偏蓝
      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);  // ACES 近似
      col *= 1.0 - uVignette * smoothstep(0.06, 0.5, r2);                        // 暗角
      float g = fract(sin(dot(uv * 1024.0 + fract(uTime) * 17.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      col += g * uGrain;                                                         // 胶片颗粒
      gl_FragColor = vec4(col, 1.0);
    }`;

  class PostFX {
    constructor(renderer, cfg) {
      this.renderer = renderer;
      this.cfg = cfg.postfx;
      this.enabled = this.cfg.bloom;
      const opts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, stencilBuffer: false };
      this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { ...opts, samples: 4 });
      this.rtA = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
      this.rtB = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
      this.quadScene = new THREE.Scene();
      this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const quadMat = (frag, uniforms) => new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD_VERT, fragmentShader: frag, depthTest: false, depthWrite: false });
      this.brightMat = quadMat(BRIGHT_FRAG, { tDiffuse: { value: null }, uThreshold: { value: this.cfg.bloomThreshold }, uKnee: { value: 0.18 } });
      this.blurMat = quadMat(BLUR_FRAG, { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } });
      this.compositeMat = quadMat(COMPOSITE_FRAG, {
        tDiffuse: { value: null }, tBloom: { value: null },
        uBloom: { value: this.cfg.bloomStrength }, uTime: { value: 0 }, uExposure: { value: this.cfg.exposure },
        uVignette: { value: this.cfg.vignette }, uGrain: { value: this.cfg.grain }, uAberration: { value: this.cfg.aberration },
      });
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
      this.quad.frustumCulled = false;
      this.quadScene.add(this.quad);
    }
    setSize(w, h) {
      const dpr = this.renderer.getPixelRatio();
      const W = Math.max(2, Math.round(w * dpr)), H = Math.max(2, Math.round(h * dpr));
      this.sceneRT.setSize(W, H);
      this.rtA.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2));
      this.rtB.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2));
    }
    _pass(material, target) {
      this.quad.material = material;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.quadScene, this.quadCam);
    }
    render(scene, camera, time) {
      const r = this.renderer;
      r.setRenderTarget(this.sceneRT);
      r.render(scene, camera);
      const c = this.compositeMat.uniforms;
      if (this.enabled) {
        this.brightMat.uniforms.tDiffuse.value = this.sceneRT.texture;
        this._pass(this.brightMat, this.rtA);
        this.blurMat.uniforms.tDiffuse.value = this.rtA.texture;
        this.blurMat.uniforms.uDir.value.set(1 / this.rtA.width, 0);
        this._pass(this.blurMat, this.rtB);
        this.blurMat.uniforms.tDiffuse.value = this.rtB.texture;
        this.blurMat.uniforms.uDir.value.set(0, 1 / this.rtA.height);
        this._pass(this.blurMat, this.rtA);
        c.uBloom.value = this.cfg.bloomStrength;
      } else {
        c.uBloom.value = 0;
      }
      c.tDiffuse.value = this.sceneRT.texture;
      c.tBloom.value = this.rtA.texture;
      c.uTime.value = time;
      this._pass(this.compositeMat, null);
    }
  }

  // ==================================================================
  //  SceneManager · 渲染器 / 场景 / 相机 / 后期
  // ==================================================================
  class SceneManager {
    constructor(canvas, cfg) {
      this.cfg = cfg;
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
      this.maxDpr = Math.min(window.devicePixelRatio || 1, 1.75);
      this.dpr = this.maxDpr;
      this.renderer.setPixelRatio(this.dpr);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, 0.1, 600);
      this.camera.position.set(0, 12, 14);
      this.postfx = new PostFX(this.renderer, cfg);
      this.background = new BackgroundDome(cfg);
      this.scene.add(this.background.mesh);
      this.resize();
      window.addEventListener('resize', () => this.resize());
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); });
      canvas.addEventListener('webglcontextrestored', () => window.location.reload());
    }
    resize() {
      const w = window.innerWidth, h = window.innerHeight;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.postfx.setSize(w, h);
    }
    setDpr(dpr) {
      const d = clamp(dpr, 0.6, this.maxDpr);
      if (Math.abs(d - this.dpr) < 0.01) return;
      this.dpr = d;
      this.renderer.setPixelRatio(d);
      this.resize();
    }
    render(time) { this.postfx.render(this.scene, this.camera, time); }
  }


  OB.PostFX = PostFX;
  OB.SceneManager = SceneManager;
})(window.OB = window.OB || {});
