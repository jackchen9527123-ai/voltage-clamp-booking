import {createHash, randomInt, randomUUID, scryptSync, timingSafeEqual} from 'node:crypto'
import {MailSetupError} from './sender.mjs'

const base=(process.env.PUBLIC_URL||'http://localhost:3000/').replace(/\/$/,'')+'/'
const minute=60_000
const retries=[minute,5*minute,15*minute,60*minute]
const sha=value=>createHash('sha256').update(value).digest('hex')
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const states={pending:'待审批',approved:'已批准',rejected:'已驳回'}

function check(ok,error){if(!ok)throw new Error(error)}
function address(value){
 const email=typeof value==='string'?value.trim().toLowerCase():''
 const [local,domain,...extra]=email.split('@')
 check(email.length<=254&&local.length<=64&&/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/.test(local)
  &&domain&&!extra.length&&domain.includes('.')&&domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
  '请输入有效的邮箱地址')
 return email
}

function message(job){
 const link=base+(job.owner==='admin'?'#review':'#mine')
 const heading='电压钳预约 #'+job.booking+' · '+states[job.review]
 return {
  id:job.id,to:job.email,subject:heading,
  text:[heading,job.day+' '+clock(job.start)+' – '+clock(job.end)+'（北京时间）',
   '查看详情 '+link,'取消此邮箱的订阅 '+base+'#unsubscribe='+job.token].join('\n\n')
 }
}

