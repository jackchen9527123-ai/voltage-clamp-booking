import {register} from './test-utils.mjs'
import assert from 'node:assert/strict'
import {env} from './dev.mjs'
const {default:app}=await import('./dist/server/index.js')
const sent=[]
let now=Date.now(),saves=0
const clock=Date.now
Date.now=()=>now
const advance=(minutes=2)=>{now+=minutes*60_000}
const address='first@example.invalid',next='next@example.invalid'
const send=async letter=>sent.push(letter)
env.sender={
 status:()=>({ready:true,configurable:true}),send,
 prepare:()=>({status:()=>({ready:true}),send:async m=>send({...m,candidate:true}),save:()=>saves++})
}
function client(){
 const key=crypto.randomUUID()
 let cookie=''
 return async payload=>{
  const request=new Request('https://booking.example.invalid/api',{
   headers:{Cookie:cookie,'Content-Type':'application/json','X-Booking-Key':key},method:payload?'POST':'GET',
   body:JSON.stringify(payload)
  })
  const res=await app.fetch(request,env)
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  const body=await res.json()
  assert.equal(typeof body==='string',!res.ok)
  return body
 }
}
const ok=async op=>assert.deepEqual(await op,{})
const admin=client(),other=client(),visitor=client()
const login={action:'login',password:'admin'}
const adminEmail=(email,action='mailCode')=>({scope:'admin',action,email})
const code=()=>sent.at(-1).text.match(/\d{6}/)[0]
const reset=async email=>{
 await ok(visitor({action:'resetCode',email}))
 await new Promise(setImmediate)
}
const change=adminEmail(next),old=adminEmail(next,'mailOldCode')
const confirm=adminEmail(next,'mailBind')
const password=crypto.randomUUID()
const finish=(email,code)=>({action:'reset',email,code,newpass:password})
const rows=()=>JSON.parse(env.DB.prepare('SELECT data FROM state WHERE id=1').first().data).bookings
const invalid=c=>c==='000000'?'000001':'000000'
try{
 await ok(admin(login))
 await ok(other(login))
 await register(client(),'测试用户','13800138000')
 await admin({action:'book',username:'测试用户',day:'2099-09-05',device:1,start:540,end:600,person:'测试',phone:'13800138000',note:'保留'})
 const bookings=rows()
 assert.equal(bookings.length,1)
 assert.equal(bookings[0].phone,'13800138000')
 await reset(address)
 assert.equal(sent.length,0)
 await ok(admin(adminEmail(address)))
 const first=code()
 assert.match(await other({...adminEmail(address,'mailBind'),code:first}),/失效/)
 await ok(admin({...adminEmail(address,'mailBind'),code:first}))
 advance()
 await reset(next)
 assert.equal(sent.length,1)
 assert.match(await visitor(old),/登录/)
 assert.match(await admin(change),/失效/)
 assert.match(await admin({...confirm,code:first}),/失效/)
 assert.match(await admin(adminEmail(address,'mailUnbind')),/不能直接解绑/)
 assert.equal((await admin()).mail.admin,address)
 const settings={action:'mailSetupCode',provider:'emailjs',serviceId:'service_test',
  templateId:'template_test',publicKey:crypto.randomUUID(),privateKey:crypto.randomUUID(),email:next}
 assert.match(await admin(settings),/更换邮箱/)
 settings.email=address
 assert.match(await admin(settings),/失效/)
 assert.equal(sent.length,1)
 await ok(admin({...settings,action:'mailSetupOldCode'}))
 const trusted=code()
 assert.equal(sent.at(-1).candidate,undefined)
 assert.match(await admin({...settings,oldCode:trusted,templateId:'other'}),/失效/)
 await ok(admin({...settings,oldCode:trusted}))
 assert.equal(sent.at(-1).candidate,true)
 const checkService={...settings,action:'mailSetup',code:code()}
 assert.match(await admin({...checkService,email:next}),/更换邮箱/)
 assert.match(await admin({...checkService,publicKey:'different'}),/失效/)
 await ok(admin(checkService))
 assert.equal(saves,1)
 advance()
 await reset(address)
 const beforeMove=finish(address,code())
 assert.equal(sent.at(-1).to,address)
 assert.match(sent.at(-1).subject,/重置管理员密码/)
 await ok(admin(old))
 assert.equal(sent.at(-1).to,address)
 assert.match(sent.at(-1).subject,/更换管理员邮箱/)
 const oldCode=code()
 const otherDestination=adminEmail('other@example.invalid')
 assert.match(await admin({...otherDestination,oldCode}),/失效/)
 assert.match(await other({...change,oldCode}),/失效/)
 assert.match(await admin({...change,oldCode:invalid(oldCode)}),/失效/)
 await ok(admin({...change,oldCode}))
 assert.equal(sent.at(-1).to,next)
 assert.match(await admin({...change,oldCode}),/失效/)
 assert.equal((await admin()).mail.admin,address)
 const proof={...confirm,code:code()}
 assert.match(await other(proof),/失效/)
 assert.match(await admin({...proof,email:'other@example.invalid'}),/失效/)
 assert.equal((await admin()).mail.admin,address)
 await ok(admin(proof))
 assert.equal((await admin()).mail.admin,next)
 assert.equal((await visitor()).mail.admin,'')
 assert.match(await visitor(beforeMove),/失效/)
 const count=sent.length
 await reset(address)
 assert.equal(sent.length,count)
 advance()
 await ok(admin({action:'mailPause',scope:'admin',paused:true}))
 await reset(next)
 assert.equal(sent.at(-1).to,next)
 const locked=finish(next,code())
 for(let i=0;i<5;i++)assert.match(await visitor({...locked,code:invalid(locked.code)}),/失效/)
 assert.match(await visitor(locked),/失效/)
 advance()
 await reset(next)
 const expired=finish(next,code())
 advance(11)
 assert.match(await visitor(expired),/失效/)
 await reset(next)
 const stale=finish(next,code())
 const updated=crypto.randomUUID()
 await ok(admin({action:'password',password:login.password,newpass:updated}))
 assert.match(await visitor(stale),/失效/)
 advance()
 await ok(other({...login,password:updated}))
 await reset(next)
 const final=finish(next,code())
 assert.equal((await admin()).mail.paused,true)
 // A failed write may not consume the proof. Simultaneous submissions can win once.
 env.DB.prepare("CREATE TRIGGER blocked BEFORE UPDATE ON state BEGIN SELECT RAISE(ABORT,'test'); END").bind().run()
 assert.equal(typeof await visitor(final),'string')
 env.DB.prepare('DROP TRIGGER blocked').bind().run()
 const results=await Promise.all([visitor(final),client()(final)])
 assert.equal(results.filter(r=>typeof r!=='string').length,1)
 assert.match(await visitor(final),/失效/)
 for(const c of [visitor,admin,other])assert.equal((await c()).admin,false)
 assert.match(await visitor({...login,password:updated}),/不正确/)
 await ok(admin({...login,password}))
 assert.equal((await admin()).mail.admin,next)
 assert.equal((await admin()).mail.paused,true)
 assert.deepEqual(rows(),bookings)
 assert.ok(!JSON.stringify(sent).includes(bookings[0].phone))
 console.log('Verified two-mailbox change, protected sender configuration, recovery, binding preservation, atomic reset and session revocation')
}finally{
 Date.now=clock
 env.DB.close()
}
