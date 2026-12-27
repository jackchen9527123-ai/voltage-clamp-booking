import assert from 'node:assert/strict'
import {register,ownerFor} from './test-utils.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {connect} from './database.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

const dir=mkdtempSync(join(tmpdir(),'clamp-feedback-'))
const file=join(dir,'bookings.sqlite')
const clock=Date.now
const day='2032-02-29'
const end=Date.parse(day+'T10:00:00+08:00')
let now=end-1,env
Date.now=()=>now

function client(key){
 let cookie=''
 return async (body,allowed=true)=>{
  const headers={'Content-Type':'application/json',Cookie:cookie}
  if(key)headers['X-Booking-Key']=key
  const path=['submitFeedback','readFeedback'].includes(body?.action)?'/api/feedback':'/api'
  const response=await app.fetch(new Request('https://example.invalid'+path,{
   method:body?'POST':'GET',headers,body:JSON.stringify(body)
  }),env)
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  const value=await response.json()
  if(!response.ok){
   assert.ok(response.status>=400&&response.status<500)
   assert.equal(typeof value,'string')
   assert.doesNotMatch(value,/内部异常|base64|ownerHash|sqlite/i)
  }
  if(allowed!==null)assert.equal(response.ok,allowed,body?.action+' #'+body?.id)
  return value
 }
}

