const arena=new Arena(),players=new Map()
onmessage=({data:{id,raw}})=>{
 if(raw==='close'||raw==='open'){
  if(players.has(id))arena.disconnect(players.get(id))
  players.delete(id)
  if(raw==='open')players.set(id,arena.connect(packet=>postMessage({id,raw:JSON.stringify(packet)})))
 }else if(players.has(id)&&typeof raw==='string'&&raw.length<=4096){
  try{arena.receive(players.get(id),JSON.parse(raw))}catch(e){console.warn(e.message)}
 }
}
setInterval(()=>arena.tick(),200)
