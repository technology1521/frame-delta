# Frame Delta

[在线试用](https://technology1521.github.io/frame-delta/#zh) · [下载单文件离线版](https://github.com/technology1521/frame-delta/releases/latest/download/frame-delta.html) · [源码和命令行工具（ZIP）](https://github.com/technology1521/frame-delta/archive/refs/heads/main.zip) · [English](README.md)

在本机找出两张截图里的细小变化，框选忽略走动的时钟，再导出**前后对比 GIF** 或**双色轮廓图**。命令行可以用同一套算法检查一次代码改动影响了多少像素。

### 船晚点了，你该去哪个码头？

[![渡轮的时间、天气、状态和码头编号在两帧之间切换](docs/ferry.gif)](https://technology1521.github.io/zh/notes/ferry-changes/)

[先自己找四处变化](https://technology1521.github.io/zh/notes/ferry-changes/) · [直接对比这两张船票](https://technology1521.github.io/frame-delta/#ferry-zh) · [原图](examples/ferry-before.png) · [新图](examples/ferry-after.png)

码头从 **03 变为 04**，在 32 万个像素里只改了 **246 个**。打开上面的对比链接，点第 **4** 个变化区域，再点「预览对比 GIF」。两帧会并排显示，检查周围的内容后，可以播放或下载动图。

解压源码后，也可以用 Node.js 20 或更高版本运行下面的命令，截取同一区域。

```sh
node cli.cjs examples/ferry-before.png examples/ferry-after.png --gif pier.gif --gif-region 4 --gif-delay 1200 --max-changed 20838
```

省略 `--gif-region 4` 即可导出全图。区域按报告顺序从 1 编号，局部截图保留一圈上下文，可能带入其他变化。`--gif-delay` 设置每帧时长，范围为 500 到 5000 毫秒，以 10 毫秒为单位，默认 1200 毫秒。

**分享前请检查两帧。** GIF 会显示真实截图，包括色差低于阈值的细节。忽略框会在两帧中盖上黑色。动图长边最多 1600 像素，每帧最多 256 色，细微差异可能消失。原始 PNG 有 20,838 个像素变化，[示例 GIF](docs/ferry.gif) 解码后只剩 20,785 个。精确数字请查看原图的 JSON 或 Markdown 报告。

[![Frame Delta 用橙色标出船票上的变化，右侧按变化像素数列出区域](docs/preview-zh.png)](https://technology1521.github.io/frame-delta/#zh)

## 用一张船票试试看

1. 打开在线版，或双击下载的 `frame-delta.html`。示例船票上有四处橙色标记。点击「变化区域」中的任意一行，可以放大查看。
2. 切换到「滑动」，拖动分隔线对比新旧船票，找到 **BOARDING PASS** 旁边的状态方块。
3. 展开「按坐标添加忽略区域」，将 X、Y、宽度、高度依次填为 `856`、`135`、`21`、`21`。点击「添加区域」后，还剩三处变化，共排除 441 个像素，参与比较的有 754,695 个。

要对比自己的截图，把两张图片一起拖入页面，或先选 **A** 再选 **B**。选入第一张图片就会清空示例。两图的像素宽高必须完全相同。要忽略时间戳或动画，点击「框选忽略」后拖出矩形，按 Esc 可以取消框选。

## 找出第二处变化

| [原图](examples/before.png) | [新图](examples/after.png) |
| --- | --- |
| ![像素风播放器，橙色进度条较短](examples/before.png) | ![进度条变长，右上角的方块略微变绿](examples/after.png) |

橙色进度条多了一段 60 × 12 像素的矩形。右上角还有一个 20 × 20 像素的方块，只有绿色通道增加了 5。可以把上面两张 PNG 放进浏览器对比，也可以解压源码，在项目根目录用 Node.js 20 或更高版本运行以下命令，无需安装依赖。

```sh
node cli.cjs examples/before.png examples/after.png --json
node cli.cjs examples/before.png examples/after.png --threshold 5 --max-changed 720
node cli.cjs examples/before.png examples/after.png --ignore "168,164,60,12" --markdown
```

请逐行运行。第一条和第三条命令都会超过默认允许的 0 个变化像素，返回 1 符合预期。

| 设置 | 变化像素 / 比较像素 | 已忽略 | 退出码 |
| --- | ---: | ---: | ---: |
| 逐像素精确比较 | 1,120 / 72,000 | 0 | 1 |
| 色差阈值 5，允许 720 个像素变化 | 720 / 72,000 | 0 | 0 |
| 只忽略进度条新增的部分 | 400 / 71,280 | 720 | 1 |

<details>
<summary>自动核对示例结果</summary>

```sh
node -e "const p=require('node:child_process').spawnSync(process.execPath,['cli.cjs','examples/before.png','examples/after.png','--json']),r=JSON.parse(p.stdout);require('node:assert/strict').deepEqual([p.status,r.changed,r.compared,r.regions.map(b=>b.changed)],[1,1120,72000,[720,400]]);console.log('OK')"
```

</details>

## 在持续集成中限制变化像素数

**[离线复现 719 和 720 的差别](https://technology1521.github.io/frame-delta/docs/frame-delta-ci-b5f712e.zip)** · [SHA-256](docs/frame-delta-ci-b5f712e.sha256) · 31 KiB。解压后进入 `frame-delta-ci` 目录，运行 `node verify.cjs`。程序会核对 [v1.2.0](https://github.com/technology1521/frame-delta/tree/b5f712ed5e003e4b2e779a69b7af4337fea76075) 的原始文件，做三次比对。三次的结果都符合预期，验收程序才返回 0。

在色差阈值为 5 时，同样的 720 个变化像素，限额设为 719 就超标，设为 720 刚好通过。两次都会保存 `summary.md` 和 `outline.png`。在解压后的示例目录下，用下面的命令检查自己的两张截图，每次都指定一个新目录。

```sh
node compare.cjs baseline.png actual.png "results/run 01" --threshold 5 --max-changed 720
```

构建失败时也要把报告和轮廓图一起保留。按实际界面设定限额。例如船票如果只有码头编号变化，720 个像素的限额就会放过这次改动。

### 直接使用源码中的命令行工具

让测试工具生成与 `baseline.png` 尺寸相同的 `actual.png`，再把下面的命令作为单独一步执行。每次运行都要使用新的输出路径。

```sh
node cli.cjs baseline.png actual.png --threshold 3 --max-changed 50 --diff outline.png --markdown
```

这条命令允许最多 50 个像素变化。**退出码 0** 表示通过，**1** 表示超限，**2** 表示输入、参数或输出有误。超限时仍会生成轮廓图。如果输出文件已存在，工具会拒绝覆盖。

- `--threshold N` 接受 0 到 255 的整数。先将图片叠在白底上，各通道四舍五入到整数。只要有一个 RGB 通道的差值**大于** N，该像素就计入变化。
- `--max-changed N` 指定允许变化的像素数，取 0 到 16,777,216 的整数。以上两个参数都默认为 0。
- `--ignore "x,y,width,height"` 可以重复使用，最多 128 个矩形。左上角为 `0,0`，坐标和宽高均以整数像素表示。宽高必须为正，矩形不能越界，至少保留一个像素参与比较。重叠部分只排除一次。
- 默认向标准输出打印一行摘要。可选用 `--json` 或 `--markdown` 输出报告，两者任选其一。任何格式都能搭配 `--diff new.png` 保存轮廓。

## 如何读懂结果

变化率等于 `变化像素数 / 比较像素数`，忽略区域不计入分子和分母。如果两个变化像素在横向和纵向上的坐标差都不超过 3，就归到同一区域。按此规则连续相连的像素可以跨过两个未变化或已忽略的像素。每块区域只统计实际变化的像素。

报告按变化像素数排序，最多列出前 12 个区域。JSON 中的 `truncated: true` 表示列表有省略，汇总数字仍包含所有变化。

要复现一次比较，把 Markdown 里的「命令行参数」粘贴到两个 PNG 路径后面。每组 `--ignore x,y,width,height` 都从图片左上角起算。JSON 里的 `ignore` 数组记录已采用的每个矩形，没有框时为空数组。`ignored` 单独记录忽略的像素总数，重叠处只算一次。

| 输入限制 | 浏览器 | 命令行 |
| --- | --- | --- |
| 格式 | PNG、JPEG、WebP | 非隔行、8 位 RGB 或 RGBA PNG |
| 每张图片上限 | 32 MiB，12,000,000 像素 | 64 MiB，16,777,216 像素 |
| 最长边 | 12,000 像素 | 32,768 像素 |

命令行不支持动画、索引色、灰度、16 位或使用透明色键的 PNG，读取通道值时不做颜色配置转换。浏览器解码和 Canvas 取整可能让带颜色配置或半透明的图片产生不同结果。要让截图测试更稳定，请统一字体、视口和设备缩放比例，暂停动画，导出不透明的 sRGB PNG。

**分享前请检查内容。** Frame Delta 在本机处理图片。查看器可能显示原图和文件名。JSON 和 Markdown 报告记录统计、设置和坐标，不含原图或文件名。双色轮廓仍有可能暴露图形或可辨认的文字。

运行 `node --test tests/delta.test.cjs tests/png.test.cjs tests/cli.test.cjs tests/flip.test.cjs tests/gif.test.cjs` 可检查对比算法、PNG 读写、GIF 导出和命令行工具。

[用五个像素复现区域合并问题](CONTRIBUTING.zh-CN.md)，或[反馈对比结果异常](https://github.com/technology1521/frame-delta/issues/new?template=comparison.md)。只需写明数字和设置，私人截图可以留在本机。

[MIT 许可证](LICENSE)