try{
 env=connect(file)
 const key=crypto.randomUUID()
 const owner=client(key),admin=client(crypto.randomUUID()),guest=client(),other=client(crypto.randomUUID())
 const phone='13800138000'
 const credentials=await register(owner,'李静账号',phone)
 await register(other,'其他账号','13900139000')
 const ownerHash=ownerFor(env,credentials.username)
 const approved={id:1,person:'李静',phone,day,start:540,end:600,device:1,ownerHash,review:'approved'}
 const bookings=[
  approved,
  {...approved,id:2,start:480,end:540},
  {...approved,id:3,day:'2032-03-01'},
  {...approved,id:4,review:'pending'},
  {...approved,id:5,review:'rejected'},
  {...approved,id:6,canceled:true},
  {...approved,id:7,ownerHash:undefined,start:510,end:540,day:'2032-02-27'},
  {...approved,id:8,start:600,end:630},
  {...approved,id:9,start:630,end:660},
  {...approved,id:10,start:660,end:690}
 ]
 env.DB.prepare('INSERT INTO state VALUES(1,1,?)').bind(JSON.stringify({
  devices:[],bookings,sessions:{},fails:0
 })).run()
 await admin({action:'login',password:'admin'})
 const snapshot=()=>env.DB.prepare('SELECT * FROM state').first()
 const initial=snapshot()
 const image=(width=480)=>sharp({create:{width,height:320,channels:3,background:'#567abc'}})
 const url=bytes=>'data:image/jpeg;base64,'+bytes.toString('base64')
 const jpeg=await image().withExif({IFD0:{Copyright:'local-only-test'}}).jpeg().toBuffer()
 assert.ok((await sharp(jpeg).metadata()).exif)
 const report={action:'submitFeedback',id:1,normal:false,note:'内部异常：噪声偏高',photo:url(jpeg)}
 const read=id=>({action:'readFeedback',id})

 // Opening a stale form or guessing an ID is insufficient, even as admin.
 const due=async api=>(await api()).bookings.filter(b=>b.feedbackDue).map(b=>b.id)
 assert.deepEqual(await due(owner),[2])
 await owner(report,false)
 now=end
 for(const api of [owner,admin])assert.deepEqual(await due(api),[1,2])
 const publicBefore=(await guest()).bookings
 assert.ok(publicBefore.every(b=>!('feedback' in b)&&!('feedbackDue' in b)))
 for(const api of [guest,client(key),other,admin])await api({...report,key,ownerHash,mine:true},false)
 for(const id of [3,4,5,6,7,999,0,'1',null])await owner({...report,id},false)
 for(const invalid of [
  {normal:undefined},{normal:'false'},{normal:0},{note:'  '},{note:'长'.repeat(301)},
  {normal:undefined,photo:undefined},{note:'',photo:''},{note:undefined,photo:null},
  {photo:false},{photo:0},{photo:{}},{photo:[]},{photo:' '},{photo:'data:image/jpeg;base64,'},
  {photo:url(jpeg).replace('image/jpeg','image/png')},{photo:url(Buffer.from('not an image'))},
  {photo:url(await image().png().toBuffer())},{photo:url(jpeg.subarray(0,60))},
  {photo:url(await image(1441).jpeg().toBuffer())},{photo:url(Buffer.alloc(320*1024+1))}
 ])await owner({...report,...invalid},false)
 await owner(read(1),false)
 assert.deepEqual(snapshot(),initial)

 // Exactly at the end of the slot, simultaneous submissions can create one report.
 const results=await Promise.all([owner(report,null),owner(report,null)])
 assert.equal(results.filter(x=>typeof x==='string').length,1)
 const detail=await owner(read(1))
 assert.deepEqual(Object.keys(detail).sort(),['normal','note','photo','submittedAt'])
 assert.equal(detail.normal,false)
 assert.equal(detail.note,report.note)
 assert.equal(detail.submittedAt,now)
 assert.match(detail.photo,/^data:image\/jpeg;base64,/)
 const stored=Buffer.from(detail.photo.split(',')[1],'base64')
 const metadata=await sharp(stored).metadata()
 assert.equal(metadata.format,'jpeg')
 assert.equal(metadata.exif,undefined)
 await sharp(stored).raw().toBuffer()
 assert.deepEqual(await admin(read(1)),detail)
 for(const api of [guest,other]){
  await api(read(1),false)
  assert.deepEqual((await api()).bookings,publicBefore)
 }
 for(const api of [owner,admin]){
  assert.deepEqual(await due(api),[2])
  const rows=(await api()).bookings
  assert.deepEqual(rows.find(b=>b.id===1).feedback,{normal:false,submittedAt:now})
  assert.doesNotMatch(JSON.stringify(rows),/内部异常|base64|ownerHash/)
 }
 await owner({...report,id:2,normal:true,note:''})
 assert.equal((await owner(read(2))).normal,true)

 // Missing, empty and null attachments are all explicit no-photo reports.
 now=Date.parse(day+'T11:30:00+08:00')
 const withoutPhotos=[
  {id:8,normal:true},
  {id:9,normal:false,note:'内部异常：信号不稳',photo:''},
  {id:10,normal:true,photo:null}
 ]
 assert.deepEqual(await due(owner),[8,9,10])
 for(const fields of withoutPhotos){
  const {id,normal,note=''}=fields
  await owner({action:'submitFeedback',...fields})
  const expected={normal,note,submittedAt:now}
  assert.deepEqual(env.feedback.summary().get(id),{normal,submittedAt:now})
  assert.deepEqual(env.feedback.details(id),{normal,note})
  for(const api of [owner,admin]){
   assert.deepEqual(await api(read(id)),{...expected,photo:''})
   assert.deepEqual((await api()).bookings.find(b=>b.id===id).feedback,{normal,submittedAt:now})
  }
  await other(read(id),false)
  await owner({...report,id},false)
 }
 assert.deepEqual((await guest()).bookings,publicBefore)
 assert.deepEqual(snapshot(),initial)

 env.DB.close()
 env=null
 env=connect(file)
 assert.deepEqual(await due(owner),[])
 const anotherDevice=client()
 await anotherDevice(credentials)
 assert.deepEqual(await anotherDevice(read(1)),detail)
 for(const {id,normal,note=''} of withoutPhotos){
  assert.deepEqual(await owner(read(id)),{normal,note,photo:'',submittedAt:now})
 }
 now+=8*3600000
 await admin(read(1),false)
 await owner({...report,normal:true,note:''},false)
 assert.deepEqual(await owner(read(1)),detail)
 assert.deepEqual(snapshot(),initial)
 console.log('Post-use feedback, end time, private JPEG validation, concurrency and persistence passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(dir,{force:true,recursive:true})
}
