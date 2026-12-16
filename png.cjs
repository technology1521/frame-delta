'use strict'

const zlib = require('node:zlib')

const MAX_BYTES = 64 * 1024 * 1024
const MAX_PIXELS = 16 * 1024 * 1024
const MAX_DIMENSION = 32768
const MAX_CHUNKS = 65536
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

class PngError extends Error {}
function check(valid, message) {
  if (!valid) throw new PngError(message)
}

// Keep Node 20 compatible. Newer Node versions expose CRC-32 in zlib.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})
function crc32(bytes) {
  if (zlib.crc32) return zlib.crc32(bytes)
  let value = 0xffffffff
  for (let i = 0; i < bytes.length; i++) value = (value >>> 8) ^ table[(value ^ bytes[i]) & 255]
  return (value ^ 0xffffffff) >>> 0
}

function dimensions(width, height) {
  check(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
    width <= MAX_DIMENSION && height <= MAX_DIMENSION && width * height <= MAX_PIXELS,
  'PNG dimensions must be 1–32768 per side and at most 16777216 pixels')
}

function paeth(a, b, c) {
  const x = Math.abs(b - c)
  const y = Math.abs(a - c)
  const z = Math.abs(a + b - 2 * c)
  return x <= y && x <= z ? a : y <= z ? b : c
}

function unpack(raw, width, height, channels) {
  const stride = 1 + width * channels
  // Reverse each filter in place. The previous row is already unfiltered.
  for (let start = 0; start < raw.length; start += stride) {
    const filter = raw[start]
    check(filter <= 4, 'Invalid PNG scanline filter')
    if (filter === 0) continue
    for (let i = start + 1; i < start + stride; i++) {
      const left = i > start + channels ? raw[i - channels] : 0
      const above = start ? raw[i - stride] : 0
      const diagonal = start && i > start + channels ? raw[i - stride - channels] : 0
      raw[i] += filter === 1 ? left : filter === 2 ? above :
        filter === 3 ? (left + above) >>> 1 : paeth(left, above, diagonal)
    }
  }
  const data = new Uint8Array(width * height * 4)
  let dest = 0
  for (let start = 0; start < raw.length; start += stride) {
    if (channels === 4) {
      data.set(raw.subarray(start + 1, start + stride), dest)
      dest += stride - 1
    } else {
      for (let i = start + 1; i < start + stride; i += 3) {
        data[dest++] = raw[i]
        data[dest++] = raw[i + 1]
        data[dest++] = raw[i + 2]
        data[dest++] = 255
      }
    }
  }
  return { width, height, data }
}

function decodePNG(input) {
  check(input instanceof Uint8Array, 'Expected PNG bytes')
  check(input.length <= MAX_BYTES, 'PNG exceeds 64 MiB')
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  check(bytes.subarray(0, 8).equals(SIGNATURE), 'Invalid PNG signature')
  let pos = 8, chunks = 0, width, height, channels
  let palette = false, finished = false, closedData = false
  const compressed = []
  while (pos < bytes.length) {
    check(++chunks <= MAX_CHUNKS, 'Too many PNG chunks')
    check(pos + 12 <= bytes.length, 'Truncated PNG chunk')
    const length = bytes.readUInt32BE(pos)
    const end = pos + 8 + length
    check(end + 4 <= bytes.length, 'Truncated PNG chunk')
    const type = bytes.toString('latin1', pos + 4, pos + 8)
    check(/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type), 'Invalid PNG chunk type')
    check(crc32(bytes.subarray(pos + 4, end)) === bytes.readUInt32BE(end), 'PNG CRC mismatch')
    const data = bytes.subarray(pos + 8, end)
    pos = end + 4
    check(chunks !== 1 || type === 'IHDR', 'PNG must start with IHDR')
    if (type !== 'IDAT' && compressed.length) closedData = true
    switch (type) {
      case 'IHDR':
        check(chunks === 1 && length === 13, 'Invalid PNG header')
        width = data.readUInt32BE(0)
        height = data.readUInt32BE(4)
        dimensions(width, height)
        check(data[8] === 8 && (data[9] === 2 || data[9] === 6) && data[12] === 0,
          'Use a non-interlaced 8-bit RGB or RGBA PNG')
        check(data[10] === 0 && data[11] === 0, 'Unsupported PNG compression or filter method')
        channels = data[9] === 2 ? 3 : 4
        break
      case 'PLTE':
        check(!palette && !compressed.length && length > 0 && length <= 768 && !(length % 3), 'Invalid PNG palette')
        palette = true
        break
      case 'IDAT':
        check(!closedData, 'PNG IDAT chunks must be consecutive')
        compressed.push(data)
        break
      case 'IEND':
        check(!length && compressed.length && pos === bytes.length, 'Invalid PNG ending')
        finished = true
        break
      case 'acTL':
      case 'fcTL':
      case 'fdAT':
        throw new PngError('Animated PNG is unsupported')
      case 'tRNS':
        throw new PngError('Convert color-key transparency to RGBA before comparing')
      default:
        check(type.charCodeAt(0) >= 97, 'Unsupported critical PNG chunk')
        // Ancillary metadata is CRC checked but never inflated or copied.
    }
  }
  check(finished, 'Missing PNG ending')
  const expected = (width * channels + 1) * height
  const stream = compressed.length === 1 ? compressed[0] : Buffer.concat(compressed)
  let result
  try {
    result = zlib.inflateSync(stream, { maxOutputLength: expected, info: true })
  } catch {
    throw new PngError('Invalid or oversized compressed PNG data')
  }
  check(result.engine.bytesWritten === stream.length && result.buffer.length === expected,
    'Incorrect PNG data length')
  return unpack(result.buffer, width, height, channels)
}

function chunk(type, payload) {
  const out = Buffer.allocUnsafe(payload.length + 12)
  out.writeUInt32BE(payload.length, 0)
  out.write(type, 4, 4, 'ascii')
  payload.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}

function pack(width, height, channels, raw) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = channels === 3 ? 2 : 6
  return Buffer.concat([
    SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ])
}

function encodePNG({ width, height, data }) {
  dimensions(width, height)
  check((data instanceof Uint8Array || data instanceof Uint8ClampedArray) && data.length === width * height * 4,
    'RGBA data length does not match the image')
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  return pack(width, height, 4, raw)
}

// Only a one-pixel outline of changed areas. No source pixels, text,
// filenames, color profiles or other source chunks enter the output.
function encodeDiff({ width, height, mask }) {
  dimensions(width, height)
  check(mask instanceof Uint8Array && mask.length === width * height, 'Invalid difference mask')
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let pos = 0, index = 0
  for (let y = 0; y < height; y++) {
    pos++
    for (let x = 0; x < width; x++, index++) {
      const edge = mask[index] === 1 && (
        x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
        mask[index - 1] !== 1 || mask[index + 1] !== 1 || mask[index - width] !== 1 || mask[index + width] !== 1
      )
      raw[pos++] = edge ? 236 : 24
      raw[pos++] = edge ? 105 : 29
      raw[pos++] = edge ? 59 : 36
    }
  }
  return pack(width, height, 3, raw)
}

module.exports = { decodePNG, encodePNG, encodeDiff, PngError, MAX_BYTES, MAX_PIXELS, MAX_DIMENSION }
