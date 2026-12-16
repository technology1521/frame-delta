"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { encode } = require("../gif.js");

// Independent decoder for the full-frame, opaque GIF subset used by Frame Delta.
// Read one bit at a time and store expanded strings instead of prefix codes.
function expand(bytes, minimum, size) {
  assert.ok(minimum >= 2 && minimum <= 8);
  const clear = 2 ** minimum;
  const pixels = new Uint8Array(size);
  const widths = new Set();
  let bit = 0, count = 0, clears = 0, width = minimum + 1;
  let dictionary, previous;
  for (;;) {
    widths.add(width);
    assert.ok(bit + width <= bytes.length * 8, "missing end code");
    let code = 0;
    for (let i = 0; i < width; i++, bit++) {
      code += ((bytes[bit >> 3] >> (bit & 7)) & 1) * 2 ** i;
    }
    if (code === clear) {
      clears++;
      dictionary = Array.from({ length: clear + 2 }, (_, i) => [i]);
      previous = null;
      width = minimum + 1;
      continue;
    }
    assert.ok(clears > 0, "expected initial clear");
    if (code === clear + 1) break;
    const entry = code === dictionary.length && previous ?
      previous.concat(previous[0]) : dictionary[code];
    assert.ok(entry, "invalid dictionary reference");
    pixels.set(entry, count);
    count += entry.length;
    if (previous && dictionary.length < 4096) {
      dictionary.push(previous.concat(entry[0]));
      if (width < 12 && dictionary.length === 2 ** width) width++;
    }
    previous = entry;
  }
  assert.equal(count, size);
  assert.equal(Math.ceil(bit / 8), bytes.length, "unexpected bytes after the end code");
  return { pixels, clears, widths: [...widths] };
}

function decode(data) {
  let pos = 0;
  function take(n) {
    assert.ok(pos + n <= data.length);
    pos += n;
    return data.subarray(pos - n, pos);
  }
  const byte = () => take(1)[0];
  const word = () => byte() + 256 * byte();
  const expect = (...bytes) => assert.deepEqual([...take(bytes.length)], bytes);
  const table = packed => packed & 128 ? take(3 * 2 ** ((packed & 7) + 1)) : null;
  assert.equal(Buffer.from(take(6)).toString(), "GIF89a");
  const width = word(), height = word(), screen = byte();
  expect(0, 0);
  const global = table(screen);
  expect(33, 255, 11);
  assert.equal(Buffer.from(take(11)).toString(), "NETSCAPE2.0");
  expect(3, 1);
  const loop = word();
  expect(0);
  const frames = [];
  for (let frame = 0; frame < 2; frame++) {
    expect(33, 249, 4, 4); // Keep the displayed frame, no transparency.
    const delay = word();
    expect(0, 0, 44);
    assert.deepEqual([word(), word(), word(), word()], [0, 0, width, height]);
    const packed = byte();
    assert.equal(packed & 0x40, 0);
    const palette = table(packed) || global;
    const minimum = byte(), blocks = [];
    for (let len = byte(); len; len = byte()) blocks.push(take(len));
    const { pixels, widths, clears } = expand(Buffer.concat(blocks), minimum, width * height);
    const rgba = new Uint8Array(pixels.length * 4);
    for (let i = 0; i < pixels.length; i++) {
      const at = pixels[i] * 3;
      assert.ok(at < palette.length);
      rgba.set(palette.subarray(at, at + 3), i * 4);
      rgba[i * 4 + 3] = 255;
    }
    frames.push({ rgba, widths, clears, delay });
  }
  expect(59);
  assert.equal(pos, data.length, "unexpected metadata or trailing input");
  return { width, height, loop, frames };
}

function pixels(length, color) {
  const frame = new Uint8Array(4 * length);
  for (let i = 0; i < length; i++) frame.set([...color(i), 255], i * 4);
  return frame;
}

