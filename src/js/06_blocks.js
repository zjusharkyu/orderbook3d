/* 06_blocks · 实例化积木池（InstancedBlocks）与霓虹积木着色器 */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice, CONFIG } = OB;

  // ==================================================================
  //  InstancedBlocks · 实例化积木池
  //  一个 InstancedMesh + 自定义着色器：平直着色、霓虹描边、菲涅尔、按年龄雾化、
  //  沿时间轴扫过的光带。可选的镜像副本共享几何与实例矩阵，用于地面倒影。
  //  每块积木带 5 个实例属性：颜色 / 透明度 / 高光 / 雾化 / 年龄(0=现在,1=最远)。
  // ==================================================================
  const BLOCK_VERT = `
    attribute vec3 iColor; attribute float iAlpha; attribute float iGlow; attribute float iFog; attribute float iAge;
    uniform float uTime; uniform float uMirror;
    varying vec3 vN; varying vec3 vW; varying vec3 vLocal; varying vec3 vScale;
    varying vec3 vColor; varying float vAlpha; varying float vGlow; varying float vFog; varying float vAge;
    void main() {
      mat4 im = instanceMatrix;
      vec4 wp = modelMatrix * im * vec4(position, 1.0);
      if (uMirror > 0.5) wp.xz += vec2(sin(wp.y * 2.6 + uTime * 1.3), cos(wp.y * 2.2 + uTime * 1.1)) * 0.025;  // 水面微波
      vW = wp.xyz;
      vN = normalize(mat3(modelMatrix) * mat3(im) * normal);
      vLocal = position;
      vScale = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
      vColor = iColor; vAlpha = iAlpha; vGlow = iGlow; vFog = iFog; vAge = iAge;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const BLOCK_FRAG = `
    uniform vec3 uLightDir; uniform vec3 uFillDir; uniform vec3 uSky; uniform vec3 uGround; uniform vec3 uFogColor;
    uniform float uEdgeWidth; uniform float uEdgeBoost; uniform float uEmissive;
    uniform float uTime; uniform float uMirror; uniform float uPulse;
    varying vec3 vN; varying vec3 vW; varying vec3 vLocal; varying vec3 vScale;
    varying vec3 vColor; varying float vAlpha; varying float vGlow; varying float vFog; varying float vAge;
    void main() {
      vec3 N = normalize(vN);
      vec3 V = normalize(cameraPosition - vW);
      float ndl = max(dot(N, uLightDir), 0.0);
      float fill = max(dot(N, uFillDir), 0.0);
      vec3 hemi = mix(uGround, uSky, N.y * 0.5 + 0.5);
      vec3 base = vColor;
      vec3 col = base * (0.25 + 0.50 * ndl + 0.20 * fill) + base * hemi * 0.20;
      col *= 0.82 + 0.36 * (vLocal.y + 0.5);              // 顶部更亮
      vec3 an = abs(N);                                     // 面内两个方向到棱的距离（世界单位）
      vec3 dist = (vec3(0.5) - abs(vLocal)) * vScale;
      float d = (an.x > an.y && an.x > an.z) ? min(dist.y, dist.z) : (an.y > an.z ? min(dist.x, dist.z) : min(dist.x, dist.y));
      float w = fwidth(d) * 1.5 + 0.003;
      float edge = 1.0 - smoothstep(uEdgeWidth - w, uEdgeWidth + w, d);
      col += base * edge * uEdgeBoost * (1.0 + 0.6 * vGlow) + vec3(edge * 0.06);
      float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      col += base * fres * 0.35 + vec3(fres * 0.08);
      col += base * uEmissive * vGlow;
      float pd = (vAge - fract(uTime * 0.18)) * 9.0;        // 从“现在”向“过去”扫过的光带
      col += base * exp(-pd * pd) * uPulse * (1.0 - vFog);
      col = mix(col, uFogColor, vFog);
      float alpha = vAlpha;
      if (uMirror > 0.5) { col *= 0.8; alpha *= exp(vW.y * 0.38) * 0.85; }   // 倒影：随深度衰减
      gl_FragColor = vec4(col, alpha);
    }`;

  function makeBlockMaterial(cfg, kind, mirror) {
    const isTrade = kind === 'buy' || kind === 'sell';
    return new THREE.ShaderMaterial({
      uniforms: {
        uLightDir: { value: new THREE.Vector3(0.0, 0.8, 0.6).normalize() },
        uFillDir: { value: new THREE.Vector3(-0.6, 0.3, -0.5).normalize() },
        uSky: { value: new THREE.Color('#aab3d9') },
        uGround: { value: new THREE.Color('#070912') },
        uFogColor: { value: new THREE.Color(cfg.colors.bgMid) },
        uEdgeWidth: { value: isTrade ? 0.05 : 0.07 },
        uEdgeBoost: { value: isTrade ? 0.5 : 0.7 },
        uEmissive: { value: isTrade ? 0.55 : 0.06 },
        uTime: { value: 0 },
        uMirror: { value: mirror ? 1 : 0 },
        uPulse: { value: isTrade ? 0 : cfg.pulse },
      },
      vertexShader: BLOCK_VERT, fragmentShader: BLOCK_FRAG,
      transparent: true, depthWrite: true, extensions: { derivatives: true },
      side: mirror ? THREE.BackSide : THREE.FrontSide,
    });
  }

  const TMP_M = new THREE.Matrix4();
  class InstancedBlocks {
    constructor(capacity, material, mirrorMaterial, order) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      this.aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
      this.aGlow = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
      this.aFog = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
      this.aAge = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iColor', this.aColor);
      geo.setAttribute('iAlpha', this.aAlpha);
      geo.setAttribute('iGlow', this.aGlow);
      geo.setAttribute('iFog', this.aFog);
      geo.setAttribute('iAge', this.aAge);
      this.capacity = capacity;
      this.material = material;
      this.mesh = new THREE.InstancedMesh(geo, material, capacity);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = order;
      this.mirror = null;
      if (mirrorMaterial) {
        this.mirrorMaterial = mirrorMaterial;
        this.mirror = new THREE.InstancedMesh(geo, mirrorMaterial, capacity);
        this.mirror.instanceMatrix = this.mesh.instanceMatrix;   // 共享实例矩阵，零额外 CPU 开销
        this.mirror.frustumCulled = false;
        this.mirror.renderOrder = order - 2;
        this.mirror.count = 0;
      }
      this.n = 0;
      this.mesh.count = 0;
    }
    setTime(t) { this.material.uniforms.uTime.value = t; if (this.mirrorMaterial) this.mirrorMaterial.uniforms.uTime.value = t; }
    setReflection(on) { if (this.mirror) this.mirror.visible = on; }
    begin() { this.n = 0; }
    /** 放置一块积木：中心 (x,y,z)，尺寸 (sx,sy,sz)，颜色、透明度、高光、雾化、年龄(0..1) */
    push(x, y, z, sx, sy, sz, color, alpha, glow, fog, age) {
      if (this.n >= this.capacity) return;
      const i = this.n++;
      TMP_M.makeScale(sx, sy, sz);
      TMP_M.setPosition(x, y, z);
      this.mesh.setMatrixAt(i, TMP_M);
      this.aColor.setXYZ(i, color.r, color.g, color.b);
      this.aAlpha.setX(i, alpha);
      this.aGlow.setX(i, glow);
      this.aFog.setX(i, fog);
      this.aAge.setX(i, age);
    }
    end() {
      this.mesh.count = this.n;
      if (this.mirror) this.mirror.count = this.n;
      this.mesh.instanceMatrix.needsUpdate = true;
      this.aColor.needsUpdate = true;
      this.aAlpha.needsUpdate = true;
      this.aGlow.needsUpdate = true;
      this.aFog.needsUpdate = true;
      this.aAge.needsUpdate = true;
    }
  }


  OB.makeBlockMaterial = makeBlockMaterial;
  OB.InstancedBlocks = InstancedBlocks;
})(window.OB = window.OB || {});
