// 构建单文件网页：把 src/ 下的模板、样式、JS 模块，vendor/three.min.js 与行情数据内联为一个 HTML。
// 用法: node tools/build.mjs [输出路径]      默认输出 dist/orderbook3d.html
import { readFileSync, writeFileSync, statSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packTickDir } from './pack_tick.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, 'dist', 'orderbook3d.html'));
const read = p => readFileSync(join(root, p), 'utf8');
const exists = p => existsSync(join(root, p));

// 1) three.js（UMD 版，由 npm run setup 下载）
if (!exists('vendor/three.min.js')) {
  console.error('缺少 vendor/three.min.js，请先运行: npm run setup');
  process.exit(1);
}
const three = read('vendor/three.min.js').replace(/^console\.warn\('Scripts "build\/three\.js"(?:[^'\\]|\\.)*'\)/, 'void 0');

// 2) 行情数据：data/tick/ 下有 CSV 则重新打包并写入 data/packed.json；否则使用仓库内已打包的 data/packed.json
const tickDir = join(root, 'data', 'tick');
let packed = null;
if (existsSync(tickDir) && readdirSync(tickDir).some(f => /\.csv$/i.test(f))) {
  packed = packTickDir(tickDir);
  if (packed) {
    mkdirSync(join(root, 'data'), { recursive: true });
    writeFileSync(join(root, 'data', 'packed.json'), JSON.stringify(packed));
    console.log(`行情数据: 已从 data/tick/*.csv 打包 -> data/packed.json（${packed.day.count} 条记录）`);
  }
}
if (!packed && exists('data/packed.json')) {
  packed = JSON.parse(read('data/packed.json'));
  console.log(`行情数据: 使用 data/packed.json（${packed.day.count} 条记录）`);
}

// 3) JS 模块按文件名顺序内联（模块通过全局命名空间 OB 互相引用）
const jsDir = join(root, 'src', 'js');
if (!existsSync(jsDir)) { console.error('缺少 src/js/ 目录'); process.exit(1); }
const app = readdirSync(jsDir).filter(f => /\.js$/.test(f)).sort().map(f => read(join('src', 'js', f))).join('\n');
if (/<\/script/i.test(app)) { console.error('src/js 中含有 </script，无法内联'); process.exit(1); }

// 4) 组装
const html = read('src/template.html')
  .replace('/*__CSS__*/', () => read('src/style.css'))
  .replace('/*__DATA__*/', () => JSON.stringify(packed).replace(/</g, '\\u003c'))
  .replace('/*__THREE__*/', () => three)
  .replace('/*__APP__*/', () => app);
for (const tag of ['/*__CSS__*/', '/*__DATA__*/', '/*__THREE__*/', '/*__APP__*/']) {
  if (html.includes(tag)) { console.error('占位符未替换: ' + tag); process.exit(1); }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html, 'utf8');
// 仓库根目录同步一份，双击即用
if (dirname(out) !== root) writeFileSync(join(root, 'orderbook3d.html'), html, 'utf8');
console.log(`${(statSync(out).size / 1024).toFixed(0)} KB -> ${out}`);
