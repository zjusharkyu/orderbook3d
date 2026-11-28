// 下载 three.js UMD 版本（供单文件内联）。r159 是最后一个提供 build/three.min.js 的版本。
// 用法: node tools/fetch_three.mjs [version]
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = process.argv[2] || '0.159.0';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'vendor', 'three.min.js');
const urls = [
  `https://cdn.jsdelivr.net/npm/three@${version}/build/three.min.js`,
  `https://unpkg.com/three@${version}/build/three.min.js`,
  `https://registry.npmmirror.com/three/${version}/files/build/three.min.js`,
];

let text = null;
for (const url of urls) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) { console.log(`FAIL ${res.status} ${url}`); continue; }
    text = await res.text();
    if (text.length < 100_000) { console.log(`FAIL (too small) ${url}`); text = null; continue; }
    console.log(`OK   ${url}`);
    break;
  } catch (e) { console.log(`FAIL ${url} :: ${e.message}`); }
}
if (!text) { console.error('所有镜像均下载失败'); process.exit(1); }
if (!/THREE/.test(text)) { console.error('内容不像 three.js UMD 包'); process.exit(1); }
if (/<\/script/i.test(text)) { console.error('three.min.js 含有 </script，需要转义后再内联'); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text, 'utf8');
console.log(`three ${version}  ${(statSync(out).size / 1024).toFixed(0)} KB -> ${out}`);
