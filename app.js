(function () {
  'use strict'
  const $ = id => document.getElementById(id)
  const all = sel => Array.from(document.querySelectorAll(sel))
  const viewer = new DeltaViewer(addBox)
  const modes = all('[data-mode]')
  // Only use the two known fragments at startup. Changing a fragment later
  // must not replace an active comparison or its GIF preview.
  const entry = location.hash
  let zh = entry==='#zh' || entry==='#ferry-zh' ||
    (entry!=='#en' && entry!=='#ferry' && navigator.language.startsWith('zh'))
  let images=[], names=[], demo='pass', ignored=[], result=null
  let ticket=0, nextSlot=0, pending=false, errorKey='', coordKey='', timer
  const t = word => DeltaWords[word][zh?1:0]
  const fmt = n => n.toLocaleString('en-US')
  const dims = frame => frame.width+' × '+frame.height
  const threshold = () => Number($('threshold').value)
  const button = (label,click) => {
    const b=document.createElement('button')
    b.textContent=label
    b.onclick=click
    return b
  }
  function error(key=''){
    errorKey=key
    $('error').hidden=!key
    $('error').textContent=key?t(key):''
  }
  function coordError(key=''){
    coordKey=key
    $('coordError').textContent=key?t(key):''
    if(key && !$('manual').open)$('manual').open=true
  }
  function guide(){
    const key=viewer.drawing?'drag':viewer.mode==='split'?'splitHelp':viewer.mode==='overlay'?'start':viewer.mode==='outline'?'outlineHelp':'raw'
    $('hint').textContent=result?t(key):''
  }
  function switchMode(mode){
    viewer.setMode(mode)
    for(const b of modes)b.setAttribute('aria-pressed',String(b.dataset.mode===mode))
    guide()
  }
  function localize(){
    document.documentElement.lang=zh?'zh-CN':'en'
    document.title=zh?'Frame Delta · 离线截图对比':'Frame Delta · Compare screenshots offline'
    document.querySelector('.work').setAttribute('aria-label',zh?'图片对比':'Image comparison')
    $('lang').textContent=zh?'English':'中文'
    for(const node of all('[data-t]'))node.textContent=t(node.dataset.t)
    for(const node of all('[data-label]')){
      node.title=t(node.dataset.label)
      node.setAttribute('aria-label',node.title)
    }
    error(errorKey)
    coordError(coordKey)
    populate()
  }
  function boxes(){
    const list=$('masks')
    list.replaceChildren()
    ignored.forEach((box,i)=>{
      const label=[box.x,box.y,box.width,box.height].join(', ')
      const b=button(label+' ×',()=>{
        ignored.splice(i,1)
        compare()
      })
      b.setAttribute('aria-label',t('remove')+' '+label)
      list.append(b)
    })
    if(ignored.length>1)list.append(button(t('clear'),()=>{ignored=[];compare()}))
  }
  function populate(){
    const showPier=demo==='ferry'&&!threshold()&&!ignored.length
    $('helper').textContent=t(pending?'pending':showPier?'ferryHelp':'helper')
    $('helper').title=t('limits')
    for(const [i,field] of ['nameA','nameB'].entries()){
      const f=$(field)
      f.textContent=demo==='pass'&&images[i]?t(images[i]===DeltaSample.images[0]?'exampleA':'exampleB'):names[i]||t('pick')
      f.title=images[i]?f.textContent+' · '+dims(images[i]):''
    }
    const missing=!images[0]||!images[1]
    $('swap').disabled=missing||pending
    $('reason').textContent=missing?t('choose'):t('mismatch')+' '+images.map(dims).join(' / ')
    const disabled=!result||pending
    for(const item of [...modes,...['threshold','add','draw','fit','png','md','json','exportGif'].map($)])item.disabled=disabled
    if(!result)$('minus').disabled=$('plusZoom').disabled=true
    $('manual').hidden=disabled
    $('thresholdValue').textContent=threshold()
    $('dimensions').textContent=result?dims(result):''
    $('masks').hidden=disabled
    const list=$('regions')
    list.replaceChildren()
    $('regionCount').textContent=result?result.regions.length+(result.truncated?'+':''):'—'
    $('more').hidden=!result?.truncated
    const small=result && result.ratio>0 && result.ratio<.0001
    const nearAll=result && result.ratio<1 && result.ratio>.9999
    $('ratio').textContent=result?(small?'<0.01':nearAll?'>99.99':(result.ratio*100).toFixed(2))+'%':'—'
    $('ratio').classList.toggle('wide',small || nearAll || result?.ratio===1)
    $('numerator').textContent=result?fmt(result.changed)+' / '+fmt(result.compared)+' '+t('pixels'):'—'
    $('excluded').textContent=result?fmt(result.ignored)+' '+t('pixels')+' · '+t('ignored'):'—'
    $('meter').firstElementChild.style.width=(result?100*result.ratio:0)+'%'
    boxes()
    guide()
    if(!result)return
    if(!result.regions.length){
      const p=document.createElement('p')
      p.textContent=t('none')
      list.append(p)
    }
    result.regions.forEach((box,i)=>{
      const row=button('',()=>{
        if(pending)return
        if(viewer.mode!=='overlay')switchMode('overlay')
        viewer.select(i)
        for(const [index,item] of [...list.children].entries())item.setAttribute('aria-pressed',String(viewer.selected===index))
        if(innerWidth<931)viewer.port.scrollIntoView({block:'center'})
      })
      row.className='region'
      row.disabled=pending
      row.setAttribute('aria-pressed',String(viewer.selected===i))
      const n=document.createElement('b'),detail=document.createElement('span'),pos=document.createElement('small'),size=document.createElement('em')
      n.textContent=i+1
      detail.textContent=dims(box)
      pos.textContent='X '+box.x+'  Y '+box.y
      detail.append(pos)
      size.textContent=fmt(box.changed)+' '+t('pixels')
      row.append(n,detail,size)
      list.append(row)
    })
  }
  function compare(reset=false,computed=null){
    clearTimeout(timer)
    timer=undefined
    coordError()
    const [a,b]=images
    result=a&&b&&a.width===b.width&&a.height===b.height ?
      computed||FrameDelta.compare(a,b,{threshold:threshold(),ignore:ignored}) : null
    viewer.set(result,images,ignored,reset)
    if(reset)switchMode('overlay')
    else viewer.setDrawing(false)
    populate()
  }
  function addBox(rect){
    if(pending||!result)return
    const {x,y,width,height}=rect
    if(![x,y,width,height].every(Number.isInteger)||x<0||y<0||width<1||height<1||
       x+width>result.width||y+height>result.height)return coordError('outside')
    if(ignored.length>=128)return coordError('maximum')
    const next=[...ignored,rect]
    const test=FrameDelta.compare(...images,{threshold:threshold(),ignore:next})
    if(!test.compared)return coordError('full')
    if(test.ignored===result.ignored)return coordError('repeat')
    ignored=next
    compare(false,test)
    switchMode('overlay')
  }
  function sample(){
    ++ticket
    pending=false
    demo='pass'
    names=[]
    images=DeltaSample.images.slice()
    ignored=[]
    $('threshold').value=0
    error()
    compare(true)
  }
  async function readImage(file){
    if(file.size>32*1024*1024)throw new Error('limits')
    const head=new Uint8Array(await file.slice(0,24).arrayBuffer())
    const png=head[0]===137 && head[1]===80 && head[2]===78 && head[3]===71
    const jpg=head[0]===255 && head[1]===216 && head[2]===255
    const webp=String.fromCharCode(...head.slice(0,4))==='RIFF' && String.fromCharCode(...head.slice(8,12))==='WEBP'
    if(!png&&!jpg&&!webp)throw new Error('bad')
    function check(w,h){
      if(w>12000||h>12000||w*h>12000000)throw new Error('limits')
    }
    if(png && head.length===24){
      const d=new DataView(head.buffer)
      check(d.getUint32(16),d.getUint32(20))
    }
    const bitmap=await createImageBitmap(file)
    const canvas=document.createElement('canvas')
    try{
      const {width,height}=bitmap
      check(width,height)
      canvas.width=width
      canvas.height=height
      const g=canvas.getContext('2d')
      g.drawImage(bitmap,0,0)
      return g.getImageData(0,0,width,height)
    }finally{
      bitmap.close()
      canvas.width=0
    }
  }
  async function open(files,slot=0,example=null){
    if(!files.length)return
    if(files.length>2)return error('few')
    const serial=++ticket
    pending=true
    viewer.setDrawing(false)
    error()
    populate()
    try{
      const data=await Promise.all(files.map(readImage))
      if(ticket!==serial)return
      if(demo||files.length===2){images=[null,null];names=['','']}
      demo=example
      for(const [i,frame] of data.entries()){
        const pos=data.length===1?slot:i
        images[pos]=frame
        names[pos]=files[i].name
      }
      ignored=[]
      $('threshold').value=0
      pending=false
      compare(true)
    }catch(e){
      if(ticket!==serial)return
      pending=false
      error(e.message==='limits'?'limits':'bad')
      populate()
    }
  }
  function pick(slot){
    nextSlot=slot
    $('picker').value=''
    $('picker').click()
  }
  $('picker').onchange=()=>open([...$('picker').files],nextSlot)
  $('openPair').onclick=()=>pick(images[0]?1:0)
  for(const node of all('[data-input]'))node.onclick=()=>pick(Number(node.dataset.input))
  function dropTarget(e){
    return e.target.closest?.('[data-input]')||$('viewport')
  }
  const clearDrop=()=>all('.over').forEach(el=>el.classList.remove('over'))
  window.addEventListener('dragover',e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault()
    if(dialog.open)return
    clearDrop()
    dropTarget(e).classList.add('over')
  })
  window.addEventListener('dragleave',e=>{if(!e.relatedTarget)clearDrop()})
  window.addEventListener('drop',e=>{
    e.preventDefault()
    clearDrop()
    if(dialog.open)return
    const slot=dropTarget(e).dataset.input
    open([...e.dataTransfer.files],slot===undefined?(!demo&&images[0]?1:0):Number(slot))
  })
  $('lang').onclick=()=>{zh=!zh;localize()}
  $('swap').onclick=()=>{
    images.reverse()
    names.reverse()
    compare()
  }
  $('sample').onclick=sample
  modes.forEach(b=>{b.onclick=()=>switchMode(b.dataset.mode)})
  $('draw').onclick=()=>{
    const start=!viewer.drawing
    if(start && viewer.mode!=='overlay')switchMode('overlay')
    viewer.setDrawing(start)
    guide()
  }
  window.addEventListener('keydown',e=>{
    if(!dialog.open&&e.key==='Escape'){viewer.setDrawing(false);guide()}
  })
  $('add').onclick=()=>addBox({x:$('x').valueAsNumber,y:$('y').valueAsNumber,
    width:$('w').valueAsNumber,height:$('h').valueAsNumber})
  $('threshold').oninput=()=>{
    $('thresholdValue').textContent=threshold()
    clearTimeout(timer)
    timer=setTimeout(()=>compare(),75)
  }
  $('threshold').onchange=()=>compare()
  function save(file,blob){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download='frame-delta.'+file
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  const dialog=$('gifDialog'), motion=$('gifMotion')
  let draft=null, gifBlob=null, motionURL=''
  function stopMotion(){
    motion.hidden=true
    motion.removeAttribute('src')
    if(motionURL)URL.revokeObjectURL(motionURL)
    motionURL=''
    $('gifStills').hidden=false
    $('gifPlay').textContent=t('play')
    $('gifPlay').setAttribute('aria-pressed','false')
  }
  function releaseFrames(){
    stopMotion()
    draft=gifBlob=null
    for(const canvas of [$('gifBefore'),$('gifAfter')])canvas.width=canvas.height=0
    $('gifSummary').textContent=''
    $('gifError').hidden=true
  }
  function showGifError(){
    releaseFrames()
    $('gifError').hidden=false
    $('gifError').textContent=t('writeError')
    $('gifPlay').disabled=$('gifDownload').disabled=true
  }
  function reviewFrames(){
    releaseFrames()
    try{
      draft=FrameFlip.prepare(...images,result,{ignore:ignored,region:Number($('gifRegion').value)})
      const {width,height,frames,covered,box}=draft
      for(const [i,canvas] of [$('gifBefore'),$('gifAfter')].entries()){
        canvas.width=width
        canvas.height=height
        canvas.getContext('2d').putImageData(new ImageData(frames[i],width,height),0,0)
      }
      $('gifSummary').textContent='X '+box.x+'  Y '+box.y+'  ·  '+dims(box)+
        (width===box.width&&height===box.height?'':' → '+dims(draft))+'  ·  '+fmt(covered)+' '+t('covered')
      $('gifPlay').disabled=$('gifDownload').disabled=false
    }catch{showGifError()}
  }
  function gif(){
    if(!gifBlob)gifBlob=new Blob([FrameFlip.encode(draft,Number($('gifDelay').value))],{type:'image/gif'})
    return gifBlob
  }
  $('exportGif').onclick=()=>{
    if(!result||pending||dialog.open)return
    if(timer!==undefined)compare()
    const index=viewer.selected
    viewer.setDrawing(false)
    guide()
    const select=$('gifRegion')
    select.replaceChildren(new Option(t('whole')+' · '+dims(result),'0'))
    result.regions.forEach((box,i)=>select.add(new Option(t('area')+' '+(i+1)+' · '+dims(box),String(i+1))))
    select.value=String(index>=0&&index<result.regions.length?index+1:0)
    reviewFrames()
    dialog.showModal()
    dialog.scrollTop=0
  }
  $('gifClose').onclick=()=>dialog.close()
  dialog.onclose=()=>{if(!dialog.open)releaseFrames()}
  $('gifRegion').onchange=reviewFrames
  $('gifDelay').onchange=()=>{stopMotion();gifBlob=null}
  $('gifPlay').onclick=()=>{
    if(motionURL)return stopMotion()
    if(!draft)return
    try{
      motionURL=URL.createObjectURL(gif())
      motion.src=motionURL
      $('gifStills').hidden=true
      motion.hidden=false
      $('gifPlay').textContent=t('stop')
      $('gifPlay').setAttribute('aria-pressed','true')
    }catch{showGifError()}
  }
  motion.onerror=()=>{if(motionURL)showGifError()}
  $('gifDownload').onclick=()=>{
    if(!draft)return
    try{save('gif',gif())}catch{showGifError()}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&motionURL)stopMotion()})
  function snapshot(){
    const {width,height,changed,compared,ratio,regions,truncated}=result
    const ignore=ignored.map(({x,y,width,height})=>({x,y,width,height}))
    return {width,height,threshold:threshold(),changed,compared,ignored:result.ignored,ignore,ratio,regions,truncated}
  }
  function markdown(){
    const s=snapshot()
    const body=['## Frame Delta','','| '+t('sizes')+' |','| --- | ---: | ---: | ---: | ---: | ---: |',
      '| '+[dims(s),s.changed,s.compared,s.ignored,(s.ratio*100).toFixed(4)+'%',s.threshold].join(' | ')+' |']
    const args=['--threshold '+s.threshold,...s.ignore.map(r=>'--ignore '+[r.x,r.y,r.width,r.height].join(','))]
    body.push('',t('replay')+' `'+args.join(' ')+'`')
    if(s.regions.length){
      body.push('','| '+t('cols')+' |','| ---: | ---: | ---: | ---: | ---: | ---: |')
      s.regions.forEach((r,i)=>body.push('| '+[i+1,r.x,r.y,r.width,r.height,r.changed].join(' | ')+' |'))
    }
    if(s.truncated)body.push('',t('extra'))
    return body.join('\n')+'\n'
  }
  for(const kind of ['json','md','png']){
    $(kind).onclick=async()=>{
      if(!result || pending)return
      compare()
      const current=result
      try{
        const blob=kind==='png'?await viewer.png():kind==='md'?
          new Blob([markdown()],{type:'text/markdown;charset=utf-8'}):
          new Blob([JSON.stringify(snapshot(),null,2)+'\n'],{type:'application/json'})
        if(current===result&&!pending)save(kind,blob)
      }catch{error('writeError')}
    }
  }
  if(entry==='#ferry'||entry==='#ferry-zh'){
    // Read the original embedded PNGs through the same loader and cancellation
    // ticket as local files. The first user image replaces the entire demo.
    const files=Array.from($('ferryImages').content.children,node=>{
      const bytes=Uint8Array.from(atob(node.textContent),c=>c.charCodeAt(0))
      return new File([bytes],node.dataset.name,{type:'image/png'})
    })
    open(files,0,'ferry')
  }else sample()
  localize()
})()
