import {register} from './test-utils.mjs'
import {env} from './dev.mjs'
import {connect} from './database.mjs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const {default:worker}=await import('./dist/server/index.js')

function client(key,environment=env){
 let cookie=''
 return async data=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const r=await worker.fetch(new Request('https://example.org/api',{
   method:data?'POST':'GET',headers,body:JSON.stringify(data)
  }),environment)
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  const json=await r.json()
  assert.equal(typeof json==='string',!r.ok)
  return json
 }
}
const key=crypto.randomUUID(),applicant=client(key),second=client(crypto.randomUUID())
const visitor=client(),admin=client(crypto.randomUUID()),otherAdmin=client()
const booking={action:'book',day:'2099-01-01',start:540,end:600,person:'王明',phone:'13800138000',note:'private',device:1}
const login={action:'login',password:'admin'}
const approve=id=>({action:'approve',id})
const reject=id=>({action:'reject',id})
const cancel=id=>({action:'cancel',id})
const read=async(api,id)=>(await api()).bookings.find(x=>x.id===id)
const occupied=({day,start,end})=>({device:1,day,start,end,review:'approved',mine:false})
const device={action:'device',id:1,name:'电压钳',model:'',active:true,color:0}
const raw=async()=>JSON.parse((await env.DB.prepare('SELECT data FROM state').first()).data)
assert.deepEqual((await visitor()).devices,[{id:1,name:'电压钳',model:'',active:true,color:0}])
const otherBooking={...booking,phone:'13900139000'}
const directBooking={...booking,username:'王明账号'}
await register(applicant,directBooking.username,booking.phone)
await register(second,'陈欢账号',otherBooking.phone)
assert.match(await applicant({...booking,device:2}),/开放/)
for(const oldKey of ['not-a-uuid',key]){
 const stale=client(oldKey)
 assert.equal((await stale()).user,null)
 assert.match(await stale(booking),/登录/)
}
for(const invalid of [
 {day:'2099-02-30'}, {day:'2099-01-01T00:00:00Z'}, {start:545},
 {start:450}, {start:600}, {end:1350}, {end:'600'}, {note:'长'.repeat(201)}
])assert.equal(typeof await applicant({...booking,...invalid}),'string')

// Direct API calls must satisfy the same contact requirements in both roles.
async function checkContact(api){
 const slot={...directBooking,day:'2099-01-02'}
 for(const person of [undefined,{},'  ','王','王·','王明2','王\n明','李'.repeat(25)]){
  assert.match(await api({...slot,person}),/真实姓名/)
 }
 for(const phone of [
  undefined,null,'',13800138000,'   ','12345678901','1380013800','138001380000',
  '13800x38000','+86 12345678901','+123','+1234567890123456'
 ]){
  assert.match(await api({...slot,phone}),/手机/)
 }
}
await checkContact(applicant)

// Applicant-controlled fields can neither approve nor reassign a booking.
const forged={...booking,username:'陈欢账号',phone:' +86 138-0013-8000 ',review:'approved',mine:true,admin:true,canceled:true,reason:'test',ownerHash:key}
const results=await Promise.all([applicant(forged),applicant(forged)])
assert.equal(results.filter(r=>typeof r==='string').length,1)
assert.deepEqual(results.find(r=>r.id),{id:1,review:'pending'})
assert.equal((await raw()).bookings[0].ownerHash.length,64)
assert.ok(!JSON.stringify(await raw()).includes(key))
assert.match(await applicant(booking),/重复提交/)
// Ownership, not a display name, distinguishes two pending requests.
assert.match(await applicant({...booking,person:'改名测试'}),/重复提交/)
assert.deepEqual((await visitor()).bookings,[])
assert.deepEqual((await second()).bookings,[])
const mine=await read(applicant,1)
assert.equal(mine.mine,true)
assert.equal(mine.review,'pending')
assert.equal(mine.note,booking.note)
assert.equal(mine.phone,booking.phone)
assert.ok(!mine.ownerHash&&!mine.canceled&&!mine.reason)
assert.deepEqual(await second({...otherBooking,person:booking.person}),{id:2,review:'pending'})
assert.match(await visitor({...booking,start:600,end:660}),/登录/)
const adjacent=await applicant({...booking,start:600,end:660})
assert.equal(adjacent.review,'pending')
assert.deepEqual((await visitor()).bookings,[])
for(const action of [approve(1),reject(1),cancel(1),{...booking,id:1},device]){
 assert.match(await applicant(action),/登录/)
}

