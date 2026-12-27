import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,renameSync,rmSync,statSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {connect} from './database.mjs'
const temp=mkdtempSync('./data-test-')
const source=temp+'/bookings.sqlite'
const previousSuffixes=['.pre-mailjet.bak','.pre-emailjs.bak','.pre-email-recovery.bak','.pre-booking-contact.bak']
const previousSnapshots=previousSuffixes.map(s=>source+s)
const suffix='.pre-mail-quota.bak'
const snapshot=source+suffix
const quotaTables=['mail_usage','mail_quota_state']
const email='admin@example.invalid'
const adminToken=crypto.randomUUID()
function inspect(file){
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    const row=db.prepare('SELECT rev,data FROM state WHERE id=1').get()
    const table=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
    const bindings=table.get('mail_bindings')
      ?db.prepare('SELECT owner,email,token FROM mail_bindings ORDER BY owner').all():null
    const paused=table.get('mail_paused')?db.prepare('SELECT owner FROM mail_paused ORDER BY owner').all():null
    const quota=quotaTables.filter(name=>table.get(name))
    const queue=table.get('mail_outbox')?db.prepare('SELECT * FROM mail_outbox ORDER BY rowid').all():null
    return {...row,bindings,paused,queue,quota}
  }finally{db.close()}
}
function fingerprint(file){
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}
function checkLegacyUpgrade({rev,data}){
  const legacy=temp+'/legacy.sqlite'
  const db=new DatabaseSync(legacy)
  try{
    db.exec(readFileSync('drizzle/0000.sql','utf8'))
    db.prepare('INSERT INTO state VALUES(1,?,?)').run(rev,data)
  }finally{db.close()}
  const before=inspect(legacy)
  connect(legacy).DB.close()
  // Mail schema initialization must occur after the snapshot.
  assert.deepEqual(inspect(legacy+suffix),before)
  assert.deepEqual(inspect(legacy).bindings,[])
  assert.deepEqual(inspect(legacy).quota,quotaTables)
  for(const previous of previousSuffixes)assert.ok(!existsSync(legacy+previous))
}
function checkFailedUpgrade(){
  const invalid=temp+'/invalid.sqlite'
  const db=new DatabaseSync(invalid)
  try{
    db.exec(readFileSync('drizzle/0000.sql','utf8'))
    db.prepare('INSERT INTO state VALUES(1,1,?)').run('{"private":"'+email+'"')
  }finally{db.close()}
  const hash=fingerprint(invalid)
  assert.throws(()=>connect(invalid),{message:'Invalid booking state'})
  assert.equal(fingerprint(invalid),hash)
  assert.ok(!existsSync(invalid+suffix))
  // An invalid existing snapshot also blocks migration and is never overwritten.
  renameSync(invalid,invalid+suffix)
  const valid=new DatabaseSync(invalid)
  try{
    valid.exec(readFileSync('drizzle/0000.sql','utf8'))
    valid.prepare('INSERT INTO state VALUES(1,1,?)').run('{"bookings":[],"devices":[],"sessions":{}}')
  }finally{valid.close()}
  const before=fingerprint(invalid)
  assert.throws(()=>connect(invalid),{message:'Invalid booking state'})
  assert.equal(fingerprint(invalid),before)
  assert.equal(fingerprint(invalid+suffix),hash)
}
const phrase=crypto.randomUUID()
const resetHash=createHash('sha256').update(phrase).digest('hex')
let child,base,cookie='',log=''
async function start(){
  // Isolate the service from any real mail configuration in the parent process.
  log=''
  child=fork('server.mjs',{stdio:['ignore','pipe','inherit','ipc'],
    env:{RESET_SHA256:resetHash,DATA_DIR:temp,PORT:'0',HOST:'127.0.0.1'}})
  child.stdout.setEncoding('utf8').on('data',chunk=>{log+=chunk})
  const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>[null])])
  assert.ok(port)
  base='http://127.0.0.1:'+port
}
async function stop(){
  if(child&&child.exitCode===null&&child.signalCode===null){
    const done=once(child,'close')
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
  const result=await res.json()
  assert.equal(typeof result==='string',!res.ok)
  return result
}
try{
 checkFailedUpgrade()
 await start()
 const page=await (await fetch(base)).text()
 assert.ok(!page.includes('激活码')&&page.includes('管理员登录'))
 assert.ok(!page.includes(phrase)&&!page.includes(resetHash))
 assert.deepEqual(await api({action:'login',password:'admin'}),{})
 assert.equal((await api()).admin,true)
 const p=crypto.randomUUID()
 assert.deepEqual(await api({action:'password',password:'admin',newpass:p}),{})
 const key=crypto.randomUUID()
 const booking={action:'book',day:'2099-04-20',start:540,end:600,person:'测试',phone:'13800138000',note:'示例',device:1}
 assert.deepEqual(await api(booking,key),{id:1,review:'pending'})
 assert.equal((await api()).bookings[0].review,'pending')
 // The previous releases made these snapshots before the next booking.
 const earlier=new DatabaseSync(source,{readOnly:true})
 try{
   for(const previous of previousSnapshots){
     assert.ok(!existsSync(previous))
     earlier.prepare('VACUUM INTO ?').run(previous)
   }
 }
 finally{earlier.close()}
 const previousHashes=previousSnapshots.map(fingerprint)
 assert.equal(JSON.parse(inspect(previousSnapshots[0]).data).bookings.length,1)
 assert.deepEqual(await api({...booking,start:600,end:660}),{id:2,review:'approved'})
 await stop()
 assert.ok(!existsSync(snapshot))
 // Simulate a deployment with existing verified administrator and applicant addresses.
 const existing=new DatabaseSync(source)
 try{
   // Restore the previous release's schema in this synthetic database.
   for(const table of quotaTables)existing.exec('DROP TABLE '+table)
   const bind=existing.prepare('INSERT INTO mail_bindings(owner,email,token) VALUES(?,?,?)')
   bind.run('admin',email,adminToken)
   const applicant=createHash('sha256').update('booking:'+key).digest('hex')
   bind.run(applicant,'applicant@example.invalid',crypto.randomUUID())
   existing.exec("INSERT INTO mail_paused VALUES('admin')")
   existing.prepare(`INSERT INTO mail_outbox(id,booking,review,owner,day,start,end,due)
     VALUES(?,2,'approved',?,?,?,?,?)`).run(crypto.randomUUID(),applicant,booking.day,600,660,Date.now())
 }finally{existing.close()}
 const before=inspect(source)
 checkLegacyUpgrade(before)
 cookie=''
 await start()
 assert.equal(statSync(snapshot).mode&0o777,0o600)
 assert.deepEqual(previousSnapshots.map(fingerprint),previousHashes)
 const backup=inspect(snapshot)
 const saved=JSON.parse(backup.data)
 assert.ok(saved.pass&&saved.salt)
 assert.deepEqual(saved.bookings.map(b=>b.review),['pending','approved'])
 assert.ok(saved.bookings.every(b=>b.person===booking.person&&b.phone===booking.phone))
 assert.equal(backup.bindings.length,2)
 assert.deepEqual(backup.paused.map(p=>p.owner),['admin'])
 assert.equal(backup.queue.length,1)
 assert.deepEqual(backup.quota,[])
 assert.deepEqual(backup,before)
 assert.deepEqual(inspect(source),{...before,quota:quotaTables})
 const originalBackup=fingerprint(snapshot)
 const state=await api()
 assert.equal(state.mail.admin,'')
 assert.equal((await api(undefined,key)).mail.applicant,'applicant@example.invalid')
 assert.equal(state.bookings.length,1)
 assert.equal(state.bookings[0].id,2)
 assert.ok(!('phone' in state.bookings[0]))
 assert.ok(!JSON.stringify(state).includes(booking.phone))
 const pending=(await api(undefined,key)).bookings[0]
 assert.equal(pending.mine,true)
 assert.equal(pending.review,'pending')
 assert.equal(pending.note,booking.note)
 assert.equal(pending.phone,booking.phone)
 assert.match(await api({action:'approve',id:1},key),/登录/)
 assert.match(await api({action:'login',password:'admin'}),/密码/)
 assert.deepEqual(await api({action:'login',password:p}),{})
 assert.equal((await api()).mail.admin,email)
 assert.equal((await api()).mail.paused,true)
 assert.deepEqual(await api({action:'mailPause',scope:'admin',paused:false}),{})
 assert.equal((await api()).mail.paused,false)
 assert.equal((await api()).bookings[0].note,'示例')
 assert.deepEqual(await api({action:'approve',id:1}),{})
 assert.deepEqual(await api({action:'logout'}),{})
 // An existing unsubscribe link now pauses alerts without deleting recovery access.
 assert.deepEqual(await api({action:'mailUnsubscribe',token:adminToken}),{})
 await stop()
 assert.match(log,/^PRE_MAIL_QUOTA_BACKUP_OK ADMIN_BOUND=true BOOKINGS=2$/m)
 for(const value of [email,'applicant@example.invalid',adminToken,phrase,resetHash,key,booking.phone,booking.person,booking.note])assert.ok(!log.includes(value))
 await start()
 const approved=(await api()).bookings[0]
 assert.equal(approved.review,'approved')
 assert.equal(approved.note,'')
 assert.equal(approved.person,booking.person)
 assert.ok(!('phone' in approved))
 assert.equal((await api(undefined,key)).bookings[0].note,booking.note)
 assert.equal((await api(undefined,key)).bookings[0].phone,booking.phone)
 assert.equal((await api()).admin,false)
 // A leftover deployment secret cannot re-enable the old reset endpoint.
 assert.deepEqual(await api({action:'login',password:p}),{})
 const paused=(await api()).mail
 assert.equal(paused.admin,email)
 assert.equal(paused.paused,true)
 assert.equal(typeof await api({action:'mailUnbind',scope:'admin'}),'string')
 const oldCookie=cookie
 const reset={action:'reset',phrase,newpass:crypto.randomUUID()}
 const crossSite=await fetch(base+'/api',{method:'POST',headers:{
  'Content-Type':'application/json',Origin:'https://other.example.org',Cookie:oldCookie
 },body:JSON.stringify(reset)})
 assert.equal(crossSite.status,403)
 assert.equal(typeof await api(reset,key),'string')
 const request=await api({action:'resetCode',email},key)
 if(typeof request==='string')assert.match(request,/邮件|邮箱|发信|配置/)
 else assert.deepEqual(request,{})
 assert.ok(!JSON.stringify(request).includes(email))
 assert.equal(cookie,oldCookie)
 assert.equal((await api()).admin,true)
 assert.match(await api({action:'cancel',id:approved.id},key),/登录/)
 await stop()
 assert.doesNotMatch(log,/PRE_MAIL_QUOTA_BACKUP_OK/)
 cookie=''
 await start()
 assert.match(await api({action:'login',password:reset.newpass}),/密码不正确/)
 assert.deepEqual(await api({action:'login',password:p}),{})
 const restored=await api()
 assert.equal(restored.admin,true)
 assert.equal(restored.bookings[0].review,'approved')
 assert.equal(restored.bookings[0].note,booking.note)
 assert.equal(restored.bookings[0].phone,booking.phone)
 assert.equal(restored.mail.admin,email)
 assert.equal(restored.mail.paused,true)
 assert.deepEqual(await api({action:'mailPause',scope:'admin',paused:false}),{})
 assert.equal((await api()).mail.paused,false)
 assert.ok(!JSON.stringify(restored).includes(resetHash))
 assert.deepEqual(await api({action:'logout'}),{})
 assert.equal(fingerprint(snapshot),originalBackup)
 assert.deepEqual(previousSnapshots.map(fingerprint),previousHashes)
 assert.deepEqual(inspect(source).bindings,before.bindings)
 assert.ok(inspect(source).rev>backup.rev)
 assert.equal(statSync(snapshot).mode&0o777,0o600)
 console.log('HTTP, legacy reset rejection, SQLite persistence and snapshot checks passed')
}finally{
 await stop()
 rmSync(temp,{recursive:true})
}
