import {register} from './test-utils.mjs'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {connect} from './database.mjs'
import './build.mjs'
const {default:worker}=await import('./dist/server/index.js')
const dir=mkdtempSync('./data-test-')
const file=dir+'/mail.sqlite'
const realTime=Date.now
let now=Date.now()
Date.now=()=>now
const advance=minutes=>{now+=minutes*60_000}
const messages=[]
const info={ready:false,configurable:true}
const key=crypto.randomUUID(),privateKey=crypto.randomUUID()
let fail=false
const sender={
 status:()=>info,
 prepare({publicKey,privateKey:secret}){
  return {
   status:()=>({ready:true}),
   send:message=>this.send(message),
   save(){assert.ok(publicKey===key&&secret===privateKey);info.ready=true}
  }
 },
 async send(message){
  messages.push(message)
  if(fail)throw Error('provider details '+message.to)
 }
}
let env={...connect(file),sender}
function client(bookingKey){
 let cookie=''
 return async data=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(bookingKey)headers['X-Booking-Key']=bookingKey
  const res=await worker.fetch(new Request('https://example.org/api',{
   method:data?'POST':'GET',headers,body:JSON.stringify(data)
  }),env)
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  const json=await res.json()
  assert.equal(typeof json==='string',!res.ok)
  assert.ok(!JSON.stringify(json).includes(key))
  assert.ok(!JSON.stringify(json).includes(privateKey))
  return json
 }
}
const admin=client(),alice=client(crypto.randomUUID()),bob=client(crypto.randomUUID()),guest=client()
const setup={action:'mailSetup',provider:'emailjs',serviceId:'service_example',templateId:'template_example',
 publicKey:key,privateKey,email:'reviewer@example.invalid'}