assert.match(await admin({...login,password:'invalid'}),/密码不正确/)
assert.equal((await visitor()).usingDefault,false)
assert.deepEqual(await admin(login),{})
assert.equal((await admin()).usingDefault,true)
assert.deepEqual(await otherAdmin(login),{})
await checkContact(admin)
assert.ok(!(await admin()).bookings.some(b=>'ownerHash' in b))
assert.equal((await read(admin,1)).person,booking.person)
assert.equal((await read(admin,1)).username,directBooking.username)
assert.deepEqual((await client(key)()).bookings,[])
assert.equal((await read(admin,1)).phone,booking.phone)
assert.match(await admin({...booking,id:1}),/已批准/)
assert.match(await admin(cancel(1)),/已批准/)
assert.match(await admin({...device,id:undefined}),/一台/)
assert.match(await admin({...device,id:2}),/一台/)
assert.match(await admin({...device,active:'false'}),/有效/)
assert.deepEqual(await admin({...device,active:false}),{})
assert.match(await admin(approve(1)),/开放/)
assert.match(await second({...otherBooking,person:'李丹'}),/开放/)
assert.deepEqual(await admin(device),{})

// A single approval is atomic with rejection of partial and exact overlaps.
const partial=await second({...otherBooking,start:570,end:630,person:'周宁'})
assert.deepEqual(await admin({...approve(1),start:600,person:'fake',phone:'13900139000'}),{})
assert.equal((await read(applicant,1)).start,540)
assert.equal((await read(applicant,1)).review,'approved')
assert.equal((await read(applicant,1)).phone,booking.phone)
assert.equal((await read(admin,1)).phone,booking.phone)
for(const id of [2,partial.id]){
 const rejected=await read(second,id)
 assert.equal(rejected.review,'rejected')
 assert.ok(rejected.reason)
 assert.match(await admin(approve(id)),/处理/)
}
assert.deepEqual((await applicant()).bookings.map(b=>b.id),[1,adjacent.id])
assert.equal((await read(admin,adjacent.id)).review,'pending')
assert.deepEqual(await admin(approve(adjacent.id)),{})
assert.match(await admin(reject(1)),/处理/)
assert.match(await applicant({...booking,start:570,end:660}),/已有/)
assert.match(await admin(directBooking),/已有/)
const nextSlot=occupied({...booking,start:600,end:660})
for(const api of [visitor,second]){
 assert.deepEqual((await api()).bookings.filter(b=>!b.mine),[occupied(booking),nextSlot])
 assert.equal(typeof await api({action:'bookingPhone',id:1}),'string')
}
assert.ok(!JSON.stringify(await visitor()).includes(booking.phone))
assert.equal((await read(applicant,1)).person,'王明')
assert.deepEqual(await admin(cancel(1)),{})
assert.equal((await read(applicant,1)).canceled,true)
assert.deepEqual((await visitor()).bookings,[nextSlot])
const retry=await applicant(booking)
assert.equal(retry.review,'pending')
assert.match(await admin({...reject(retry.id),reason:'长'.repeat(121)}),/无效/)
assert.deepEqual(await admin({...reject(retry.id),reason:'  仪器校验  '}),{})
assert.equal((await read(applicant,retry.id)).reason,'仪器校验')
assert.deepEqual((await second()).bookings.filter(b=>!b.mine),[nextSlot])
assert.match(await admin({...booking,id:retry.id}),/已批准/)

