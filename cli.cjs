#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const { decodePNG, encodeDiff, PngError, MAX_BYTES, MAX_PIXELS, MAX_DIMENSION } = require('./png.cjs')

const help = [
  'Usage: node cli.cjs before.png after.png [options]',
  '',
  '  --threshold N       Ignore channel changes of N or less (0–255, default 0)',
  '  --ignore x,y,w,h    Exclude an in-bounds rectangle, repeat up to 128 times',
  '  --max-changed N     Allow this many changed pixels (default 0)',
  '  --json              Print JSON to stdout',
  '  --markdown          Print Markdown to stdout instead of JSON',
  '  --diff file.png     Save an outline-only PNG in a new file',
  '  --gif file.gif      Save a two-frame before/after GIF in a new file',
  '  --gif-region N      Use region N in report order (1-based, default full image)',
  '  --gif-delay MS      Time per frame, 500–5000 ms in steps of 10 (default 1200)',
  '  --help              Show this help',
  '',
  'Supply two same-size, non-interlaced, 8-bit RGB or RGBA PNG files.',
  'Each input is limited to 64 MiB, 32768 per side and 16777216 pixels.',
  'Reports contain no filenames or input pixels. Outlines may reveal shapes.',
  'GIFs show screenshot content. Ignored boxes are covered in both frames.',
  'Review both frames before sharing. Region and delay options require --gif.',
  'Exit 0 within budget, 1 above budget, 2 invalid input or output failure.'
].join('\n')

class UsageError extends Error {}
function check(valid, message) {
  if (!valid) throw new UsageError(message)
}
function number(value, max, flag) {
  check(/^\d{1,10}$/.test(value) && Number(value) <= max, flag + ' must be an integer from 0 to ' + max)
  return Number(value)
}

function parse(argv) {
  const options = { threshold: 0, ignore: [], maxChanged: 0, format: 'text', inputs: [], region: 0, delay: 1200 }
  const seen = new Set()
  let positional = false
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (positional || !flag.startsWith('-')) {
      options.inputs.push(flag)
      continue
    }
    if (flag === '--') { positional = true; continue }
    if (flag === '--json' || flag === '--markdown') {
      check(options.format === 'text', 'Choose one report format, --json or --markdown')
      options.format = flag.slice(2)
      continue
    }
    check(['--threshold', '--ignore', '--max-changed', '--diff', '--gif', '--gif-region', '--gif-delay'].includes(flag),
      'Unknown option. Try --help.')
    check(flag === '--ignore' || !seen.has(flag), 'Duplicate option')
    seen.add(flag)
    const value = argv[++i]
    check(value && !value.startsWith('--'), 'Missing value for ' + flag)
    switch (flag) {
      case '--threshold': options.threshold = number(value, 255, flag); break
      case '--max-changed': options.maxChanged = number(value, MAX_PIXELS, flag); break
      case '--diff':
        check(/\.png$/i.test(value), '--diff requires a new .png file')
        options.diff = value
        break
      case '--gif':
        check(/\.gif$/i.test(value), '--gif requires a new .gif file')
        options.gif = value
        break
      case '--gif-region':
        check(/^\d{1,10}$/.test(value) && Number(value) > 0, '--gif-region must be a positive integer starting at 1')
        options.region = Number(value)
        break
      case '--gif-delay':
        check(/^\d{1,10}$/.test(value) && Number(value) >= 500 && Number(value) <= 5000 && Number(value) % 10 === 0,
          '--gif-delay must be 500 to 5000 milliseconds in steps of 10')
        options.delay = Number(value)
        break
      case '--ignore': {
        check(options.ignore.length < 128, 'At most 128 ignore rectangles are allowed')
        const parts = value.split(',')
        check(parts.length === 4, 'Use --ignore x,y,w,h')
        const [x, y, width, height] = parts.map(part => number(part, MAX_DIMENSION, flag))
        check(width && height, 'Ignore rectangles need positive width and height')
        options.ignore.push({ x, y, width, height })
        break
      }
    }
  }
  check(options.inputs.length === 2, 'Expected two PNG files. Try --help.')
  check(options.gif || !(seen.has('--gif-region') || seen.has('--gif-delay')), '--gif-region and --gif-delay require --gif')
  return options
}

