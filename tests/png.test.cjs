'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { deflateSync } = require('node:zlib')
const { decodePNG, encodePNG, encodeDiff, PngError } = require('../png.cjs')

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
// Construct independent PNG fixtures. Use a bit-at-a-time CRC so the test
// does not depend on either the production encoder or a recent Node version.
function chunk(type, data = Buffer.alloc(0)) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(type, 4)
  data.copy(out, 8)
  let crc = 0xffffffff
  for (const b of out.subarray(4, -4)) {
    crc ^= b
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4)
  return out
}
function header(width = 1, height = 1, type = 2, depth = 8, interlace = 0) {
  const data = Buffer.alloc(13)
  data.writeUInt32BE(width)
  data.writeUInt32BE(height, 4)
  data[8] = depth
  data[9] = type
  data[12] = interlace
  return chunk('IHDR', data)
}
const end = chunk('IEND')
const idat = bytes => chunk('IDAT', deflateSync(Buffer.from(bytes)))
const make = (...parts) => Buffer.concat([signature, ...parts, end])
const pixel = idat([0, 1, 2, 3])

test('decodes all five PNG filters across split RGB IDAT chunks', () => {
  const stream = deflateSync(Buffer.from([
    0, 10, 20, 30, 14, 25, 36,
    1, 12, 23, 34, 5, 7, 9,
    2, 3, 4, 5, 4, 5, 6,
    3, 12, 19, 26, 6, 8, 9,
    4, 5, 6, 7, 6, 7, 8
  ]))
  const data = make(header(2, 5), chunk('sRGB', Buffer.from([0])),
    chunk('IDAT', stream.subarray(0, 2)), chunk('IDAT', stream.subarray(2)))
  const result = decodePNG(data)
  assert.deepEqual(Array.from(result.data), [
    10, 20, 30, 255, 14, 25, 36, 255,
    12, 23, 34, 255, 17, 30, 43, 255,
    15, 27, 39, 255, 21, 35, 49, 255,
    19, 32, 45, 255, 26, 41, 56, 255,
    24, 38, 52, 255, 32, 48, 64, 255
  ])
})

test('RGBA filters use four-byte neighbors and wrap bytes', () => {
  const input = make(header(2, 1, 6), idat([1, 250, 1, 3, 100, 10, 255, 7, 201]))
  const result = decodePNG(new Uint8Array(input))
  assert.deepEqual(Array.from(result.data), [250, 1, 3, 100, 4, 0, 10, 45])
  assert.deepEqual(decodePNG(encodePNG(result)), result)
  assert.throws(() => encodePNG({ width: 1, height: 2, data: Buffer.alloc(7) }), PngError)
})

test('checks every chunk CRC and rejects malformed order, truncation and unknown critical chunks', () => {
  const source = make(header(), chunk('tEXt', Buffer.from('name\0private')), pixel)
  for (const i of [25, 42, source.length - 18, source.length - 1]) {
    const broken = Buffer.from(source)
    broken[i] ^= 1
    assert.throws(() => decodePNG(broken), /CRC/)
  }
  for (const bytes of [
    Buffer.alloc(18), source.subarray(0, -1), source.subarray(0, -12), Buffer.concat([source, end]),
    make(pixel), make(header()), make(header(), header(), pixel), make(header(), pixel, chunk('tEXt'), pixel),
    make(header(), chunk('ABCD'), pixel), make(header(), chunk('abcd'), pixel)
  ]) assert.throws(() => decodePNG(bytes), PngError)
})

test('rejects unsupported images, dimensions, inflation overrun and trailing compressed data', () => {
  for (const h of [header(0), header(32769), header(8192, 4096), header(1, 1, 3), header(1, 1, 0),
    header(1, 1, 4), header(1, 1, 6, 16), header(1, 1, 2, 8, 1)]) {
    assert.throws(() => decodePNG(make(h, pixel)), PngError)
  }
  for (const name of ['tRNS', 'acTL', 'fcTL', 'fdAT']) {
    assert.throws(() => decodePNG(make(header(), chunk(name), pixel)), PngError)
  }
  for (const invalid of [
    idat([0, 1, 2]), idat([5, 1, 2, 3]), idat(Buffer.alloc(1024 * 1024)),
    chunk('IDAT', Buffer.concat([deflateSync(Buffer.from([0, 1, 2, 3])), Buffer.from([1, 2])])),
    chunk('IDAT', Buffer.from([1, 2, 3]))
  ]) assert.throws(() => decodePNG(make(header(), invalid)), PngError)
})

test('the output is an outline, with no fills, metadata or original screenshot content', () => {
  const mask = new Uint8Array(25)
  for (let i = 1; i <= 3; i++) mask.fill(1, 5 * i + 1, 5 * i + 4)
  mask[0] = 2
  const output = encodeDiff({ width: 5, height: 5, mask })
  const { data } = decodePNG(output)
  const rgb = i => Array.from(data.subarray(i * 4, i * 4 + 3))
  assert.deepEqual(rgb(0), rgb(24))
  assert.deepEqual(rgb(12), rgb(24))
  assert.notDeepEqual(rgb(6), rgb(24))
  assert.deepEqual(rgb(6), rgb(8))
  const names = []
  for (let p = 8; p < output.length; p += 12 + output.readUInt32BE(p)) names.push(output.toString('ascii', p + 4, p + 8))
  assert.deepEqual(names, ['IHDR', 'IDAT', 'IEND'])
  assert.throws(() => encodeDiff({ width: 5, height: 5, mask: mask.slice(1) }), PngError)
})