// Admin creation and changes immediately publish and settle competing requests.
const original=await second(otherBooking)
const direct=await admin(directBooking)
assert.equal(direct.review,'approved')
assert.equal((await read(admin,direct.id)).mine,false)
assert.equal((await read(applicant,direct.id)).mine,true)
assert.equal((await read(second,original.id)).review,'rejected')
const later={...booking,start:660,end:720}
const wait=await applicant(later)
assert.match(await admin({...later,id:direct.id,phone:'  '}),/手机/)
assert.equal((await read(admin,direct.id)).phone,booking.phone)
assert.equal((await read(applicant,wait.id)).review,'pending')
assert.deepEqual(await admin({...later,id:direct.id,phone:undefined}),direct)
assert.equal((await read(admin,direct.id)).phone,booking.phone)
assert.equal((await read(applicant,wait.id)).review,'rejected')
assert.match(await admin({...later,id:direct.id,person:' Anne-Marie Smith ',phone:'+1 202-555-0123'}),/手机|电话/)
assert.deepEqual(await admin({...later,id:direct.id,person:' Anne-Marie Smith '}),direct)
assert.equal((await read(admin,direct.id)).person,'Anne-Marie Smith')
assert.equal((await read(admin,direct.id)).phone,booking.phone)
assert.deepEqual((await visitor()).bookings,[nextSlot,occupied(later)])
const simultaneous=await Promise.all([applicant(booking),second({...otherBooking,person:'吴凡'})])
assert.equal(simultaneous.filter(r=>typeof r==='string').length,1)
const first=simultaneous.find(r=>r.id)
// Either connection can win. Retry only the account whose write lost the race.
const other=simultaneous[0].id?await second({...otherBooking,person:'李云'}):await applicant(booking)
assert.equal(other.review,'pending')
const decisions=await Promise.all([admin(approve(first.id)),otherAdmin(approve(other.id))])
assert.equal(decisions.filter(r=>typeof r==='string').length,1)
assert.deepEqual((await admin()).bookings.filter(r=>[first.id,other.id].includes(r.id)).map(r=>r.review).sort(),['approved','rejected'])

// Password change invalidates all other sessions. Recovery must not log anyone in.
const p=crypto.randomUUID(),phrase=crypto.randomUUID(),newpass=crypto.randomUUID()
assert.match(await admin({action:'password',password:'wrong',newpass:p}),/密码不正确/)
assert.match(await admin({action:'password',password:'admin',newpass:'short'}),/至少/)
assert.deepEqual(await admin({action:'password',password:login.password,newpass:p}),{})
assert.equal((await admin()).usingDefault,false)
assert.equal((await otherAdmin()).admin,false)
// The legacy phrase must stay disabled even if the old variable still exists.
env.RESET_SHA256=createHash('sha256').update(phrase).digest('hex')
assert.match(await visitor({action:'reset',phrase,newpass}),/邮箱/)
assert.equal((await admin()).admin,true)
const email='admin@example.invalid'
const messages=[]
env.sender={status:()=>({ready:true}),send:async m=>messages.push(m)}
const request={action:'resetCode',email}
assert.deepEqual(await visitor(request),{})
await new Promise(setImmediate)
assert.equal(messages.length,0)
const initial={scope:'admin',email}
assert.deepEqual(await admin({...initial,action:'mailCode'}),{})
const lastCode=()=>messages.at(-1).text.match(/\d{6}/)[0]
assert.deepEqual(await admin({...initial,action:'mailBind',code:lastCode()}),{})
assert.deepEqual(await visitor(request),{})
await new Promise(setImmediate)
assert.equal(messages.length,2)
assert.equal(messages.at(-1).to,email)
const reset={action:'reset',email,code:lastCode(),newpass}
assert.match(await visitor({...reset,newpass:'short'}),/至少/)
assert.match(await visitor({...reset,newpass:p}),/不同/)
assert.deepEqual(await visitor(reset),{})
assert.match(await visitor({...reset,newpass:p}),/失效/)
assert.equal((await visitor()).admin,false)
assert.equal((await admin()).admin,false)
assert.deepEqual((await admin()).bookings,(await visitor()).bookings)
assert.equal(typeof await admin({action:'bookingPhone',id:direct.id}),'string')
assert.equal((await read(applicant,direct.id)).mine,true)
assert.deepEqual((await raw()).sessions,{})
assert.ok(!JSON.stringify(await raw()).includes(phrase))
assert.match(await visitor({...login,password:p}),/密码/)
assert.match(await visitor(login),/密码/)
assert.deepEqual(await admin({...login,password:newpass}),{})
assert.deepEqual(await admin({action:'logout'}),{})
assert.equal((await admin()).admin,false)
for(let i=0;i<8;i++)assert.match(await visitor(login),/密码不正确/)
assert.match(await admin({...login,password:newpass}),/次数过多/)

