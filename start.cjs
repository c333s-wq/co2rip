if (process.env.RENDER === 'true') process.env.OFFICIAL_API = '1'
else if (process.env.OFFICIAL_API === undefined) process.env.OFFICIAL_API = '0'
const {server}=require('./server/index.cjs').createServer()
const port=Number(process.env.PORT||8097)
server.listen(port,'0.0.0.0',()=>{
 const url='http://127.0.0.1:'+port
 console.log('Community P2P',url)
 console.log('Official API',process.env.OFFICIAL_API === '0' ? 'disabled' : 'enabled')
 for(const list of Object.values(require('node:os').networkInterfaces()))
  for(const entry of list)if(entry.family==='IPv4'&&!entry.internal)console.log('LAN: http://'+entry.address+':'+port)
 if(process.argv.includes('--open'))require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true})
})
