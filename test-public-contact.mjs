import {register} from './test-utils.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {env} from './dev.mjs'
const {default:app}=await import('./dist/server/index.js')

function client(key){
 let cookie=''
 return async (body,allowed=true)=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const response=await app.fetch(new Request('https://example.invalid/api',{
   method:body?'POST':'GET',headers,body:JSON.stringify(body)
  }),env)
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  assert.equal(response.ok,allowed,JSON.stringify(body))
  const data=await response.json()
  if(!allowed){
   assert.ok(response.status>=400&&response.status<500)
   assert.equal(typeof data,'string')
   assert.doesNotMatch(data,/\d{8}|内部备注|审核意见/)
  }
  return data
 }
}

try{
 const key=crypto.randomUUID()
 const ownerHash=createHash('sha256').update('booking:'+key).digest('hex')
 const day='2099-03-03'
 const active={id:1,device:1,day,start:480,end:510,person:'陆明远',phone:'13800138000',
  ownerHash,review:'approved',note:'内部备注'}
 const bookings=[
  active,
  {...active,id:2,start:510,end:540,review:'pending'},
  {...active,id:3,start:540,end:570,review:'rejected',reason:'审核意见'},
  {...active,id:4,start:570,end:600,canceled:true},
  {...active,id:5,start:600,end:630,person:'旧预约 +８６ １３８-００１３-８０００',phone:undefined,ownerHash:undefined,review:undefined}
 ]
 env.DB.prepare('INSERT INTO state VALUES(1,1,?)').bind(JSON.stringify({
  devices:[],bookings,sessions:{},fails:0
 })).run()
 const owner=client(),other=client(),admin=client()
 const username='陆明远账号'
 await register(owner,username,active.phone)
 await register(other,'其他账号','13900139000')
 await admin({action:'login',password:'admin'})
 const snapshot=()=>env.DB.prepare('SELECT * FROM state').first()
 const before=snapshot()
 const lookup=id=>({action:'bookingPhone',id})
 const download={action:'exportBookings',scope:'mine',from:day,to:day}
 // Neither the original browser key nor registering a public phone number authorizes old records.
 const guest=client(),legacy=client(key)
 for(const api of [guest,legacy,other,owner]){
  const state=await api()
  assert.deepEqual(state.bookings.map(b=>[b.id,b.person]),[[1,active.person],[5,'旧预约']])
  assert.ok(state.bookings.every(b=>!('phone' in b)&&!b.note&&!b.mine&&!('ownerHash' in b)))
  assert.doesNotMatch(JSON.stringify(state.bookings),/13800138000|内部备注|审核意见|陆明远账号/)
  assert.deepEqual(await api(lookup(1)),{phone:active.phone})
  assert.deepEqual(await api(lookup(5)),{phone:''})
  for(const id of [2,3,4,999,0,-1,1.5,'1',null,undefined,[1],true])await api(lookup(id),false)
  await api({...lookup(2),admin:true,mine:true,review:'approved'},false)
  await api({...download,scope:'admin'},false)
  assert.deepEqual(await api(),state)
 }
 await guest(download,false)
 assert.deepEqual(await other(download),{rows:[]})
 await legacy(download,false)
 assert.deepEqual(await owner(download),{rows:[]})
 const link={action:'linkBooking',id:1,username}
 await owner(link,false)
 await admin({...link,username:'其他账号'},false)
 assert.deepEqual(snapshot(),before)
 await admin(link)
 await admin({...link,id:2})
 const state=await owner()
 assert.equal(state.bookings.find(b=>b.id===1).phone,active.phone)
 assert.equal(state.bookings.find(b=>b.id===2).note,active.note)
 assert.deepEqual((await owner(download)).rows.map(r=>r.id),[1,2])
 assert.deepEqual((await other(download)).rows,[])
 assert.ok((await legacy()).bookings.every(b=>!b.mine&&!b.note&&!b.username))
 console.log('Public names, read-only phone lookup, nonpublic states and export isolation passed')
}finally{
 env.DB.close()
}
