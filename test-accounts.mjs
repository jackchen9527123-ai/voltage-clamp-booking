import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {connect} from './database.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

// Exercise the same worker and SQLite implementation as the server in isolation.
// Requests are passed in-process. No mail transport or HTTP listener is started.
const directory=mkdtempSync(join(tmpdir(),'clamp-accounts-'))
const file=join(directory,'bookings.sqlite'),backup=file+'.pre-accounts.bak'
const day='2032-05-18',clock=Date.now
let env,now=Date.parse(day+'T09:59:00+08:00')
const phone='13800138000',otherPhone='13900139000',username='小林_Lab-1'
const password=randomUUID(),newpass=randomUUID()
const register={action:'register',username,password,phone}
const login={action:'userLogin',username,password}
const book={action:'book',person:'林晓',phone,device:1,day,start:600,end:630,note:'内部预约说明'}
const download={action:'exportBookings',scope:'mine',from:'2032-05-01',to:'2032-05-31'}
const link={action:'linkBooking',id:1,username}
const key=randomUUID(),oldOwner=createHash('sha256').update('booking:'+key).digest('hex')
const oldBooking={id:1,person:book.person,phone,device:1,day:'2032-05-16',start:540,end:600,
 ownerHash:oldOwner,review:'approved',note:'旧记录说明'}
const oldData=JSON.stringify({devices:[],bookings:[oldBooking,
 {...oldBooking,id:2,day:'2032-05-17',review:'rejected',reason:'旧驳回原因'},
 {...oldBooking,id:3,day:'2032-05-15',review:'rejected',phone:undefined,ownerHash:undefined}],sessions:{},fails:0})
const photo=Buffer.from([255,216,42,255,217])
const fingerprint=()=>createHash('sha256').update(readFileSync(backup)).digest('hex')
const row=(state,id)=>state.bookings.find(b=>b.id===id)
const occupied=({device,day,start,end})=>({device,day,start,end,review:'approved',mine:false})
const read=id=>({action:'readFeedback',id})

function seedLegacy(){
 const db=new DatabaseSync(file)
 try{
  db.exec(readFileSync('drizzle/0000.sql','utf8'))
  db.exec(`CREATE TABLE booking_feedback(booking INTEGER PRIMARY KEY,normal INTEGER NOT NULL,
   note TEXT NOT NULL,submitted INTEGER NOT NULL,photo BLOB NOT NULL);
   CREATE TABLE mail_bindings(owner TEXT PRIMARY KEY,email TEXT NOT NULL,token TEXT UNIQUE NOT NULL);`)
  db.prepare('INSERT INTO state VALUES(1,7,?)').run(oldData)
  db.prepare('INSERT INTO booking_feedback VALUES(1,0,?,?,?)').run('旧反馈',now-86400000,photo)
  db.prepare('INSERT INTO mail_bindings VALUES(?,?,?)').run(oldOwner,'before@example.invalid',randomUUID())
 }finally{db.close()}
}
function inspectBackup(){
 assert.equal(statSync(backup).mode&0o077,0)
 const db=new DatabaseSync(backup,{readOnly:true})
 try{
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(db.prepare('SELECT data FROM state WHERE rev=7').get().data,oldData)
  assert.deepEqual(Buffer.from(db.prepare('SELECT photo FROM booking_feedback').get().photo),photo)
  assert.equal(db.prepare('SELECT owner FROM mail_bindings').get().owner,oldOwner)
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='accounts'").get(),undefined)
 }finally{db.close()}
}

function browser(initial='',legacyKey){
 let cookie=initial
 async function request(data,allowed=true){
  const headers={Cookie:cookie,'Content-Type':'application/json'}
  if(legacyKey)headers['X-Booking-Key']=legacyKey
  const route=['submitFeedback','readFeedback'].includes(data?.action)?'/api/feedback':'/api'
  const r=await app.fetch(new Request('https://example.invalid'+route,{
   method:data?'POST':'GET',headers,body:JSON.stringify(data)
  }),env)
  const value=await r.json()
  assert.equal(r.headers.get('cache-control'),'no-store')
  if(allowed!==null)assert.equal(r.ok,allowed,data?.action+' returned '+r.status+(r.ok?'':' '+value))
  if(!r.ok){
   assert.ok(r.status>=400&&r.status<500)
   assert.equal(typeof value,'string')
  }
  const json=JSON.stringify(value)
  assert.doesNotMatch(json,/ownerHash|passwordHash|sqlite/i)
  for(const secret of [password,newpass,oldOwner])assert.ok(!json.includes(secret))
  if(r.headers.has('set-cookie')){
   const token=r.headers.get('set-cookie')
   for(const attr of ['Secure','HttpOnly','SameSite=Strict','Path=/'])assert.ok(token.includes(attr))
   cookie=token.split(';')[0]
  }
  return value
 }
 request.cookie=()=>cookie
 return request
}

