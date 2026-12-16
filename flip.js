/* Prepare static A/B frames and the exact same crop for GIF export. */
(function (root) {
  'use strict'
  const Gif = typeof module === 'object' && module.exports ? require('./gif.js') : root.FrameGif
  const MAX = 1600
  const integer = Number.isSafeInteger
  function pixels(data, size) {
    return ArrayBuffer.isView(data) && data.length === size &&
      ['[object Uint8Array]', '[object Uint8ClampedArray]'].includes(Object.prototype.toString.call(data))
  }

  function bounds(box, width, height) {
    const {x, y, width:w, height:h} = box || {}
    if (![x,y,w,h].every(integer) || w <= 0 || h <= 0 || x < 0 || y < 0 ||
        x + w > width || y + h > height) throw new RangeError('Invalid GIF rectangle.')
    return {x,y,width:w,height:h}
  }

  function crop(result, region) {
    const {width, height, regions} = result
    if (!integer(region) || region < 0 || region > regions.length) {
      throw new RangeError('Choose the whole image or a region from this report.')
    }
    if (!region) return {x:0, y:0, width, height}
    const r = bounds(regions[region-1], width, height)
    // A narrow glyph still needs enough surrounding text to be recognizable.
    const padX = Math.max(24, Math.ceil((208 - r.width) / 2))
    const padY = Math.max(24, Math.ceil((104 - r.height) / 2))
    const x = Math.max(0, r.x - padX), y = Math.max(0, r.y - padY)
    return {x,y, width:Math.min(width,r.x+r.width+padX)-x, height:Math.min(height,r.y+r.height+padY)-y}
  }

  function white(value, alpha) {
    return 255 - Math.floor(((255 - value) * alpha + 127) / 255)
  }

  function prepare(a, b, result, {region = 0, ignore = []} = {}) {
    const {width:W, height:H, mask, regions} = result || {}
    if (![W,H].every(n => integer(n) && n > 0) || !Array.isArray(regions) ||
        !pixels(mask, W*H) || ![a,b].every(im => im && im.width === W && im.height === H && pixels(im.data, W*H*4))) {
      throw new TypeError('Use two matching RGBA images and their comparison mask.')
    }
    const box = crop(result, region)
    if (!Array.isArray(ignore)) throw new TypeError('Expected ignore rectangles.')
    // Refuse a stale comparison if any requested box is missing from its mask.
    for (const rect of ignore) {
      const {x,y,width,height} = bounds(rect, W, H)
      for (let row=y; row<y+height; row++) {
        const start = row*W+x
        for (let i=start; i<start+width; i++) {
          if (mask[i] !== 2) throw new Error('Compare again with these ignore boxes before exporting.')
        }
      }
    }
    const scale = Math.min(1, MAX/Math.max(box.width, box.height))
    const width = Math.max(1, Math.round(box.width*scale))
    const height = Math.max(1, Math.round(box.height*scale))
    const before = new Uint8ClampedArray(width*height*4)
    const after = new Uint8ClampedArray(before.length)
    const srcA=a.data, srcB=b.data
    let covered = 0
    // Disjoint blocks include every source pixel. If a block touches an
    // ignored pixel both output pixels are solid black, before quantization.
    for (let y=0, dst=0; y<height; y++) {
      const y0=box.y+Math.floor(y*box.height/height)
      const y1=box.y+Math.floor((y+1)*box.height/height)
      for (let x=0; x<width; x++,dst+=4) {
        const x0=box.x+Math.floor(x*box.width/width)
        const x1=box.x+Math.floor((x+1)*box.width/width)
        let ar=0,ag=0,ab=0,br=0,bg=0,bb=0, black=false
        source: for (let py=y0; py<y1; py++) {
          for (let p=py*W+x0; p<py*W+x1; p++) {
            if (mask[p] === 2) { black=true; break source }
            const i=p*4, aa=srcA[i+3], ba=srcB[i+3]
            ar+=white(srcA[i],aa); ag+=white(srcA[i+1],aa); ab+=white(srcA[i+2],aa)
            br+=white(srcB[i],ba); bg+=white(srcB[i+1],ba); bb+=white(srcB[i+2],ba)
          }
        }
        before[dst+3]=after[dst+3]=255
        if (black) { covered++; continue }
        const size=(x1-x0)*(y1-y0)
        before[dst]=ar/size; before[dst+1]=ag/size; before[dst+2]=ab/size
        after[dst]=br/size; after[dst+1]=bg/size; after[dst+2]=bb/size
      }
    }
    return {width,height,box,covered,frames:[before,after]}
  }

  function encode({width, height, frames}, delay = 1200) {
    if (!integer(delay) || delay < 500 || delay > 5000 || delay % 10) {
      throw new RangeError('GIF delay must be 500 to 5000 ms in 10 ms steps.')
    }
    return Gif.encode(width, height, frames, {delay:delay/10, loop:0})
  }

  function render(a, b, result, options = {}) {
    return encode(prepare(a, b, result, options), options.delay)
  }

  const api = {prepare, encode, render}
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.FrameFlip = api
})(globalThis)
