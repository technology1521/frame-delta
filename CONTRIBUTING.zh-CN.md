# 如何反馈截图对比问题

[English](CONTRIBUTING.md) · [提交问题](https://github.com/technology1521/frame-delta/issues/new?template=comparison.md)

**请把私人截图留在本地。** GIF 会显示原图内容，轮廓图也可能露出文字。请用公开示例或自制像素复现，只贴数字，省略本机路径和私有日志。

## 用一分钟比较五个像素

在源码根目录用 Node.js 20+ 运行[示例](examples/pixel-gap.cjs)。它只在内存中处理像素，无需安装依赖。

```sh
node examples/pixel-gap.cjs
```

把一行五个白色像素从 0 编到 4。将 0、1、2 和 `x` 涂黑，忽略 1 和 2，阈值设为 0。两行结果都应显示 3 个参与比较、2 个被忽略、2 个发生变化。

| 最后一个黑点 | 预期区域 |
| --- | --- |
| `x=3` | 一个框覆盖 0 到 3，只计入两个变化点。 |
| `x=4` | 两个单像素框，分别在 0 和 4。 |

相距 3 个像素的变化点可以跨过中间两个被忽略的像素。把最后一个黑点再往右挪一格，框就分开了。

**只用浏览器？** 打开在线版或离线 HTML，在[默认的 1104 × 684 船票](README.zh-CN.md#用一张船票试试看)上添加忽略框 `856,135,21,21`，应剩下 3 个区域，忽略 441 个像素。

## 提交反馈或修复

请写明示例、设置、预期和实际数字、版本号或提交号、操作系统，以及浏览器或 Node.js 版本。若示例结果正常，请描述怎样改动自制样例才能复现问题。

提交修复时，在 `tests/` 下补一个回归用例，说明修复前后的表现，并附上这条命令的测试结果。

```sh
node --test tests/delta.test.cjs tests/png.test.cjs tests/cli.test.cjs tests/flip.test.cjs tests/gif.test.cjs
```
