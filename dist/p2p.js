(()=>{
 const params=new URLSearchParams(location.search)
 const requestedRole=params.get('role')
 const suppliedKey=new URLSearchParams(location.hash.slice(1)).get('group')
 const guest=requestedRole==='guest'
 if(guest&&!/^[A-F0-9]{32}$/i.test(suppliedKey||''))return
 const key=/^[A-F0-9]{32}$/i.test(suppliedKey||'')?suppliedKey:
  [...crypto.getRandomValues(new Uint8Array(16))].map(value=>value.toString(16).padStart(2,'0')).join('').toUpperCase()
 if(!guest&&!suppliedKey){
  params.set('role','host')
  const query=params.toString()
  history.replaceState(null,'',location.pathname+(query?'?'+query:'')+'#group='+key)
 }
 history.replaceState(null,'',location.pathname+location.search)
 const host=!guest
 const autoRoom=params.get('room')
 const links=new Map(),pendingJoins=new Map()
 const directoryTopic='co2-public-room-discovery-v1'
 const worker=host?new Worker('/arena-worker.js'):null
 window.registerP2PMap=map=>{
  if(host&&worker)worker.postMessage({type:'register-map',map})
 }
 const badge=document.createElement('a')
 badge.href='/'
 badge.style.cssText='position:fixed;bottom:4px;left:4px;z-index:2147483647;background:#13202bef;color:#ffca58;font:bold 13px monospace;padding:7px;text-decoration:none;border-radius:4px'
 document.body.append(badge)
 let current,ready=false,ended=false,relays=0,directoryRelays=0,activeRoom=null,publishTimer=null,signal,directorySignal,publicDirectory
 const hostKeyPair=host?crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveKey']):null
 window.p2pHostSignalPubkey=''
 const show=message=>badge.textContent='Nostr · '+message
 const relay=(id,type,value)=>signal?.send(id,type,value)
 const connectedPeers=()=>[...links.values()].filter(link=>link.channel?.readyState==='open').length
 function refresh(){
  if(ended)return
  const state=host?(activeRoom?'Anfitrión en partida':ready?'Esperando partida':'Sin relays'):(ready?'Conectado':'Buscando anfitrión')
  show(state+' · '+directoryRelays+'/3 relays · '+connectedPeers()+' pares')
 }
 function encodeBase64(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  let binary=''
  for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,offset+0x8000))
  return btoa(binary)
 }
 function decodeBase64(value){
  return Uint8Array.from(atob(value),char=>char.charCodeAt(0))
 }
 function roomDetails(room){
  if(!room||!room.id||typeof room.name!=='string')return null
  const [name,protectedFlag,mode,preview,,mapId]=room.name.split('|')
  if(!name||!mapId)return null
  const players=Number(room.count),rawCapacity=Number(room.capacity)
  return{
   roomId:String(room.id),name,mode,preview,mapId,
   players:Number.isSafeInteger(players)?players:1,
   capacity:Math.min(8,Number.isSafeInteger(rawCapacity)&&rawCapacity>0?rawCapacity:8),
   protected:protectedFlag==='1'
  }
 }
 function closePublishedRoom(){
  if(publishTimer){clearInterval(publishTimer);publishTimer=null}
  for(const reservation of pendingJoins.values())clearTimeout(reservation.timer)
  pendingJoins.clear()
  if(!activeRoom)return
  if(!activeRoom.protected)try{
   publicDirectory?.publish(activeRoom.roomId,{game:'co2rip',roomId:activeRoom.roomId,closed:true})
  }catch(error){console.warn('Could not close Nostr room listing',error.message)}
  activeRoom=null
  refresh()
 }
 async function publishRoom(){
  if(!host||!activeRoom||activeRoom.protected||!publicDirectory||!directorySignal?.pubkey)return
  const room=activeRoom
  try{
   const pair=await hostKeyPair
   const hostEcdhPublicKey=encodeBase64(await crypto.subtle.exportKey('raw',pair.publicKey))
   if(activeRoom!==room)return
   publicDirectory.publish(room.roomId,{
    game:'co2rip',roomId:room.roomId,name:room.name,mode:room.mode,
    mapId:room.mapId,preview:room.preview,players:room.players,
    capacity:room.capacity,protected:false,
    hostName:window.communityAccountName||localStorage.getItem('communityName')||'Host',
    signalPubkey:directorySignal.pubkey,hostEcdhPublicKey
   })
  }catch(error){console.warn('Could not publish Nostr room',error.message)}
 }
 function setActiveRoom(room){
  if(activeRoom&&activeRoom.roomId!==room.roomId)closePublishedRoom()
  if(room.protected){closePublishedRoom();return}
  activeRoom=room
  refresh()
  void publishRoom()
  if(!publishTimer)publishTimer=setInterval(()=>void publishRoom(),20000)
 }
 function observeHostPacket(raw){
  if(!host||typeof raw!=='string')return
  let packet
  try{packet=JSON.parse(raw)}catch{return}
  if(packet.t==='joined'){
   const room=roomDetails(packet.room)
   if(room)setActiveRoom(room)
  }else if(activeRoom&&packet.t==='enter'){
   activeRoom.players=Math.min(activeRoom.capacity,activeRoom.players+1)
   const reservation=pendingJoins.entries().next()
   if(!reservation.done){
    clearTimeout(reservation.value[1].timer)
    pendingJoins.delete(reservation.value[0])
   }
   void publishRoom()
  }else if(activeRoom&&packet.t==='exit'){
   activeRoom.players=Math.max(1,activeRoom.players-1)
   void publishRoom()
  }
 }
 function deliver(raw){
  observeHostPacket(raw)
  if(current?.readyState===1)current.onmessage?.({data:raw})
  if(!host&&!autoRoom)return
  if(!host&&autoRoom&&!autoJoinSent){
   let packet
   try{packet=JSON.parse(raw)}catch{return}
   if(packet.t!=='welcome')return
   autoJoinSent=true
   const roomId=Number(autoRoom)
   if(Number.isSafeInteger(roomId)&&packet.rooms?.some(room=>String(room.id)===String(roomId))){
    queueMicrotask(()=>transmit(JSON.stringify({t:'join',id:roomId,pass:''})))
   }else show('Sala ya no disponible')
  }
 }
 let autoJoinSent=false
 function transmit(raw){
  if(host){
   if(raw==='close')closePublishedRoom()
   worker.postMessage({id:0,raw})
  }else sendChannel(links.get(0)?.channel,raw)
 }
 async function handleDirectoryMessage({id,type,value}){
  if(!host||type!=='invite'||value?.kind!=='join-request')return
  const requestId=value.requestId
  const roomId=String(value.roomId||'')
  const reject=reason=>directorySignal?.send(id,'answer',{kind:'join-denied',roomId,requestId,reason})
  if(!activeRoom||activeRoom.protected||activeRoom.roomId!==roomId)return reject('La sala ya no está disponible')
  if(!/^[0-9a-f]{32}$/i.test(requestId||'')||typeof value.guestEcdhPublicKey!=='string')return
  if(activeRoom.players+pendingJoins.size>=activeRoom.capacity||links.size>=7)return reject('La sala está llena')
  if(pendingJoins.has(requestId))return
  const reservation={timer:setTimeout(()=>pendingJoins.delete(requestId),45000)}
  pendingJoins.set(requestId,reservation)
  try{
   const pair=await hostKeyPair
   const guestPublic=await crypto.subtle.importKey('raw',decodeBase64(value.guestEcdhPublicKey),{name:'ECDH',namedCurve:'P-256'},false,[])
   const shared=await crypto.subtle.deriveKey({name:'ECDH',public:guestPublic},pair.privateKey,{name:'AES-GCM',length:256},false,['encrypt'])
   const iv=crypto.getRandomValues(new Uint8Array(12))
   const encryptedGroup=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},shared,new TextEncoder().encode(key)))
   directorySignal.send(id,'answer',{
    kind:'join-response',roomId,requestId,hostEcdhPublicKey:encodeBase64(await crypto.subtle.exportKey('raw',pair.publicKey)),
    iv:encodeBase64(iv),encryptedGroup:encodeBase64(encryptedGroup)
   })
  }catch(error){
   clearTimeout(reservation.timer)
   pendingJoins.delete(requestId)
   reject('No se pudo preparar la conexión')
   console.warn('Nostr P2P join handshake failed',error.message)
  }
 }
 window.joinPublicP2PRoom=async room=>{
  if(!room||! /^[0-9a-f]{64}$/i.test(room.signalPubkey||'')||
     typeof room.hostEcdhPublicKey!=='string'||
     !/^\d{1,12}$/.test(String(room.roomId||''))) {
   throw new Error('La sala publicada no es válida')
  }
  if(room.signalPubkey===window.p2pHostSignalPubkey)throw new Error('Ya eres el anfitrión de esta sala')
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveKey'])
  const guestEcdhPublicKey=encodeBase64(await crypto.subtle.exportKey('raw',pair.publicKey))
  const requestId=[...crypto.getRandomValues(new Uint8Array(16))].map(value=>value.toString(16).padStart(2,'0')).join('')
  let connection
  try{
   const response=await new Promise((resolve,reject)=>{
    let sent=false,settled=false
    const timer=setTimeout(()=>finish(new Error('El anfitrión no respondió')),27000)
    function finish(error,value){
     if(settled)return
     settled=true
     clearTimeout(timer)
     error?reject(error):resolve(value)
    }
    connection=window.nostrSignal(directoryTopic,true,({id,type,value})=>{
     if(type!=='answer'||id!==room.signalPubkey||value?.roomId!==room.roomId||
        value?.requestId!==requestId)return
     if(value.kind==='join-denied')finish(new Error(value.reason||'La sala ya no está disponible'))
     else if(value.kind==='join-response')finish(null,value)
    },count=>{
     if(count&&!sent){
      sent=true
      connection.send(room.signalPubkey,'invite',{kind:'join-request',roomId:room.roomId,requestId,guestEcdhPublicKey})
     }
    })
   })
   const hostPublic=await crypto.subtle.importKey('raw',decodeBase64(response.hostEcdhPublicKey),{name:'ECDH',namedCurve:'P-256'},false,[])
   const shared=await crypto.subtle.deriveKey({name:'ECDH',public:hostPublic},pair.privateKey,{name:'AES-GCM',length:256},false,['decrypt'])
   const group=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decodeBase64(response.iv)},shared,decodeBase64(response.encryptedGroup)))
   if(!/^[A-F0-9]{32}$/i.test(group))throw new Error('Respuesta inválida del anfitrión')
   const url=new URL('/versions/v1.985c/',location.origin)
   url.searchParams.set('role','guest')
   url.searchParams.set('room',room.roomId)
   url.hash='group='+group
   location.assign(url.href)
  }finally{
   connection?.close()
  }
 }
 async function gather(pc){
  if(pc.iceGatheringState==='complete')return
  await new Promise(resolve=>{
   const done=()=>{clearTimeout(timeout);pc.removeEventListener('icegatheringstatechange',check);resolve()}
   const check=()=>{if(pc.iceGatheringState==='complete')done()}
   const timeout=setTimeout(done,3000)
   pc.addEventListener('icegatheringstatechange',check)
  })
 }
 function sendChannel(channel,raw){
  if(channel?.readyState!=='open')return
  if(channel.bufferedAmount>524288)return channel.close()
  channel.send(raw)
 }
 if(worker){
  worker.onmessage=({data:{id,raw}})=>id===0?deliver(raw):sendChannel(links.get(id)?.channel,raw)
  worker.onerror=()=>stop('Error del anfitrión')
 }
 function activate(){
  ready=true
  refresh()
  current?.open()
 }
 function stop(reason){
  if(ended)return
  ended=true
  ready=false
  closePublishedRoom()
  show(reason+' · Volver')
  current?.close()
  signal?.close()
  directorySignal?.close()
  publicDirectory?.close()
  for(const link of links.values())link.pc.close()
  links.clear()
  worker?.terminate()
 }
 window.PeerSocket=class{
  constructor(){
   current?.close()
   current=this
   this.readyState=0
   queueMicrotask(()=>{if(ended)this.close();else if(ready)this.open()})
  }
  open(){
   if(this.readyState!==0)return
   this.readyState=1
   transmit('open')
   this.onopen?.()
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
 function attach(id,link,channel){
  link.channel=channel
  channel.onopen=()=>{if(host)refresh();else{signal.close();activate()}}
  channel.onmessage=({data})=>{
   if(typeof data!=='string')return
   if(host){
    if(data.length<=4096)worker.postMessage({id,raw:data})
   }else deliver(data)
  }
  channel.onclose=()=>drop(id)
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
    await gather(pc)
    link.sent=true
    relay(id,'offer',pc.localDescription)
   }else{
    pc.ondatachannel=event=>attach(id,link,event.channel)
    await pc.setRemoteDescription(value)
    await pc.setLocalDescription(await pc.createAnswer())
    await gather(pc)
    link.sent=true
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
 if(host){
  publicDirectory=window.nostrDirectory(()=>{},count=>{
   directoryRelays=count
   if(ready)refresh()
   if(count&&activeRoom)void publishRoom()
  })
  directorySignal=window.nostrSignal(directoryTopic,true,msg=>{
   chain=chain.then(()=>handleDirectoryMessage(msg)).catch(error=>console.warn('Nostr directory message failed',error.message))
  },()=>{})
  window.p2pHostSignalPubkey=directorySignal.pubkey
 }
 signal=window.nostrSignal(key,host,msg=>{
  chain=chain.then(()=>handle(msg)).catch(error=>{console.warn(error);drop(msg.id)})
 },count=>{
  relays=count
  if(host&&count&&!ready)activate()
  else if(host&&ready)refresh()
  else if(!ready)show(count?'Buscando anfitrión…':'Sin relays')
 })
 if(host)window.addEventListener('pagehide',closePublishedRoom,{once:true})
 setTimeout(()=>{if(!ready)stop('No se pudo conectar')},45000)
})()
