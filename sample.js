/* Fictional boarding pass. The four edits are rasterized once per page.
   Local font metrics can change the outline of the button label. */
(function () {
  'use strict'
  const width = 1104, height = 684
  const before = document.createElement('canvas')
  before.width = width
  before.height = height
  const g = before.getContext('2d', { willReadFrequently: true })
  const ink = '#163536', light = '#fffef7', quiet = '#496460'
  const fill = (color, x, y, w, h) => {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  function box(color,x,y,w,h,r) {
    g.beginPath()
    g.roundRect(x,y,w,h,r)
    g.fillStyle = color
    g.fill()
  }
  function print(text,x,y,size,weight=600,color=ink,font='Segoe UI, sans-serif') {
    g.font = weight + ' ' + size + 'px ' + font
    g.fillStyle = color
    g.fillText(text,x,y)
  }
  function circle(x,y,r,color) {
    g.beginPath()
    g.arc(x,y,r,0,Math.PI*2)
    g.fillStyle = color
    g.fill()
  }
  function wave(color, start, crest, offset) {
    g.beginPath()
    g.moveTo(0,start)
    for (let x=0;x<=width;x+=2) {
      g.lineTo(x, start + crest * (0.7 * Math.sin((x+offset)/95) + 0.4*Math.cos((x-offset)/68)))
    }
    g.lineTo(width,height)
    g.lineTo(0,height)
    g.fillStyle=color
    g.fill()
  }
  fill('#ddeee7',0,0,width,height)
  circle(884,163,126,'#ffc569')
  wave('#89c5b4',395,54,19)
  wave('#338b83',476,67,80)
  wave('#206e6f',547,48,213)
  wave('#105054',620,44,331)
  for(let i=0;i<50;i++){
    const x=(i*127+37)%1080, y=452+((i*97+19)%221)
    box('#fff6d669',x,y,16+i%5*5,3,1.5)
  }
  box('#08171418',171,103,770,504,28)
  box(light,167,94,770,500,28)
  print('Harbor Line',221,161,32,800)
  for (let i=0;i<3;i++) box('#14816f',221+i*13,180,10,5+i*4,2)
  print('BOARDING PASS',665,157,22,650,quiet,'Consolas, monospace')
  fill('#d6e0d9',221,211,662,2)
  print('North Pier',219,295,48,700)
  print('East Bay',686,295,48,700)
  fill(ink,514,275,99,4)
  g.beginPath()
  g.moveTo(603,265)
  g.lineTo(617,277)
  g.lineTo(603,289)
  g.lineWidth=4;g.strokeStyle=ink;g.stroke()
  for(const [x,title,value] of [[222,'DEPARTS','08:45'],[450,'PIER','04'],[669,'PASSENGERS','02']]){
    print(title,x,366,20,600,quiet,'Consolas, monospace')
    print(value,x,410,34,650)
  }
  fill('#d6e0d9',221,445,662,2)
  let x=221
  for(let i=0;i<52;i++){
    const w=2+(i*17+i*i*3)%8
    fill(ink,x,478,w,65)
    x+=w+3
    if(x>539)break
  }
  box(ink,636,476,247,70,12)
  print('Open ticket',670,520,25,650,light)
  print('↗',826,521,27,500,light)
  const images=[]
  const areas=[
    {x:856,y:135,width:21,height:21},
    {x:219,y:310,width:181,height:6},
    {x:506,y:382,width:28,height:28},
    {x:636,y:476,width:247,height:70}
  ]
  // The small square at the top represents a changing status indicator.
  for(let i=0;i<2;i++){
    const frame=g.getImageData(0,0,width,height)
    if(i) {
      for(let n=0;n<areas.length;n++){
        const {x,y,width:w,height:h}=areas[n]
        for(let v=y;v<y+h;v++)for(let u=x;u<x+w;u++){
          const p=4*(v*width+u)
          const color=[[255,107,56],[21,122,110],[217,241,218],[33,108,90]][n]
          if(n===3 && frame.data[p]>100)continue
          frame.data.set(color,p)
        }
      }
    }
    images.push(frame)
  }
  window.DeltaSample = { images, areas }
})()
