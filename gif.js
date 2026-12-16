/* Frame Delta · two opaque, full-size GIF89a frames, shared by browser and Node. */
(function (root) {
  "use strict";

  function checkFrame(frame, size) {
    const type = Object.prototype.toString.call(frame);
    if (!ArrayBuffer.isView(frame) || (type !== "[object Uint8Array]" && type !== "[object Uint8ClampedArray]")) {
      throw new TypeError("Each frame must be a Uint8Array or Uint8ClampedArray.");
    }
    if (frame.length !== size * 4) throw new RangeError("Each frame needs four RGBA bytes per pixel.");
    for (let i = 3; i < frame.length; i += 4) {
      if (frame[i] !== 255) throw new RangeError("GIF comparison frames must be opaque.");
    }
  }

  function color(data, i) {
    return (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  }

  function palette(count) {
    const bits = Math.max(1, Math.ceil(Math.log2(count)));
    return { bits, rgb: new Uint8Array(3 * (1 << bits)) };
  }

  function exact(frame) {
    const index = new Map();
    for (let i = 0; i < frame.length; i += 4) {
      const key = color(frame, i);
      if (!index.has(key)) {
        if (index.size === 256) return null;
        index.set(key, index.size);
      }
    }
    const result = palette(index.size);
    for (const [key, n] of index) {
      result.rgb[3 * n] = key >> 16;
      result.rgb[3 * n + 1] = key >> 8;
      result.rgb[3 * n + 2] = key;
    }
    result.index = index;
    return result;
  }

  // Limit histogram storage to 65,536 RGB565 cells, even for two photographs.
  // Use the actual mean RGB of each occupied cell, including near black/white.
  function cell(data, i) {
    return ((data[i] & 248) << 8) | ((data[i + 1] & 252) << 3) | (data[i + 2] >> 3);
  }

  function quantize(frames) {
    const counts = new Uint32Array(65536);
    const channels = [new Uint32Array(65536), new Uint32Array(65536), new Uint32Array(65536)];
    const occupied = new Uint16Array(65536);
    let length = 0;
    let hasBlack = false;
    for (const frame of frames) {
      for (let i = 0; i < frame.length; i += 4) {
        // Keep black covers separate from the near-black shades in cell 0.
        if (color(frame, i) === 0) {
          hasBlack = true;
          continue;
        }
        const k = cell(frame, i);
        if (!counts[k]++) occupied[length++] = k;
        channels[0][k] += frame[i];
        channels[1][k] += frame[i + 1];
        channels[2][k] += frame[i + 2];
      }
    }
    for (let i = 0; i < length; i++) {
      const k = occupied[i];
      for (const values of channels) values[k] = Math.round(values[k] / counts[k]);
    }

    // Split the group with the largest weighted squared error at the mean
    // of its most variable channel. The groups share one array of cell IDs.
    function group(start, end) {
      let weight = 0;
      const mean = [0, 0, 0], error = [0, 0, 0];
      for (let i = start; i < end; i++) {
        const k = occupied[i], count = counts[k];
        weight += count;
        for (let c = 0; c < 3; c++) {
          const v = channels[c][k];
          mean[c] += count * v;
          error[c] += count * v * v;
        }
      }
      for (let c = 0; c < 3; c++) {
        mean[c] /= weight;
        error[c] -= weight * mean[c] ** 2;
      }
      const axis = error.indexOf(Math.max(...error));
      return { start, end, mean, axis, score: error[0] + error[1] + error[2] };
    }

    const groups = [group(0, length)];
    const limit = hasBlack ? 255 : 256;
    while (groups.length < Math.min(limit, length)) {
      let best = 0;
      for (let i = 1; i < groups.length; i++) {
        if (groups[i].score > groups[best].score) best = i;
      }
      const { start, end, mean, axis } = groups[best];
      let cut = start;
      for (let i = start; i < end; i++) {
        const k = occupied[i];
        if (channels[axis][k] < mean[axis]) {
          occupied[i] = occupied[cut];
          occupied[cut++] = k;
        }
      }
      groups[best] = group(start, cut);
      groups.push(group(cut, end));
    }
    const result = palette(groups.length + Number(hasBlack));
    // The extra entry is already zero-filled. Only exact black can select it.
    if (hasBlack) result.black = groups.length;
    const { rgb } = result;
    groups.forEach(({ mean }, i) => {
      const shade = mean.map(Math.round);
      // Three faint primaries can each round down to zero in the same cell.
      if (!shade.some(Boolean)) shade[1] = 1;
      rgb.set(shade, i * 3);
    });

    // Find nearest colors once per occupied cell. A position-independent
    // lookup avoids introducing moving dither patterns around small edits.
    const lookup = new Uint8Array(65536);
    for (let i = 0; i < length; i++) {
      const k = occupied[i], r = channels[0][k], g = channels[1][k], b = channels[2][k];
      let min = Infinity;
      for (let j = 0; j < groups.length; j++) {
        const dr = r - rgb[j * 3], dg = g - rgb[j * 3 + 1], db = b - rgb[j * 3 + 2];
        const distance = dr * dr + dg * dg + db * db;
        if (distance < min) {
          min = distance;
          lookup[k] = j;
          if (!distance) break;
        }
      }
    }
    result.lookup = lookup;
    return result;
  }

  function writer() {
    let data = new Uint8Array(4096);
    let size = 0;
    function byte(value) {
      if (size === data.length) {
        const next = new Uint8Array(size * 2);
        next.set(data);
        data = next;
      }
      data[size++] = value;
    }
    return {
      byte,
      bytes(values) { for (const n of values) byte(n); },
      word(value) { byte(value); byte(value >> 8); },
      ascii(text) { for (let i = 0; i < text.length; i++) byte(text.charCodeAt(i)); },
      beginBlock() { byte(0); return size - 1; },
      endBlock(offset) { data[offset] = size - offset - 1; },
      finish() { return data.slice(0, size); }
    };
  }

  function lzw(out, pixels, minimum) {
    out.byte(minimum);
    const clear = 1 << minimum, end = clear + 1;
    let width = minimum + 1, next = end + 1;
    let block = out.beginBlock(), used = 0, bits = 0, pending = 0;
    function push(value) {
      if (used === 255) {
        out.endBlock(block);
        block = out.beginBlock();
        used = 0;
      }
      out.byte(value);
      used++;
    }
    function emit(code) {
      pending |= code << bits;
      bits += width;
      while (bits >= 8) {
        push(pending & 255);
        pending >>>= 8;
        bits -= 8;
      }
      // The decoder adds a dictionary entry one code later. Advance after
      // writing this code, even when the next code is the end marker.
      if (width < 12 && next === 1 << width) width++;
    }

    // Open addressing at under 50% load. Store prefix/suffix keys plus one
    // so an all-zero table is empty, including for runs of palette index 0.
    const keys = new Uint32Array(8192), codes = new Uint16Array(8192);
    emit(clear);
    let prefix = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const suffix = pixels[i], key = (prefix << 8) + suffix + 1;
      let slot = Math.imul(key, 0x9e3779b1) >>> 19;
      while (keys[slot] && keys[slot] !== key) slot = (slot + 1) & 8191;
      if (keys[slot]) {
        prefix = codes[slot];
        continue;
      }
      emit(prefix);
      if (next < 4096) {
        keys[slot] = key;
        codes[slot] = next++;
      } else {
        emit(clear);
        keys.fill(0);
        width = minimum + 1;
        next = end + 1;
      }
      prefix = suffix;
    }
    emit(prefix);
    emit(end);
    if (bits) push(pending);
    out.endBlock(block);
    out.byte(0);
  }

  function encode(width, height, frames, options = {}) {
    if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 1600)) {
      throw new RangeError("GIF dimensions must be integers from 1 to 1600.");
    }
    if (!Array.isArray(frames) || frames.length !== 2) throw new TypeError("Expected two GIF frames.");
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("GIF options must be an object.");
    }
    const { delay = 120, loop = 0 } = options;
    if (!Number.isInteger(delay) || delay < 1 || delay > 65535) {
      throw new RangeError("GIF delay must be 1 to 65535 hundredths of a second.");
    }
    if (!Number.isInteger(loop) || loop < 0 || loop > 65535) {
      throw new RangeError("GIF loop must be 0 to 65535.");
    }
    const size = width * height;
    checkFrame(frames[0], size);
    checkFrame(frames[1], size);

    // Keep each low-color frame exact, even if their union exceeds 256 colors.
    // Two complex frames share one palette so unchanged pixels stay identical.
    const tables = frames.map(exact);
    if (!tables[0] && !tables[1]) tables.fill(quantize(frames));
    else for (let i = 0; i < 2; i++) tables[i] ||= quantize([frames[i]]);

    const out = writer();
    out.ascii("GIF89a");
    out.word(width);
    out.word(height);
    out.bytes([0xf0 | (tables[0].bits - 1), 0, 0]);
    out.bytes(tables[0].rgb);
    out.bytes([0x21, 0xff, 11]);
    out.ascii("NETSCAPE2.0");
    out.bytes([3, 1]);
    out.word(loop);
    out.byte(0);
    const pixels = new Uint8Array(size);
    for (let i = 0; i < 2; i++) {
      const frame = frames[i], table = tables[i];
      if (table.index) {
        for (let j = 0; j < size; j++) pixels[j] = table.index.get(color(frame, j * 4));
      } else {
        for (let j = 0; j < size; j++) {
          pixels[j] = color(frame, j * 4) === 0 ? table.black : table.lookup[cell(frame, j * 4)];
        }
      }
      out.bytes([0x21, 0xf9, 4, 4]);
      out.word(delay);
      out.bytes([0, 0, 0x2c, 0, 0, 0, 0]);
      out.word(width);
      out.word(height);
      const local = table !== tables[0];
      out.byte(local ? 0x80 | (table.bits - 1) : 0);
      if (local) out.bytes(table.rgb);
      lzw(out, pixels, Math.max(2, table.bits));
    }
    out.byte(0x3b);
    return out.finish();
  }

  const api = { encode };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FrameGif = api;
})(globalThis);