function load(path, side) {
  let fd
  try {
    check(fs.statSync(path).isFile(), 'Expected a regular file')
    fd = fs.openSync(path, 'r')
    const stat = fs.fstatSync(fd)
    check(stat.isFile() && stat.size <= MAX_BYTES, 'Input must be a regular file of at most 64 MiB')
    // Bound the read to the checked length, even if another process appends.
    const bytes = Buffer.allocUnsafe(stat.size)
    let pos = 0
    while (pos < bytes.length) {
      const n = fs.readSync(fd, bytes, pos, bytes.length - pos, pos)
      check(n > 0, 'Input changed while reading')
      pos += n
    }
    check(fs.fstatSync(fd).size === stat.size, 'Input changed while reading')
    return decodePNG(bytes)
  } catch (error) {
    const reason = error instanceof UsageError || error instanceof PngError ? error.message : 'Cannot read input file'
    throw new UsageError(side + ' image: ' + reason)
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

function saveOutputs(before, after, result, options) {
  const { diff, gif, ignore, region, delay } = options
  const files = []
  if (diff) files.push({ path: diff, type: 'difference PNG', encode: () => encodeDiff(result) })
  if (gif) files.push({ path: gif, type: 'GIF',
    encode: () => require('./flip.js').render(before, after, result, { ignore, region, delay }) })
  // Reserve every requested path exclusively before writing any image bytes.
  let target
  try {
    for (target of files) {
      target.fd = fs.openSync(target.path, 'wx', 0o600)
      target.created = fs.fstatSync(target.fd, { bigint: true })
    }
    for (target of files) fs.writeFileSync(target.fd, target.encode())
    for (target of files) {
      fs.closeSync(target.fd)
      target.fd = undefined
    }
  } catch (error) {
    for (const file of files) {
      if (file.fd !== undefined) {
        try { fs.closeSync(file.fd) } catch {}
      }
      if (!file.created) continue
      // A different process may have replaced this path while we encoded.
      try {
        const stat = fs.lstatSync(file.path, { bigint: true })
        if (stat.dev === file.created.dev && stat.ino === file.created.ino) fs.unlinkSync(file.path)
      } catch {}
    }
    throw new UsageError(error.code === 'EEXIST' ? 'Output already exists. Choose a new file.' : 'Cannot write ' + target.type)
  }
}

function summarize(result, options) {
  const { width, height, compared, ignored, changed, ratio, truncated } = result
  const { threshold, maxChanged, ignore } = options
  const regions = result.regions.map(({ x, y, width, height, changed }) => ({ x, y, width, height, changed }))
  return { width, height, threshold, maxChanged, compared, ignored, ignore, changed, ratio,
    passed: changed <= maxChanged, regions, truncated }
}

function report(summary, format) {
  if (format === 'json') return JSON.stringify(summary, null, 2)
  const { width, height, threshold, maxChanged, compared, ignored, changed, ratio, passed, regions, truncated } = summary
  const status = passed ? 'PASS' : 'FAIL'
  const percent = (ratio * 100).toFixed(4) + '%'
  if (format === 'text') {
    return status + '  ' + changed + '/' + compared + ' pixels changed (' + percent + '), ' +
      ignored + ' ignored, threshold ' + threshold + ', budget ' + maxChanged
  }
  const lines = [
    '## Frame Delta · ' + status, '',
    '| Image | Compared | Ignored | Changed | Ratio | Threshold | Budget |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    '| ' + [width + ' × ' + height, compared, ignored, changed, percent, threshold, maxChanged].join(' | ') + ' |'
  ]
  const args = ['--threshold ' + threshold, '--max-changed ' + maxChanged,
    ...summary.ignore.map(box => '--ignore ' + [box.x, box.y, box.width, box.height].join(','))]
  lines.push('', 'CLI options `' + args.join(' ') + '`')
  if (regions.length) {
    lines.push('', '| X | Y | Width | Height | Changed |', '| ---: | ---: | ---: | ---: | ---: |')
    for (const item of regions) {
      lines.push('| ' + [item.x, item.y, item.width, item.height, item.changed].join(' | ') + ' |')
    }
  }
  if (truncated) lines.push('', 'Only the largest regions are shown.')
  return lines.join('\n')
}

function run(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    console.log(help)
    return 0
  }
  const options = parse(argv)
  const before = load(options.inputs[0], 'First')
  const after = load(options.inputs[1], 'Second')
  check(before.width === after.width && before.height === after.height, 'Image dimensions must match')
  for (const r of options.ignore) {
    check(r.x + r.width <= before.width && r.y + r.height <= before.height, 'Ignore rectangle extends outside the image')
  }
  const result = require('./delta.js').compare(before, after, { threshold: options.threshold, ignore: options.ignore })
  check(result.compared > 0, 'At least one pixel must remain outside the ignored area')
  if (options.region) {
    check(result.regions.length, '--gif-region requires a changed region in the report')
    check(options.region <= result.regions.length, '--gif-region must be between 1 and ' + result.regions.length)
  }
  const summary = summarize(result, options)
  const output = report(summary, options.format)
  if (options.diff || options.gif) saveOutputs(before, after, result, options)
  if (options.gif) console.error('Frame Delta: GIF contains screenshot content. Review both frames before sharing.')
  console.log(output)
  return summary.passed ? 0 : 1
}

if (require.main === module) {
  process.stdout.on('error', () => { process.exitCode = 2 })
  try {
    process.exitCode = run(process.argv.slice(2))
  } catch (error) {
    const message = error instanceof UsageError || error instanceof PngError ? error.message : 'Cannot compare images. Check image and ignore limits.'
    console.error('Frame Delta: ' + message)
    process.exitCode = 2
  }
}
