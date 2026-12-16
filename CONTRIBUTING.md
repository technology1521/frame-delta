# Report a screenshot difference

[简体中文](CONTRIBUTING.zh-CN.md) · [Open a report](https://github.com/technology1521/frame-delta/issues/new?template=comparison.md)

**Keep private images local.** GIFs show the original content and outlines can reveal text. Share numbers from a public sample or invented pixels. Omit local paths and private logs.

## One minute, five pixels

From the source root with Node.js 20+ run this [example](examples/pixel-gap.cjs). It uses only memory and needs no packages.

```sh
node examples/pixel-gap.cjs
```

Start with five white pixels numbered 0–4. Turn pixels 0, 1, 2 and `x` black. Ignore 1 and 2 at threshold 0. Both lines should show 3 compared, 2 ignored and 2 changed.

| Last mark | Expected regions |
| --- | --- |
| `x=3` | One box spans 0–3. It counts only two changes. |
| `x=4` | Two single-pixel boxes at 0 and 4. |

A step of three pixels can cross two ignored pixels. Moving the last mark one pixel farther splits the box.

**Browser only?** Open the demo or offline HTML with its [default 1104 × 684 boarding pass](README.md#try-it-on-the-boarding-pass). Adding the box `856,135,21,21` should leave three regions and 441 ignored pixels.

## Send a useful report or fix

Give the sample, settings, expected and observed numbers, release or commit, OS and browser or Node.js version. If the samples agree, describe the smallest synthetic change that reproduces your result.

For a fix, add a regression case under `tests/`, describe the behavior before and after, and include the result of this command.

```sh
node --test tests/delta.test.cjs tests/png.test.cjs tests/cli.test.cjs tests/flip.test.cjs tests/gif.test.cjs
```
