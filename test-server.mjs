import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import assert from 'node:assert/strict'
const temp=mkdtempSync('./data-test-')
let child,base,cookie=''
async function start(){
  child=fork('server.mjs',{env:{...process.env,DATA_DIR:temp,PORT:'0',HOST:'127.0.0.1'}})
  const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>[null])])
  assert.ok(port)
  base='http://127.0.0.1:'+port
}
async function stop(){
  if(child.exitCode===null){
    const done=once(child,'exit')
    child.kill()
    await done
  }
}
async function api(data){
  const res=await fetch(base+'/api',{method:data?'POST':'GET',body:JSON.stringify(data),headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json'}})
  if(res.headers.has('set-cookie')){
    const c=res.headers.get('set-cookie')
    assert.match(c,/Secure; HttpOnly/)
    cookie=c.split(';')[0]
  }
  return res.json()
}
try{
 await start()
 const page=await (await fetch(base)).text()
 assert.ok(!page.includes('激活码')&&page.includes('管理员登录'))
 assert.deepEqual(await api({action:'login',password:'admin'}),{})
 assert.equal((await api()).admin,true)
 const p=crypto.randomUUID()
 assert.deepEqual(await api({action:'password',password:'admin',newpass:p}),{})
 assert.deepEqual(await api({action:'book',day:'2099-04-20',start:540,end:600,person:'测试',note:'示例',device:2}),{})
 await stop()
 cookie=''
 await start()
 const state=await api()
 assert.equal(state.bookings.length,1)
 assert.equal(state.bookings[0].note,'')
 assert.match(await api({action:'login',password:'admin'}),/密码/)
 assert.deepEqual(await api({action:'login',password:p}),{})
 assert.equal((await api()).bookings[0].note,'示例')
 assert.deepEqual(await api({action:'logout'}),{})
 assert.equal((await api()).admin,false)
 console.log('HTTP and SQLite persistence checks passed')
}finally{
 await stop()
 rmSync(temp,{recursive:true})
}
