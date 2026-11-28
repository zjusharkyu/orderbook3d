// 用无头 Edge + DevTools 协议渲染页面：按计划执行等待 / 求值 / 拖动 / 滚轮 / 截图，
// 并收集控制台与异常信息。用于自动化验证 3D 场景。
// 用法: node tools/cdp_shot.mjs <url> <plan.json>
//   plan: [{wait:ms} | {name, eval} | {shot:path} | {drag:{from:[x,y],to:[x,y],steps}} | {wheel:{x,y,deltaY}}]
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [, , url, planPath] = process.argv;
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const W = +(process.env.SHOT_W || 1600), H = +(process.env.SHOT_H || 900);
const port = 9400 + Math.floor(Math.random() * 400);
const edge = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = `${process.env.TEMP}\\ob3d-cdp-${port}`;
const child = spawn(edge, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`, '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanup = () => { try { ws.close(); } catch {} try { child.kill(); } catch {} };
process.on('exit', cleanup);

let targets = null;
for (let i = 0; i < 60 && !targets; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(250); }
}
if (!targets) { console.error('浏览器未就绪'); process.exit(1); }
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
const logs = [];
const logCounts = new Map();
const pushLog = msg => { const c = (logCounts.get(msg) || 0) + 1; logCounts.set(msg, c); if (c === 1) logs.push(msg); else if (c === 2 || c === 10 || c === 100) logs[logs.indexOf(msg)] = `${msg}  (x${c})`; };
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    pushLog(`[console.${m.params.type}] ` + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    pushLog('[exception] ' + (d.exception?.description || d.text).split('\n').slice(0, 2).join(' ') + ' @' + (d.url || '').split('/').pop() + ':' + (d.lineNumber ?? ''));
  } else if (m.method === 'Log.entryAdded') {
    const e = m.params.entry;
    if (!/GL Driver Message|Deprecated|deprecated|Blit feedback loop/.test(e.text)) pushLog(`[log.${e.level}] ${e.text.slice(0, 300)}`);
  }
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) pushLog('[eval exception] ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });

const out = {};
const mouse = async (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, pointerType: 'mouse', ...extra });

for (const step of plan) {
  if (step.wait) await sleep(step.wait);
  else if (step.eval) out[step.name || `eval${Object.keys(out).length}`] = await evaluate(step.eval);
  else if (step.shot) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    mkdirSync(dirname(step.shot), { recursive: true });
    writeFileSync(step.shot, Buffer.from(r.result.data, 'base64'));
    out[step.shot] = 'ok';
  } else if (step.drag) {
    const [x0, y0] = step.drag.from, [x1, y1] = step.drag.to, n = step.drag.steps || 12;
    await mouse('mouseMoved', x0, y0);
    await mouse('mousePressed', x0, y0, { clickCount: 1 });
    for (let i = 1; i <= n; i++) { await mouse('mouseMoved', x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); await sleep(16); }
    await mouse('mouseReleased', x1, y1);
  } else if (step.wheel) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: step.wheel.x, y: step.wheel.y, deltaX: 0, deltaY: step.wheel.deltaY, button: 'none', buttons: 0, pointerType: 'mouse' });
  }
}
console.log(JSON.stringify(out, null, 2));
console.log(logs.length ? '--- console ---\n' + logs.join('\n') : '--- console: (clean) ---');
cleanup();
process.exit(0);
