"use strict";
const { compare } = require("../delta.js");

// White pixels, black marks. Coordinates start at zero.
function row(marks) {
  const data = new Uint8Array(5 * 4).fill(255);
  for (const x of marks) data.fill(0, x * 4, x * 4 + 3);
  return { width: 5, height: 1, data };
}

const before = row([]);
const ignore = [{ x: 1, y: 0, width: 2, height: 1 }];
for (const x of [3, 4]) {
  const after = row([0, 1, 2, x]);
  const { compared, ignored, changed, regions } = compare(before, after, { threshold: 0, ignore });
  console.log(JSON.stringify({ x, compared, ignored, changed, regions }));
}
