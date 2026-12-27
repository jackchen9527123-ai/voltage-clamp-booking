import assert from 'node:assert/strict'
import {register,ownerFor} from './test-utils.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {connect} from './database.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

const directory=mkdtempSync(join(tmpdir(),'clamp-feedback-gate-'))
const file=join(directory,'bookings.sqlite')
const clock=Date.now,day='2032-02-29'
const end=Date.parse(day+'T10:00:00+08:00')
let now=end-1,env
Date.now=()=>now

function client(key){
 let cookie=''
 return async data=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const endpoint=data.action==='submitFeedback'?'/api/feedback':'/api'
  const r=await app.fetch(new Request('https://example.invalid'+endpoint,{
   method:'POST',headers,body:JSON.stringify(data)
  }),env)
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  const result=await r.json()
  assert.equal(typeof result==='string',!r.ok)
  return result
 }
}

try{
 env=connect(file)
 const key=crypto.randomUUID(),owner=client(key),guest=client()
 const other=client(crypto.randomUUID()),admin=client(crypto.randomUUID())
 const phone='13800138000',changed='13900139000',unrelated='13700137000'
 const credentials=await register(owner,'李静账号',phone)
 await register(other,'其他账号',unrelated)
 const secondDevice=client()
 assert.deepEqual(await secondDevice(credentials),{})
 const ownerHash=ownerFor(env,credentials.username)
 const base={day,device:1,person:'李静',phone}
 const ended={...base,id:1,start:540,end:600,review:'approved',ownerHash}
 const bookings=[
  ended,
  {...ended,id:2,start:600,end:630},
  {...ended,id:3,review:'pending'},
  {...ended,id:4,review:'rejected'},
  {...ended,id:5,canceled:true},
  {...ended,id:6,start:480,end:510,ownerHash:undefined},
  {...ended,id:7,day:'2032-03-01'}
 ]
 env.DB.prepare('INSERT INTO state VALUES(1,1,?)').bind(JSON.stringify({
  devices:[],bookings,sessions:{},fails:0
 })).run()
 // Bind synthetic recipients without starting any sender, so both application
 // and approval side effects can be observed in the local transactional queue.
 for(const id of ['admin',ownerHash])env.DB.prepare('INSERT INTO mail_bindings VALUES (?,?,?)')
  .bind(id,id+'@example.invalid',crypto.randomUUID()).run()
 const state=()=>env.DB.prepare('SELECT rev,data FROM state').first()
 const queued=()=>env.DB.prepare('SELECT count(*) AS count FROM mail_outbox').first().count
 const snapshot=()=>({state:state(),queued:queued(),reports:env.feedback.summary()})
 const get=id=>JSON.parse(state().data).bookings.find(b=>b.id===id)
 const book=(start,number=phone)=>({...base,action:'book',phone:number,start,end:start+30})
 const approve=id=>({action:'approve',id})
 async function blocked(api,data){
  const before=snapshot()
  assert.match(await api(data),/反馈/)
  assert.deepEqual(snapshot(),before)
 }

 assert.deepEqual(await admin({action:'login',password:'admin'}),{})
 // No expired requests, cancellations, rejections, ownerless legacy data,
 // in-progress sessions or future reservations should trigger this rule.
 assert.match(await owner(book(720,changed)),/手机|电话/)
 const pending=await owner(book(720))
 assert.equal(pending.review,'pending')
 const competing=await other({...book(720,unrelated),person:'许欣'})
 assert.equal(competing.review,'pending')
 const sameNumber=await secondDevice(book(750))
 assert.equal(sameNumber.review,'pending')
 assert.equal(queued(),3)
 const initial=snapshot()
 assert.equal(typeof await guest(book(780,unrelated)),'string')
 assert.deepEqual(snapshot(),initial)

 // At exactly 10:00 Beijing time the first completed session is due.
 now=end
 await blocked(owner,{...book(780),mine:false,feedback:{normal:true},admin:true})
 for(const number of ['+86 138-0013-8000','008613800138000']){
  await blocked(secondDevice,{...book(780,number),person:'陈凡'})
 }
 await blocked(admin,approve(pending.id))
 await blocked(admin,approve(sameNumber.id))
 await blocked(admin,{...book(720,phone),username:credentials.username})
 assert.equal(get(competing.id).review,'pending')
 assert.equal(get(pending.id).review,'pending')
 assert.equal(queued(),3)

 // Same display name, unrelated account and number: all ordinary operations work.
 const separate=await other(book(810,unrelated))
 assert.equal(separate.review,'pending')
 assert.deepEqual(await admin(approve(separate.id)),{})
 assert.equal(get(separate.id).review,'approved')
 assert.deepEqual(await admin({action:'cancel',id:separate.id}),{})
 assert.equal((await admin({...book(840,unrelated),username:'其他账号'})).review,'approved')

 now+=30*60000
 const pixels=await sharp({create:{width:480,height:320,channels:3,background:'#457ca1'}}).jpeg().toBuffer()
 const report={action:'submitFeedback',normal:true,id:1,photo:'data:image/jpeg;base64,'+pixels.toString('base64')}
 assert.equal(typeof await owner({action:'submitFeedback',id:1,photo:''}),'string')
 assert.equal(typeof await owner({...report,normal:false,note:' '}),'string')
 assert.equal(env.feedback.summary().size,0)
 await blocked(owner,book(780))
 await owner(report)
 assert.equal(env.feedback.summary().size,1)
 assert.match(await owner(book(780,changed)),/手机|电话/)
 await blocked(secondDevice,book(780,phone))
 await blocked(admin,approve(pending.id))
 assert.equal(typeof await owner({...report,id:2,photo:'data:image/jpeg;base64,AAAA'}),'string')
 await blocked(owner,book(780))
 assert.equal(typeof await owner({action:'submitFeedback',id:2,normal:false,note:' '}),'string')
 await blocked(owner,book(780))
 assert.deepEqual(await secondDevice({action:'submitFeedback',id:2,normal:false,note:'开关异常'}),{})
 assert.deepEqual(env.feedback.details(2),{normal:false,note:'开关异常'})
 assert.equal(env.feedback.summary().size,2)

 // The final no-photo report unlocks scheduling immediately, including queued approvals.
 assert.equal((await owner(book(780))).review,'pending')
 assert.deepEqual(await admin(approve(pending.id)),{})
 assert.equal(get(pending.id).review,'approved')
 assert.equal(get(competing.id).review,'rejected')
 assert.deepEqual(await admin(approve(sameNumber.id)),{})
 assert.equal((await admin({...book(870,phone),username:credentials.username})).review,'approved')
 console.log('Feedback gate, phone normalization, pending approval, queue isolation and immediate unlock passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(directory,{force:true,recursive:true})
}
