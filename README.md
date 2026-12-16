# Frame Delta

[Open the demo](https://technology1521.github.io/frame-delta/#en) · [Download the offline HTML](https://github.com/technology1521/frame-delta/releases/latest/download/frame-delta.html) · [Source and CLI (ZIP)](https://github.com/technology1521/frame-delta/archive/refs/heads/main.zip) · [简体中文](README.zh-CN.md)

Find a tiny UI change in two screenshots. Compare pixels locally, ignore a live clock, and share a **before/after GIF** or a **two-color outline**. The same engine can check a pull request against a pixel budget.

### The ferry is late. Which pier should you go to?

[![The sailing time, weather, status and pier number change on a ferry ticket](docs/ferry.gif)](https://technology1521.github.io/notes/ferry-changes/)

[Find the four changes](https://technology1521.github.io/notes/ferry-changes/) · [Compare these tickets](https://technology1521.github.io/frame-delta/#ferry) · [Before PNG](examples/ferry-before.png) · [After PNG](examples/ferry-after.png)

Pier **03 → 04** accounts for only **246 of 320,000 pixels**. Open the comparison above, select region **4**, then **Review A/B GIF**. Check both stills and the surrounding content before playing or saving the loop.

To reproduce the crop with Node.js 20+ from the source folder, run

```sh
node cli.cjs examples/ferry-before.png examples/ferry-after.png --gif pier.gif --gif-region 4 --gif-delay 1200 --max-changed 20838
```

Omit `--gif-region 4` to include the whole image. Region numbers follow the report, starting at 1. Crops include nearby pixels for context and may show other changes too. `--gif-delay` accepts 500–5000 ms per frame in steps of 10. The default is 1200 ms.

**Review both frames before sharing.** GIFs include screenshot content, even for changes below the threshold. Ignored areas are blacked out in both frames. The longest side is capped at 1,600 px. With up to 256 colors per frame, small differences can disappear. The original PNGs differ at 20,838 pixels. Decoding the [example GIF](docs/ferry.gif) yields 20,785. Use JSON or Markdown for the original counts.

[![Frame Delta highlights changes on a ferry boarding pass and lists the affected regions](docs/preview.png)](https://technology1521.github.io/frame-delta/#en)

## Try it on the boarding pass

1. Open the demo or double-click the downloaded `frame-delta.html`. The example opens with four changes highlighted in orange. Select a row under **Changed regions** to zoom in.
2. Switch to **Split** and slide the divider to see the old and new ticket. Find the status square beside **BOARDING PASS**.
3. Expand **Enter an ignore box by coordinates**. Set X to `856`, Y to `135`, width to `21` and height to `21`. Click **Add box**. Three regions remain, with 441 pixels excluded and 754,695 compared.

For your own screenshots, drag both files onto the page or choose **A** and then **B**. The first file clears the example. Both images need identical pixel dimensions. To exclude a timestamp or animation, choose **Ignore area** and drag over it. Press Esc to cancel drawing.

## Spot the second change

| [Before](examples/before.png) | [After](examples/after.png) |
| --- | --- |
| ![Pixel art music player with a short progress bar](examples/before.png) | ![The progress bar grows and the upper-right square turns slightly greener](examples/after.png) |

The progress bar grows by 60 × 12 pixels. The 20 × 20 square in the upper right changes by just 5 in the green channel. Try the two PNGs in the browser or run the commands below from the extracted source folder with Node.js 20+. No packages to install.

```sh
node cli.cjs examples/before.png examples/after.png --json
node cli.cjs examples/before.png examples/after.png --threshold 5 --max-changed 720
node cli.cjs examples/before.png examples/after.png --ignore "168,164,60,12" --markdown
```

Run each line separately. The first and third comparisons intentionally exceed the default budget of zero.

| Settings | Changed / compared | Ignored | Exit |
| --- | ---: | ---: | ---: |
| Exact comparison | 1,120 / 72,000 | 0 | 1 |
| Threshold 5, allow 720 pixels | 720 / 72,000 | 0 | 0 |
| Exclude the progress bar extension | 400 / 71,280 | 720 | 1 |

<details>
<summary>Check the example automatically</summary>

```sh
node -e "const p=require('node:child_process').spawnSync(process.execPath,['cli.cjs','examples/before.png','examples/after.png','--json']),r=JSON.parse(p.stdout);require('node:assert/strict').deepEqual([p.status,r.changed,r.compared,r.regions.map(b=>b.changed)],[1,1120,72000,[720,400]]);console.log('OK')"
```

</details>

## Use a pixel budget in CI

**[Run the 719 vs. 720 test offline](https://technology1521.github.io/frame-delta/docs/frame-delta-ci-b5f712e.zip)** · [SHA-256](docs/frame-delta-ci-b5f712e.sha256) · 31 KiB. Extract the ZIP, open the `frame-delta-ci` folder and run `node verify.cjs`. It checks the original files from [v1.2.0](https://github.com/technology1521/frame-delta/tree/b5f712ed5e003e4b2e779a69b7af4337fea76075) and runs three comparisons. The verifier exits 0 when all three behave as expected.

At threshold 5, the same 720 changed pixels fail a budget of 719 and pass a budget of 720. Both runs save `summary.md` and `outline.png`. To try your own images, run this from the extracted example folder with a new output directory.

```sh
node compare.cjs baseline.png actual.png "results/run 01" --threshold 5 --max-changed 720
```

Keep both files together on failed builds too. Choose a budget that fits your UI. A 720-pixel budget in the ferry example could miss the entire pier number change if that were the only difference.

### Using the CLI from a source checkout

After your test runner captures `actual.png` at the same size as `baseline.png`, run this as a separate step. Use a fresh output path for each run.

```sh
node cli.cjs baseline.png actual.png --threshold 3 --max-changed 50 --diff outline.png --markdown
```

This allows up to 50 changed pixels. **Exit 0** means the comparison passed, **1** means it exceeded the budget, and **2** indicates an input, argument or output error. The CLI writes the outline even when the budget is exceeded. It refuses to overwrite an existing file.

- `--threshold N` accepts integers from 0 to 255. A pixel counts only if at least one RGB channel differs by **more than** N after compositing on white and rounding to bytes.
- `--max-changed N` sets the allowed pixel count from 0 to 16,777,216. Both options default to 0.
- Repeat `--ignore "x,y,width,height"` up to 128 times. Use whole pixels from the top-left origin `0,0`. Boxes must have positive dimensions, stay inside the image and leave at least one pixel to compare. Overlaps count once.
- Choose `--json` or `--markdown` for structured output on stdout. The default is a one-line summary. Use `--diff new.png` to save an outline alongside any format.

## Read the results

The ratio is `changed / compared`. Ignored pixels count toward neither number. Two changed pixels belong to the same region if they connect through steps of at most three pixels on each axis. This can bridge two unchanged or ignored pixels. Region counts include only changed pixels inside the bounding box.

Reports list the 12 largest regions by changed pixel count. When JSON shows `truncated: true`, the totals still include every region.

To repeat a comparison, copy the **CLI options** line from the Markdown report after the two PNG paths. Each `--ignore x,y,width,height` uses the top left of the image as the origin. JSON keeps every accepted rectangle in `ignore`. The separate `ignored` count includes overlapping pixels once. With no boxes, `ignore` is an empty array.

| Input | Browser | CLI |
| --- | --- | --- |
| Format | PNG, JPEG, WebP | Non-interlaced 8-bit RGB or RGBA PNG |
| Maximum per image | 32 MiB, 12,000,000 pixels | 64 MiB, 16,777,216 pixels |
| Longest side | 12,000 px | 32,768 px |

The CLI rejects animated, indexed, grayscale, 16-bit and color-key transparent PNGs. It reads channel values without color profile conversion. Browser decoding and Canvas rounding can produce different results for profiled or translucent images. For repeatable comparisons, capture opaque sRGB PNGs with the same fonts, viewport and device scale. Pause animations first.

**Before sharing** · Frame Delta processes images locally. The viewer can show filenames and original pixels. JSON and Markdown reports contain counts, settings and coordinates without source images or filenames. A two-color outline can still reveal shapes and readable text. Review the output before posting it.

Run the engine, PNG, GIF and CLI tests with `node --test tests/delta.test.cjs tests/png.test.cjs tests/cli.test.cjs tests/flip.test.cjs tests/gif.test.cjs`.

[Reproduce a difference with five pixels](CONTRIBUTING.md) or [report a mismatch](https://github.com/technology1521/frame-delta/issues/new?template=comparison.md). You can share the numbers and settings while keeping your images private.

[MIT License](LICENSE)
