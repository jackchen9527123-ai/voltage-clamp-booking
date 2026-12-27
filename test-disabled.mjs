import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {connect} from './database.mjs'
import {register,ownerFor} from './test-utils.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

// Exercise a real, isolated database without starting the mail sender.
const dir=mkdtempSync(join(tmpdir(),'clamp-disabled-'))
const file=join(dir,'bookings.sqlite'),clock=Date.now
const day='2032-05-18',username='实验员甲',phone='13800138000'
const other=username+'乙',otherPhone='13900139000'
let now=Date.parse(day+'T08:00:00+08:00'),env
const toggle=disabled=>({action:'adminSetDisabled',username,disabled})
const booking=start=>({action:'book',day,device:1,start,end:start+30,person:'李明',phone,note:'测试记录'})
const approve=id=>({action:'approve',id})
const download={action:'exportBookings',scope:'mine',from:day,to:day}
const history=()=>JSON.parse(env.DB.prepare('SELECT data FROM state').first().data).bookings
const queued=()=>env.DB.prepare('SELECT count(*) AS n FROM mail_outbox').first().n
const directory=async api=>(await api({action:'adminUsers'})).users

function client(initial=''){
 let cookie=initial
 async function request(x,allowed=true){
  const path=['readFeedback','submitFeedback'].includes(x?.action)?'/api/feedback':'/api'
  const res=await app.fetch(new Request('https://example.invalid'+path,{
   method:x?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(x)
  }),env)
  const data=await res.json()
  assert.equal(res.ok,allowed,x?.action+' returned '+res.status+(res.ok?'':' '+data))
  if(!res.ok){
   assert.ok(res.status>=400&&res.status<500)
   assert.equal(typeof data,'string')
   assert.ok(!data.includes(phone))
  }
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return data
 }
 request.cookie=()=>cookie
 return request
}

