(()=>{
 const params=new URLSearchParams(location.search),key=new URLSearchParams(location.hash.slice(1)).get('group')
 if(!/^[A-F0-9]{32}$/.test(key||""))return
 const host=params.get('role')==='host',links=new Map()
 const worker=host?new Worker('/arena-worker.js'):null
 const badge=document.createElement('a')
 badge.href='/'
 badge.style.cssText='position:fixed;bottom:4px;left:4px;z-index:2147483647;background:#13202bef;color:#ffca58;font:bold 13px monospace;padding:7px;text-decoration:none;border-radius:4px'
 document.body.append(badge)
 let current,ready=false,ended=false,relays=0
 const copy=document.createElement('button')
 copy.style.cssText='position:fixed;bottom:34px;left:4px;z-index:2147483647;background:#13202bef;color:white;font:bold 13px monospace;padding:7px;border:0;cursor:pointer'
 copy.textContent='Copiar código'
 copy.onclick=async()=>{
  try{await navigator.clipboard.writeText(key);copy.textContent='Copiado';setTimeout(()=>copy.textContent='Copiar código',1800)}
  catch{prompt('Código de grupo',key)}
 }
 document.body.append(copy)
 const show=msg=>badge.textContent='Nostr · '+msg
 show('Conectando…')
 const relay=(id,type,value)=>signal.send(id,type,value)
 async function gather(pc){
  if(pc.iceGatheringState==='complete')return
  await new Promise(resolve=>{
   const done=()=>{clearTimeout(timeout);pc.removeEventListener('icegatheringstatechange',check);resolve()}
   const check=()=>{if(pc.iceGatheringState==='complete')done()}
   const timeout=setTimeout(done,3000)
   pc.addEventListener('icegatheringstatechange',check)
  })
 }
 function sendChannel(c,raw){
  if(c?.readyState!=='open')return
  if(c.bufferedAmount>524288)return c.close()
  c.send(raw)
 }
 function transmit(raw){
  if(host)worker.postMessage({id:0,raw})
  else sendChannel(links.get(0)?.channel,raw)
 }
 function deliver(data){
  if(current?.readyState===1)current.onmessage?.({data})
 }
 if(worker){
  worker.onmessage=({data:{id,raw}})=>id===0?deliver(raw):sendChannel(links.get(id)?.channel,raw)
  worker.onerror=()=>stop('Error del anfitrión')
 }
 function refresh(){
  if(!ended)show(host?(relays?'Host':'Sin relays')+' + '+[...links.values()].filter(l=>l.channel?.readyState==='open').length:'Conectado')
 }
 function activate(){
  ready=true
  refresh()
  current?.open()
 }
 function stop(reason){
  if(ended)return
  ended=true;ready=false
  
  show(reason+' · Volver')
  current?.close()
  signal.close()
  for(const link of links.values())link.pc.close()
  links.clear()
  worker?.terminate()
 }
 window.PeerSocket=class{
  constructor(){
   current?.close()
   current=this;this.readyState=0
   queueMicrotask(()=>{if(ended)this.close();else if(ready)this.open()})
  }
  open(){
   if(this.readyState!==0)return
   this.readyState=1;transmit('open');this.onopen?.()
  }
  send(data){if(this.readyState===1)transmit(data)}
  close(){
   if(this.readyState===3)return
   if(this.readyState===1)transmit('close')
   this.readyState=3
   if(current===this)current=null
   queueMicrotask(()=>this.onclose?.())
  }
 }
 function drop(id){
  const link=links.get(id)
  if(!link)return
  links.delete(id)
  link.pc.close()
  if(host){worker.postMessage({id,raw:'close'});refresh()}
  else stop('Conexión perdida')
 }
 function attach(id,link,c){
  link.channel=c
  c.onopen=()=>{if(host)refresh();else{signal.close();activate()}}
  c.onmessage=({data})=>{
   if(typeof data!=='string')return
   if(host){
    if(data.length<=4096)worker.postMessage({id,raw:data})
   }else deliver(data)
  }
  c.onclose=()=>drop(id)
 }
 async function handle({type,id,value}){
  if(type==='ready'){if(host)activate();return}
  if(type==='left')return drop(id)
  if(type==='invite'&&host||type==='offer'&&!host){
   if(links.has(id)){
    const old=links.get(id)
    if(old.sent&&old.channel?.readyState!=='open')relay(id,host?'offer':'answer',old.pc.localDescription)
    return
   }
   if(host&&links.size>=7)return
   const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]})
   const link={pc}
   links.set(id,link)
   if(host)setTimeout(()=>{if(links.get(id)===link&&link.channel?.readyState!=='open')drop(id)},40000)
   pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed')drop(id)}
   if(host){
    attach(id,link,pc.createDataChannel('game'))
    await pc.setLocalDescription(await pc.createOffer())
    await gather(pc);link.sent=true
    relay(id,'offer',pc.localDescription)
   }else{
    pc.ondatachannel=e=>attach(id,link,e.channel)
    await pc.setRemoteDescription(value)
    await pc.setLocalDescription(await pc.createAnswer())
    await gather(pc);link.sent=true
    relay(id,'answer',pc.localDescription)
   }
  }else{
   const pc=links.get(id)?.pc
   if(!pc)return
   if(type==='answer'&&host&&pc.signalingState==='have-local-offer')await pc.setRemoteDescription(value)
   if(type==='ice')await pc.addIceCandidate(value)
  }
 }
 let chain=Promise.resolve()
 const signal=window.nostrSignal(key,host,msg=>{
  chain=chain.then(()=>handle(msg)).catch(err=>{console.warn(err);drop(msg.id)})
 },count=>{
  relays=count
  if(host&&count&&!ready)activate()
  else if(host&&ready)refresh()
  else if(!ready)show(count?'Buscando anfitrión…':'Sin relays')
 })
 setTimeout(()=>{if(!ready)stop('No se pudo conectar')},45000)
})()
