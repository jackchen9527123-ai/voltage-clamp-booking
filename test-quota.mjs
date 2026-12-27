import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {createMail} from './mail.mjs'
import {createSender,MailSetupError} from './sender.mjs'

const folder=mkdtempSync(join(tmpdir(),'booking-quota-'))
const file=join(folder,'test.sqlite')
const originalNow=Date.now
let now=Date.parse('2026-12-26T16:00:00Z')
Date.now=()=>now
let db,mail

async function historyTests(){
 const config={EMAILJS_PUBLIC_KEY:crypto.randomUUID(),EMAILJS_PRIVATE_KEY:crypto.randomUUID(),
  EMAILJS_SERVICE_ID:'service_test',EMAILJS_TEMPLATE_ID:'template_test'}
 let pages=0
 const row={id:'first',result:1,created_at:'2026-12-26T15:59:59Z'}
 const sender=createSender(folder,config,async(url,opts)=>{
  const u=new URL(url)
  assert.equal(u.origin+u.pathname,'https://api.emailjs.com/api/v1.1/history')
  assert.equal(opts.method,'GET')
  assert.equal(opts.redirect,'error')
  assert.equal(opts.cache,'no-store')
  assert.equal(u.searchParams.get('page'),String(++pages))
  assert.equal(u.searchParams.get('count'),'50')
  assert.ok(u.searchParams.get('accessToken')===config.EMAILJS_PRIVATE_KEY)
  assert.ok(u.searchParams.get('user_id')===config.EMAILJS_PUBLIC_KEY)
  now+=1200
  return Response.json({is_last_page:pages===2,rows:pages===1?
   [row,{...row,id:'failed',result:0}]:
   [row,{...row,id:'second',created_at:'2026-12-26T16:00:00Z'}]})
 })
 assert.deepEqual(await sender.history(),new Map([['2026-12-26',1],['2026-12-27',1]]))
 assert.equal(pages,2)
 for(const request of [
  async url=>{throw Error(url)},
  async()=>new Response(config.EMAILJS_PRIVATE_KEY,{status:429}),
  async()=>Response.json({rows:[],is_last_page:'false'})
 ]){
  await assert.rejects(createSender(folder,config,request).history(),e=>
   e instanceof MailSetupError&&/无法同步/.test(e.message)&&
   !Object.values(config).some(v=>String(e).includes(v)))
 }
}

async function usageTests(){
 db=new DatabaseSync(file)
 mail=createMail(db)
 // A bound admin would receive any unintended quota email.
 db.exec("INSERT INTO mail_bindings VALUES('admin','review@example.invalid','token')")
 const sent=[]
 let historyCalls=0,mode='success',counts=new Map([['2026-12-26',3],['2026-12-27',7]])
 const service={
  status:()=>({ready:true}),
  async history(){historyCalls++;now+=1200;return counts},
  async send(message,stillBound){
   if(mode==='fail')throw Error('offline')
   if(mode==='cancel'||(stillBound&&!stillBound()))return false
   sent.push(message.subject)
  }
 }
 const usage=()=>mail.status(service,true).quota
 const sync=(admin=true)=>mail.action(service,{action:'mailQuotaSync'},admin,'browser')
 const minute=60000
 const day='2026-12-27'
 const count=(used,monthUsed,level)=>{
  const q=usage()
  assert.equal(q.used,used)
  assert.equal(q.monthUsed,monthUsed)
  assert.equal(q.remaining,Math.max(0,200-used))
  assert.equal(q.level,level)
 }
 assert.equal(usage().partial,true)
 assert.ok(!('quota' in mail.status(service,false,'browser')))
 await assert.rejects(sync(false),/登录/)
 assert.equal(historyCalls,0)
 await Promise.all([sync(),sync()])
 assert.equal(historyCalls,1)
 await assert.rejects(sync(),/60 秒/)
 assert.equal(usage().partial,false)
 assert.equal(usage().cycleStart,day)
 assert.equal(usage().resetAt,'2027-01-27')
 count(7,10,'ok')
 // Failure halfway through a history import must not publish a partial count.
 const prior=usage()
 now+=minute
 counts=new Map([[day,120],['2026-12-25',-1]])
 await assert.rejects(sync(),/constraint/i)
 assert.deepEqual(usage(),prior)
 now+=minute
 counts=new Map([[day,159]])
 await sync()
 count(159,162,'ok')
 mail.start(service)
 await mail.drain()
 assert.equal(sent.length,0)
 // Only a successfully accepted OTP counts, and crossing the warning
 // threshold must not create a separate outgoing message.
 const otp={action:'mailCode',scope:'applicant',email:'applicant@example.invalid'}
 mode='fail'
 await assert.rejects(mail.action(service,otp,false,'browser'),/发送失败/)
 count(159,162,'ok')
 now+=minute
 mode='success'
 await mail.action(service,otp,false,'browser')
 await mail.drain()
 count(160,163,'warning')
 assert.equal(sent.length,1)
 assert.match(sent[0],/邮箱验证/)
 // A later history sync must not count an already recorded send twice.
 counts=new Map([[day,160]])
 await sync()
 count(160,163,'warning')
 now+=minute
 counts=new Map([[day,189]])
 await sync()
 const enqueue=id=>mail.commit({run:()=>({meta:{changes:1}})},[
  {id,review:'pending',day:'2027-02-01',start:600,end:630}
 ])
 mode='cancel'
 enqueue(1)
 await mail.drain()
 count(189,192,'warning')
 mode='fail'
 enqueue(2)
 await mail.drain()
 assert.equal(mail.status(service,true).pending,1)
 count(189,192,'warning')
 mode='success'
 now+=minute
 await mail.drain()
 count(190,193,'critical')
 assert.equal(sent.length,2)
 assert.match(sent[1],/#2 · 待审批/)
 for(const total of [199,200,201]){
  now+=minute
  counts=new Map([[day,total]])
  await sync()
  await mail.drain()
  count(total,total+3,total>=200?'exhausted':'critical')
  assert.equal(sent.length,2)
  assert.equal(mail.status(service,true).pending,0)
 }
 await mail.stop()
 db.close()
 db=new DatabaseSync(file)
 mail=createMail(db)
 count(201,204,'exhausted')
 // A restart within six hours of a successful response should not poll again.
 const calls=historyCalls
 now+=16*minute
 mail.start(service)
 await mail.stop()
 assert.equal(historyCalls,calls)
 now=Date.parse('2026-12-31T16:00:00Z')
 // Automatic sync runs when due. History eviction cannot erase stored totals.
 counts=new Map()
 mail.start(service)
 await mail.stop()
 assert.equal(historyCalls,calls+1)
 // The calendar month changes before the provider's billing cycle.
 count(201,0,'exhausted')
 now=Date.parse('2027-01-26T15:59:59Z')
 count(201,0,'exhausted')
 now+=1000
 count(0,0,'ok')
 assert.equal(usage().cycleStart,'2027-01-27')
 assert.equal(usage().resetAt,'2027-02-27')
 assert.equal(sent.length,2)
}
try{
 await historyTests()
 await usageTests()
 console.log('Quota sync, permissions, delivery accounting, display-only thresholds and Beijing rollover passed')
}finally{
 Date.now=originalNow
 await mail?.stop()
 if(db?.isOpen)db.close()
 rmSync(folder,{recursive:true,force:true})
}
