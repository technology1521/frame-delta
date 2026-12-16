/* The screenshot canvas, visual annotations and export canvas are separate.
   An outline is recreated from the difference mask alone. */
(function () {
  'use strict'
  const el = id => document.getElementById(id)
  const clamp = (n,min,max) => Math.max(min,Math.min(max,n))
  function outline(result) {
    const {width:w,height:h,mask}=result
    const out = new ImageData(w,h)
    for(let i=0;i<mask.length;i++){
      const edge=mask[i]===1 && (i<w || i>=mask.length-w || i%w===0 || (i+1)%w===0 ||
        mask[i-1]!==1 || mask[i+1]!==1 || mask[i-w]!==1 || mask[i+w]!==1)
      const p=i*4
      out.data[p]=edge?236:24
      out.data[p+1]=edge?105:29
      out.data[p+2]=edge?59:36
      out.data[p+3]=255
    }
    return out
  }
  function highlight(result,frame){
    const image=new ImageData(new Uint8ClampedArray(frame.data),result.width,result.height)
    const data=image.data
    for(let i=0;i<result.mask.length;i++){
      if(result.mask[i]!==1)continue
      const p=i*4
      data[p]=Math.round(data[p]*.2+204)
      data[p+1]=Math.round(data[p+1]*.2+77)
      data[p+2]=Math.round(data[p+2]*.2+37)
      data[p+3]=255
    }
    return image
  }
  function rectBetween(a,b,w,h){
    const x=clamp(Math.floor(Math.min(a.x,b.x)),0,w-1)
    const y=clamp(Math.floor(Math.min(a.y,b.y)),0,h-1)
    const right=clamp(Math.ceil(Math.max(a.x,b.x)),x+1,w)
    const bottom=clamp(Math.ceil(Math.max(a.y,b.y)),y+1,h)
    return {x,y,width:right-x,height:bottom-y}
  }
  class Viewer {
    constructor(onBox) {
      this.port=el('viewport')
      this.surface=el('surface')
      this.canvas=el('screen')
      this.ctx=this.canvas.getContext('2d')
      this.guides=el('guides')
      this.divider=el('divider')
      this.mode='overlay'
      this.fit=true
      this.scale=1
      this.selected=-1
      this.drawing=false
      this.drag=null
      this.onBox=onBox
      this.surface.addEventListener('pointerdown',e=>this.down(e))
      this.surface.addEventListener('pointermove',e=>this.move(e))
      this.surface.addEventListener('pointerup',e=>this.up(e))
      this.surface.addEventListener('pointerleave',()=>{el('cursor').textContent=''})
      this.surface.addEventListener('lostpointercapture',()=>this.cancel())
      this.surface.addEventListener('pointercancel',()=>this.cancel())
      this.divider.oninput=()=>this.paint()
      el('fit').onclick=()=>this.resetZoom()
      el('plusZoom').onclick=()=>this.zoom(1.5)
      el('minus').onclick=()=>this.zoom(1/1.5)
      new ResizeObserver(()=>this.layout()).observe(this.port)
    }
    set(result,images,ignore,reset) {
      this.result=result
      this.ignore=ignore
      this.images=images
      this.selected=-1
      this.cancel()
      this.surface.hidden=!result
      el('empty').hidden=!!result
      if(!result){
        this.canvas.width=0
        this.canvas.height=0
        this.guides.replaceChildren()
        el('fit').textContent='—'
        return
      }
      if(reset){
        this.fit=true
        this.divider.value='50'
      }
      const {width,height}=result
      if(this.canvas.width!==width)this.canvas.width=width
      if(this.canvas.height!==height)this.canvas.height=height
      this.layout()
      this.paint()
    }
    setMode(mode) {
      this.cancel()
      this.mode=mode
      this.setDrawing(false)
      this.paint()
    }
    setDrawing(on) {
      this.drawing=on
      this.cancel()
      this.surface.classList.toggle('drawing',on)
      this.surface.classList.toggle('dividing',!on && this.mode==='split')
      el('draw').setAttribute('aria-pressed',String(on))
      el('seam').hidden=on || this.mode!=='split' || !this.result
      this.annotate()
    }
    size(){
      const pad=parseFloat(getComputedStyle(this.port).paddingLeft)*2
      return [this.port.offsetWidth-pad-2,this.port.offsetHeight-pad-2]
    }
    layout(){
      if(!this.result)return
      const {width:w,height:h}=this.result
      const [availW,availH]=this.size()
      this.min=Math.min(availW/w,availH/h,32)
      this.max=Math.min(32,100000/Math.max(w,h))
      this.scale=clamp(this.fit?this.min:this.scale,this.min,this.max)
      this.surface.style.width=Math.max(1,Math.floor(w*this.scale))+'px'
      this.surface.style.height=Math.max(1,Math.floor(h*this.scale))+'px'
      this.canvas.classList.toggle('nearest',this.scale>=1.5)
      el('fit').textContent=(this.scale<.01?'<1':Math.round(this.scale*100))+'%'
      el('minus').disabled=this.scale<=this.min
      el('plusZoom').disabled=this.scale>=this.max
      this.annotate()
    }
    resetZoom(){
      this.fit=true
      this.selected=-1
      for(const item of document.querySelectorAll('.region'))item.setAttribute('aria-pressed','false')
      this.layout()
      this.port.scrollTo(0,0)
    }
    center(x,y){
      const r=this.surface.getBoundingClientRect(),v=this.port.getBoundingClientRect()
      this.port.scrollBy(r.x+x*r.width-v.x-this.port.clientWidth/2,r.y+y*r.height-v.y-this.port.clientHeight/2)
    }
    zoom(by){
      if(!this.result)return
      const r=this.surface.getBoundingClientRect(),v=this.port.getBoundingClientRect()
      const x=(v.x+this.port.clientWidth/2-r.x)/r.width,y=(v.y+this.port.clientHeight/2-r.y)/r.height
      this.fit=this.scale*by<=this.min
      this.scale*=by
      this.layout()
      this.center(x,y)
    }
    select(n){
      if(n===this.selected)return this.resetZoom()
      this.selected=n
      const box=this.result.regions[n]
      const [w,h]=this.size()
      this.fit=false
      this.scale=Math.min(w/(box.width+48),h/(box.height+48),8)
      this.layout()
      this.center((box.x+box.width/2)/this.result.width,(box.y+box.height/2)/this.result.height)
    }
    paint(){
      if(!this.result)return
      const [a,b]=this.images
      if(this.mode==='split'){
        const at=Math.round(a.width*Number(this.divider.value)/100)
        if(at)this.ctx.putImageData(a,0,0,0,0,at,a.height)
        if(at<a.width)this.ctx.putImageData(b,0,0,at,0,a.width-at,a.height)
      }else{
        const frame=this.mode==='a'?a:this.mode==='b'?b:this.mode==='overlay'?highlight(this.result,b):outline(this.result)
        this.ctx.putImageData(frame,0,0)
      }
      this.annotate()
    }
    annotate(){
      if(!this.result)return
      const svg=this.guides,w=this.surface.clientWidth,h=this.surface.clientHeight
      if(!w || !h)return
      const sx=w/this.result.width,sy=h/this.result.height
      svg.setAttribute('viewBox','0 0 '+w+' '+h)
      svg.replaceChildren()
      const shape=(tag,props,label)=>{
        const item=document.createElementNS('http://www.w3.org/2000/svg',tag)
        for(const [name,value] of Object.entries(props))item.setAttribute(name,value)
        if(label)item.textContent=label
        svg.appendChild(item)
      }
      const drawBox=(box,props,inset=0)=>shape('rect',{
        x:box.x*sx-inset,y:box.y*sy-inset,width:box.width*sx+2*inset,height:box.height*sy+2*inset, ...props
      })
      if(this.mode==='split'){
        const x=w*Number(this.divider.value)/100
        shape('rect',{x:x-1.5,y:0,width:3,height:h,fill:'#183639'})
        shape('circle',{cx:x,cy:h/2,r:15,fill:'#deed75',stroke:'#183639','stroke-width':2})
        shape('path',{d:'M'+(x-2)+' '+(h/2-4)+'l-5 4 5 4m4-8 5 4-5 4',fill:'none',stroke:'#183639','stroke-width':2})
      }
      if(this.mode==='overlay'){
        this.result.regions.forEach((box,i)=>{
          const color=i===this.selected?'#19383d':'#bb350a'
          const x=clamp(box.x*sx-4,11,Math.max(11,w-11))
          const y=clamp(box.y*sy-5,11,Math.max(11,h-11))
          drawBox(box,{rx:3,fill:'none',stroke:color,'stroke-width':2},4)
          shape('rect',{x:x-10,y:y-10,width:20,height:20,rx:5,fill:color})
          shape('text',{x,y:y+4,fill:'white','font-family':'monospace','font-size':12,'font-weight':700,'text-anchor':'middle'},String(i+1))
        })
      }
      if(this.mode==='overlay'||this.drawing){
        for(const r of this.ignore)drawBox(r,{fill:'#124f60aa',stroke:'#92f7e6','stroke-dasharray':'4 2','stroke-width':2})
      }
      if(this.drag?.box)drawBox(this.drag.box,{fill:'#163b50a6',stroke:'#e7f475','stroke-width':2})
    }
    pos(e){
      const r=this.surface.getBoundingClientRect(),{width,height}=this.result
      return {x:clamp((e.clientX-r.left)*width/r.width,0,width),y:clamp((e.clientY-r.top)*height/r.height,0,height)}
    }
    down(e){
      if(!this.result || !e.isPrimary || e.button!==0 || (!this.drawing && this.mode!=='split'))return
      this.surface.setPointerCapture(e.pointerId)
      this.drag={point:this.pos(e),id:e.pointerId}
      this.move(e)
    }
    move(e){
      if(!this.result)return
      const p=this.pos(e)
      const {width,height}=this.result
      el('cursor').textContent='X '+Math.min(width-1,Math.floor(p.x))+'  Y '+Math.min(height-1,Math.floor(p.y))
      if(!this.drag || this.drag.id!==e.pointerId)return
      if(this.drawing){
        this.drag.box=rectBetween(this.drag.point,p,width,height)
        this.annotate()
      }else{
        this.divider.value=Math.round(100*p.x/width)
        this.paint()
      }
    }
    up(e){
      if(!this.drag || this.drag.id!==e.pointerId)return
      this.move(e)
      const box=this.drag.box
      this.drag=null
      if(box)this.onBox(box)
      this.annotate()
    }
    cancel(){
      if(!this.drag)return
      this.drag=null
      this.annotate()
    }
    async png(){
      const canvas=document.createElement('canvas')
      canvas.width=this.result.width
      canvas.height=this.result.height
      canvas.getContext('2d').putImageData(outline(this.result),0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      canvas.width=0
      if(!blob)throw new Error('PNG')
      return blob
    }
  }
  window.DeltaViewer=Viewer
})()
