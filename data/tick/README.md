# 行情数据目录

把**期货 Level-2 快照 CSV** 放在这个目录下（文件名任意，`*.csv`，UTF-8 或带 BOM 均可），然后执行：

```bash
npm run pack      # 只打包：生成 ../packed.json
npm run build     # 打包 + 构建单文件网页
```

构建脚本会取排序后**第一个交易日**的数据，压缩成每交易秒一条记录的二进制写入 `data/packed.json`，再内联进 `dist/orderbook3d.html`。最小变动价位与合约乘数都从数据本身推断，不会写入任何合约 / 交易所信息。

CSV 需要包含以下列（列名不区分大小写，顺序无关，多余列忽略），格式细节见 [docs/data-format.md](../../docs/data-format.md)：

```
TDATE, TTIME, CP, CQ, CM, S1..S5, SV1..SV5, B1..B5, BV1..BV5
```

> 原始 CSV 默认被 `.gitignore` 排除；仓库内已包含一份去掉业务信息的打包数据 `data/packed.json`，没有 CSV 也能直接构建。