Date.now=()=>now
try{
 seedLegacy()
 env=connect(file)
 inspectBackup()
 const saved=fingerprint()
 const guest=browser('',key),alice=browser(),bob=browser(),admin=browser()
 const records=()=>JSON.parse(env.DB.prepare('SELECT data FROM state').first().data).bookings
 assert.deepEqual(records(),JSON.parse(oldData).bookings)
 const before=await guest()
 assert.equal(before.user,null)
 assert.equal(before.mail.applicant,'')
 assert.deepEqual(before.bookings,[occupied(oldBooking)])
 for(const action of [book,download,read(1),link,{action:'mailUnbind',scope:'applicant'}]){
  await guest({...action,ownerHash:oldOwner,admin:true,mine:true,username},false)
 }
 assert.deepEqual(records(),JSON.parse(oldData).bookings)
 for(const invalid of [{username:'一'},{username:'a'.repeat(25)},{username:'a<b>'},
  {username:'ＡＤＭＩＮ'},{username:'管理员'},{username:phone},
  {phone:'123'},{phone:null},{password:'1234567'},{password:'x'.repeat(129)}]){
  await guest({...register,...invalid},false)
 }
 await alice({...register,phone:'+86 138-0013-8000',admin:true,ownerHash:oldOwner})
 const profile={username,phone,disabled:false}
 const first=await alice()
 assert.deepEqual(first.user,profile)
 assert.equal(first.admin,false)
 assert.equal(first.mail.applicant,'')
 assert.deepEqual(first.bookings,before.bookings)
 assert.deepEqual((await alice(download)).rows,[])
 await alice(read(1),false)
 await alice(link,false)
 await guest({...register,username:username.toLowerCase(),phone:otherPhone},false)
 await guest({...register,username:'Test2',phone:'0086'+phone},false)
 assert.equal((await guest()).user,null)
 await bob({...register,username:'Test2',phone:otherPhone})
 const primary=env.DB.prepare('SELECT salt,hash FROM accounts ORDER BY phone LIMIT 1').first()
 const secondary=env.DB.prepare('SELECT salt,hash FROM accounts ORDER BY phone DESC LIMIT 1').first()
 assert.ok(primary.salt&&primary.hash)
 assert.notDeepEqual(primary.salt,secondary.salt)
 assert.notDeepEqual(primary.hash,secondary.hash)
 assert.ok(!readFileSync(file).includes(Buffer.from(password)))
 const opaque=alice.cookie().split('=')[1]
 assert.ok(opaque&&!readFileSync(file).includes(Buffer.from(opaque)))

 // The old key and a matching registered phone are insufficient. Only an
 // administrator can assign a single checked booking, including its report.
 await admin({action:'login',password:'admin'})
 assert.equal((await admin()).user,null)
 await admin(login,false)
 await alice({action:'login',password:'admin'},false)
 assert.equal((await alice()).admin,false)
 assert.deepEqual((await alice()).user,profile)
 assert.equal((await admin()).admin,true)
 await admin({...link,username:'Test2'},false)
 await admin(link)
 assert.equal(row(await admin(),1).username,username)
 assert.equal(row(await alice(),1).mine,true)
 assert.deepEqual((await alice()).bookings.map(b=>b.id),[1])
 assert.equal((await alice(read(1))).note,'旧反馈')
 assert.equal((await alice(read(1))).photo,'data:image/jpeg;base64,'+photo.toString('base64'))
 assert.equal((await alice()).mail.applicant,'')
 await admin({...link,username:'Test2'},false)
 await admin(link,false)
 await bob(read(1),false)
 assert.deepEqual((await bob(download)).rows,[])
 const missing={...link,id:3,username:'Test2'}
 await admin(missing,false)
 await admin({...missing,phone},false)
 await admin({...missing,phone:otherPhone})
 assert.equal(row(await bob(),3).mine,true)
 assert.equal(row(await bob(),3).phone,otherPhone)
 assert.deepEqual((await alice()).bookings.map(b=>b.id),[1])

 const tablet=browser('',randomUUID())
 await tablet({...login,password:'wrong password'},false)
 assert.equal((await tablet()).user,null)
 await tablet({...login,username:phone})
 assert.deepEqual((await tablet()).user,profile)
 // Verified bindings belong to the account, including on a second device.
 env.DB.prepare('INSERT INTO mail_bindings SELECT owner,?,? FROM accounts WHERE phone=?')
  .bind('after@example.invalid',randomUUID(),phone).run()
 assert.equal((await tablet()).mail.applicant,'after@example.invalid')
 assert.equal((await alice()).mail.applicant,'after@example.invalid')
 assert.equal((await guest()).mail.applicant,'')
 assert.equal((await bob()).mail.applicant,'')
 await alice({...book,phone:otherPhone},false)
 await alice({...book,person:'abc123'},false)
 await bob({...book,username,ownerHash:oldOwner},false)
 await admin(book,false)
 await admin({...book,username:'Test2'},false)
 const {id,review}=await alice({...book,admin:true,review:'approved',ownerHash:oldOwner})
 assert.equal(review,'pending')
 assert.equal(row(await admin(),id).username,username)
 assert.equal(row(await tablet(),id).note,book.note)
 assert.deepEqual((await bob()).bookings.filter(b=>!b.mine),[occupied(oldBooking)])
 await tablet({action:'approve',id},false)
 await admin({action:'approve',id})
 await admin({...book,id,phone:otherPhone},false)
 assert.deepEqual((await guest()).bookings,[occupied(oldBooking),occupied(book)])
 for(const api of [guest,bob])await api({action:'bookingPhone',id},false)
 const scheduled=await admin({...book,username:'Test2',person:'陈雨',phone:otherPhone,start:660,end:690})
 assert.equal(row(await bob(),scheduled.id).mine,true)
 assert.deepEqual((await alice()).bookings.filter(b=>!b.mine),[occupied({...book,start:660,end:690})])
 await alice({action:'bookingPhone',id:scheduled.id},false)

 now=Date.parse(day+'T10:30:00+08:00')
 const later={...book,start:720,end:750}
 await tablet(later,false)
 const report={action:'submitFeedback',id,normal:true,note:'状态良好'}
 await bob(report,false)
 await tablet(report)
 assert.equal((await alice(read(id))).note,report.note)
 const rows=(await alice(download)).rows
 assert.deepEqual(rows.map(r=>r.id),[1,id])
 assert.deepEqual(rows.map(r=>r.feedbackNote),['旧反馈',report.note])
 const next=await alice(later)
 assert.equal(next.review,'pending')
 const updated=(await tablet(download)).rows
 assert.deepEqual(updated.map(r=>r.id),[1,id,next.id])
 await alice({...download,scope:'admin'},false)

 // Signing out revokes this device. A password change revokes all previous
 // sessions, even when the same browser presents a previously issued cookie.
 const replay=browser(tablet.cookie())
 await tablet({action:'userLogout'})
 assert.equal((await replay()).user,null)
 await replay(download,false)
 assert.deepEqual((await alice()).user,profile)
 await tablet({...login,username:username.toLowerCase()})
 const prior=browser(alice.cookie())
 await alice({action:'userPassword',password:'wrong password',newpass},false)
 assert.deepEqual((await tablet()).user,profile)
 await alice({action:'userPassword',password,newpass})
 assert.deepEqual((await alice()).user,profile)
 assert.equal((await prior()).user,null)
 assert.equal((await tablet()).user,null)
 await tablet(login,false)
 env.DB.close()
 env=null
 env=connect(file)
 assert.equal(fingerprint(),saved)
 await tablet({...login,password:newpass})
 assert.deepEqual((await tablet(download)).rows,updated)
 assert.equal((await tablet(read(1))).note,'旧反馈')
 // Duplicate concurrent registrations cannot create two accounts for one phone.
 const contenders=[browser(),browser()]
 const outcomes=await Promise.all(contenders.map((api,i)=>
  api({...register,username:'同号'+i,phone:'13600136000'},null)))
 assert.equal(outcomes.filter(result=>typeof result==='string').length,1)
 const clients=await Promise.all(contenders.map(api=>api()))
 assert.equal(clients.filter(result=>result.user?.phone==='13600136000').length,1)
 now+=31*86400000
 assert.equal((await tablet()).user,null)
 await tablet(download,false)
 console.log('Account migration, registration, identity checks, device sessions and private records passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(directory,{force:true,recursive:true})
}
