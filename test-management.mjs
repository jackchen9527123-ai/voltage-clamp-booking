import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {connect} from './database.mjs'
import {register,ownerFor} from './test-utils.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

const dir=mkdtempSync(join(tmpdir(),'clamp-management-'))
const file=join(dir,'bookings.sqlite'),clock=Date.now
let env,now=Date.parse('2032-05-20T12:00:00+08:00')
const username='实验员甲',phone='13800138000'
const adminPass=randomUUID(),newpass=randomUUID()
const listing={action:'adminUsers'}
const reset={action:'adminResetUser',username,password:adminPass}
const login=(password,extra={})=>({action:'userLogin',username,password,...extra})
const exportMine={action:'exportBookings',scope:'mine',from:'2032-05-01',to:'2032-05-31'}
const messages=[]
function open(){
 const db=connect(file)
 db.sender={status:()=>({ready:true}),send:async message=>messages.push(message)}
 return db
}
function client(initial=''){
 let cookie=initial
 async function request(x,allowed=true){
  const route=x?.action==='readFeedback'?'/api/feedback':'/api'
  const res=await app.fetch(new Request('https://example.invalid'+route,{
   method:x?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(x)
  }),env)
  const data=await res.json()
  assert.equal(res.headers.get('cache-control'),'no-store')
  if(allowed!==null)assert.equal(res.ok,allowed,x?.action+' returned '+res.status)
  if(!res.ok){
   assert.ok(res.status>=400&&res.status<500)
   assert.equal(typeof data,'string')
   assert.ok(!data.includes(phone))
  }
  if(!res.ok||data.mustChangePassword||['adminUsers','adminResetUser'].includes(x?.action)){
   assert.equal(res.headers.has('set-cookie'),false)
  }
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return data
 }
 request.cookie=()=>cookie
 return request
}

