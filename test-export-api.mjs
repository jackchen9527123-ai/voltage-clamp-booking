import assert from 'node:assert/strict'
import {env} from './dev.mjs'
const {default:worker}=await import('./dist/server/index.js')

function client(key){
 let cookie=''
 return async data=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const response=await worker.fetch(new Request('https://example.org/api',{
   method:'POST',headers,body:JSON.stringify(data)
  }),env)
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  const result=await response.json()
  assert.equal(typeof result==='string',!response.ok)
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
 assert.deepEqual(await admin({action:'login',password:'admin'}),{})
 const later=await first({...a,day:next})
 const adjacent=await second(b)
 const active=await first(a)
 const declined=await second({...b,start:690,end:720})
 const expired=await first({...a,start:480,end:510})
 const canceled=await admin({...a,start:720,end:750})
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
 // Only the key in the request header identifies the applicant, even for an admin.
 assert.match(await guest(mine),/浏览器/)
 assert.match(await guest(all),/登录/)
 assert.match(await first({...all,admin:true}),/登录/)
 assert.deepEqual(await ids(client(crypto.randomUUID()),mine),[])
 assert.deepEqual(await ids(first,mine),[expired.id,active.id,later.id])
 assert.deepEqual(await ids(second,{...mine,key,ownerHash:key,admin:true}),[adjacent.id,declined.id])
 assert.deepEqual(await ids(admin,mine),[canceled.id])
 assert.deepEqual(await select({}),[legacy.id,expired.id,active.id,adjacent.id,declined.id,canceled.id,later.id])
 const approved=(await admin({...all,filter:'approved'})).rows
 const row=(id,{person,phone='',day,start,end},status)=>({id,person,phone,day,start,end,status})
 assert.deepEqual(approved,[
  row(legacy.id,legacy,'已结束'),row(active.id,a,'使用中'),row(adjacent.id,b,'已批准')
 ])
 assert.deepEqual(await first({...mine,filter:'approved'}),{rows:[approved[1]]})
 for(const [filter,booking] of Object.entries({expired,pending:later,rejected:declined,canceled})){
  assert.deepEqual(await select({filter}),[booking.id])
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
 now=Date.parse(day+'T10:00:00+08:00')
 assert.equal((await first({...mine,filter:'approved'})).rows[0].status,'已结束')
 now+=8*3600000
 assert.match(await admin(all),/登录/)
 assert.deepEqual(snapshot(),before)
 console.log('Read-only export, applicant privacy, admin session, filters and interval checks passed')
}finally{
 Date.now=clock
 env.DB.close()
}
