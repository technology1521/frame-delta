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
