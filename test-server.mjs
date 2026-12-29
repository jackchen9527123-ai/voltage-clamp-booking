import {register} from './test-utils.mjs'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {syncBuiltinESMExports} from 'node:module'
import {mock} from 'node:test'
import fs,{existsSync,mkdtempSync,readFileSync,renameSync,rmSync,statSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {connect} from './database.mjs'
const temp=mkdtempSync('./data-test-')
const source=temp+'/bookings.sqlite'
const previousSuffixes=['.pre-mailjet.bak','.pre-emailjs.bak','.pre-email-recovery.bak','.pre-booking-contact.bak','.pre-mail-quota.bak']
const previousSnapshots=previousSuffixes.map(s=>source+s)
const suffix='.pre-feedback.bak'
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
    const usage=table.get('mail_usage')?db.prepare('SELECT * FROM mail_usage ORDER BY day').all():null
    const cycle=table.get('mail_quota_state')?db.prepare('SELECT * FROM mail_quota_state').get():null
    const feedback=table.get('booking_feedback')?db.prepare('SELECT count(*) AS n FROM booking_feedback').get().n:null
    return {...row,bindings,paused,queue,quota,usage,cycle,feedback}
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
  assert.deepEqual(inspect(legacy+'.pre-accounts.bak'),before)
  assert.deepEqual(inspect(legacy).bindings,[])
  assert.deepEqual(inspect(legacy).quota,quotaTables)
  assert.equal(inspect(legacy).feedback,0)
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
  assert.ok(!existsSync(invalid+'.pre-accounts.bak'))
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
function checkFeedbackStorage(file){
 const photo=Uint8Array.from([255,216,24,42,0,255,217])
 const submittedAt=Date.now(),note='模拟异常记录'
 let env=connect(file)
 const state=()=>env.DB.prepare('SELECT * FROM state').first()
 const report={normal:false,submittedAt,note,photo}
 try{
   const data=JSON.stringify({bookings:[{id:1},{id:2}],devices:[],sessions:{}})
   env.DB.prepare('INSERT INTO state VALUES(1,3,?)').bind(data).run()
   const original=state()
   const {feedback}=env
   assert.equal(feedback.insert(1,false,note,submittedAt,photo,2),false)
   assert.equal(feedback.get(1),undefined)
   assert.equal(feedback.summary().size,0)
   if(file!==':memory:'){
     const lowSpace=mock.method(fs,'statfsSync',()=>({bavail:6144,bsize:4096}))
     syncBuiltinESMExports()
     try{
       assert.throws(()=>feedback.insert(1,false,note,submittedAt,photo,3),/空间不足/)
       assert.equal(feedback.get(1),undefined)
     }finally{
       lowSpace.mock.restore()
       syncBuiltinESMExports()
     }
   }
   assert.equal(feedback.insert(1,false,note,submittedAt,photo,3),true)
   assert.equal(feedback.insert(1,true,'',submittedAt+1,photo,3),false)
   assert.equal(feedback.insert(2,true,'',submittedAt+2,photo,3),true)
   assert.deepEqual(feedback.summary(),new Map([
     [1,{normal:false,submittedAt}],[2,{normal:true,submittedAt:submittedAt+2}]
   ]))
   assert.deepEqual(feedback.get(1),report)
   assert.deepEqual(state(),original)
 }finally{env.DB.close()}
 if(file!==':memory:'){
   env=connect(file)
   try{
     assert.equal(env.feedback.summary().size,2)
     assert.deepEqual(env.feedback.get(1),report)
     assert.equal(state().rev,3)
     // Fresh installations must never copy the accumulated photos on restart.
     assert.ok(!existsSync(file+suffix))
     assert.ok(!existsSync(file+'.pre-accounts.bak'))
   }finally{env.DB.close()}
 }
}
const phrase=crypto.randomUUID()
const resetHash=createHash('sha256').update(phrase).digest('hex')
let child,base,cookie='',applicantCookie='',log=''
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
const adminKey=crypto.randomUUID()
async function api(data,key){
  const res=await fetch(base+'/api',{method:data?'POST':'GET',body:JSON.stringify(data),headers:{Cookie:key?applicantCookie:cookie,Origin:base,'Content-Type':'application/json',...((key||cookie)?{'X-Booking-Key':key||adminKey}:{})}})
  if(res.headers.has('set-cookie')){
    const c=res.headers.get('set-cookie')
    assert.match(c,/Secure; HttpOnly/)
    if(key)applicantCookie=c.split(';')[0]
    else cookie=c.split(';')[0]
  }
  const result=await res.json()
  assert.equal(typeof result==='string',!res.ok)
  return result
}
try{
 checkFailedUpgrade()
 checkFeedbackStorage(':memory:')
 checkFeedbackStorage(temp+'/feedback.sqlite')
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
 assert.match(await api(booking,key),/登录/)
 const credentials=await register(data=>api(data,key),'测试预约人',booking.phone)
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
 assert.deepEqual(await api({...booking,username:credentials.username,start:600,end:660}),{id:2,review:'approved'})
 await stop()
 assert.ok(!existsSync(snapshot))
 // Simulate a deployment with existing verified administrator and applicant addresses.
 const existing=new DatabaseSync(source)
 try{
   // Exercise the feedback snapshot logic while keeping existing account sessions.
   existing.exec("DROP TABLE booking_feedback; INSERT INTO mail_usage VALUES('2026-12-27',7)")
   existing.prepare('UPDATE mail_quota_state SET synced=?,attempted=? WHERE id=1').run(123,122)
   const bind=existing.prepare('INSERT INTO mail_bindings(owner,email,token) VALUES(?,?,?)')
   bind.run('admin',email,adminToken)
   const applicant=existing.prepare('SELECT owner FROM accounts WHERE username=?').get(credentials.username).owner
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
 assert.deepEqual(backup.quota,quotaTables)
 assert.equal(backup.usage[0].used,7)
 assert.equal(backup.cycle.synced,123)
 assert.equal(backup.feedback,null)
 assert.deepEqual(backup,before)
 assert.deepEqual(inspect(source),{...before,feedback:0})
 const originalBackup=fingerprint(snapshot)
 const state=await api()
 assert.equal(state.mail.admin,'')
 assert.equal((await api(undefined,key)).mail.applicant,'applicant@example.invalid')
 applicantCookie=''
 assert.equal((await api(undefined,key)).mail.applicant,'')
 assert.deepEqual(await api(credentials,key),{})
 assert.equal((await api(undefined,key)).mail.applicant,'applicant@example.invalid')
 const occupied={device:booking.device,day:booking.day,start:600,end:660,review:'approved',mine:false}
 assert.deepEqual(state.bookings,[occupied])
 assert.equal(typeof await api({action:'bookingPhone',id:2}),'string')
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
 assert.match(log,/^PRE_FEEDBACK_BACKUP_OK ADMIN_BOUND=true BOOKINGS=2$/m)
 for(const value of [email,'applicant@example.invalid',adminToken,phrase,resetHash,key,credentials.password,booking.phone,booking.person,booking.note])assert.ok(!log.includes(value))
 await start()
 assert.deepEqual((await api()).bookings,[{...occupied,start:booking.start,end:booking.end},occupied])
 const approved=(await api(undefined,key)).bookings[0]
 assert.equal(approved.id,1)
 assert.equal(approved.review,'approved')
 assert.equal(approved.person,booking.person)
 assert.equal(approved.note,booking.note)
 assert.equal(approved.phone,booking.phone)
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
 assert.doesNotMatch(log,/PRE_FEEDBACK_BACKUP_OK/)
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
 console.log('HTTP, legacy reset rejection, feedback storage, SQLite persistence and snapshot checks passed')
}finally{
 await stop()
 rmSync(temp,{recursive:true})
}