Date.now=()=>now
try{
 env=connect(file)
 const guest=client(),admin=client(),alice=client(),tablet=client(),bob=client()
 const login={action:'login',password:'admin'}
 await admin(login)
 const stale=client(admin.cookie())
 await admin({action:'logout'})
 await admin(login)
 const originalLogin=await register(alice,username,phone)
 await tablet(originalLogin)
 await register(bob,other,otherPhone)
 assert.ok((await directory(admin)).every(user=>user.disabled===false))
 for(const api of [guest,alice,bob,stale])await api({...toggle(true),admin:true},false)
 for(const value of [null,undefined,'true','false',1,0,[],{}])await admin(toggle(value),false)
 for(const name of ['','管理员','不存在',null])await admin({...toggle(true),username:name},false)
 assert.equal((await alice()).user.disabled,false)

 const first=await alice(booking(510)),later=await tablet(booking(660))
 const cancelable=await alice(booking(720))
 for(const slot of [first,later,cancelable])await admin(approve(slot.id))
 const pending=await alice(booking(780)),rejectable=await alice(booking(840))
 const otherOwner=ownerFor(env,other)
 for(const owner of ['admin',ownerFor(env,username)])env.DB.prepare('INSERT INTO mail_bindings VALUES (?,?,?)')
  .bind(owner,owner+'@example.invalid',crypto.randomUUID()).run()
 const before=history(),sheet=await alice(download),publicList=(await guest()).bookings
 // Open an isolated copy of the previous schema with real sessions and pending rows.
 env.DB.prepare('DROP TABLE booking_blocks').bind().run()
 env.DB.close()
 env=connect(file)
 const backup=new DatabaseSync(file+'.pre-permissions.bak',{readOnly:true})
 try{
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(backup.prepare('SELECT count(*) AS n FROM accounts').get().n,2)
  assert.deepEqual(JSON.parse(backup.prepare('SELECT data FROM state').get().data).bookings,before)
  assert.equal(backup.prepare("SELECT name FROM sqlite_schema WHERE name='booking_blocks'").get(),undefined)
 }finally{backup.close()}
 assert.ok((await directory(admin)).every(u=>u.disabled===false))
 const manual={disabled:true,disabledReason:'',disabledUntil:null}
 assert.deepEqual(await admin(toggle(true)),manual)

 // Reproduce the original two-column table and a real restriction. Its user
 // must remain blocked indefinitely when upgrading, without affecting anyone else.
 const aliceOwner=ownerFor(env,username)
 env.DB.prepare('DROP TABLE booking_blocks').bind().run()
 env.DB.prepare(`CREATE TABLE booking_blocks (
   owner TEXT PRIMARY KEY NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
   since INTEGER NOT NULL
 )`).bind().run()
 env.DB.prepare('INSERT INTO booking_blocks VALUES (?,?)').bind(aliceOwner,now).run()
 env.DB.close()
 env=connect(file)
 const old=new DatabaseSync(file+'.pre-expiry.bak',{readOnly:true})
 try{
  assert.equal(old.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual({...old.prepare('SELECT * FROM booking_blocks').get()},{owner:aliceOwner,since:now})
  assert.deepEqual(JSON.parse(old.prepare('SELECT data FROM state').get().data).bookings,before)
 }finally{old.close()}
 assert.deepEqual((await alice()).user,{username,phone,...manual})
 assert.deepEqual((await directory(admin)).find(u=>u.username===username),{username,phone,...manual,bookingCount:5})
 for(const api of [guest,alice,bob,stale])await api({...toggle(false),admin:true},false)
 const users=await directory(admin)
 assert.equal(users.find(u=>u.username===username).disabled,true)
 assert.equal(users.find(u=>u.username===username).bookingCount,5)
 assert.equal(users.find(u=>u.username===other).disabled,false)
 assert.equal((await bob()).user.disabled,false)
 assert.deepEqual((await guest()).bookings,publicList)
 assert.deepEqual((await bob()).bookings,publicList)
 assert.ok((await admin()).bookings.every(b=>b.bookingDisabled===true))
 for(const api of [alice,tablet]){
  assert.equal((await api()).user.disabled,true)
  assert.deepEqual(await api(download),sheet)
  await api({...booking(900),disabled:false,admin:true,username:other,ownerHash:otherOwner},false)
  await api({...booking(900),phone:otherPhone,username:other},false)
 }
 await admin({...booking(900),username},false)
 await admin({...booking(900),id:later.id},false)
 await admin(approve(pending.id),false)
 assert.deepEqual(history(),before)
 assert.equal(queued(),0)

 env.DB.close()
 env=connect(file)
 assert.equal((await tablet()).user.disabled,true)
 const anotherDevice=client()
 await anotherDevice(originalLogin)
 await anotherDevice(booking(900),false)
 const password=crypto.randomUUID()
 await alice({action:'userPassword',password:originalLogin.password,newpass:password})
 await alice(booking(900),false)
 const {temporaryPassword}=await admin({action:'adminResetUser',username,password:'admin'})
 const newpass=crypto.randomUUID()
 await alice({...originalLogin,password:temporaryPassword,newpass})
 assert.equal((await alice()).user.disabled,true)
 await alice(booking(900),false)
 assert.deepEqual(history(),before)
 assert.equal(queued(),0)

 // A restriction does not erase the existing schedule. The administrator can
 // still explicitly cancel or reject, and another account can use a free slot.
 await admin({action:'cancel',id:cancelable.id})
 await admin({action:'reject',id:rejectable.id,reason:'申请人撤回'})
 const separate=await bob({...booking(930),phone:otherPhone})
 await admin(approve(separate.id))
 assert.equal((await alice(download)).rows.length,5)
 assert.equal((await bob(download)).rows.length,1)

 now=Date.parse(day+'T09:01:00+08:00')
 assert.deepEqual(await admin(toggle(false)),{disabled:false})
 assert.match(await alice(booking(900),false),/反馈/)
 await admin(toggle(true))
 await alice({action:'submitFeedback',id:first.id,normal:true,note:'使用正常'})
 const saved=await alice({action:'readFeedback',id:first.id})
 assert.equal(saved.note,'使用正常')
 await alice(booking(900),false)
 const records=history(),report=await alice(download)
 assert.deepEqual(await admin(toggle(false)),{disabled:false})
 assert.equal((await alice()).user.disabled,false)
 assert.equal((await directory(admin)).find(u=>u.username===username).disabled,false)
 assert.deepEqual(history(),records)
 assert.deepEqual(await alice(download),report)
 assert.deepEqual(await alice({action:'readFeedback',id:first.id}),saved)
 assert.equal((await alice()).mail.applicant,ownerFor(env,username)+'@example.invalid')
 await admin(approve(pending.id))

 // A second connection disables the account between validation and commit.
 // Neither the booking nor a delivery job may escape the final write guard.
 const concurrent=connect(file),commit=env.mail.commit
 const baseline=history(),outbox=queued()
 try{
  env.mail.commit=(write,events)=>{
   const {rev}=concurrent.DB.prepare('SELECT rev FROM state WHERE id=1').first()
   concurrent.accounts.setDisabled(username,true,rev,now+60000)
   return commit(write,events)
  }
  assert.match(await alice(booking(900),false),/禁用/)
  assert.equal((await alice()).user.disabled,true)
  assert.deepEqual(history(),baseline)
  assert.equal(queued(),outbox)
 }finally{
  env.mail.commit=commit
  concurrent.DB.close()
 }
 await admin(toggle(false))
 const awaiting=await alice(booking(900))
 assert.equal(awaiting.review,'pending')

 // Rejected settings and edits cannot create a block. Simulate all times on
 // the server, independently of the browser's clock or an active login.
 const timed={...toggle(true),disabledUntil:now+60000,disabledReason:'请补做培训'}
 const edit={...timed,editing:true,disabledReason:'等待培训确认',disabledUntil:now+120000}
 const prior=history(),priorQueue=queued(),priorSheet=await alice(download)
 const bookingCount=prior.filter(b=>b.ownerHash===aliceOwner).length
 for(const disabledUntil of [now,now-1,now+0.5,Number.MAX_VALUE,true,String(now+60000),[],{}]){
  await admin({...timed,disabledUntil},false)
 }
 for(const disabledReason of ['长'.repeat(201),'原因\0截断',null,0,true,[],{}])await admin({...timed,disabledReason},false)
 await admin({...timed,editing:'false'},false)
 await admin(edit,false)
 const enabled={username,phone,disabled:false}
 const profile=async()=>(await directory(admin)).find(u=>u.username===username)
 assert.deepEqual((await alice()).user,enabled)
 assert.deepEqual(await admin({...timed,disabledReason:'  '+timed.disabledReason+'  '}),
  {disabled:true,disabledReason:timed.disabledReason,disabledUntil:timed.disabledUntil})
 // Repeated requests must not silently overwrite a different, active restriction.
 assert.equal((await admin(timed)).disabledUntil,timed.disabledUntil)
 await admin(toggle(true),false)
 assert.equal((await profile()).disabledReason,timed.disabledReason)
 assert.deepEqual(await admin(toggle(false)),{disabled:false})
 await admin(edit,false)
 assert.deepEqual((await alice()).user,enabled)
 await admin({...timed,disabledReason:'长'.repeat(200),disabledUntil:null})
 assert.equal((await profile()).disabledUntil,null)
 const details={disabled:true,disabledReason:edit.disabledReason,disabledUntil:edit.disabledUntil}
 assert.deepEqual(await admin(edit),details)
 for(const api of [guest,bob,alice,stale])await api(edit,false)
 await admin({...edit,disabledUntil:now},false)
 await admin({...edit,disabledReason:'长'.repeat(201)},false)
 assert.deepEqual(await profile(),{username,phone,bookingCount,...details})
 assert.deepEqual((await alice()).user,{username,phone,...details})
 for(const api of [guest,bob]){
  const view=JSON.stringify(await api())
  assert.ok(!view.includes(edit.disabledReason)&&!view.includes(String(edit.disabledUntil)))
  assert.ok(!view.includes('bookingDisabled'))
 }
 assert.deepEqual(await alice(download),priorSheet)
 assert.deepEqual(history(),prior)
 assert.equal(queued(),priorQueue)

 // A saved deadline remains in force through a restart and a new login.
 env.DB.close()
 env=connect(file)
 const fresh=client()
 await fresh({...originalLogin,password:newpass})
 assert.deepEqual((await fresh()).user,{username,phone,...details})
 now=edit.disabledUntil-1
 assert.equal((await profile()).disabled,true)
 assert.equal((await admin()).bookings.find(b=>b.id===awaiting.id).bookingDisabled,true)
 await fresh({...booking(990),disabledUntil:now,disabled:false},false)
 await admin(approve(awaiting.id),false)
 await admin({...booking(990),id:later.id},false)
 await admin({...booking(990),username},false)
 assert.deepEqual(history(),prior)
 assert.equal(queued(),priorQueue)

 // At the exact deadline, no timer, manual unlock, or login is necessary.
 now=edit.disabledUntil
 assert.deepEqual((await fresh()).user,enabled)
 assert.deepEqual(await profile(),{...enabled,bookingCount})
 assert.ok((await admin()).bookings.every(b=>!b.bookingDisabled))
 assert.deepEqual(history(),prior)
 assert.equal(queued(),priorQueue)
 await admin({...edit,disabledUntil:now+60000},false)
 await admin(approve(awaiting.id))
 assert.equal((await alice(booking(990))).review,'pending')
 assert.equal((await admin({...booking(1020),username})).review,'approved')
 await admin({...timed,disabledUntil:now+60000})
 await alice(booking(1050),false)
 now+=60000
 // No preceding GET should be needed to clear an expired restriction.
 assert.equal((await fresh(booking(1050))).review,'pending')
 console.log('Booking restrictions, migration, privacy, persistence, manual unlock and automatic expiry passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(dir,{recursive:true,force:true})
}
