// 把 data/tick/ 目录下的期货 Level-2 快照 CSV 打包成紧凑二进制（供单文件内联）。
// 只保留排序后第一个交易日；不输出合约代码、交易所、品种等任何业务信息。
//
// 每个交易日 → 一个 Int16Array，每条记录 26 个字段（每交易秒一条，同秒多个快照合并）：
//   0  时钟：距 09:00:00 的秒数
//   1  最新价 × scale        2..6  卖1..卖5 价 × scale     7..11 卖1..卖5 量（手）
//   12..16 买1..买5 价 × scale   17..21 买1..买5 量（手）
//   22 本秒主动买量          23 本秒主动卖量            24 主动买均价 × scale   25 主动卖均价 × scale
// 主动方向判定：成交价 ≥ 上一快照卖1 → 买；≤ 上一快照买1 → 卖；否则按离买卖一近者。
// 整个数组 gzip 后以 base64 输出，浏览器端用 DecompressionStream 解压。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const FIELDS = 26;
const CLOCK_OFFSET = 9 * 3600;
const hhmmssToSec = t => { const n = parseInt(t, 10); return Math.floor(n / 10000) * 3600 + Math.floor(n / 100) % 100 * 60 + n % 100; };
const inSession = sec => (sec >= 9 * 3600 + 29 * 60 && sec <= 11 * 3600 + 30 * 60 + 60) || (sec >= 12 * 3600 + 59 * 60 && sec <= 15 * 3600 + 120);

export function packTickDir(dir) {
  if (!dir) return null;
  const files = readdirSync(dir).filter(f => /\.csv$/i.test(f)).sort();
  if (!files.length) return null;
  // 收集全部交易日，最终只保留最早的一天
  const days = new Map();          // date → records
  let tick = 0.2, multiplier = 0;
  for (const file of files) {
    const text = readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const header = lines[0].split(',').map(h => h.trim().toUpperCase());
    const col = n => header.indexOf(n.toUpperCase());
    const ci = { date: col('TDATE'), time: col('TTIME'), cp: col('CP'), cq: col('CQ'), cm: col('CM') };
    for (const k of ['TDATE', 'TTIME', 'CP', 'CQ', 'CM', 'S1', 'SV1', 'B1', 'BV1']) if (col(k) < 0) throw new Error(`${file} 缺少列 ${k}`);
    const priceSet = new Set();
    let prev = null;
    for (let li = 1; li < lines.length; li++) {
      const c = lines[li].split(',');
      const row = {
        date: c[ci.date], sec: hhmmssToSec(c[ci.time]), cp: +c[ci.cp], cq: +c[ci.cq], cm: +c[ci.cm],
        asks: [1, 2, 3, 4, 5].map(k => +c[col('S' + k)]), avs: [1, 2, 3, 4, 5].map(k => +c[col('SV' + k)]),
        bids: [1, 2, 3, 4, 5].map(k => +c[col('B' + k)]), bvs: [1, 2, 3, 4, 5].map(k => +c[col('BV' + k)]),
        buySide: false,
      };
      if (!row.date) continue;
      for (const p of [row.asks[0], row.bids[0]]) if (p > 0) priceSet.add(Math.round(p * 10));
      if (!multiplier && row.cq > 0 && row.cp > 0 && row.cm > 0) multiplier = Math.round(row.cm / row.cq / row.cp);   // 合约乘数从数据推断
      const pa = prev ? prev.asks[0] : row.asks[0], pb = prev ? prev.bids[0] : row.bids[0];
      row.buySide = (pa > 0 && row.cp >= pa) ? true : (pb > 0 && row.cp <= pb) ? false : row.cp > (pa + pb) / 2;
      prev = row;
      if (!days.has(row.date)) days.set(row.date, []);
      const list = days.get(row.date);
      const lastRow = list.length ? list[list.length - 1] : null;
      if (lastRow && lastRow.sec === row.sec) lastRow.rows.push(row); else list.push({ sec: row.sec, rows: [row] });
    }
    // 推断最小变动价位
    const ps = [...priceSet].sort((a, b) => a - b);
    let minDiff = 2;
    for (let i = 1; i < ps.length; i++) { const d = ps[i] - ps[i - 1]; if (d > 0 && d < minDiff) minDiff = d; }
    tick = minDiff / 10;
  }
  if (!multiplier) multiplier = 1;
  const scale = Math.round(1 / tick);
  const date = [...days.keys()].sort()[0];
  const groups = days.get(date);
  const recs = [];
  let lastCp = 0;
  for (const g of groups) {
    const last = g.rows[g.rows.length - 1];
    if (!inSession(g.sec)) continue;
    if (last.asks.every(p => p <= 0) && last.bids.every(p => p <= 0)) continue;
    let buyV = 0, buyM = 0, sellV = 0, sellM = 0;
    for (const r of g.rows) { if (r.cp > 0) lastCp = r.cp; if (r.cq > 0) { if (r.buySide) { buyV += r.cq; buyM += r.cm; } else { sellV += r.cq; sellM += r.cm; } } }
    const vwap = (m, v, fb) => (v > 0 && m > 0) ? Math.round(m / v / multiplier / tick) * tick : fb;
    recs.push({ clock: g.sec - CLOCK_OFFSET, last: lastCp, asks: last.asks, avs: last.avs, bids: last.bids, bvs: last.bvs, buyV, sellV, buyP: vwap(buyM, buyV, lastCp), sellP: vwap(sellM, sellV, lastCp) });
  }
  if (!recs.length) return null;
  const arr = new Int16Array(recs.length * FIELDS);
  const put = (i, f, v) => { arr[i * FIELDS + f] = Math.max(-32768, Math.min(32767, Math.round(v))); };
  recs.forEach((r, i) => {
    put(i, 0, r.clock); put(i, 1, r.last * scale);
    for (let k = 0; k < 5; k++) { put(i, 2 + k, r.asks[k] * scale); put(i, 7 + k, r.avs[k]); put(i, 12 + k, r.bids[k] * scale); put(i, 17 + k, r.bvs[k]); }
    put(i, 22, r.buyV); put(i, 23, r.sellV); put(i, 24, r.buyP * scale); put(i, 25, r.sellP * scale);
  });
  const gz = gzipSync(Buffer.from(arr.buffer), { level: 9 }).toString('base64');
  return { tick, scale, fields: FIELDS, clockOffset: CLOCK_OFFSET, day: { count: recs.length, gz } };
}

// 直接运行：node tools/pack_tick.mjs [csv目录]   默认 data/tick，并把结果写入 data/packed.json
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('tools/pack_tick.mjs')) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = process.argv[2] || join(root, 'data', 'tick');
  const packed = packTickDir(dir);
  if (!packed) { console.log(`没有在 ${dir} 找到可用的 CSV`); process.exit(0); }
  writeFileSync(join(root, 'data', 'packed.json'), JSON.stringify(packed));
  console.log(`tick=${packed.tick}  ${packed.day.count} 条  gz ${(packed.day.gz.length * 3 / 4 / 1024).toFixed(0)} KB  base64 ${(packed.day.gz.length / 1024).toFixed(0)} KB -> data/packed.json`);
}
