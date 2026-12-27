import {register} from './test-utils.mjs'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {env} from './dev.mjs'
const {default:worker}=await import('./dist/server/index.js')

const changes=()=>env.DB.prepare('SELECT total_changes() AS n').first().n
function client(key){
 let cookie=''
 return async data=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const path=['submitFeedback','readFeedback'].includes(data?.action)?'/api/feedback':'/api'
  const before=changes()
  const response=await worker.fetch(new Request('https://example.invalid'+path,{
   method:data?'POST':'GET',headers,body:JSON.stringify(data)
  }),env)
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  const result=await response.json()
  assert.equal(typeof result==='string',!response.ok)
  if(!data||data.action==='exportBookings'||data.action==='readFeedback')assert.equal(changes(),before)
  if(data?.action==='exportBookings'){
   assert.doesNotMatch(JSON.stringify(result),/base64|data:image|ownerHash|private/)
   for(const row of result.rows||[]){
    assert.deepEqual(Object.keys(row).sort(),['day','end','feedbackNote','id','instrumentStatus','person','phone','start','status'])
   }
  }
  return result
 }
}

const clock=Date.now
let now=Date.parse('2032-02-29T07:30:00+08:00')
Date.now=()=>now
try{
 const key=crypto.randomUUID(),first=client(key),second=client(crypto.randomUUID())
 const guest=client(),admin=client(crypto.randomUUID())
 const legacy={id:1,person:'旧记录',device:1,day:'2032-02-28',start:480,end:510,note:'private'}
 env.DB.prepare('INSERT INTO state VALUES (1,1,?)').bind(JSON.stringify({
  devices:[],bookings:[legacy],sessions:{},fails:0
 })).run()
 const day='2032-02-29',next='2032-03-01'
 const a={action:'book',person:'李明',phone:'13800138000',device:1,day,start:540,end:600,note:'private'}
 const b={...a,person:'王静',phone:'+12025550123',start:600,end:660}
 await register(first,'李明账号',a.phone)
 await register(second,'王静账号',b.phone)
 const third=client()
 await register(third,'第三账号','13900139000')
 assert.deepEqual(await admin({action:'login',password:'admin'}),{})
 const later=await first({...a,day:next})
 const adjacent=await second(b)
 const active=await first(a)
 const declined=await second({...b,start:690,end:720})
 const expired=await first({...a,start:480,end:510})
 const canceled=await admin({...a,username:'李明账号',start:720,end:750})
 for(const id of [active.id,adjacent.id])assert.deepEqual(await admin({action:'approve',id}),{})
 assert.deepEqual(await admin({action:'reject',id:declined.id,reason:'private'}),{})
 assert.deepEqual(await admin({action:'cancel',id:canceled.id}),{})
 now=Date.parse(day+'T09:00:00+08:00')

 const snapshot=()=>env.DB.prepare('SELECT * FROM state').first()
 const before=snapshot()
 const all={action:'exportBookings',scope:'admin',from:legacy.day,to:next}
 const mine={...all,scope:'mine'}
 const ids=async(api,request)=>(await api(request)).rows.map(row=>row.id)
 const select=change=>ids(admin,{...all,...change})
 // Authenticate personal export separately from the administrative export scope.
 assert.match(await guest(mine),/登录/)
 assert.match(await guest(all),/登录/)
 assert.match(await first({...all,admin:true}),/登录/)
 assert.match(await client(key)(mine),/登录/)
 assert.deepEqual(await ids(third,mine),[])
 assert.deepEqual(await ids(first,mine),[expired.id,active.id,canceled.id,later.id])
 assert.deepEqual(await ids(second,{...mine,key,ownerHash:key,admin:true}),[adjacent.id,declined.id])
 assert.match(await admin(mine),/登录/)
 assert.deepEqual(await select({}),[legacy.id,expired.id,active.id,adjacent.id,declined.id,canceled.id,later.id])
 const approved=(await admin({...all,filter:'approved'})).rows
 const row=(id,{person,phone='',day,start,end},status,instrumentStatus='',feedbackNote='')=>
  ({id,person,phone,day,start,end,status,instrumentStatus,feedbackNote})
 assert.deepEqual(approved,[
  row(legacy.id,legacy,'已结束'),
  row(active.id,a,'使用中'),row(adjacent.id,b,'已批准')
 ])
 assert.deepEqual(await first({...mine,filter:'approved'}),{rows:[approved[1]]})
 for(const [filter,booking] of Object.entries({expired,pending:later,rejected:declined,canceled})){
  const {rows}=await admin({...all,filter})
  assert.deepEqual(rows.map(r=>r.id),[booking.id])
  assert.equal(rows[0].instrumentStatus,'')
  assert.equal(rows[0].feedbackNote,'')
 }

 // Intersect the interval, excluding appointments touching only its endpoints.
 const today={from:day,to:day}
 assert.deepEqual(await select({...today,begin:'09:59',finish:'10:01'}),[active.id,adjacent.id])
 assert.deepEqual(await select({...today,begin:'10:00',finish:'11:00'}),[adjacent.id])
 assert.deepEqual(await select({...today,begin:'11:00',finish:'11:30'}),[])
 assert.deepEqual(await select({from:day,begin:'12:29',finish:'09:01'}),[canceled.id,later.id])
 assert.deepEqual(await select({from:day,begin:'12:30',finish:'09:00'}),[])
 for(const bad of [
  {scope:'all'},{scope:null},{from:'2032-02-30'},{from:'2032-02-00'},
  {to:'2032-03-01T00:00Z'},{from:next,to:day},{from:[]},{to:null},
  {begin:'9:00'},{finish:'24:00'},{finish:'11:60'},{filter:'invalid'},
  {...today,begin:'09:00',finish:'09:00'},{...today,begin:'09:01',finish:'09:00'}
 ])assert.equal(typeof await admin({...all,...bad}),'string')

 // Exercise the actual feedback endpoint. Only status and note are exported,
 // and reads (including denied requests) must not touch any SQLite table.
 const jpeg=await sharp({create:{width:320,height:320,channels:3,background:'#648ac2'}}).jpeg().toBuffer()
 const photo='data:image/jpeg;base64,'+jpeg.toString('base64')
 const read=id=>({action:'readFeedback',id})
 const personal={...mine,filter:'approved'}
 const submit=async(api,id,normal,note)=>{
  assert.deepEqual(await api({action:'submitFeedback',id,normal,note,photo}),{})
  const detail=await api(read(id))
  assert.match(detail.photo,/^data:image\/jpeg;base64,/)
  assert.deepEqual(await admin(read(id)),detail)
 }
 now=Date.parse(day+'T10:00:00+08:00')
 const publicRows=(await guest()).bookings
 const due=row(active.id,a,'已结束','待反馈')
 assert.deepEqual(await first(personal),{rows:[due]})
 assert.equal(typeof await first(read(active.id)),'string')
 assert.equal(typeof await second(read(active.id)),'string')
 await submit(first,active.id,true,'检查正常')
 const firstRow=row(active.id,a,'已结束','正常','检查正常')
 assert.equal(typeof await second({...read(active.id),ownerHash:key,admin:true}),'string')
 assert.deepEqual((await guest()).bookings,publicRows)
 assert.deepEqual(await first(personal),{rows:[firstRow]})
 assert.deepEqual(await second(personal),{rows:[row(adjacent.id,b,'使用中')]})
 now=Date.parse(day+'T11:10:00+08:00')
 assert.deepEqual(await second(personal),{rows:[row(adjacent.id,b,'已结束','待反馈')]})
 await submit(second,adjacent.id,false,'输出异常，需复查')
 const secondRow=row(adjacent.id,b,'已结束','异常','输出异常，需复查')
 assert.deepEqual((await guest()).bookings,publicRows)
 for(const api of [first,second,admin]){
  assert.doesNotMatch(JSON.stringify((await api()).bookings),/检查正常|输出异常|base64/)
 }
 assert.deepEqual(await first(personal),{rows:[firstRow]})
 assert.deepEqual(await second({...personal,key,admin:true}),{rows:[secondRow]})
 assert.deepEqual(await admin({...all,filter:'approved'}),{rows:[approved[0],firstRow,secondRow]})
 // Filter by the booked time, including exact endpoints, not by submission time.
 const morning={...all,...today,filter:'approved',begin:'09:30',finish:'10:00'}
 assert.deepEqual(await admin(morning),{rows:[firstRow]})
 assert.deepEqual(await admin({...morning,begin:'10:00',finish:'11:00'}),{rows:[secondRow]})
 assert.deepEqual(await second({...morning,scope:'mine'}),{rows:[]})
 assert.deepEqual(await admin({...morning,begin:'11:00',finish:'11:30'}),{rows:[]})
 for(const [api,id] of [[second,active.id],[first,adjacent.id],[guest,active.id]]){
  assert.equal(typeof await api(read(id)),'string')
  assert.match(await api({...all,admin:true}),/登录/)
 }
 assert.deepEqual(snapshot(),before)

 // A submitted report without a photo remains distinct from pending feedback.
 const noPhotoSlot={...a,start:750,end:780}
 const noPhoto=await first(noPhotoSlot)
 assert.deepEqual(await admin({action:'approve',id:noPhoto.id}),{})
 now=Date.parse(day+'T13:00:00+08:00')
 const afterBooking=snapshot()
 const interval={...all,...today,begin:'12:30',finish:'13:00'}
 assert.deepEqual(await admin(interval),{rows:[row(noPhoto.id,noPhotoSlot,'已结束','待反馈')]})
 assert.deepEqual(await first({action:'submitFeedback',id:noPhoto.id,normal:true,photo:''}),{})
 const thirdRow=row(noPhoto.id,noPhotoSlot,'已结束','正常')
 assert.deepEqual(await admin(interval),{rows:[thirdRow]})
 assert.deepEqual(await first({...interval,scope:'mine'}),{rows:[thirdRow]})
 assert.deepEqual(await second({...interval,scope:'mine'}),{rows:[]})
 assert.equal((await first(read(noPhoto.id))).photo,'')
 now+=8*3600000
 assert.match(await admin(all),/登录/)
 assert.equal(typeof await admin(read(active.id)),'string')
 assert.deepEqual(await first(personal),{rows:[firstRow,thirdRow]})
 assert.deepEqual(snapshot(),afterBooking)
 console.log('Read-only export, private feedback, photo exclusion, session and interval checks passed')
}finally{
 Date.now=clock
 env.DB.close()
}