export function createMail(db){
 db.exec(`
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS mail_bindings (
   owner TEXT PRIMARY KEY, email TEXT NOT NULL, token TEXT UNIQUE NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_codes (
   owner TEXT PRIMARY KEY, recipient TEXT NOT NULL, salt TEXT NOT NULL,
   proof BLOB NOT NULL, expires INTEGER NOT NULL, mistakes INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS mail_requests (
   owner TEXT NOT NULL, recipient TEXT NOT NULL, sent INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_outbox (
   id TEXT PRIMARY KEY, booking INTEGER NOT NULL, review TEXT NOT NULL,
   owner TEXT NOT NULL REFERENCES mail_bindings(owner) ON DELETE CASCADE,
   day TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
   attempts INTEGER NOT NULL DEFAULT 0, due INTEGER, UNIQUE(booking,review)
  );
  CREATE INDEX IF NOT EXISTS mail_due ON mail_outbox(due);
 `)
 const run=(sql,...args)=>db.prepare(sql).run(...args)
 const get=(sql,...args)=>db.prepare(sql).get(...args)
 const binding=owner=>owner&&get('SELECT * FROM mail_bindings WHERE owner=?',owner)
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE')
  try{
   const result=fn()
   db.exec('COMMIT')
   return result
  }catch(e){
   db.exec('ROLLBACK')
   throw e
  }
 }

 let sender,timer,active
 function wake(delay=0){
  if(!sender||active)return
  clearTimeout(timer)
  timer=setTimeout(()=>drain().catch(()=>{}),delay)
  timer.unref()
 }
 async function deliver(){
  while(sender?.status().ready){
   // Lease one job at a time. A restart can retry unfinished jobs.
   const job=transaction(()=>{
    const item=get(`SELECT o.*,b.email,b.token FROM mail_outbox o JOIN mail_bindings b USING(owner)
     WHERE due<=? ORDER BY due,o.rowid LIMIT 1`,Date.now())
    if(item)run('UPDATE mail_outbox SET due=? WHERE id=?',Date.now()+2*minute,item.id)
    return item
   })
   if(!job)return
   try{
    await sender.send(message(job),()=>binding(job.owner)?.token===job.token)
   }catch{
    const delay=retries[job.attempts]
    run('UPDATE mail_outbox SET attempts=attempts+1,due=? WHERE id=?',delay?Date.now()+delay:null,job.id)
    continue
   }
   run('DELETE FROM mail_outbox WHERE id=?',job.id)
  }
 }
 function drain(){
  if(!active)active=deliver().finally(()=>{
   active=null
   if(!sender?.status().ready)return
   const {next}=get('SELECT min(due) AS next FROM mail_outbox')
   if(next!=null)wake(Math.max(0,next-Date.now()))
  })
  return active
 }
 function stop(){
  clearTimeout(timer)
  sender=null
  return active
 }
 function start(service){
  sender=service
  wake()
 }

 // The state write is synchronous in the local SQLite adapter. A failed revision
 // check creates no jobs. No email is sent until the entire transaction commits.
 function commit(write,events){
  const result=transaction(()=>{
   const result=write.run()
   if(result.meta.changes)for(const b of events){
    const owner=b.review==='pending'?'admin':b.ownerHash
    if(!binding(owner))continue
    run(`INSERT INTO mail_outbox(id,booking,review,owner,day,start,end,due)
     VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(booking,review) DO NOTHING`,
     randomUUID(),b.id,b.review,owner,b.day,b.start,b.end,Date.now())
   }
   return result
  })
  wake()
  return result
 }

 function status(service,admin,owner){
  const info=service?.status()
  const result={ready:!!info?.ready,admin:'',applicant:binding(owner)?.email||''}
  if(admin)Object.assign(result,{
   admin:binding('admin')?.email||'',configurable:!!info?.configurable,
   pending:get('SELECT count(*) AS n FROM mail_outbox WHERE due IS NOT NULL').n,
   failed:get('SELECT count(*) AS n FROM mail_outbox WHERE due IS NULL').n
  })
  return result
 }

 async function requestCode(service,owner,email,challenge=''){
  check(service?.status().ready,'邮件服务尚未配置，请联系管理员')
  const now=Date.now(),recipient=sha(email),salt=randomUUID()
  const code=String(randomInt(1_000_000)).padStart(6,'0')
  transaction(()=>{
   run('DELETE FROM mail_requests WHERE sent<=?',now-1440*minute)
   run('DELETE FROM mail_codes WHERE expires<=?',now)
   check(get('SELECT count(*) AS n FROM mail_requests').n<75,'今日验证码发送次数已达上限，请稍后再试')
   const rate=get('SELECT max(sent) AS last,count(*) AS n FROM mail_requests WHERE (owner=? OR recipient=?) AND sent>?',owner,recipient,now-60*minute)
   check(!rate.last||rate.last<=now-minute,'发送过于频繁，请等待 60 秒再试')
   check(rate.n<5,'验证码发送次数过多，请一小时后再试')
   run('INSERT INTO mail_requests VALUES(?,?,?)',owner,recipient,now)
   run('INSERT OR REPLACE INTO mail_codes(owner,recipient,salt,proof,expires) VALUES(?,?,?,?,?)',
    owner,recipient,salt,scryptSync(code+challenge,salt,32),now+10*minute)
  })
  try{
   await service.send({id:randomUUID(),to:email,subject:'电压钳预约系统 · 邮箱验证',
    text:'邮箱验证码为 '+code+'，10 分钟内有效。请勿转发。如非本人操作，请忽略此邮件。'})
  }catch(e){
   run('DELETE FROM mail_codes WHERE owner=? AND salt=?',owner,salt)
   if(challenge&&e instanceof MailSetupError)throw e
   throw new Error('验证码发送失败，请稍后重试或联系管理员检查邮件服务')
  }
 }

 function bind(owner,email,code,challenge='',candidate=null){
  const target=candidate?'admin':owner
  const verified=transaction(()=>{
   const saved=get('SELECT * FROM mail_codes WHERE owner=?',owner)
   if(!saved||saved.expires<=Date.now()||saved.mistakes>=5)return false
   if(typeof code!=='string'||!/^\d{6}$/.test(code)||saved.recipient!==sha(email)
      ||!timingSafeEqual(saved.proof,scryptSync(code+challenge,saved.salt,32))){
    run('UPDATE mail_codes SET mistakes=mistakes+1 WHERE owner=?',owner)
    return false
   }
   run('DELETE FROM mail_codes WHERE owner=?',owner)
   if(binding(target)?.email!==email){
    // ON DELETE CASCADE removes retries for the old recipient.
    run('DELETE FROM mail_bindings WHERE owner=?',target)
    run('INSERT INTO mail_bindings VALUES(?,?,?)',target,email,randomUUID())
   }
   if(candidate){
    run("DELETE FROM mail_codes WHERE owner='admin'")
    candidate.save()
   }
   return true
  })
  check(verified,'验证码错误或已失效，请检查邮箱和验证码')
 }

 async function action(service,x,admin,applicant,session){
  if(x.action==='mailUnsubscribe'){
   check(typeof x.token==='string'&&x.token.length===36,'退订链接无效')
   run('DELETE FROM mail_bindings WHERE token=?',x.token)
   return
  }
  if(x.action==='mailSetup'||x.action==='mailSetupCode'||x.action==='mailRetry'){
   check(admin,'请先登录管理员账号')
   if(x.action!=='mailRetry'){
    check(service?.status().configurable,'当前不允许通过网页设置邮件服务')
    check(x.provider==='emailjs','发件服务已更新，请刷新页面后配置 EmailJS')
    const email=address(x.email)
    const {serviceId,templateId,publicKey,privateKey}=x
    const candidate=service.prepare({serviceId,templateId,publicKey,privateKey})
    // Require the same credentials and logged-in session that delivered the code.
    const challenge=sha(JSON.stringify([session,serviceId,templateId,publicKey,privateKey]))
    if(x.action==='mailSetupCode')return requestCode(candidate,'emailjs-setup',email,challenge)
    bind('emailjs-setup',email,x.code,challenge,candidate)
   }else{
    check(service?.status().ready,'请先配置邮件服务')
    run('UPDATE mail_outbox SET attempts=0,due=? WHERE due IS NULL',Date.now())
   }
   wake()
   return
  }
  check(x.scope==='admin'||x.scope==='applicant','请选择绑定身份')
  if(x.scope==='admin')check(admin,'请先登录管理员账号')
  const owner=x.scope==='admin'?'admin':applicant
  check(owner,'请在提交预约的浏览器中操作')
  if(x.action==='mailCode')return requestCode(service,owner,address(x.email))
  if(x.action==='mailBind')return bind(owner,address(x.email),x.code)
  check(x.action==='mailUnbind','操作无效')
  transaction(()=>{
   run('DELETE FROM mail_bindings WHERE owner=?',owner)
   run('DELETE FROM mail_codes WHERE owner=?',owner)
  })
 }
 return {start,stop,drain,commit,status,action}
}
