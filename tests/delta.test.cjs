"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { compare } = require("../delta.js");

function blank(width, height, ArrayType = Uint8Array) {
  return { width, height, data: new ArrayType(4 * width * height).fill(255) };
}

function spots(width, height, points, options) {
  const before = blank(width, height);
  const after = blank(width, height, Uint8ClampedArray);
  for (const [x, y] of points) after.data[4 * (x + width * y)] = 0;
  return compare(before, after, options);
}

test("browser global accepts byte views from another realm, including offset Node buffers", () => {
  const sandbox = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../delta.js"), "utf8"), sandbox);
  const source = blank(1, 1);
  const bytes = Buffer.from([100, 254, 255, 255, 255, 100]);
  const result = sandbox.FrameDelta.compare(source, { width: 1, height: 1, data: bytes.subarray(1, 5) });
  assert.equal(result.changed, 1);
  assert.deepEqual(Array.from(result.mask), [1]);
  assert.deepEqual(Array.from(bytes), [100, 254, 255, 255, 255, 100]);
});

test("dimensions, byte counts, RGBA storage and options are validated", () => {
  const pixel = blank(1, 1);
  assert.throws(() => compare(pixel, blank(2, 1)), /dimensions must match/);
  assert.throws(() => compare(blank(1, 2), blank(2, 1)), /dimensions must match/);
  for (const width of [0, -1, 1.5, NaN, "1", Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => compare({ ...pixel, width }, pixel), /dimensions/);
  }
  for (const data of [null, [0, 0, 0, 0], new Int8Array(4), new Uint16Array(4), new DataView(new ArrayBuffer(4))]) {
    assert.throws(() => compare(pixel, { ...pixel, data }), /Uint8/);
  }
  for (const n of [0, 3, 5]) {
    assert.throws(() => compare({ ...pixel, data: new Uint8Array(n) }, pixel), /RGBA/);
  }
  for (const threshold of [null, -1, 256, 0.25, "5", NaN, Infinity]) {
    assert.throws(() => compare(pixel, pixel, { threshold }), /threshold/);
  }
  for (const maxRegions of [null, 0, 1.2, "2", Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => compare(pixel, pixel, { maxRegions }), /maxRegions/);
  }
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  for (const ignore of [null, {}, [null], [{}], [{ ...rect, x: 0.3 }], [{ ...rect, height: -1 }]]) {
    assert.throws(() => compare(pixel, pixel, { ignore }), /ignore/i);
  }
  assert.throws(() => compare(pixel, pixel, null), /options/);
});

test("white compositing, nearest-byte rounding and strict per-channel threshold", () => {
  const white = blank(6, 1);
  const pixels = { width: 6, height: 1, data: new Uint8ClampedArray([
    0, 1, 2, 0,        // fully transparent
    0, 255, 255, 127,  // red differs by exactly 127
    255, 0, 255, 128,  // green differs by 128
    255, 255, 0, 255,  // blue differs by 255
    1, 255, 255, 128,  // 127.498... difference rounds down to 127
    128, 128, 128, 255 // three differences of 127
  ]) };
  const result = compare(white, pixels, { threshold: 127 });
  assert.deepEqual(Array.from(result.mask), [0, 0, 1, 1, 0, 0]);
  assert.equal(result.ratio, 2 / 6);
  assert.equal(compare(white, pixels, { threshold: 255 }).changed, 0);
  assert.equal(compare(pixels, white).changed, 5);
  assert.equal(compare(pixels, pixels).ratio, 0);
  const grey = { width: 1, height: 1, data: Uint8Array.of(127, 127, 127, 255) };
  const translucent = { ...grey, data: Uint8Array.of(0, 0, 0, 128) };
  assert.equal(compare(grey, translucent).changed, 0);
});

test("clipping, intersecting masks and zero-sized rectangles preserve the exact denominator", () => {
  const ignore = [
    { x: -1, y: 0, width: 3, height: 2 },
    { x: 1, y: 1, width: 4, height: 3 },
    { x: 1, y: 1, width: 4, height: 3 },
    { x: 0, y: -8, width: 2, height: 8 },
    { x: 3, y: 0, width: 0, height: 2 }
  ];
  const result = spots(4, 3, [[0, 0], [1, 1], [3, 0], [3, 2]], { ignore });
  assert.ok(result.mask instanceof Uint8Array);
  assert.deepEqual(Array.from(result.mask), [2, 2, 0, 1, 2, 2, 2, 2, 0, 2, 2, 2]);
  assert.deepEqual([result.ignored, result.compared, result.changed, result.ratio], [9, 3, 1, 1 / 3]);
  assert.deepEqual(result.regions, [{ x: 3, y: 0, width: 1, height: 1, changed: 1 }]);
  const full = spots(1, 1, [[0, 0]], { ignore: [{ x: -1, y: -1, width: 2, height: 2 }] });
  assert.deepEqual(full, { width: 1, height: 1, compared: 0, ignored: 1, changed: 0,
    ratio: 0, mask: Uint8Array.of(2), regions: [], truncated: false });
});

