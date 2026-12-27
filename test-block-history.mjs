import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {connect} from './database.mjs'
import {register} from './test-utils.mjs'
import './build.mjs'
const {default:app}=await import('./dist/server/index.js')

const dir=mkdtempSync(join(tmpdir(),'clamp-history-')),file=join(dir,'bookings.sqlite')
const clock=Date.now,day='2032-05-18',name='用户甲',other='用户乙',phone='13800138000'
let now=Date.parse(day+'T09:00:00+08:00'),env
function client(cookie=''){
 async function api(body,ok=true){
  const res=await app.fetch(new Request('https://example.invalid/api',{
   method:body?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)
  }),env)
  const data=await res.json()
  assert.equal(res.ok,ok,body?.action+' returned '+res.status+(res.ok?'':' '+data))
  if(!ok)assert.ok(res.status>=400&&res.status<500&&typeof data==='string')
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return data
 }
 api.cookie=()=>cookie
 return api
}
const query=username=>({action:'adminBlockHistory',username})
const admin=client(),guest=client(),alice=client(),bob=client()
const checkHistory=async(username,...history)=>assert.deepEqual(await admin(query(username)),{history})
const disable=(username,reason,expires=null,editing=false)=>admin({action:'adminSetDisabled',username,
 disabled:true,disabledReason:reason,disabledUntil:expires,editing})
const release=(username,ok=true)=>admin({action:'adminSetDisabled',username,disabled:false},ok)
const records=()=>env.DB.prepare('SELECT data FROM state').first().data
const restart=()=>{env.DB.close();env=connect(file)}

Date.now=()=>now
try{
 env=connect(file)
 const login={action:'login',password:'admin'}
 await admin(login)
 const stale=client(admin.cookie())
 await admin({action:'logout'})
 await admin(login)
 await register(alice,name,phone)
 await register(bob,other,'13900139000')
 const booking=await alice({action:'book',day,device:1,start:660,end:720,person:'李明',phone})
 await admin({action:'approve',id:booking.id})
 const before=records()
 await checkHistory(name)
 for(const username of [null,'','不存在'])await admin(query(username),false)

 // Simulate upgrading from a database holding one active and one expired block.
 const first={since:now,reason:'旧版记录',expires:now+60000,status:'active',releasedAt:null}
 const second={since:now,reason:'另一用户',expires:now+500,status:'expired',releasedAt:now+500}
 await disable(name,first.reason,first.expires)
 await disable(other,second.reason,second.expires)
 now+=1000
 env.DB.prepare('DROP TABLE booking_block_history').bind().run()
 restart()
 const backup=new DatabaseSync(file+'.pre-history.bak',{readOnly:true})
 try{
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(backup.prepare('SELECT count(*) AS n FROM booking_blocks').get().n,2)
  assert.equal(backup.prepare('SELECT data FROM state').get().data,before)
 }finally{backup.close()}
 await checkHistory(name,first)
 await checkHistory(other,second)
 for(const api of [guest,stale,alice,bob])await api({...query(name),admin:true},false)

 // Edits keep the original start. An early release must show its actual time.
 first.reason='补做培训'
 first.expires=now+120000
 await disable(name,first.reason,first.expires,true)
 await disable(name,first.reason,first.expires)
 await checkHistory(name,first)
 now+=3000
 // A failed archive must not silently unlock the account or duplicate a period.
 env.DB.prepare(`CREATE TEMP TRIGGER fail_archive AFTER INSERT ON booking_block_history
   BEGIN SELECT RAISE(FAIL,'archive failed'); END`).bind().run()
 await release(name,false)
 assert.equal((await alice()).user.disabled,true)
 await checkHistory(name,first)
 env.DB.prepare('DROP TRIGGER fail_archive').bind().run()
 await release(name)
 await release(name)
 Object.assign(first,{status:'manual',releasedAt:now})
 await checkHistory(name,first)
 for(const api of [guest,alice,bob])assert.ok(!JSON.stringify(await api()).includes(first.reason))

 // Expiry takes effect at the precise boundary. A later block cannot overwrite it.
 const timed={since:now,reason:'临时禁用',expires:now+2000,status:'active',releasedAt:null}
 await disable(name,timed.reason,timed.expires)
 now=timed.expires-1
 await checkHistory(name,timed,first)
 now++
 Object.assign(timed,{status:'expired',releasedAt:now})
 await checkHistory(name,timed,first)
 now+=10000
 const manual={since:now,reason:'',expires:null,status:'active',releasedAt:null}
 await disable(name,'')
 await checkHistory(name,manual,timed,first)
 await release(name)
 Object.assign(manual,{status:'manual',releasedAt:now})
 const latest={...manual,reason:'同毫秒再次禁用'}
 await disable(name,latest.reason)
 await checkHistory(name,{...latest,status:'active',releasedAt:null},manual,timed,first)
 await release(name)
 // A late release on an already expired account must not change the expiry time.
 await release(other)
 restart()
 await checkHistory(name,latest,manual,timed,first)
 await checkHistory(other,second)
 assert.equal(records(),before)
 assert.equal((await alice()).user.disabled,false)
 console.log('Per-user booking block history, migration, admin privacy, release times and persistence passed')
}finally{
 Date.now=clock
 env?.DB.close()
 rmSync(dir,{recursive:true,force:true})
}
