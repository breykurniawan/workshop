import {spawn} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
const host='127.0.0.1'
const base='http://127.0.0.1:4321'
const children=new Set()
let stopping=false
function stop(code){
 if(stopping)return
 stopping=true
 process.exitCode=code
 for(const child of children)child.kill('SIGTERM')
}
process.on('SIGINT',()=>stop(0))
process.on('SIGTERM',()=>stop(0))
function start(name,args,env,required){
 const child=spawn(name,args,{stdio:'inherit',env:{...process.env,...env}})
 children.add(child)
 child.once('error',e=>console.error(name,e.message))
 child.once('close',code=>{
  children.delete(child)
  if(stopping)return
  if(required){console.error('Astro berhenti. Periksa pesan di atas dan port 4321.');stop(code||1)}
  else console.warn('Decap berhenti. Periksa port 8082. Website tetap berjalan.')
 })
 return child
}
const cms=start('decap-server',[],{PORT:'8082',BIND_HOST:host,MODE:'fs',GIT_REPO_DIRECTORY:process.cwd()},false)
start('astro',['dev','--host',host,'--port','4321'],{PORT:'4321',ASTRO_TELEMETRY_DISABLED:'1'},true)
async function ready(url,match){
 for(let i=0;i<60&&!stopping;i++){
  try{
   const response=await fetch(url,{signal:AbortSignal.timeout(1200)})
   if(response.ok&&match(await response.text()))return true
  }catch{}
  await wait(500)
 }
 return false
}
if(await ready(base+'/',body=>body.includes('id="karya"'))&&!stopping){
 console.log('Website siap:',base+'/','· Biarkan Terminal terbuka. Ctrl+C untuk berhenti.')
 if(children.has(cms)&&await ready(base+'/admin/config.yml',body=>body.includes('8082/api/v1'))&&children.has(cms))
  console.log('Halaman editor:',base+'/admin/')
}else if(!stopping)console.warn('Periksa alamat server yang ditampilkan Astro di atas.')
