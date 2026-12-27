import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

const temp=mkdtempSync(join(tmpdir(),'booking-guide-'))
const child=fork('server.mjs',{env:{DATA_DIR:temp,HOST:'127.0.0.1',PORT:'0'}})
let db
try{
 const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>[null])])
 assert.ok(port,'Server failed to start')
 const base='http://127.0.0.1:'+port
 db=new DatabaseSync(join(temp,'bookings.sqlite'),{readOnly:true})
 // On this connection, data_version changes whenever the server commits a write.
 const version=()=>db.prepare('PRAGMA data_version').get().data_version
 const before=version()

 async function check(path,file,type,download=false){
  const source=readFileSync('guide/'+file)
  for(const method of ['GET','HEAD']){
   const response=await fetch(base+path,{method,redirect:'error'})
   assert.equal(response.status,200,method+' '+path)
   assert.equal(response.headers.has('set-cookie'),false,path)
   assert.equal(response.headers.get('content-type')?.split(';')[0],type,path)
   if(download)assert.match(response.headers.get('content-disposition')||'',/^attachment\b/i,path)
   const bytes=Buffer.from(await response.arrayBuffer())
   if(method==='HEAD')assert.equal(bytes.length,0,path)
   else assert.ok(bytes.equals(source),'Unexpected file contents for '+path)
  }
  return source
 }

 const home=await fetch(base+'/')
 assert.equal(home.status,200)
 assert.match((await home.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),/<a\b[^>]*\bhref=["']\/guide["']/i)
 const guide=(await check('/guide','index.html','text/html')).toString()
 const assets=[
  ['TEVC-900A-1550B-Daily.pdf','application/pdf'],
  ['TEVC-900A-1550B-Daily.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ...[1,2,3,4].map(n=>['page-'+n+'.webp','image/webp'])
 ]
 for(const [file,type] of assets){
  const path='/guide/'+file
  const download=type!=='image/webp'
  assert.ok(guide.includes((download?'href':'src')+'="'+path+'"'),'Missing link to '+path)
  await check(path,file,type,download)
 }
 for(const path of ['/server.mjs','/guide/page-5.webp','/guide/..%2Fserver.mjs']){
  assert.equal((await fetch(base+path,{redirect:'manual'})).status,404,path)
 }
 assert.equal(version(),before,'Public guide requests changed the database')
 console.log('Public guide links, downloads, previews and read-only access passed')
}finally{
 db?.close()
 if(child.exitCode===null&&child.signalCode===null){
  const done=once(child,'close')
  child.kill()
  await done
 }
 rmSync(temp,{recursive:true})
}
