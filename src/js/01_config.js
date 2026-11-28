/* 01_config · 全局配置 */
(function (OB) {
  'use strict';
  const { clamp, smoothstep, easeOutCubic, sleep, nextFrame, pad2, fmtPrice } = OB;

  // ------------------------------------------------------------------
  // 配置
  // ------------------------------------------------------------------
  const CONFIG = {
    contractLabel: 'XX合约',   // 界面上显示的合约名（不包含任何具体业务信息）
    maxSeconds: 30,        // 最多显示最近多少秒（设置面板可改）
    keepSeconds: 75,       // 内存中最多保留多少秒的切片（回看时用于预填）
    sliceDepth: 1.0,       // 每秒一层的深度（世界单位）
    blockDepth: 0.72,      // 积木深度（占切片深度的比例）
    heightMax: 6.5,        // 积木最大高度（量 → 高度）
    fadeSeconds: 1.2,      // 远端消散时长（秒）
    birthSeconds: 0.45,    // 新切片生长动画时长（秒）
    scrollMode: 'smooth',  // 'smooth' 连续滚动 | 'step' 每秒步进一次
    followPrice: true,     // 镜头左右平移跟随价格（死区模式：价格在死区内漂移时镜头不动）
    followSpeed: 1.5,      // 超出死区后的跟随平滑速度
    autoRotate: false,
    adaptiveDpr: true,     // 帧率过低时自动降低分辨率
    reflection: true,      // 地面镜像倒影
    pulse: 0.16,           // 沿时间轴扫过的呼吸光带强度
    stars: true,
    dust: true,
    idleSway: true,        // 静止时镜头轻微呼吸
    intro: true,           // 开场入场运镜
    postfx: {
      bloom: true, bloomStrength: 0.55, bloomThreshold: 0.72,
      exposure: 0.78, vignette: 0.5, grain: 0.025, aberration: 0.0012,
    },
    camera: {
      fov: 52, yaw: 0.10, pitch: 0.52,        // 默认视角：略偏右、俯视，能看全订单簿概况
      distFactor: 0.62, baseDist: 30,         // 相机距离 = baseDist + 显示时长 × 深度 × distFactor（基础距离较大，初始为全景视角）
      targetY: 1.0, targetZFactor: 0.43,       // 目标点位于隧道 43% 深度处
      minDist: 6, maxDist: 140, minPitch: 0.04, maxPitch: 1.45,
    },
    colors: {
      bgTop: '#0f1749', bgMid: '#090e28', bgBottom: '#02040b',
      bid: '#5568ff', ask: '#ff5fb8',
      buy: '#2dff7a', sell: '#ff3d5a',
      grid: '#1ec8ff',
    },
    // 数据源参数：决定价格轴缩放、积木宽度、高度与成交方块的参考量、镜头死区
    sources: {
      real: { levelWidth: 1.6, blockWidth: 0.9, heightRefSize: 15, tradeRefSize: 8, startOffset: 30, speed: 1, followDeadZone: 5 },
      sim: {
        name: '模拟行情',
        levels: 15, tickSize: 0.5, initialPrice: 8365.0,
        levelWidth: 1.0, blockWidth: 0.86, heightRefSize: 8, tradeRefSize: 0.5, speed: 1, followDeadZone: 3,
      },
    },
  };


  OB.CONFIG = CONFIG;
})(window.OB = window.OB || {});