Date.now=()=>now
try{
 env=open()
 const admin=client(),guest=client(),alice=client(),tablet=client(),bob=client()
 await admin({action:'login',password:'admin'})
 const stale=client(admin.cookie())
 await admin({action:'password',password:'admin',newpass:adminPass})
 assert.deepEqual(await admin(listing),{users:[]})
 const oldLogin=await register(alice,username,phone)
 await tablet(oldLogin)
 const second=await register(bob,username+'乙','13900139000')
 await register(client(),'尚未预约','13700137000')
 // Sharing a name or using the phone before registration must not merge histories.
 const owner=ownerFor(env,username),other=ownerFor(env,second.username)
 const first={device:1,person:'同名用户',day:'2032-05-15',start:480,end:510,phone,
  review:'approved',ownerHash:owner,note:'私人备注'}
 const bookings=[{...first,id:1},{...first,id:2,review:'pending',day:'2032-05-28'},
  {...first,id:3,review:'rejected'},{...first,id:4,canceled:true},
  {...first,id:5,review:'pending'},{...first,id:6,ownerHash:other,phone:'13900139000'},
  {...first,id:7,ownerHash:undefined}]
 const row=env.DB.prepare('SELECT rev,data FROM state WHERE id=1').first()
 env.DB.prepare('UPDATE state SET rev=rev+1,data=? WHERE id=1')
  .bind(JSON.stringify({...JSON.parse(row.data),bookings})).run()
 assert.ok(env.feedback.insert(1,false,'仪器异常',now-60000,Buffer.from([255,216,255,217]),row.rev+1))
 env.DB.prepare('INSERT INTO mail_bindings VALUES(?,?,?)').bind(owner,'alice@example.invalid',randomUUID()).run()
 const read={action:'readFeedback',id:1}
 const feedback=await alice(read),history=await alice(exportMine)
 const snapshot=async()=>{
  const {users}=await admin(listing)
  assert.deepEqual(users.sort((a,b)=>a.phone.localeCompare(b.phone)),[
   {username:'尚未预约',phone:'13700137000',bookingCount:0,disabled:false},
   {username,phone,bookingCount:5,disabled:false},
   {username:second.username,phone:'13900139000',bookingCount:1,disabled:false}
  ])
  const view=await admin()
  assert.deepEqual(view.bookings.filter(b=>b.username===username).map(b=>b.id),[1,2,3,4,5])
  assert.deepEqual(view.bookings.filter(b=>b.username===second.username).map(b=>b.id),[6])
 }
 await snapshot()
 // Recreate the immediately preceding schema in this isolated test directory.
 env.DB.prepare('DROP TABLE account_resets').bind().run()
 env.DB.close()
 env=open()
 const savedFile=file+'.pre-management.bak'
 const backup=new DatabaseSync(savedFile,{readOnly:true})
 try{
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(backup.prepare('SELECT count(*) AS n FROM accounts').get().n,3)
  assert.equal(backup.prepare('SELECT data FROM state').get().data,env.DB.prepare('SELECT data FROM state').first().data)
  assert.equal(backup.prepare('SELECT count(*) AS n FROM booking_feedback').get().n,1)
  assert.equal(backup.prepare("SELECT 1 FROM sqlite_schema WHERE name='account_resets'").get(),undefined)
 }finally{backup.close()}
 const savedBytes=readFileSync(savedFile)
 await snapshot()
 for(const api of [guest,alice,bob,stale]){
  await api({...listing,admin:true},false)
  await api({...reset,admin:true},false)
  assert.ok(!JSON.stringify(await api()).includes('13700137000'))
 }
 for(const invalid of [{password:undefined},{password:'admin'},{username:'admin'},{username:'不存在'}]){
  await admin({...reset,...invalid},false)
 }
 assert.equal((await alice()).user.username,username)
 assert.equal((await tablet()).user.username,username)

 const firstReset=await admin(reset)
 assert.equal(firstReset.expiresAt,now+30*60000)
 assert.ok(typeof firstReset.temporaryPassword==='string'&&firstReset.temporaryPassword.length>=8)
 assert.ok(!readFileSync(file).includes(Buffer.from(firstReset.temporaryPassword)))
 for(const device of [alice,tablet]){
  assert.equal((await device()).user,null)
  await device(exportMine,false)
  await device(read,false)
 }
 assert.equal((await bob()).user.username,second.username)
 await guest(oldLogin,false)
 const expired=login(firstReset.temporaryPassword)
 assert.deepEqual(await guest(expired),{mustChangePassword:true})
 assert.equal((await guest()).user,null)
 await guest({...expired,newpass:'short'},false)
 await guest({...expired,newpass:expired.password},false)
 now=firstReset.expiresAt+1
 await guest(expired,false)
 await guest({...expired,newpass},false)

 const replaced=await admin(reset)
 const latest=await admin(reset)
 assert.notEqual(replaced.temporaryPassword,latest.temporaryPassword)
 await guest(login(replaced.temporaryPassword,{newpass}),false)
 env.DB.close()
 env=open()
 assert.deepEqual(readFileSync(savedFile),savedBytes)
 await snapshot()
 const temporary=login(latest.temporaryPassword,{username:phone})
 assert.deepEqual(await guest(temporary),{mustChangePassword:true})
 await guest(exportMine,false)
 // Concurrent completions must not both consume a single temporary password.
 const devices=[client(),client()]
 const results=await Promise.all(devices.map(api=>api({...temporary,newpass},null)))
 assert.equal(results.filter(r=>typeof r==='string').length,1)
 const updated=devices[results.findIndex(r=>typeof r!=='string')]
 assert.deepEqual((await updated()).user,{username,phone,disabled:false})
 await guest({...temporary,newpass:randomUUID()},false)
 await guest(oldLogin,false)
 await guest(login(newpass))
 assert.deepEqual(await guest(exportMine),history)
 assert.deepEqual(await guest(read),feedback)
 assert.equal((await guest()).mail.applicant,'alice@example.invalid')
 assert.equal((await bob()).user.username,second.username)
 await snapshot()
 assert.deepEqual(messages,[])
 assert.equal(env.DB.prepare('SELECT count(*) AS n FROM mail_outbox').first().n,0)
 now+=9*3600000
 await admin(listing,false)
 await admin(reset,false)
 assert.equal((await guest()).user.username,username)
 console.log('Administrator directory, private histories, temporary passwords, expiry and revocation passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(dir,{recursive:true,force:true})
}
