'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { compare } = require('../delta.js')
const { prepare, render, encode } = require('../flip.js')
const plain=(width,height)=>({width,height,data:Buffer.alloc(width*height*4,255)})
const read=(buf,i)=>[...buf.subarray(i*4,i*4+4)]

test('both frames composite alpha on white, retain sub-threshold content and leave the inputs intact',()=>{
  const a=plain(3,1),b=plain(3,1)
  a.data.set([5,22,101,0,0,0,0,128,17,219,101,255])
  b.data.set([78,126,3,0,0,0,0,128,17,218,101,255])
  const result=compare(a,b,{threshold:1})
  assert.equal(result.changed,0)
  const before=Buffer.from(a.data),after=Buffer.from(b.data)
  const {frames}=prepare(a,b,result)
  assert.deepEqual(read(frames[0],0),[255,255,255,255])
  assert.deepEqual(read(frames[0],1),[127,127,127,255])
  assert.deepEqual(read(frames[1],2),[17,218,101,255])
  assert.equal(frames[0][9],219)
  frames[0].fill(1)
  frames[1].fill(1)
  assert.deepEqual(a.data,before)
  assert.deepEqual(b.data,after)
})

test('numbered crops include context but exclude distant pixels and clip at each image edge',()=>{
  const a=plain(600,400),b=plain(600,400)
  for(const p of [0,599,600*399,600*400-1]) b.data[4*p]=0
  const result=compare(a,b)
  assert.equal(result.regions.length,4)
  for(const [i,r] of result.regions.entries()){
    const {box,frames}=prepare(a,b,result,{region:i+1})
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=600 && box.y+box.height<=400)
    const n=(r.y-box.y)*box.width+r.x-box.x
    assert.deepEqual(read(frames[1],n),[0,255,255,255])
    assert.equal(frames[1].filter(x=>!x).length,1)
    assert(box.width>20 && box.height>20)
  }
})

test('a one-pixel mask covers the output block on each axis, including the last pixel',()=>{
  for(const [w,h] of [[3201,1],[1,3201],[32768,1],[1,32768]]){
    const a=plain(w,h),b=plain(w,h)
    const ignore=[{x:w-1,y:h-1,width:1,height:1}]
    const result=compare(a,b,{ignore})
    const {width,height,frames,covered}=prepare(a,b,result)
    assert.equal(covered,1)
    assert.equal(Math.max(width,height),1600)
    assert.equal(Math.min(width,height),1)
    for(const rgba of frames){
      assert.deepEqual(read(rgba,1598),[255,255,255,255])
      assert.deepEqual(read(rgba,1599),[0,0,0,255])
    }
    const first=render(a,b,result,{ignore})
    b.data.fill(69,b.data.length-4)
    a.data.fill(11,a.data.length-4)
    assert.deepEqual(render(a,b,compare(a,b,{ignore}),{ignore}),first)
  }
})

test('changing private pixels in overlapping boxes cannot change a full or cropped GIF',()=>{
  const a=plain(450,90),b=plain(450,90)
  b.data[4*221]=22
  const ignore=[{x:120,y:0,width:100,height:67},{x:190,y:5,width:47,height:22}]
  const result=compare(a,b,{ignore})
  const original=Uint8Array.from(result.mask)
  const both=()=>[0,1].map(region=>render(a,b,compare(a,b,{ignore}),{ignore,region}))
  const baseline=both()
  for(let i=0; i<original.length; i++)if(original[i]===2){
    a.data.writeUInt32LE(i*601,4*i)
    b.data.writeUInt32LE(i*991,4*i)
  }
  assert.deepEqual(both(),baseline)
  assert.deepEqual(result.mask,original)
  assert.deepEqual(render(a,b,result),baseline[0])
})

test('a stale mask, mismatched image, unknown crop or invalid delay cannot silently export the full image',()=>{
  const a=plain(4,4),b=plain(4,4),r=compare(a,b)
  const ignore=[{x:1,y:1,width:2,height:1}]
  assert.throws(()=>render(a,b,r,{ignore}),/Compare again/)
  assert.throws(()=>render(a,b,{...r,mask:null}),/matching/)
  assert.throws(()=>render(a,plain(2,8),r),/matching/)
  for(const region of [1,-1,0.5,Infinity,'1'])assert.throws(()=>render(a,b,r,{region}),/region/)
  for(const x of [4,-1,1.5])assert.throws(()=>render(a,b,{...r,regions:[{x,y:0,width:1,height:1}]},{region:1}),/rectangle/)
  for(const delay of [490,505,5001,NaN,'800'])assert.throws(()=>encode(prepare(a,b,r),delay),/delay/)
})
