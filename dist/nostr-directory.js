(()=>{
 const relays=['wss://relay.primal.net','wss://relay.snort.social','wss://relay.nostr.net']
 const roomTag='co2-public-room'
 const maxAge=90
 window.nostrDirectory=(onEvent,onStatus=()=>{})=>{
  const crypto=window.nostrCrypto
  if(!crypto)throw new Error('Nostr crypto helpers are unavailable')
  const secret=crypto.generateSecretKey(),pubkey=crypto.getPublicKey(secret)
  const sockets=new Map(),sub='co2-rooms-'+pubkey.slice(0,12)
  let stopped=false
  const report=()=>onStatus([...sockets.values()].filter(socket=>socket.readyState===1).length,relays.length)
  function connect(url){
   if(stopped)return
   const socket=new WebSocket(url)
   sockets.set(url,socket)
   socket.onopen=()=>{
    if(stopped)return socket.close()
    socket.send(JSON.stringify(['REQ',sub,{kinds:[30078],'#t':[roomTag],since:Math.floor(Date.now()/1000)-maxAge,limit:200}]))
    report()
   }
   socket.onmessage=({data})=>{
    if(typeof data!=='string'||data.length>20000)return
    try{
     const [type,subscription,event]=JSON.parse(data)
     if(type!=='EVENT'||subscription!==sub||event.kind!==30078||!crypto.verifyEvent(event))return
     const tag=event.tags.find(item=>item[0]==='t'&&item[1]===roomTag)
     const id=event.tags.find(item=>item[0]==='d')?.[1]
     const expiry=Number(event.tags.find(item=>item[0]==='expiration')?.[1])
     if(!tag||!id||!Number.isSafeInteger(event.created_at)||!Number.isSafeInteger(expiry)||expiry<=Date.now()/1000||expiry>event.created_at+60||Math.abs(Date.now()/1000-event.created_at)>maxAge)return
     const value=JSON.parse(event.content)
     if(value&&typeof value==='object')onEvent({id:event.id,pubkey:event.pubkey,createdAt:event.created_at,expiresAt:expiry*1000,roomId:id,value})
    }catch(error){
     console.warn('Invalid Nostr room event',error.message)
    }
   }
   socket.onclose=()=>{
    sockets.delete(url)
    report()
    if(!stopped)setTimeout(()=>connect(url),10000)
   }
   socket.onerror=()=>socket.close()
  }
  for(const url of relays)connect(url)
  function publish(roomId,value){
   if(stopped)throw new Error('Nostr room directory is closed')
   if(typeof roomId!=='string'||!roomId||roomId.length>128)throw new TypeError('Invalid room id')
   const now=Math.floor(Date.now()/1000)
   const event=crypto.finalizeEvent({
    kind:30078,created_at:now,
    tags:[['d',roomId],['t',roomTag],['expiration',String(now+60)]],
    content:JSON.stringify(value)
   },secret)
   const message=JSON.stringify(['EVENT',event])
   let sent=0
   for(const socket of sockets.values())if(socket.readyState===1){socket.send(message);sent++}
   if(!sent)throw new Error('No Nostr relay is connected')
   return event.id
  }
  return{
   pubkey,publish,
   close(){
    if(stopped)return
    stopped=true
    for(const socket of sockets.values())socket.close()
    sockets.clear()
    secret.fill(0)
    report()
   }
  }
 }
})()
