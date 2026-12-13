import icons from './icons.js'
const el=id=>document.getElementById(id)
const note=el('note'),login=el('login'),drop=el('drop'),picker=el('picker')
const peers=new Map(), offers=new Map()
const limit=100*1024*1024
let socket,uid,revision=0,author='',dirty=false,pending,timer,debounce,receiving
function notify(message){
  clearTimeout(timer)
  el('toast').textContent=message
  el('toast').hidden=false
  timer=setTimeout(()=>el('toast').hidden=true,3500)
}
function status(){
  const open=[...peers.values()].filter(p=>p.channel?.readyState==='open').length
  const failed=[...peers.values()].some(p=>p.failed)
  el('status').textContent=failed?'Direct connection failed · rejoin to retry':
    open<peers.size?'Pairing…':open?open+1+' connected':'Waiting for another device'
  el('status').classList.toggle('live',open>0)
}
function count(){el('count').textContent=note.value.length+' / 12,000'}
function send(peer,message){
  if(peer.channel?.readyState==='open')peer.channel.send(JSON.stringify(message))
}
function broadcast(message){peers.forEach(p=>send(p,message))}
function textState(){return {kind:'text',revision,author,value:note.value}}
function publish(){
  clearTimeout(debounce)
  revision=Math.max(revision,pending?.revision||0)+1
  author=uid
  dirty=false
  pending=null
  el('conflict').hidden=true
  broadcast(textState())
}
function apply(message){
  clearTimeout(debounce)
  dirty=false
  pending=null
  el('conflict').hidden=true
  note.value=message.value
  revision=message.revision
  author=message.author
  count()
}
function newer(a,b){
  return a.revision>b.revision||(a.revision===b.revision && a.author>b.author)
}
note.oninput=()=>{
  dirty=true
  count()
  clearTimeout(debounce)
  if(!pending)debounce=setTimeout(publish,300)
}
el('keep').onclick=publish
el('load').onclick=()=>apply(pending)
el('clear').onclick=()=>{
  if(confirm('Clear text for everyone connected?')){note.value='';count();publish()}
}
function list(){
  return {kind:'files',files:[...offers].map(([id,file])=>({id,name:file.name,size:file.size}))}
}
function render(){
  const box=el('files')
  box.replaceChildren()
  function row(peer,file){
    const item=document.createElement('div')
    item.className='row file'
    item.innerHTML='<div><strong></strong><br><small></small></div><button></button>'
    item.querySelector('strong').textContent=file.name
    const info=item.querySelector('small')
    info.textContent=Math.ceil(file.size/1024)+' KB · '+(peer?'Available':'From this device')
    const button=item.querySelector('button')
    button.innerHTML=icons[peer?'download-down':'delete-dustbin-01']
    button.title=peer?'Download':'Stop sharing'
    button.setAttribute('aria-label',button.title)
    button.onclick=()=>{
      if(!peer){
        offers.delete(file.id)
        broadcast(list())
        render()
        return
      }
      if(receiving)return notify('Finish the current transfer first')
      receiving={peer,file,bytes:0,parts:[]}
      updateTransfer()
      send(peer,{kind:'get',id:file.id})
    }
    box.append(item)
  }
  list().files.forEach(f=>row(null,f))
  peers.forEach(p=>p.files.forEach(f=>row(p,f)))
  if(!box.children.length)box.textContent='No files shared yet'
}
function updateTransfer(){
  const r=receiving
  clearTimeout(r.timeout)
  r.timeout=setTimeout(()=>abortTransfer('Transfer timed out'),45000)
  el('size').textContent=Math.floor(100*r.bytes/Math.max(1,r.file.size))+'%'
}
function abortTransfer(message){
  if(receiving)clearTimeout(receiving.timeout)
  receiving=null
  el('size').textContent=''
  notify(message)
}
async function transmit(peer,id){
  const file=offers.get(id),channel=peer.channel
  if(!file||peer.sending)return send(peer,{kind:'abort',id})
  peer.sending=true
  try{
    for(let offset=0;offset<file.size;offset+=16384){
      while(channel.readyState==='open'&&channel.bufferedAmount>524288){
        await new Promise(resolve=>setTimeout(resolve,15))
      }
      if(!offers.has(id)||channel.readyState!=='open')throw Error()
      channel.send(await file.slice(offset,offset+16384).arrayBuffer())
    }
    send(peer,{kind:'end',id})
  }catch{send(peer,{kind:'abort',id})}
  finally{peer.sending=false}
}
function receive(peer,data){
  const r=receiving
  if(typeof data!=='string'){
    if(r?.peer!==peer)return
    r.bytes+=data.byteLength
    if(r.bytes>r.file.size)return abortTransfer('Invalid transfer size')
    r.parts.push(data)
    return updateTransfer()
  }
  const m=JSON.parse(data)
  if(m.kind==='text'&&typeof m.value==='string'&&m.value.length<=12000&&Number.isSafeInteger(m.revision)){
    if(!newer(m,pending||textState()))return
    if(dirty&&note.value!==m.value){
      clearTimeout(debounce)
      pending=m
      el('conflict').hidden=false
    }else apply(m)
  }
  if(m.kind==='files'){
    peer.files=m.files.slice(0,100).filter(f=>typeof f.name==='string'&&Number.isInteger(f.size)&&f.size>=0&&f.size<=limit)
    render()
  }
  if(m.kind==='get')transmit(peer,m.id)
  if(r?.peer!==peer||m.id!==r.file.id)return
  if(m.kind==='abort')return abortTransfer('File unavailable or sender busy')
  if(m.kind==='end'){
    if(r.bytes!==r.file.size)return abortTransfer('Transfer interrupted')
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob(r.parts,{type:'application/octet-stream'}))
    a.download=r.file.name
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),15000)
    abortTransfer('Transfer complete')
  }
}
function disconnect(id){
  const peer=peers.get(id)
  if(!peer)return
  peers.delete(id)
  clearTimeout(peer.timeout)
  peer.pc.close()
  if(receiving?.peer===peer)abortTransfer('Sender disconnected')
  render()
  status()
}
function attach(peer,channel){
  peer.channel=channel
  channel.binaryType='arraybuffer'
  channel.onopen=()=>{
    clearTimeout(peer.timeout)
    peer.failed=false
    if(!dirty)send(peer,textState())
    send(peer,list())
    status()
  }
  channel.onmessage=e=>receive(peer,e.data)
  channel.onclose=()=>{
    peer.failed=true
    peer.files=[]
    if(receiving?.peer===peer)abortTransfer('Transfer interrupted')
    status()
    render()
  }
}
async function pair(id,offer){
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
  const peer={pc,files:[]}
  peers.set(id,peer)
  status()
  peer.timeout=setTimeout(()=>{peer.failed=true;status()},20000)
  try{
    if(offer){
      pc.ondatachannel=e=>attach(peer,e.channel)
      await pc.setRemoteDescription({type:'offer',sdp:offer})
    }else attach(peer,pc.createDataChannel('relay'))
    await pc.setLocalDescription()
    if(pc.iceGatheringState!=='complete'){
      await new Promise(resolve=>{
        pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')resolve()}
        setTimeout(resolve,4500)
      })
    }
    if(peers.get(id)===peer)socket.send(JSON.stringify({kind:pc.localDescription.type,target:id,sdp:pc.localDescription.sdp}))
  }catch{peer.failed=true;status()}
}
function leave(){
  clearTimeout(debounce)
  socket?.close()
  socket=null
  for(const id of peers.keys())disconnect(id)
  offers.clear()
  note.value=''
  note.disabled=true
  author=''
  revision=0
  pending=null
  dirty=false
  el('conflict').hidden=true
  el('pair').close()
  el('password').value=''
  picker.value=''
  count()
  render()
  login.showModal()
}
el('leave').onclick=leave
window.addEventListener('pagehide',leave)
login.oncancel=e=>e.preventDefault()
document.querySelector('form').onsubmit=e=>{
  e.preventDefault()
  if(socket)return
  const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/live')
  socket=ws
  el('error').textContent='Connecting…'
  ws.onopen=()=>{ws.send(el('password').value);el('password').value=''}
  ws.onmessage=async event=>{
    if(ws!==socket)return
    const m=JSON.parse(event.data)
    if(m.kind==='welcome'){
      uid=m.uid
      login.close()
      note.disabled=false
      el('error').textContent=''
      status()
      m.others.forEach(id=>pair(id))
    }
    if(m.kind==='offer')pair(m.uid,m.sdp)
    if(m.kind==='answer'){
      const p=peers.get(m.uid)
      if(p)await p.pc.setRemoteDescription({type:'answer',sdp:m.sdp})
    }
    if(m.kind==='left')disconnect(m.uid)
  }
  ws.onclose=e=>{
    if(ws!==socket)return
    leave()
    el('error').textContent=({4401:'Incorrect password',4408:'Room full',4429:'Please wait a minute before retrying'})[e.code]||'Connection closed. Sign in again.'
  }
}
function upload(files){
  if(!socket||login.open)return
  for(const file of files){
    if(file.size>limit||offers.size>=100){notify('Limit: 100 MB per file, 100 files');continue}
    offers.set(crypto.randomUUID(),file)
  }
  picker.value=''
  render()
  broadcast(list())
}
drop.insertAdjacentHTML('afterbegin',icons['upload-up'])
drop.onclick=()=>picker.click()
picker.onchange=()=>upload(picker.files)
document.ondragover=e=>{e.preventDefault();drop.classList.add('over')}
document.ondragleave=()=>drop.classList.remove('over')
document.ondrop=e=>{e.preventDefault();drop.classList.remove('over');upload(e.dataTransfer.files)}
async function copy(input){
  try{await navigator.clipboard.writeText(input.value);notify('Copied')}
  catch{input.select();notify('Copy the selected text manually')}
}
el('copy').insertAdjacentHTML('afterbegin',icons.copy)
el('copy').onclick=()=>copy(note)
el('join').onclick=()=>{
  el('link').value=location.origin+'/'
  el('pair').showModal()
  QR.toCanvas(el('qr'),el('link').value,{width:244})
}
el('done').onclick=()=>el('pair').close()
el('share').onclick=()=>copy(el('link'))
leave()
