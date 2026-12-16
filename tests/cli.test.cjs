'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { encodePNG, decodePNG, MAX_BYTES } = require('../png.cjs')
const cli = path.resolve(__dirname, '../cli.cjs')

function setup(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-delta-test-'))
  t.after(() => {
    for (const file of fs.readdirSync(cwd)) fs.unlinkSync(path.join(cwd, file))
    fs.rmdirSync(cwd)
  })
  const before = 'private-before.png'
  const after = 'private-after.png'
  const local = file => path.join(cwd, file)
  function png(file, changes = [], width = 6, height = 4) {
    const data = new Uint8Array(width * height * 4)
    data.fill(255)
    for (const [pos, color] of changes) data.set(color, pos * 4)
    fs.writeFileSync(local(file), encodePNG({ width, height, data }))
  }
  function run(...args) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 10000 })
    assert.ifError(result.error)
    assert.doesNotMatch(result.stdout + result.stderr, /private-|frame-delta-test-|cli\.cjs:\d/)
    return result
  }
  png(before)
  png(after, [[0, [0, 0, 0, 0]], [1, [251, 255, 255, 255]], [7, [250, 255, 255, 255]], [8, [0, 0, 0, 255]]])
  const compare = (...args) => run(before, after, ...args)
  return { before, after, local, run, compare, png }
}

test('strict threshold, white alpha compositing and exact budget independently affect the exit status', t => {
  const { compare, run, before } = setup(t)
  const failure = compare('--threshold', '4', '--max-changed', '1', '--json')
  assert.equal(failure.status, 1)
  assert.equal(failure.stderr, '')
  const report = JSON.parse(failure.stdout)
  assert.equal(report.passed, false)
  assert.equal(report.changed, 2)
  assert.equal(report.compared, 24)
  assert.deepEqual(report.ignore, [])
  assert.equal(report.ratio, 2 / 24)
  assert.deepEqual(report.regions, [{ x: 1, y: 1, width: 2, height: 1, changed: 2 }])
  assert.equal(Object.hasOwn(report, 'mask'), false)
  assert.equal(compare('--threshold', '4', '--max-changed', '2').status, 0)
  assert.equal(compare('--threshold', '255').status, 0)
  assert.equal(run(before, before).status, 0)
  assert.equal(compare().status, 1)
})

