import {env} from './dev.mjs'
import assert from 'node:assert/strict'
const {default:w}=await import('./dist/server/index.js')
let cookie=''
async function api(data,auth=false){
 const r=await w.fetch(new Request('https://example.org/api',{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:auth?cookie:''},body:JSON.stringify(data)}),env)
 if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
 return r.json()
}
const b={action:'book',day:'2099-01-01',start:540,end:600,person:'王明',note:'private',device:1}
const both=await Promise.all([api(b),api(b)])
assert.equal(both.filter(v=>typeof v==='string').length,1)
assert.match(await api(b),/已有/)
assert.deepEqual(await api({...b,start:600,end:660}),{})
assert.deepEqual(await api({...b,device:2}),{})
assert.equal((await api()).bookings[0].note,'')
const cancel={action:'cancel',id:1}
assert.match(await api(cancel),/登录/)
const login={action:'login',password:'admin'}
assert.match(await api({...login,password:'invalid'}),/密码不正确/)
assert.equal((await api()).usingDefault,false)
assert.deepEqual(await api(login),{})
assert.equal((await api(undefined,true)).usingDefault,true)
const firstSession=cookie
assert.deepEqual(await api(login),{})
assert.match(await api({action:'password',password:'wrong',newpass:crypto.randomUUID()},true),/密码不正确/)
assert.match(await api({action:'password',password:'admin',newpass:'short'},true),/至少/)
assert.equal((await api(undefined,true)).admin,true)
assert.deepEqual(await api(cancel,true),{})
assert.deepEqual(await api(b),{})
const p=crypto.randomUUID()
assert.deepEqual(await api({action:'password',password:login.password,newpass:p},true),{})
assert.equal((await api(undefined,true)).usingDefault,false)
const current=cookie
cookie=firstSession
assert.equal((await api(undefined,true)).admin,false)
cookie=current
await api({action:'logout'},true)
assert.equal((await api(undefined,true)).admin,false)
assert.match(await api({action:'login',password:login.password}),/密码/)
assert.deepEqual(await api({action:'login',password:p}),{})
assert.deepEqual(await api({action:'device',id:1,name:'一号',model:'test',active:false,color:1},true),{})
assert.match(await api(b),/开放/)
console.log('All checks passed')
