(()=>{
 const params=new URLSearchParams(location.search)
 const requestedRole=params.get('role')
 const suppliedKey=new URLSearchParams(location.hash.slice(1)).get('group')
 const guest=requestedRole==='guest'
 if(guest)window.returnToP2PHostMenu=()=>{
  const url=new URL('/versions/v1.985c/',location.origin)
  url.searchParams.set('role','host')
  const android=params.get('android')
  if(android)url.searchParams.set('android',android)
  location.replace(url.href)
 }
 if(guest&&!/^[A-F0-9]{32}$/i.test(suppliedKey||'')){
  window.joinPublicP2PRoom=async()=>{throw new Error('Open the host lobby to join public rooms')}
  window.returnToP2PHostMenu()
  return
 }
 const key=/^[A-F0-9]{32}$/i.test(suppliedKey||'')?suppliedKey:
  [...crypto.getRandomValues(new Uint8Array(16))].map(value=>value.toString(16).padStart(2,'0')).join('').toUpperCase()
 if(!guest&&!suppliedKey){
  params.set('role','host')
  const query=params.toString()
  history.replaceState(null,'',location.pathname+(query?'?'+query:'')+'#group='+key)
 }
 history.replaceState(null,'',location.pathname+location.search)
 const host=!guest
 let roomBanIdentity=''
 if(guest){
  const storageKey='co2-room-ban-identity-'+key.toLowerCase()
  try{
   const saved=window.localStorage.getItem(storageKey)
   if(/^[a-f0-9]{32}$/i.test(saved||''))roomBanIdentity=saved.toLowerCase()
  }catch(error){console.warn('Could not read the room ban identity',error.message)}
  if(!roomBanIdentity){
   roomBanIdentity=[...crypto.getRandomValues(new Uint8Array(16))]
    .map(value=>value.toString(16).padStart(2,'0')).join('')
   try{window.localStorage.setItem(storageKey,roomBanIdentity)}
   catch(error){console.warn('Could not persist the room ban identity',error.message)}
  }
 }
 const autoRoom=params.get('room')
 if(guest&&/^[1-9]\d{0,11}$/.test(autoRoom||''))window.communityP2PRoomId=autoRoom
 const links=new Map(),pendingJoins=new Map()
 const fragmentSize=4000,maxRelayPacket=4*1024*1024,maxRelayQueue=8*1024*1024
 let fragmentSequence=0
 const directoryTopic='co2-public-room-discovery-v1'
 const worker=host?new Worker('/arena-worker.js'):null
 window.registerP2PMap=map=>{
  if(host&&worker)worker.postMessage({type:'register-map',map})
 }
 let current,ready=false,ended=false,activeRoom=null,publishTimer=null,signal,directorySignal,publicDirectory
 const hostKeyPair=host?crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveKey']):null
 window.p2pHostSignalPubkey=''
 const relay=(id,type,value)=>signal?.send(id,type,value)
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
 }
 function transmit(raw){
  if(host){
   if(raw==='close')closePublishedRoom()
   worker.postMessage({id:0,raw})
  }else{
   if(roomBanIdentity&&typeof raw==='string'&&raw[0]==='{'){
    try{
     const packet=JSON.parse(raw)
     if(packet.t==='hello'&&!packet.banIdentity){
      packet.banIdentity=roomBanIdentity
      raw=JSON.stringify(packet)
     }
    }catch(error){console.warn('Could not attach the room ban identity',error.message)}
   }
   sendChannel(links.get(0)?.channel,raw)
  }
 }
 async function handleDirectoryMessage({id,type,value}){
  if(!host||type!=='invite'||value?.kind!=='join-request')return
  const requestId=value.requestId
  const roomId=String(value.roomId||'')
  const reject=reason=>directorySignal?.send(id,'answer',{kind:'join-denied',roomId,requestId,reason})
  if(!activeRoom||activeRoom.protected||activeRoom.roomId!==roomId)return reject('This room is no longer available')
  if(!/^[0-9a-f]{32}$/i.test(requestId||'')||typeof value.guestEcdhPublicKey!=='string')return
  if(activeRoom.players+pendingJoins.size>=activeRoom.capacity||links.size>=7)return reject('This room is full')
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
   reject('Unable to join this room. Please try again.')
   console.warn('Nostr P2P join handshake failed',error.message)
  }
 }
 window.joinPublicP2PRoom=async room=>{
  if(!room||! /^[0-9a-f]{64}$/i.test(room.signalPubkey||'')||
     typeof room.hostEcdhPublicKey!=='string'||
     !/^\d{1,12}$/.test(String(room.roomId||''))) {
   throw new Error('This room is unavailable')
  }
  if(room.signalPubkey===window.p2pHostSignalPubkey)throw new Error('You are already hosting this room')
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveKey'])
  const guestEcdhPublicKey=encodeBase64(await crypto.subtle.exportKey('raw',pair.publicKey))
  const requestId=[...crypto.getRandomValues(new Uint8Array(16))].map(value=>value.toString(16).padStart(2,'0')).join('')
  let connection
  try{
   const response=await new Promise((resolve,reject)=>{
    let sent=false,settled=false
    const timer=setTimeout(()=>finish(new Error('This room could not be reached')),27000)
    function finish(error,value){
     if(settled)return
     settled=true
     clearTimeout(timer)
     error?reject(error):resolve(value)
    }
    connection=window.nostrSignal(directoryTopic,true,({id,type,value})=>{
     if(type!=='answer'||id!==room.signalPubkey||value?.roomId!==room.roomId||
        value?.requestId!==requestId)return
     if(value.kind==='join-denied')finish(new Error(value.reason||'This room is no longer available'))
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
   if(!/^[A-F0-9]{32}$/i.test(group))throw new Error('This room could not be joined')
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
 function splitPacket(raw){
  if(raw.length>maxRelayPacket)return null
  if(raw.length<=fragmentSize)return [raw]
  const chunks=[]
  for(let start=0;start<raw.length;){
   let end=Math.min(start+fragmentSize,raw.length)
   const last=raw.charCodeAt(end-1)
   if(end<raw.length&&last>=0xD800&&last<=0xDBFF)end--
   chunks.push(raw.slice(start,end))
   start=end
  }
  const id=(host?'h':'g')+(++fragmentSequence).toString(36)
  return chunks.map((chunk,index)=>'CO2F|'+id+'|'+index+'/'+chunks.length+'|'+chunk)
 }
 function flushChannel(channel){
  if(channel?.readyState!=='open'||channel.flushing)return
  channel.flushing=true
  try{
   while(channel.sendQueue.length&&channel.bufferedAmount<262144){
    const packet=channel.sendQueue[0]
    channel.send(packet.frames[packet.index++])
    if(packet.index===packet.frames.length){
     channel.sendQueue.shift()
     channel.sendQueueBytes-=packet.size
    }
   }
  }catch(error){
   console.warn('P2P data channel send failed',error.message)
   channel.close()
  }finally{channel.flushing=false}
 }
 function sendChannel(channel,raw){
  if(channel?.readyState!=='open'||typeof raw!=='string')return
  const frames=splitPacket(raw)
  if(!frames){
   console.warn('P2P relay packet exceeded the size limit',raw.length)
   return channel.close()
  }
  channel.sendQueue=channel.sendQueue||[]
  channel.sendQueueBytes=channel.sendQueueBytes||0
  if(channel.sendQueueBytes+raw.length>maxRelayQueue){
   console.warn('P2P relay queue exceeded the size limit',channel.sendQueueBytes+raw.length)
   return channel.close()
  }
  channel.sendQueue.push({frames,index:0,size:raw.length})
  channel.sendQueueBytes+=raw.length
  flushChannel(channel)
 }
 function receiveChannel(channel,data,onPacket){
  if(!data.startsWith('CO2F|'))return onPacket(data)
  const match=/^CO2F\|([hg][0-9a-z]+)\|(\d+)\/(\d+)\|/.exec(data)
  if(!match)return
  const index=Number(match[2]),total=Number(match[3])
  if(!Number.isSafeInteger(index)||!Number.isSafeInteger(total)||total<2||total>2048||index>=total)return
  channel.fragments=channel.fragments||new Map()
  let packet=channel.fragments.get(match[1])
  if(!packet){
   if(channel.fragments.size>=4)return
   packet={chunks:new Array(total),received:0,size:0,timer:setTimeout(()=>{
    channel.fragments.delete(match[1])
   },20000)}
   channel.fragments.set(match[1],packet)
  }
  if(packet.chunks.length!==total||packet.chunks[index]!==undefined)return
  const chunk=data.slice(match[0].length)
  packet.size+=chunk.length
  if(packet.size>maxRelayPacket){
   clearTimeout(packet.timer)
   channel.fragments.delete(match[1])
   return
  }
  packet.chunks[index]=chunk
  packet.received++
  if(packet.received===total){
   clearTimeout(packet.timer)
   channel.fragments.delete(match[1])
   onPacket(packet.chunks.join(''))
  }
 }
 function clearChannel(link){
  const channel=link?.channel
  if(!channel)return
  for(const packet of channel.fragments?.values()||[])clearTimeout(packet.timer)
  channel.fragments?.clear()
  channel.sendQueue=[]
  channel.sendQueueBytes=0
 }
 if(worker){
  worker.onmessage=({data:{id,raw}})=>id===0?deliver(raw):sendChannel(links.get(id)?.channel,raw)
  worker.onerror=()=>stop()
 }
 function activate(){
  ready=true
  current?.open()
 }
 function stop(){
  if(ended)return
  ended=true
  ready=false
  closePublishedRoom()
  current?.close()
  signal?.close()
  directorySignal?.close()
  publicDirectory?.close()
  for(const link of links.values()){
   clearChannel(link)
   link.pc.close()
  }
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
  clearChannel(link)
  link.pc.close()
  if(host)worker.postMessage({id,raw:'close'})
  else stop()
 }
 function attach(id,link,channel){
  link.channel=channel
  channel.onopen=()=>{if(!host){signal.close();activate()}}
  channel.bufferedAmountLowThreshold=98304
  channel.onbufferedamountlow=()=>flushChannel(channel)
  channel.onmessage=({data})=>{
   if(typeof data!=='string')return
   receiveChannel(channel,data,raw=>{
    if(host){
     if(raw.length<=4096)worker.postMessage({id,raw})
    }else deliver(raw)
   })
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
  if(host&&count&&!ready)activate()
 })
 if(host)window.addEventListener('pagehide',closePublishedRoom,{once:true})
 setTimeout(()=>{if(!ready)stop()},45000)
})()
