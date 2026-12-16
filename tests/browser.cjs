'use strict'
// Optional UI checks. Requires Playwright and Chrome or Edge, no web server.
const { chromium } = require('playwright')
const { pathToFileURL } = require('node:url')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')
const { encodePNG, decodePNG, encodeDiff } = require('../png.cjs')
const { compare } = require('../delta.js')
const root = resolve(__dirname,'..')
const target = pathToFileURL(process.argv[2] || resolve(root,'index.html')).href
const fake = (width,height) => ({width,height,data:Buffer.alloc(4*width*height,255)})
const pic = (frame,id) => ({name:'source-private-'+id+'.png',mimeType:'image/png',buffer:encodePNG(frame)})
async function load(page,files,slot='a'){
 const picker=page.waitForEvent('filechooser')
 await page.locator('#'+slot).click()
 await (await picker).setFiles(files)
}
async function take(page,id){
 const saved=page.waitForEvent('download')
 await page.locator('#'+id).click()
 const file=await saved
 assert.equal(file.suggestedFilename(),'frame-delta.'+id)
 return readFileSync(await file.path())
}
async function run(){
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'})
 const failures=[]
 try{
  const c=await browser.newContext({offline:true,locale:'en-US',viewport:{width:1440,height:960}})
  const p=await c.newPage()
  p.setDefaultTimeout(5500)
  const q=id=>p.locator('#'+id)
  const button=mode=>p.locator('[data-mode="'+mode+'"]')
  const proof=async()=>JSON.parse((await take(p,'json')).toString())
  p.on('request',r=>{if(!/^(data|file|blob):/.test(r.url()))failures.push(r.url().slice(0,120))})
  p.on('pageerror',e=>failures.push(e.message))
  p.on('console',m=>{if(m.type()==='error')failures.push(m.text().slice(0,165))})
  await p.goto(target+'#en')
  assert.equal(await q('regionCount').textContent(),'4')
  const first=await proof()
  assert.deepEqual(first.ignore,[])
  assert.deepEqual(first.regions[3],{x:856,y:135,width:21,height:21,changed:441})
  const layouts=[[320,745],[390,844],[604,790],[768,984],[931,854],[1100,740],[1440,960]]
  for(const lang of ['en','zh-CN']){
    assert.equal(await p.locator('html').getAttribute('lang'),lang)
    for(const [width,height] of layouts){
      await p.setViewportSize({width,height})
      for(const mode of ['split','overlay']){
        await button(mode).click()
        const geometry=await p.evaluate(()=>{
          const r=id=>document.getElementById(id).getBoundingClientRect()
          const seam=r('seam'),zoom=document.querySelector('.zoom').getBoundingClientRect()
          return {page:document.documentElement.scrollWidth,overlap:seam.width>0 && seam.right>zoom.left && seam.bottom>zoom.top && seam.top<zoom.bottom}
        })
        assert.deepEqual(geometry,{page:width,overlap:false},lang+' '+mode+' at '+width)
      }
    }
    await q('lang').click()
  }
  await p.locator('.region').last().click()
  assert((await q('fit').textContent()).replace('%','')>100)
  const visible=await p.evaluate(()=>{
    const v=document.querySelector('#viewport').getBoundingClientRect()
    const s=document.querySelector('#surface').getBoundingClientRect()
    return [s.x+s.width*866/1104>=v.x && s.x+s.width*866/1104<v.right,s.y+s.height*145/684>=v.y&&s.y+s.height*145/684<v.bottom]
  })
  assert.deepEqual(visible,[true,true])
  await q('fit').click()
  const fillBox=async values=>{
   if(!await q('x').isVisible())await p.locator('#manual summary').click()
   for(const [i,key] of ['x','y','w','h'].entries())await q(key).fill(String(values[i]))
   await q('add').click()
  }
  await fillBox([856,135,21,21])
  const partial=await proof()
  assert.equal(partial.changed,first.changed-441)
  assert.equal(partial.ignored,441)
  assert.deepEqual(partial.ignore,[{x:856,y:135,width:21,height:21}])
  assert.match((await take(p,'md')).toString(),/--threshold 0 --ignore 856,135,21,21/)
  assert.equal(partial.regions.length,3)
  await fillBox([856,135,21,21])
  assert.match(await q('coordError').innerText(),/already/)
  await fillBox([0,0,1104,684])
  assert.match(await q('coordError').innerText(),/one pixel/)
  await fillBox([1103,0,2,5])
  assert.match(await q('coordError').innerText(),/whole numbers/)
  await p.locator('#masks button').first().click()
  assert.deepEqual(await proof(),first)
  const masks=[]
  for(const [x,y] of [[0,0],[300,230]]){
    await fillBox([x,y,10,10])
    const snapshot=await proof()
    assert.deepEqual(snapshot.ignore,[{x,y,width:10,height:10}])
    assert((await take(p,'md')).toString().includes('--ignore '+[x,y,10,10].join(',')))
    masks.push(snapshot)
    await p.locator('#masks button').first().click()
  }
  assert.equal(masks[0].changed,masks[1].changed)
  assert.notDeepEqual(masks[0],masks[1])
  await q('draw').click()
  const r=await q('screen').boundingBox()
  await p.mouse.move(r.x+r.width*.75,r.y+r.height*.15)
  await p.mouse.down()
  await p.mouse.move(r.x+r.width*.85,r.y+r.height*.25,{steps:7})
  await p.mouse.up()
  assert.equal((await proof()).regions.length,3)
  await q('sample').click()
  await button('split').click()
  await q('divider').press('ArrowRight')
  assert.equal(await q('divider').inputValue(),'51')
  await button('outline').click()
  const output=decodePNG(await take(p,'png'))
  assert.equal(output.width,1104)
  const one=fake(480,228),two=fake(480,228)
  for(let y=45;y<101;y++)for(let x=20;x<140;x++)two.data[4*(480*y+x)]=230
  await q('sample').click()
  await q('swap').click()
  assert.match(await q('nameA').textContent(),/revised/)
  await load(p,[pic(one,'first')])
  await q('empty').waitFor({state:'visible'})
  assert(await q('png').isDisabled())
  assert.match(await q('reason').textContent(),/other image/)
  await load(p,[pic(fake(480,222),'other')],'b')
  await p.getByText(/Different dimensions/).waitFor()
  assert(await q('json').isDisabled())
  await load(p,[pic(two,'second')],'b')
  await q('empty').waitFor({state:'hidden'})
  const baseline=await proof()
  assert.equal(baseline.changed,6720)
  assert.equal(baseline.regions.length,1)
  assert.equal(baseline.ratio,6720/(480*228))
  assert.deepEqual(baseline.regions[0],{x:20,y:45,width:120,height:56,changed:6720})
  assert.doesNotMatch(JSON.stringify(baseline),/source-private|\.png|"mask"|"data"/)
  const md=(await take(p,'md')).toString('utf8')
  assert.match(md,/6720/)
  assert.doesNotMatch(md,/source-private|\.png/)
  const pixels=decodePNG(await take(p,'png')).data
  const expected=decodePNG(encodeDiff(compare(one,two))).data
  assert.equal(Buffer.compare(Buffer.from(pixels),Buffer.from(expected)),0)
  await q('threshold').fill('24')
  assert.equal((await proof()).changed,6720)
  await q('threshold').fill('25')
  assert.equal((await proof()).changed,0)
  await q('threshold').fill('0')
  await fillBox([20,45,120,56])
  assert.equal((await proof()).changed,0)
  await q('swap').click()
  assert.equal((await proof()).ignored,6720)
  await load(p,[{name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not a PNG')}])
  await q('error').waitFor({state:'visible'})
  assert.equal((await proof()).ignored,6720)
  await load(p,[pic(one,'A'),pic(two,'B')])
  await q('error').waitFor({state:'hidden'})
  await p.waitForFunction(()=>document.getElementById('excluded').textContent.startsWith('0 px'))
  assert.deepEqual(await proof(),baseline)
  await q('sample').click()
  assert.deepEqual(await proof(),first)
  assert.deepEqual(failures,[])
  console.log('PASS 28 bilingual layouts, zoom, split, pointer and coordinate boxes, recovery after unreadable and mismatched files, verified PNG/MD/JSON exports and no network access.')
 }finally{
   if(failures.length)console.log(failures)
   await browser.close()
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
