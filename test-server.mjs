import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
const temp=mkdtempSync('./data-test-')
const source=temp+'/bookings.sqlite'
const previousSnapshot=source+'.pre-mailjet.bak'
const snapshot=source+'.pre-emailjs.bak'
function inspect(file){
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    return db.prepare('SELECT rev,data FROM state WHERE id=1').get()
  }finally{db.close()}
}
function fingerprint(file){
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}
const phrase=crypto.randomUUID()
const resetHash=createHash('sha256').update(phrase).digest('hex')
let child,base,cookie=''
async function start(){
  child=fork('server.mjs',{env:{...process.env,RESET_SHA256:resetHash,DATA_DIR:temp,PORT:'0',HOST:'127.0.0.1'}})
  const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>[null])])
  assert.ok(port)
  base='http://127.0.0.1:'+port
}
async function stop(){
  if(child.exitCode===null){
    const done=once(child,'exit')
    child.kill()
    await done
  }
}
async function api(data,key){
  const res=await fetch(base+'/api',{method:data?'POST':'GET',body:JSON.stringify(data),headers:{Cookie:key?'':cookie,Origin:base,'Content-Type':'application/json',...(key?{'X-Booking-Key':key}:{})}})
  if(res.headers.has('set-cookie')){
    const c=res.headers.get('set-cookie')
    assert.match(c,/Secure; HttpOnly/)
    cookie=c.split(';')[0]
  }
  return res.json()
}
try{
 await start()
 const page=await (await fetch(base)).text()
 assert.ok(!page.includes('激活码')&&page.includes('管理员登录'))
 assert.ok(!page.includes(phrase)&&!page.includes(resetHash))
 assert.deepEqual(await api({action:'login',password:'admin'}),{})
 assert.equal((await api()).admin,true)
 const p=crypto.randomUUID()
 assert.deepEqual(await api({action:'password',password:'admin',newpass:p}),{})
 const key=crypto.randomUUID()
 const booking={action:'book',day:'2099-04-20',start:540,end:600,person:'测试',note:'示例',device:1}
 assert.deepEqual(await api(booking,key),{id:1,review:'pending'})
 assert.equal((await api()).bookings[0].review,'pending')
 // The previous release already made a snapshot before the next booking.
 const earlier=new DatabaseSync(source,{readOnly:true})
 try{earlier.prepare('VACUUM INTO ?').run(previousSnapshot)}
 finally{earlier.close()}
 const previousHash=fingerprint(previousSnapshot)
 assert.equal(JSON.parse(inspect(previousSnapshot).data).bookings.length,1)
 assert.deepEqual(await api({...booking,start:600,end:660}),{id:2,review:'approved'})
 await stop()
 assert.ok(!existsSync(snapshot))
 const before=inspect(source)
 cookie=''
 await start()
 assert.equal(statSync(snapshot).mode&0o777,0o600)
 assert.equal(fingerprint(previousSnapshot),previousHash)
 const backup=inspect(snapshot)
 const saved=JSON.parse(backup.data)
 assert.ok(saved.pass&&saved.salt)
 assert.deepEqual(saved.bookings.map(b=>b.review),['pending','approved'])
 assert.ok(backup.rev===before.rev&&backup.data===before.data)
 const live=inspect(source)
 assert.ok(live.rev===before.rev&&live.data===before.data)
 const originalBackup=fingerprint(snapshot)
 const state=await api()
 assert.equal(state.bookings.length,1)
 assert.equal(state.bookings[0].id,2)
 const pending=(await api(undefined,key)).bookings[0]
 assert.equal(pending.mine,true)
 assert.equal(pending.review,'pending')
 assert.equal(pending.note,booking.note)
 assert.match(await api({action:'approve',id:1},key),/登录/)
 assert.match(await api({action:'login',password:'admin'}),/密码/)
 assert.deepEqual(await api({action:'login',password:p}),{})
 assert.equal((await api()).bookings[0].note,'示例')
 assert.deepEqual(await api({action:'approve',id:1}),{})
 assert.deepEqual(await api({action:'logout'}),{})
 await stop()
 await start()
 const approved=(await api()).bookings[0]
 assert.equal(approved.review,'approved')
 assert.equal(approved.note,'')
 assert.equal(approved.person,'测**')
 assert.equal((await api(undefined,key)).bookings[0].note,booking.note)
 assert.equal((await api()).admin,false)
 // Test a full recovery through the running service without using a real reset phrase.
 assert.deepEqual(await api({action:'login',password:p}),{})
 const oldCookie=cookie
 const reset={action:'reset',phrase,newpass:crypto.randomUUID()}
 const crossSite=await fetch(base+'/api',{method:'POST',headers:{
  'Content-Type':'application/json',Origin:'https://other.example.org',Cookie:oldCookie
 },body:JSON.stringify(reset)})
 assert.equal(crossSite.status,403)
 assert.match(await api({...reset,phrase:'invalid'},key),/口令不正确/)
 assert.equal((await api()).admin,true)
 assert.deepEqual(await api(reset,key),{})
 assert.equal((await api()).admin,false)
 cookie=oldCookie
 assert.equal((await api()).admin,false)
 assert.match(await api({action:'cancel',id:approved.id}),/登录/)
 await stop()
 cookie=''
 await start()
 assert.match(await api({action:'login',password:p}),/密码不正确/)
 assert.deepEqual(await api({action:'login',password:reset.newpass}),{})
 const restored=await api()
 assert.equal(restored.admin,true)
 assert.equal(restored.bookings[0].review,'approved')
 assert.equal(restored.bookings[0].note,booking.note)
 assert.ok(!JSON.stringify(restored).includes(resetHash))
 assert.deepEqual(await api({action:'logout'}),{})
 assert.equal(fingerprint(snapshot),originalBackup)
 assert.equal(fingerprint(previousSnapshot),previousHash)
 assert.ok(inspect(source).rev>backup.rev)
 assert.equal(statSync(snapshot).mode&0o777,0o600)
 console.log('HTTP, password reset, SQLite persistence and snapshot checks passed')
}finally{
 await stop()
 rmSync(temp,{recursive:true})
}