test('overlapping ignores only count once and Markdown contains no input or output paths', t => {
  const { compare, local } = setup(t)
  const flags = ['--ignore', '1,0,1,2', '--ignore', '1,1,2,1']
  const summary = JSON.parse(compare(...flags, '--json').stdout)
  assert.deepEqual([summary.compared, summary.ignored, summary.changed], [21, 3, 0])
  assert.deepEqual(summary.ignore, [{ x: 1, y: 0, width: 1, height: 2 }, { x: 1, y: 1, width: 2, height: 1 }])
  const result = compare(...flags, '--markdown', '--diff', 'private-diff.png')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /PASS/)
  const replay = result.stdout.match(/CLI options `([^`]+)`/)[1].split(' ')
  assert.deepEqual(JSON.parse(compare(...replay, '--json').stdout), summary)
  assert.doesNotMatch(result.stdout, /private-diff\.png/)
  assert.match(result.stdout, /\| 6 × 4 \| 21 \| 3 \| 0 \|/)
  const data = decodePNG(fs.readFileSync(local('private-diff.png'))).data
  assert.equal(new Set(Array.from({ length: 24 }, (_, i) => data[i * 4])).size, 1)
})

test('a failed budget still yields a difference PNG and no existing file can be overwritten', t => {
  const { compare, local, before } = setup(t)
  const source = fs.readFileSync(local(before))
  const name = 'private-diff.png'
  assert.equal(compare('--diff', name).status, 1)
  const output = fs.readFileSync(local(name))
  assert.equal(decodePNG(output).width, 6)
  assert.equal(compare('--diff', name).status, 2)
  assert.deepEqual(fs.readFileSync(local(name)), output)
  assert.equal(compare('--diff', before).status, 2)
  assert.deepEqual(fs.readFileSync(local(before)), source)
})

test('GIF help and invalid options cover the opt-in, frame delay and available report regions', t => {
  const { run, compare, local, png, before, after } = setup(t)
  const help = run('--help').stdout
  assert.match(help, /--gif-region.*1-based/)
  assert.match(help, /--gif-delay.*1200/)
  assert.match(help, /screenshot/i)
  const gif = ['--gif', 'private-never.gif']
  for (const args of [
    ['--gif-delay', '1200'], ['--gif-region', '1'], ['--gif', 'private-wrong.png'],
    [...gif, '--gif-region', '0'], [...gif, '--gif-region', '1.5'], [...gif, '--gif-region', '2'],
    [...gif, '--threshold', '255', '--gif-region', '1'],
    [...gif, '--ignore', '1,0,2,2', '--gif-region', '1'],
    ...['0', '490', '501', '5001', '5010', '5e2', '-500', '750.0'].map(n => [...gif, '--gif-delay', n]),
    [...gif, ...gif], [...gif, '--gif-region', '1', '--gif-region', '1'],
    [...gif, '--gif-delay', '500', '--gif-delay', '500'],
    ['--gif'], [...gif, '--gif-delay'], [...gif, '--gif-region']
  ]) {
    const result = compare('--diff', 'private-never.png', ...args)
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /--gif|Duplicate option/)
    assert.equal(fs.existsSync(local('private-never.png')), false)
    assert.equal(fs.existsSync(local('private-never.gif')), false)
  }
  png(before, [], 52, 1)
  png(after, Array.from({ length: 13 }, (_, i) => [i * 4, [0, 0, 0, 255]]), 52, 1)
  const report = JSON.parse(compare('--json').stdout)
  assert.equal(report.truncated, true)
  assert.equal(report.regions.length, 12)
  const invalid = compare(...gif, '--gif-region', '13')
  assert.equal(invalid.status, 2)
  assert.match(invalid.stderr, /--gif-region.*12/)
  assert.equal(fs.existsSync(local('private-never.gif')), false)
})

test('GIF and outline exports preserve inputs and existing files and leave no partial pair on output errors', t => {
  const { compare, run, local, before, after } = setup(t)
  fs.copyFileSync(local(before), local('private-input.gif'))
  fs.writeFileSync(local('private-existing.gif'), 'keep')
  const input = fs.readFileSync(local(before))
  for (const result of [
    compare('--diff', 'private-new.png', '--gif', 'private-existing.gif'),
    compare('--gif', 'private-new.gif', '--diff', before),
    run('private-input.gif', after, '--gif', 'private-input.gif'),
    compare('--diff', 'private-new.png', '--gif', 'private-missing/out.gif'),
    compare('--gif', 'private-new.gif', '--diff', 'private-missing/out.png')
  ]) {
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /already exists|Cannot write/)
  }
  assert.equal(fs.readFileSync(local('private-existing.gif'), 'utf8'), 'keep')
  assert.deepEqual(fs.readFileSync(local(before)), input)
  assert.deepEqual(fs.readFileSync(local('private-input.gif')), input)
  assert.equal(fs.existsSync(local('private-new.png')), false)
  assert.equal(fs.existsSync(local('private-new.gif')), false)
})

test('full GIFs keep report output and exit codes, warn about screenshots and honor both delay bounds', t => {
  const { compare, local, run, before } = setup(t)
  for (const [delay, format] of [[1200, '--json'], [500, '--markdown'], [5000, null]]) {
    const name = 'private-' + delay + '.GIF'
    const args = format ? [format] : []
    const timing = delay === 1200 ? [] : ['--gif-delay', String(delay)]
    const exported = compare(...args, ...timing, '--gif', name, '--diff', name + '.png')
    assert.equal(exported.status, 1)
    assert.equal(exported.stdout, compare(...args).stdout)
    assert.match(exported.stderr, /screenshot.*review/i)
    const gif = fs.readFileSync(local(name))
    assert.equal(gif.subarray(0, 6).toString(), 'GIF89a')
    const control = Buffer.from([0x21, 0xf9, 0x04])
    const first = gif.indexOf(control)
    const second = gif.indexOf(control, first + 8)
    assert.ok(first > 0 && second > first)
    assert.equal(gif.readUInt16LE(first + 4) * 10, delay)
    assert.equal(gif.readUInt16LE(second + 4) * 10, delay)
    assert.equal(decodePNG(fs.readFileSync(local(name + '.png'))).width, 6)
  }
  assert.equal(run(before, before, '--gif', 'private-same.gif').status, 0)
  assert.ok(fs.statSync(local('private-same.gif')).size > 0)
})

test('GIF region numbers follow report order and ignored screenshot pixels cannot affect the frames', t => {
  const { compare, local, png, before, after } = setup(t)
  const black = [0, 0, 0, 255]
  const changes = [[0, black], [390, black], [391, black], [392, black]]
  png(before, [], 400, 8)
  png(after, changes, 400, 8)
  const flags = ['--json', '--ignore', '1,0,1,1', '--max-changed', '4']
  const capture = (region, name) => {
    const result = compare(...flags, '--gif-region', String(region), '--gif', name)
    assert.equal(result.status, 0)
    const report = JSON.parse(result.stdout)
    assert.deepEqual(report.regions.map(box => box.x), [390, 0])
    return fs.readFileSync(local(name))
  }
  const first = capture(1, 'private-first.gif')
  const second = capture(2, 'private-second.gif')
  assert.notDeepEqual(first, second)
  const red = [255, 0, 0, 255]
  // Change region 1 and the ignored pixel next to region 2. Only the
  // report's first crop (on the right) should look different.
  png(after, [...changes, [390, red], [391, red], [392, red], [1, red]], 400, 8)
  assert.notDeepEqual(capture(1, 'private-red.gif'), first)
  assert.deepEqual(capture(2, 'private-covered.gif'), second)
})

test('bad arguments and an empty comparison fail with exit 2 before making an output', t => {
  const { compare, local } = setup(t)
  for (const flags of [
    ['--unknown'], ['--threshold', '-1'], ['--threshold', '256'], ['--threshold', '4.5'],
    ['--threshold', '1', '--threshold', '2'], ['--max-changed', '1e1'], ['--max-changed', '16777217'],
    ['--ignore', '0,0,0,1'], ['--ignore', '1,2,3'], ['--ignore', '6,3,1,1'],
    ['--ignore', '0,0,6,4'], ['--json', '--markdown'],
    Array.from({ length: 129 }, () => ['--ignore', '0,0,1,1']).flat()
  ]) {
    const result = compare(...flags, '--diff', 'private-never.png')
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.ok(result.stderr.length > 0)
    assert.equal(fs.existsSync(local('private-never.png')), false)
  }
})

test('missing, mismatched, oversized and damaged files fail with no private input in diagnostics', t => {
  const { compare, run, local, png, after, before } = setup(t)
  assert.equal(run(before, 'private-missing.png').status, 2)
  png(after, [], 5, 4)
  assert.match(compare().stderr, /dimensions/)
  fs.writeFileSync(local(after), 'private-not-png')
  assert.match(compare().stderr, /signature/)
  fs.truncateSync(local(after), MAX_BYTES + 1)
  assert.match(compare().stderr, /64 MiB/)
  assert.equal(run('--help').status, 0)
})