test("three-pixel adjacency is transitive, handles a later bridge and preserves tight inclusive bounds", () => {
  const result = spots(13, 8, [[0, 0], [6, 0], [3, 3], [6, 6], [9, 6], [12, 6], [0, 7]],
    { ignore: [{ x: 7, y: 6, width: 2, height: 1 }] });
  assert.deepEqual(result.regions, [
    { x: 0, y: 0, width: 13, height: 7, changed: 6 },
    { x: 0, y: 7, width: 1, height: 1, changed: 1 }
  ]);
  assert.equal(result.changed, 7);
  assert.equal(result.ignored, 2);
  assert.equal(result.truncated, false);
  assert.equal(spots(5, 1, [[0, 0], [4, 0]]).regions.length, 2);
  assert.equal(spots(1, 5, [[0, 0], [0, 4]]).regions.length, 2);
});

test("a later, denser region wins over earlier noise and a larger bounding box", () => {
  const points = Array.from({ length: 13 }, (_, i) => [i * 4, 0]);
  points.push([0, 4], [3, 7], [15, 10], [16, 10], [16, 11], [17, 11]);
  const result = spots(49, 12, points);
  assert.equal(result.changed, 19);
  assert.equal(result.regions.length, 12);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.regions.slice(0, 3), [
    { x: 15, y: 10, width: 3, height: 2, changed: 4 },
    { x: 0, y: 4, width: 4, height: 4, changed: 2 },
    { x: 0, y: 0, width: 1, height: 1, changed: 1 }
  ]);
  assert.equal(result.regions.at(-1).x, 36);
  assert.equal(spots(49, 12, points, { maxRegions: 15 }).truncated, false);
  const one = spots(49, 12, points, { maxRegions: 1 });
  assert.deepEqual(one.regions, result.regions.slice(0, 1));
  assert.deepEqual(one.mask, result.mask);
});

// Deliberately independent reference: inspect every rectangle for each pixel,
// then flood-fill the 7×7 neighborhood of changed pixels without scanline runs.
function reference(a, b, { threshold, ignore, maxRegions }) {
  const { width, height } = a;
  const mask = new Uint8Array(width * height);
  const pending = new Set();
  let ignored = 0;
  for (let i = 0; i < mask.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    if (ignore.some(r => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height)) {
      ignored++;
      mask[i] = 2;
      continue;
    }
    function composite(image, c) {
      const alpha = image.data[4 * i + 3] / 255;
      return Math.round(image.data[4 * i + c] * alpha + 255 * (1 - alpha));
    }
    const delta = Math.max(...[0, 1, 2].map(c => Math.abs(composite(a, c) - composite(b, c))));
    if (delta > threshold) {
      mask[i] = 1;
      pending.add(i);
    }
  }
  const changed = pending.size;
  const regions = [];
  while (pending.size) {
    const stack = [pending.values().next().value];
    pending.delete(stack[0]);
    const xs = [], ys = [];
    while (stack.length) {
      const i = stack.pop(), x = i % width, y = Math.floor(i / width);
      xs.push(x);
      ys.push(y);
      for (let yy = Math.max(y - 3, 0); yy <= Math.min(y + 3, height - 1); yy++) {
        for (let xx = Math.max(x - 3, 0); xx <= Math.min(x + 3, width - 1); xx++) {
          const j = yy * width + xx;
          if (pending.delete(j)) stack.push(j);
        }
      }
    }
    const x = Math.min(...xs), y = Math.min(...ys);
    regions.push({ x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1, changed: xs.length });
  }
  regions.sort((a, b) => b.changed - a.changed || a.y - b.y || a.x - b.x || a.width - b.width || a.height - b.height);
  const compared = mask.length - ignored;
  return { width, height, compared, ignored, changed, ratio: compared ? changed / compared : 0,
    mask, regions: regions.slice(0, maxRegions), truncated: regions.length > maxRegions };
}

test("600 seeded random images and masks match the independent pixel oracle", () => {
  let state = 0x718db219;
  function random(n) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  for (let t = 0; t < 600; t++) {
    const width = 1 + random(44), height = 1 + random(35);
    const before = blank(width, height), after = blank(width, height, Uint8ClampedArray);
    const density = [1, 5, 15, 40, 100][t % 5];
    for (let i = 0; i < width * height; i++) {
      const vary = random(100) < density;
      for (let c = 0; c < 4; c++) {
        const channel = i * 4 + c;
        before.data[channel] = random(256);
        after.data[channel] = vary ? random(256) : before.data[channel];
      }
    }
    const ignore = Array.from({ length: random(7) }, () => ({
      x: random(width + 12) - 6, y: random(height + 12) - 6,
      width: random(width + 1), height: random(height + 1)
    }));
    const options = { threshold: t % 2 ? random(256) : 0, ignore, maxRegions: 1 + random(12) };
    const expected = reference(before, after, options);
    assert.deepEqual(compare(before, after, options), expected, "case " + t);
    assert.deepEqual(compare(after, before, options), expected, "reversed case " + t);
  }
});

test("isolated noise in a 1080p frame keeps exact counts and the first twelve bounds", () => {
  const before = blank(1920, 1080), after = blank(1920, 1080);
  for (let y = 0; y < 1080; y += 4) {
    for (let x = 0; x < 1920; x += 4) after.data[4 * (y * 1920 + x)] = 0;
  }
  const result = compare(before, after);
  assert.equal(result.changed, 129600);
  assert.equal(result.ratio, 1 / 16);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.regions.map(r => r.x), Array.from({ length: 12 }, (_, i) => i * 4));
});