test("browser and Node agree on subarrays, exact colors, default delay and infinite looping", () => {
  const sandbox = {};
  vm.runInNewContext(readFileSync(join(__dirname, "../gif.js"), "utf8"), sandbox);
  const storage = Buffer.from([99, 42, 1, 2, 255, 88]);
  const a = storage.subarray(1, 5), b = new Uint8ClampedArray([43, 1, 2, 255]);
  const encoded = encode(1, 1, [a, b]);
  assert.ok(encoded instanceof Uint8Array);
  assert.deepEqual([...sandbox.FrameGif.encode(1, 1, [a, b])], [...encoded]);
  const result = decode(encoded);
  assert.deepEqual([result.width, result.height, result.loop], [1, 1, 0]);
  assert.deepEqual(result.frames.map(f => f.delay), [120, 120]);
  assert.deepEqual([...result.frames[0].rgba], [42, 1, 2, 255]);
  assert.deepEqual([...result.frames[1].rgba], [43, 1, 2, 255]);
  assert.deepEqual([...storage], [99, 42, 1, 2, 255, 88]);
  assert.deepEqual([...b], [43, 1, 2, 255]);
});

test("different 256-color palettes remain exact and timing uses little-endian words", () => {
  const frames = [0, 1].map(n => pixels(256, i => [i, 255 - i, n]));
  const decoded = decode(encode(16, 16, frames, { delay: 54321, loop: 513 }));
  assert.equal(decoded.loop, 513);
  decoded.frames.forEach((frame, i) => {
    assert.equal(frame.delay, 54321);
    assert.deepEqual(frame.rgba, frames[i]);
  });
});

test("last pixel can increase code width before the end code", () => {
  for (const colors of [2, 4, 8, 16, 32, 64, 128, 256]) {
    const n = Math.max(4, colors) - 1;
    const input = pixels(n, i => [i % colors, 3, 0]);
    const result = decode(encode(n, 1, [input, input], { delay: 1, loop: 65535 }));
    assert.equal(result.loop, 65535);
    assert.deepEqual(result.frames[0].rgba, input);
    assert.equal(result.frames[0].widths.length, 2);
  }
});

test("binary noise and runs exercise every LZW width, dictionary clears and sub-blocks", () => {
  let seed = 37;
  const a = pixels(512 * 384, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return [seed >>> 31, 0, 0];
  });
  const b = pixels(512 * 384, () => [12, 13, 14]);
  const result = decode(encode(512, 384, [a, b]));
  assert.deepEqual(result.frames[0].widths, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.ok(result.frames[0].clears > 2);
  assert.deepEqual(result.frames[0].rgba, a);
  assert.deepEqual(result.frames[1].rgba, b);
});

test("complex gradients stay close and unchanged areas have the same colors in both frames", () => {
  const a = pixels(65536, i => [i & 255, i >>> 8, ((i & 255) + (i >>> 8)) >> 1]);
  const b = a.slice();
  for (let i = 0; i < 1024; i++) b.set([250, 0, 10, 255], i * 4);
  const encoded = encode(256, 256, [a, b]);
  assert.deepEqual(encoded, encode(256, 256, [a, b]));
  const [first, second] = decode(encoded).frames;
  assert.deepEqual(first.rgba.subarray(4096), second.rgba.subarray(4096));
  assert.ok(second.rgba[0] >= 240 && second.rgba[1] <= 10 && second.rgba[2] <= 20);
  const error = a.reduce((sum, value, i) => sum + Math.abs(value - first.rgba[i]), 0);
  assert.ok(error / (65536 * 3) < 6, "excessive mean channel error");
});

