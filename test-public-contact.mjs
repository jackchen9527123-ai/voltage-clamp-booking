import {register} from './test-utils.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {connect} from './database.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')
const dir=mkdtempSync(join(tmpdir(),'clamp-contacts-')),file=join(dir,'bookings.sqlite')
let env
const restart=()=>{env.DB.close();env=connect(file)}

function client(key,cookie=''){
 async function request(body,allowed=true){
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
   assert.doesNotMatch(data,/\d{8}|内部备注|审核意见|陆明远/)
  }
  return data
 }
 request.replay=()=>client(key,cookie)
 return request
}

try{
 env=connect(file)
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
 const guest=client(),legacy=client(key),owner=client(),other=client(),admin=client()
 const username='陆明远账号',member='其他账号'
 await register(owner,username,active.phone)
 const credentials=await register(other,member,'13900139000')
 const login={action:'login',password:'admin'}
 await admin(login)
 const stale=admin.replay()
 await admin({action:'logout'})
 await admin(login)
 const snapshot=()=>env.DB.prepare('SELECT * FROM state').first()
 const before=snapshot()
 // Upgrading must not grant privileges to pre-existing accounts.
 env.DB.prepare('DROP TABLE contact_grants').bind().run()
 restart()
 const backup=new DatabaseSync(file+'.pre-contacts.bak',{readOnly:true})
 try{
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(backup.prepare('SELECT count(*) AS n FROM accounts').get().n,2)
  assert.equal(backup.prepare('SELECT data FROM state').get().data,before.data)
  assert.equal(backup.prepare("SELECT 1 FROM sqlite_schema WHERE name='contact_grants'").get(),undefined)
 }finally{backup.close()}
 const lookup=id=>({action:'bookingPhone',id})
 const download={action:'exportBookings',scope:'mine',from:day,to:day}
 const grant=contactAccess=>({action:'adminSetContactAccess',username:member,contactAccess})
 const members=async()=>(await admin({action:'adminUsers'})).users.filter(u=>u.contactAccess).map(u=>u.username)
 const slots=[active,bookings[4]].map(({device,day,start,end})=>({device,day,start,end,review:'approved',mine:false}))
 async function restricted(api){
  const state=await api()
  assert.deepEqual(state.bookings,slots)
  assert.equal(state.user?.contactAccess,undefined)
  await api(lookup(1),false)
  await api({...lookup(1),admin:true,mine:true,contactAccess:true,username},false)
 }
 const fresh=client()
 await fresh({action:'register',username:'新用户',phone:'13700137000',password:crypto.randomUUID(),contactAccess:true})
 // Neither the original browser key nor registration with the same phone establishes ownership.
 for(const api of [guest,legacy,stale,other,owner,fresh]){
  await restricted(api)
  await api({...grant(true),admin:true},false)
  await api({...download,scope:'admin'},false)
 }
 for(const value of [undefined,null,0,1,'true','false',[],{}])await admin(grant(value),false)
 for(const name of [undefined,null,'','管理员','不存在'])await admin({...grant(true),username:name},false)
 assert.deepEqual(await members(),[])
 await guest(download,false)
 await legacy(download,false)
 assert.deepEqual(await owner(download),{rows:[]})
 const link={action:'linkBooking',id:1,username}
 await owner(link,false)
 await admin({...link,username:member},false)
 assert.deepEqual(snapshot(),before)
 await admin(link)
 await admin({...link,id:2})
 const linked=snapshot()
 const state=await owner()
 assert.equal(state.bookings.find(b=>b.id===1).phone,active.phone)
 assert.equal(state.bookings.find(b=>b.id===2).note,active.note)
 assert.deepEqual((await owner(download)).rows.map(r=>r.id),[1,2])
 for(const api of [owner,admin])assert.deepEqual(await api(lookup(1)),{phone:active.phone})
 await owner(lookup(5),false)

 // Access applies to a registered account across devices, not to the booking itself.
 const tablet=client()
 await tablet(credentials)
 assert.deepEqual(await admin(grant(true)),{contactAccess:true})
 assert.deepEqual(await members(),[member])
 restart()
 for(const api of [other,tablet]){
  const view=await api()
  assert.equal(view.user.contactAccess,true)
  assert.deepEqual(view.bookings,[{...slots[0],id:1,person:active.person},{...slots[1],id:5,person:'旧预约'}])
  assert.deepEqual(await api(lookup(1)),{phone:active.phone})
  assert.deepEqual(await api(lookup(5)),{phone:''})
  for(const id of [2,3,4,999,0,-1,1.5,'1',null,undefined,[1],true])await api(lookup(id),false)
  await api({...lookup(2),admin:true,mine:true,review:'approved'},false)
  await api({action:'adminUsers'},false)
  await api({...download,scope:'admin'},false)
  assert.deepEqual(await api(download),{rows:[]})
 }
 for(const api of [guest,legacy,fresh])await restricted(api)
 const replay=tablet.replay()
 await tablet({action:'userLogout'})
 await restricted(replay)
 const disable=disabled=>admin({action:'adminSetDisabled',username:member,disabled})
 await disable(true)
 assert.deepEqual(await members(),[member])
 await restricted(other)
 await disable(false)
 assert.deepEqual(await other(lookup(1)),{phone:active.phone})
 assert.deepEqual(await admin(grant(false)),{contactAccess:false})
 await other(lookup(1),false)
 await restricted(other)
 restart()
 assert.deepEqual(await members(),[])
 await restricted(other)
 assert.deepEqual(snapshot(),linked)

 // A cached ID must not resolve after cancellation. Revocation while a grant
 // is suspended must also survive later re-enabling of bookings.
 await admin(grant(true))
 await admin({action:'cancel',id:1})
 await other(lookup(1),false)
 assert.deepEqual((await other()).bookings.map(b=>b.id),[5])
 await disable(true)
 await admin(grant(false))
 await disable(false)
 await other(lookup(5),false)
 assert.deepEqual((await other()).bookings,slots.slice(1))
 console.log('Contact authorization, anonymous occupancy, revocation, ownership, migration and export isolation passed')
}finally{
 env?.DB.close()
 rmSync(dir,{recursive:true,force:true})
}