// Existing data keeps its password, old approved slots and cancellations.
const legacy=connect(':memory:')
const old=await raw()
old.fails=0
delete old.lock
old.devices=[1,2,3,4].map(id=>({id,name:'电压钳 0'+id+' 号',model:'旧型号',color:id-1,active:true}))
const oldBooking={device:4,person:'测试',note:'保留',day:'2099-02-01',start:600,end:690}
const oldRequest={...oldBooking,id:5,person:'实验室1',review:'pending',day:'2099-02-04'}
old.bookings=[
 {...oldBooking,id:1},
 {...oldBooking,id:2,canceled:true},
 {...oldBooking,id:3,review:'pending'},
 {...oldBooking,id:4,review:'pending',day:'2001-02-03'},
 oldRequest
]
legacy.DB.prepare('INSERT INTO state VALUES (1,1,?)').bind(JSON.stringify(old)).run()
const legacyVisitor=client(null,legacy),legacyAdmin=client(null,legacy)
assert.deepEqual((await legacyVisitor()).devices,[{id:1,name:'电压钳',model:'',color:0,active:true}])
assert.deepEqual((await legacyVisitor()).bookings,[occupied(oldBooking)])
const legacyApplicant=client(null,legacy)
await register(legacyApplicant,directBooking.username,booking.phone)
assert.match(await legacyApplicant({...oldBooking,action:'book',device:1,phone:booking.phone}),/已有/)
assert.deepEqual(await legacyAdmin({...login,password:newpass}),{})
assert.equal((await read(legacyAdmin,1)).note,'保留')
assert.ok((await legacyAdmin()).bookings.every(b=>b.device===1))
assert.equal((await read(legacyAdmin,2)).canceled,true)
assert.match(await legacyAdmin(approve(3)),/已有/)
assert.match(await legacyAdmin(approve(4)),/开始时间/)
assert.deepEqual(await legacyAdmin(reject(3)),{})
// Existing requests without contact numbers can still be approved, moved and canceled.
assert.deepEqual(await legacyAdmin(approve(5)),{})
const moved={...oldRequest,action:'book',device:1,start:570}
assert.match(await legacyAdmin({...moved,person:'实验室2'}),/真实姓名/)
assert.deepEqual(await legacyAdmin(moved),{id:5,review:'approved'})
assert.deepEqual((await legacyVisitor()).bookings,[occupied(oldBooking),occupied(moved)])
assert.equal((await read(legacyAdmin,5)).person,oldRequest.person)
assert.deepEqual(await legacyAdmin(cancel(5)),{})
assert.deepEqual((await legacyVisitor()).bookings,[occupied(oldBooking)])
legacy.DB.close()

// Two matching sample-device reservations must only occupy one slot after merging.
const multi=connect(':memory:')
const records=[
 {...oldBooking,id:1,device:1}, {...oldBooking,id:2,device:2},
 {...oldBooking,id:3,device:2,day:'2099-03-05'},
 {...oldBooking,id:4,device:3,day:'2099-03-05',person:'另一位'},
 {...oldBooking,id:5,device:3}
]
multi.DB.prepare('INSERT INTO state VALUES (1,1,?)').bind(JSON.stringify({...old,bookings:records})).run()
const migrated=client(crypto.randomUUID(),multi)
assert.deepEqual((await migrated()).bookings,[occupied(oldBooking)])
assert.deepEqual(await migrated({...login,password:newpass}),{})
assert.deepEqual((await migrated()).bookings.map(r=>r.review),['approved','pending','pending'])
await register(client(null,multi),directBooking.username,booking.phone)
assert.equal((await migrated(directBooking)).id,6)
assert.deepEqual(await migrated(approve(3)),{})
assert.equal((await read(migrated,4)).review,'rejected')
assert.deepEqual(JSON.parse(multi.DB.prepare('SELECT data FROM state').first().data).originalBookings,records)
multi.DB.close()
console.log('Approval, privacy, recovery, concurrency and compatibility checks passed')