test("black stays exact next to near-black in local and shared palettes, in either frame order", () => {
  const make = variant => pixels(4096, i => {
    if (i % 128 === 0) return [0, 0, 0];
    if (i % 128 < 7) return [7, 3, 7]; // Shares the smallest RGB565 cell with black.
    if (!variant) return [225, 180, 70];
    return [32 + (i % 192), 32 + ((i >> 4) % 200), 64 + variant];
  });
  const exact = make(0), complex = make(1), other = make(2);
  for (const pair of [[exact, complex], [complex, exact], [complex, other]]) {
    const result = decode(encode(128, 32, pair));
    result.frames.forEach(({ rgba }, i) => {
      if (pair[i] === exact) assert.deepEqual(rgba, exact);
      for (let row = 0; row < 32; row++) {
        const start = row * 128 * 4;
        assert.deepEqual([...rgba.subarray(start, start + 8)], [0, 0, 0, 255, 7, 3, 7, 255]);
      }
    });
  }
});

test("rounding the darkest nonblack shades cannot turn them into the black cover", () => {
  const frame = pixels(1024, i => {
    if (i === 0) return [0, 0, 0];
    if (i <= 300) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]][i % 3];
    return [160 + (i % 80), 64 + ((i >> 4) % 64), 96];
  });
  const result = decode(encode(1024, 1, [frame, frame]));
  for (const { rgba } of result.frames) {
    assert.deepEqual([...rgba.subarray(0, 4)], [0, 0, 0, 255]);
    assert.ok(rgba[4] + rgba[5] + rgba[6] > 0);
  }
});

test("a hidden source pixel cannot change the exported horizontal strip after downscaling", () => {
  const { compare } = require("../delta.js");
  const { render } = require("../flip.js");
  const width = 3200, height = 4;
  const ignore = [{ x: 201, y: 1, width: 1, height: 1 }];
  function capture(hidden, phase) {
    const data = pixels(width * height, i => {
      const x = (i % width) >> 1;
      if (i === width + 201) return hidden;
      if (x === 99 || x === 101) return [7, 3, 7];
      return [64 + (x % 160), 64 + (x >> 3), 40 + phase];
    });
    return { width, height, data };
  }
  function exportPair(hidden) {
    const a = capture(hidden, 0), b = capture(hidden.slice().reverse(), 1);
    return render(a, b, compare(a, b, { ignore }), { ignore });
  }
  const gif = exportPair([1, 2, 3]);
  assert.deepEqual(gif, exportPair([255, 200, 77]));
  const decoded = decode(gif);
  assert.deepEqual([decoded.width, decoded.height], [1600, 2]);
  for (const { rgba } of decoded.frames) {
    assert.deepEqual([...rgba.subarray(99 * 4, 102 * 4)], [7, 3, 7, 255, 0, 0, 0, 255, 7, 3, 7, 255]);
    assert.ok(rgba[(1600 + 100) * 4] > 0);
  }
});

test("reject invalid storage, transparency, dimensions, frame count and timing", () => {
  const one = pixels(1, () => [0, 0, 0]);
  const pair = [one, one];
  for (const n of [0, -1, 1.2, "1", 1601, NaN, Infinity]) {
    assert.throws(() => encode(n, 1, pair), /dimensions/i);
    assert.throws(() => encode(1, n, pair), /dimensions/i);
  }
  for (const input of [null, {}, [], [one], [one, one, one]]) {
    assert.throws(() => encode(1, 1, input), /two/i);
  }
  for (const data of [null, {}, [0, 0, 0, 255], new Int8Array(4), new Uint16Array(4), new DataView(one.buffer)]) {
    assert.throws(() => encode(1, 1, [one, data]), /Uint8/);
  }
  for (const n of [0, 3, 5]) assert.throws(() => encode(1, 1, [new Uint8Array(n), one]), /RGBA/);
  assert.throws(() => encode(1, 1, [one, new Uint8Array([5, 6, 7, 254])]), /opaque/);
  for (const value of [-1, 65536, "1", 0.5, null, Infinity, NaN]) {
    assert.throws(() => encode(1, 1, pair, { delay: value }), /delay/);
    assert.throws(() => encode(1, 1, pair, { loop: value }), /loop/);
  }
  assert.throws(() => encode(1, 1, pair, { delay: 0 }), /delay/);
  for (const value of [null, 2, [], ""]) assert.throws(() => encode(1, 1, pair, value), /options/);
});