const request=(email,scope='applicant')=>({action:'mailCode',email,scope})
const bind=(params,code)=>({...params,action:'mailBind',code})
const unbind={scope:'applicant',action:'mailUnbind'}
const mailAdmin=request('reviewer@example.invalid','admin')
const mailA=request('alpha@example.invalid'),mailB=request('beta@example.invalid')
const ask={action:'book',device:1,person:'私密姓名',phone:'13800138000',note:'私密备注',day:'2099-08-01',start:600,end:660}
const latest=()=>messages.at(-1)
const sentCode=()=>latest().text.match(/\d{6}/)[0]
const unsubscribe=()=>({action:'mailUnsubscribe',token:latest().text.split('#unsubscribe=')[1]})
const ok=async operation=>assert.deepEqual(await operation,{})
async function verify(api,params){
 await ok(api(params))
 assert.equal(latest().to,params.email)
 await ok(api(bind(params,sentCode())))
}
try{
 const aliceLogin=await register(alice,'alice',ask.phone)
 const bobPhone='13900139000'
 await register(bob,'bob',bobPhone)
 assert.equal((await guest()).mail.ready,false)
 assert.match(await alice(setup),/登录/)
 assert.match(await alice(mailAdmin),/登录/)
 assert.match(await alice({action:'mailRetry'}),/登录/)
 assert.match(await guest(mailA),/登录/)
 assert.match(await alice(mailA),/配置/)
 assert.equal(messages.length,0)
 await ok(admin({action:'login',password:'admin'}))
 assert.match(await admin({action:'mailSetup',provider:'mailjet'}),/刷新/)
 const challenge={...setup,action:'mailSetupCode'}
 assert.match(await alice(challenge),/登录/)
 assert.match(await admin({...setup,code:'123456'}),/失效/)
 await ok(admin(challenge))
 assert.equal((await guest()).mail.ready,false)
 assert.equal((await admin()).mail.admin,'')
 const confirmation={...setup,code:sentCode()}
 const otherAdmin=client()
 await ok(otherAdmin({action:'login',password:'admin'}))
 assert.match(await otherAdmin(confirmation),/失效/)
 assert.match(await admin({...confirmation,privateKey:'swapped-private-key'}),/失效/)
 assert.match(await admin({...confirmation,email:'other@example.invalid'}),/失效/)
 assert.equal((await guest()).mail.ready,false)
 await ok(admin(confirmation))
 assert.match(await admin(confirmation),/失效/)
 assert.equal((await admin()).mail.admin,mailAdmin.email)
 advance(2)
 assert.match(await alice(request('a@example.invalid,b@example.invalid')),/邮箱地址/)
 assert.match(await alice(request('a@b.c\nBcc:a@example.invalid')),/邮箱地址/)
 assert.match(await admin(mailAdmin),/不同于原邮箱/)
 assert.deepEqual((await guest()).mail,{ready:true,admin:'',applicant:''})
 assert.equal((await admin()).mail.admin,mailAdmin.email)
 await ok(alice(mailA))
 const code=sentCode()
 const stored=env.DB.prepare('SELECT * FROM mail_codes').first()
 assert.ok(!Object.values(stored).includes(code))
 assert.match(await bob(mailA),/60 秒/)
 assert.match(await alice(mailB),/60 秒/)
 assert.match(await bob(bind(mailA,code)),/失效/)
 assert.match(await alice(bind(mailB,code)),/失效/)
 await ok(alice(bind(mailA,code)))
 assert.match(await alice(bind(mailA,code)),/失效/)
 assert.equal((await alice()).mail.applicant,mailA.email)
 const otherDevice=client()
 await ok(otherDevice(aliceLogin))
 assert.equal((await otherDevice()).mail.applicant,mailA.email)
 assert.equal((await bob()).mail.applicant,'')
 assert.match(await alice({...unbind,scope:'admin'}),/登录/)
 await ok(bob(mailB))
 const lockCode=sentCode()
 for(let i=0;i<5;i++)assert.match(await bob(bind(mailB,lockCode==='000000'?'111111':'000000')),/失效/)
 assert.match(await bob(bind(mailB,lockCode)),/失效/)
 advance(2)
 await ok(bob(mailB))
 advance(11)
 assert.match(await bob(bind(mailB,sentCode())),/失效/)
 fail=true
 const failure=await bob(mailB)
 assert.match(failure,/发送失败/)
 assert.ok(!failure.includes(mailB.email))
 assert.match(await bob(bind(mailB,sentCode())),/失效/)
 fail=false
 advance(2)
 await verify(bob,mailB)
 messages.length=0

 // Force an outbox failure: rolling back the state keeps no orphan booking.
 env.DB.prepare("CREATE TRIGGER abort_mail BEFORE INSERT ON mail_outbox BEGIN SELECT RAISE(ABORT,'test'); END").bind().run()
 assert.equal(typeof await alice(ask),'string')
 assert.equal((await admin()).bookings.length,0)
 env.DB.prepare('DROP TRIGGER abort_mail').bind().run()
 const a=await alice(ask)
 const b=await bob({...ask,person:'另一个申请人',phone:bobPhone})
 assert.equal((await admin()).mail.pending,2)
 assert.equal(messages.length,0)
 env.DB.close()
 env={...connect(file),sender}
 env.mail.start(sender)
 await env.mail.drain()
 assert.equal(messages.length,2)
 assert.ok(messages.every(m=>m.to===mailAdmin.email&&m.text.includes('/#review')&&m.text.includes('10:00')))
 await ok(admin({action:'approve',id:a.id}))
 await env.mail.drain()
 assert.equal(messages.length,4)
 const decision=messages.find(m=>m.to===mailA.email)
 assert.match(decision.text,/已批准/)
 assert.match(decision.text,/\/#mine/)
 assert.ok(messages.some(m=>m.to===mailB.email&&m.text.includes('已驳回')))
 for(const field of [ask.note,ask.person,ask.phone])assert.ok(!JSON.stringify(messages).includes(field))
 assert.equal(new Set(messages.map(m=>m.id)).size,4)
 assert.match(await admin({action:'reject',id:b.id}),/处理/)
 await env.mail.drain()
 assert.equal(messages.length,4)

 // Finite retries preserve a stable provider id, including admin-triggered retry.
 const c=await alice({...ask,day:'2099-08-02'})
 await env.mail.drain()
 fail=true
 await ok(admin({action:'reject',id:c.id,reason:'敏感原因'}))
 await env.mail.drain()
 assert.equal(latest().to,mailA.email)
 assert.ok(!latest().text.includes('敏感原因'))
 const id=latest().id
 await env.mail.drain()
 assert.equal(messages.filter(m=>m.id===id).length,1)
 for(let i=0;i<5;i++){advance(61);await env.mail.drain()}
 assert.equal(messages.filter(m=>m.id===id).length,5)
 assert.equal((await admin()).mail.failed,1)
 fail=false
 await ok(admin({action:'mailRetry'}))
 await env.mail.drain()
 assert.equal(latest().id,id)
 assert.equal((await admin()).mail.failed,0)
 const oldLink=unsubscribe()

 // Changing the binding cancels pending retries and makes old links inert.
 const d=await alice({...ask,day:'2099-08-03'})
 await env.mail.drain()
 fail=true
 await ok(admin({action:'approve',id:d.id}))
 await env.mail.drain()
 assert.equal((await admin()).mail.pending,1)
 fail=false
 const replacement=request('new@example.invalid')
 await verify(otherDevice,replacement)
 await ok(guest(oldLink))
 assert.equal((await alice()).mail.applicant,replacement.email)
 assert.equal((await admin()).mail.pending,0)
 const e=await alice({...ask,day:'2099-08-04'})
 await env.mail.drain()
 await ok(admin({action:'approve',id:e.id}))
 await env.mail.drain()
 assert.equal(latest().to,replacement.email)
 await ok(guest(unsubscribe()))
 assert.equal((await alice()).mail.applicant,'')
 assert.equal((await admin()).mail.admin,mailAdmin.email)
 assert.match(await admin({...unbind,scope:'admin'}),/不能直接解绑/)
 await ok(admin({scope:'admin',action:'mailPause',paused:true}))
 assert.equal((await admin()).mail.paused,true)
 assert.equal((await admin()).mail.admin,mailAdmin.email)
 await ok(bob(unbind))
 messages.length=0
 const f=await bob({...ask,phone:bobPhone,day:'2099-08-05'})
 await ok(admin({action:'approve',id:f.id}))
 await env.mail.drain()
 assert.equal(messages.length,0)

 // Fill the sliding daily budget without generating needless verification traffic.
 env.DB.prepare('DELETE FROM mail_requests').bind().run()
 for(let i=0;i<75;i++)env.DB.prepare('INSERT INTO mail_requests VALUES(?,?,?)').bind('other','other',now).run()
 assert.match(await alice(mailA),/上限/)
 assert.equal(messages.length,0)
 console.log('Simulated email verification, privacy, persistent queue, retry and unsubscribe checks passed')
}finally{
 await env.mail.stop()
 env.DB.close()
 Date.now=realTime
 rmSync(dir,{recursive:true})
}
