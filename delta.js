/* Frame Delta · exact 8-bit RGBA comparison, shared by browser and Node. */
(function (root) {
  "use strict";

  const RADIUS = 3;

  function validateImage(image, name) {
    const { width, height, data } = image || {};
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || !Number.isSafeInteger(width * height * 4)) {
      throw new RangeError(name + " requires positive integer dimensions.");
    }
    // Accept Node buffers and typed arrays from other JavaScript realms.
    const kind = Object.prototype.toString.call(data);
    if (!ArrayBuffer.isView(data) || (kind !== "[object Uint8Array]" && kind !== "[object Uint8ClampedArray]")) {
      throw new TypeError(name + ".data must be a Uint8Array or Uint8ClampedArray.");
    }
    if (data.length !== width * height * 4) {
      throw new RangeError(name + ".data must contain four RGBA bytes per pixel.");
    }
  }

  // Clipped, half-open rectangles. Each edge updates a horizontal difference
  // array once, even when many masks overlap for the full height of the frame.
  function edgeList(ignore, width, height) {
    if (!Array.isArray(ignore)) throw new TypeError("ignore must be an array of rectangles.");
    const edges = [];
    for (const rect of ignore) {
      const { x, y, width: w, height: h } = rect || {};
      if (![x, y, w, h].every(Number.isSafeInteger) || w < 0 || h < 0) {
        throw new RangeError("Ignore rectangles need integer coordinates and nonnegative integer dimensions.");
      }
      const left = Math.max(0, x), right = Math.min(width, x + w);
      const top = Math.max(0, y), bottom = Math.min(height, y + h);
      if (right <= left || bottom <= top) continue;
      edges.push({ row: top, left, right, delta: 1 }, { row: bottom, left, right, delta: -1 });
    }
    return edges.sort((a, b) => a.row - b.row);
  }

  // Round each composited channel to the nearest byte before comparing.
  function white(channel, alpha) {
    return 255 - Math.floor(((255 - channel) * alpha + 127) / 255);
  }

  function differs(a, b, i, threshold) {
    const aa = a[i + 3], ba = b[i + 3];
    if (aa === 255 && ba === 255) {
      return Math.abs(a[i] - b[i]) > threshold ||
        Math.abs(a[i + 1] - b[i + 1]) > threshold ||
        Math.abs(a[i + 2] - b[i + 2]) > threshold;
    }
    return Math.abs(white(a[i], aa) - white(b[i], ba)) > threshold ||
      Math.abs(white(a[i + 1], aa) - white(b[i + 1], ba)) > threshold ||
      Math.abs(white(a[i + 2], aa) - white(b[i + 2], ba)) > threshold;
  }

  function find(group) {
    while (group.parent) {
      group.parent = group.parent.parent || group.parent;
      group = group.parent;
    }
    return group;
  }

  function join(a, b) {
    if (a === b) return a;
    if (a.changed < b.changed) [a, b] = [b, a];
    b.parent = a;
    a.left = Math.min(a.left, b.left);
    a.right = Math.max(a.right, b.right);
    a.top = Math.min(a.top, b.top);
    a.bottom = Math.max(a.bottom, b.bottom);
    a.changed += b.changed;
    return a;
  }

  // Negative means a comes before b in the final report. Bounds break ties.
  const order = (a, b) => b.changed - a.changed || a.top - b.top || a.left - b.left ||
    a.right - b.right || a.bottom - b.bottom;

  // Worst retained component at the root. A noisy frame only needs storage for
  // the best maxRegions completed groups and a few active scanlines.
  function retain(heap, group, limit) {
    if (heap.length < limit) {
      let i = heap.length;
      while (i > 0) {
        const parent = Math.floor((i - 1) / 2);
        if (order(heap[parent], group) >= 0) break;
        heap[i] = heap[parent];
        i = parent;
      }
      heap[i] = group;
      return;
    }
    if (order(group, heap[0]) >= 0) return;
    let i = 0;
    while (2 * i + 1 < limit) {
      let child = 2 * i + 1;
      if (child + 1 < limit && order(heap[child + 1], heap[child]) > 0) child++;
      if (order(heap[child], group) <= 0) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = group;
  }

  // Two changed pixels connect when both coordinate differences are <= 3.
  // A run can bridge two intervening pixels (unchanged or ignored). Only the
  // actual changed pixels contribute to its inclusive bounds and weight.
  function cluster(mask, width, height, limit) {
    const frontier = [];
    const heap = [];
    let total = 0;
    function retire(row) {
      for (const run of row.runs) {
        const group = find(run.group);
        if (group.bottom === row.y && !group.closed) {
          group.closed = true;
          total++;
          retain(heap, group, limit);
        }
      }
    }
    for (let y = 0; y < height; y++) {
      const offset = y * width;
      const runs = [];
      for (const row of frontier) row.cursor = 0;
      for (let x = 0; x < width;) {
        if (mask[offset + x] !== 1) { x++; continue; }
        const left = x;
        let right = x, count = 1;
        x++;
        while (x < width && x <= right + RADIUS) {
          if (mask[offset + x] === 1) { right = x; count++; }
          x++;
        }
        let group = null;
        for (const row of frontier) {
          const prior = row.runs;
          while (row.cursor < prior.length && prior[row.cursor].right < left - RADIUS) row.cursor++;
          for (let i = row.cursor; i < prior.length && prior[i].left <= right + RADIUS; i++) {
            const other = find(prior[i].group);
            group = group ? join(group, other) : other;
          }
        }
        if (!group) {
          group = { left, right, top: y, bottom: y, changed: count, parent: null, closed: false };
        } else {
          group.left = Math.min(group.left, left);
          group.right = Math.max(group.right, right);
          group.bottom = y;
          group.changed += count;
        }
        runs.push({ left, right, group });
      }
      frontier.push({ y, runs, cursor: 0 });
      if (frontier.length > RADIUS) retire(frontier.shift());
    }
    for (const row of frontier) retire(row);
    const regions = heap.sort(order).map(({ left, right, top, bottom, changed }) => ({
      x: left, y: top, width: right - left + 1, height: bottom - top + 1, changed
    }));
    return { regions, truncated: total > limit };
  }

  function compare(before, after, options = {}) {
    validateImage(before, "before");
    validateImage(after, "after");
    const { width, height, data: a } = before;
    if (width !== after.width || height !== after.height) {
      throw new RangeError("Image dimensions must match. Both images need the same width and height.");
    }
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("options must be an object.");
    }
    const { threshold = 0, ignore = [], maxRegions = 12 } = options;
    if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
      throw new RangeError("threshold must be an integer from 0 to 255.");
    }
    if (!Number.isSafeInteger(maxRegions) || maxRegions <= 0) {
      throw new RangeError("maxRegions must be a positive integer.");
    }
    const edges = edgeList(ignore, width, height);
    const spans = edges.length ? new Int32Array(width + 1) : null;
    const mask = new Uint8Array(width * height);
    const b = after.data;
    let edge = 0, ignored = 0, changed = 0;
    for (let y = 0, pixel = 0; y < height; y++) {
      while (edge < edges.length && edges[edge].row === y) {
        const { left, right, delta } = edges[edge++];
        spans[left] += delta;
        spans[right] -= delta;
      }
      let depth = 0;
      for (let x = 0; x < width; x++, pixel++) {
        if (spans) depth += spans[x];
        if (depth > 0) {
          mask[pixel] = 2;
          ignored++;
        } else if (differs(a, b, pixel * 4, threshold)) {
          mask[pixel] = 1;
          changed++;
        }
      }
    }
    const compared = mask.length - ignored;
    const ratio = compared ? changed / compared : 0;
    let result;
    if (!changed) result = { regions: [], truncated: false };
    else if (changed === mask.length) {
      result = { regions: [{ x: 0, y: 0, width, height, changed }], truncated: false };
    } else result = cluster(mask, width, height, maxRegions);
    return { width, height, compared, ignored, changed, ratio, mask, ...result };
  }

  const api = { compare };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FrameDelta = api;
})(globalThis);
