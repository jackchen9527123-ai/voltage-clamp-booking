import {handleFeedback,ended} from './feedback-api.mjs'

const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),i=>i.toString(16).padStart(2,'0')).join('')
async function hash(s,salt){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(s),'PBKDF2',false,['deriveBits'])
 return Array.from(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256))).join('-')
}
function check(v,msg='数据无效'){if(!v)throw Error(msg)}

// The original four sample devices now share one calendar. Adapt old snapshots
// at read time so the next revision-checked write also persists the upgrade.
function normalizeState(state){
 const first=state.devices.find(d=>d.id===1)
 const device={id:1,name:'电压钳',model:'',color:0,active:first?.active??true}
 if(first&&(state.devices.length===1||first.name!=='电压钳 01 号')){
  device.name=first.name
  device.model=first.model
  device.color=first.color
 }
 if(state.devices.length>1){
  // Keep an immutable copy of the pre-merge records, never returned by the API.
  state.originalBookings=state.bookings
  state.originalDevices=state.devices
  state.originalMaxId=state.bookings.reduce((max,b)=>Math.max(max,b.id),0)
  const seen=new Set()
  state.bookings=state.bookings.filter(b=>{
   if(b.canceled||b.review!==undefined)return true
   const signature=JSON.stringify([b.day,b.start,b.end,b.person,b.note||''])
   if(seen.has(signature))return false
   seen.add(signature)
   return true
  }).map(b=>({...b,device:1}))
  const current=new Date(Date.now()+28800000).toISOString().slice(0,16)
  const upcoming=state.bookings.filter(b=>!b.canceled&&b.review===undefined&&
    b.day+'T'+String(Math.floor(b.start/60)).padStart(2,'0')+':'+String(b.start%60).padStart(2,'0')>current)
  for(const b of upcoming){
   if(upcoming.some(r=>r!==b&&overlaps(b,r)))b.review='pending'
  }
 }
 state.devices=[device]
 for(const booking of state.bookings){
  booking.device=1
  if(booking.review===undefined)booking.review='approved'
 }
}

const publicBooking=b=>b.review==='approved'&&!b.canceled
// Older free-text names may include a phone number. Keep it off group calendars.
function groupBookingName(person){
 return String(person??'').replace(/[+＋(（]?\p{Nd}(?:[\s.()（）+＋\p{Pd}]*\p{Nd}){6,}[)）]?/gu,'').trim()||'预约人'
}

// Legacy rows without an applicant key cannot receive a private report.
const reportable=(b,now)=>!!b.ownerHash&&publicBooking(b)&&ended(b,now)

// The account establishes who may submit a report. A matching phone
// number also stops a new application, but grants no access to a past report.
function checkFeedbackGate(bookings,feedback,owner,phone,admin,now){
 let reports
 for(const b of bookings){
  if(!(owner&&owner===b.ownerHash||phone&&phone===b.phone)||!reportable(b,now))continue
  // A completed status report is sufficient. Its photo is optional.
  reports??=feedback.summary()
  if(reports.has(b.id))continue
  if(admin)throw Error('申请人还有使用反馈未补交，补齐后才能预约或批准。旧记录请先核实并关联账号。')
  throw Error(owner===b.ownerHash?'请先在「我的申请」补齐所有待反馈记录后再预约。':
   '此手机号有待补交反馈的旧预约，请联系管理员核实并关联账号，再到「我的申请」填写反馈。')
 }
}

function visibleBookings(bookings,admin,owner,feedback,accounts,contactAccess){
 const profiles=new Map()
 const now=Date.now()
 let reports
 const visible=[]
 for(const original of bookings){
  const {ownerHash,...booking}=original
  const mine=!!owner&&ownerHash===owner
  if(admin||mine){
   if(feedback&&reportable(original,now)){
    reports??=feedback.summary()
    const saved=reports.get(booking.id)
    if(saved)booking.feedback=saved
    else booking.feedbackDue=true
   }
   if(admin&&ownerHash){
    if(!profiles.has(ownerHash))profiles.set(ownerHash,accounts.byOwner(ownerHash))
    const profile=profiles.get(ownerHash)
    if(profile)booking.username=profile.username
    if(profile?.disabled)booking.bookingDisabled=true
   }
   visible.push({...booking,mine})
  }else if(publicBooking(booking)){
   const {id,device,day,start,end,person,review}=booking
   // Whitelist occupancy data. Even the booking ID stays out of the public calendar.
   const slot={device,day,start,end,review,mine:false}
   if(contactAccess)Object.assign(slot,{id,person:groupBookingName(person)})
   visible.push(slot)
  }
 }
 return visible
}

function overlaps(a,b){
 return a.device===b.device&&a.day===b.day&&a.start<b.end&&b.start<a.end
}

function checkSlot(state,slot,original,today,minute){
 const {day,start,end,device}=slot
 check(state.devices.some(d=>d.id===device&&d.active),'请选择开放预约的仪器')
 check(typeof day==='string'&&/^\d{4}-\d\d-\d\d$/.test(day)&&new Date(day).toISOString().slice(0,10)===day,'日期无效')
 check(Number.isInteger(start)&&Number.isInteger(end)&&480<=start&&start<end&&end<=1320&&start%30===0&&end%30===0,'请选择有效时间')
 check(day>today||day===today&&start>minute,'开始时间已到，请选择未来的时段')
 check(!state.bookings.some(r=>r!==original&&!r.canceled&&r.review==='approved'&&overlaps(slot,r)),
       '该仪器在所选时段已有预约，请更换时间')
}

// Publishing a booking and closing any competing requests share the same
// revision-checked write. A losing concurrent approval must be retried.
function publish(bookings,booking){
 booking.review='approved'
 for(const other of bookings){
  if(other.review==='pending'&&!other.canceled&&overlaps(booking,other)){
   other.review='rejected'
   other.reason='该时段已安排其他预约，请另选时间'
  }
 }
}

function checkBookingAccess(accounts,owner,admin){
 check(!accounts.isDisabled(owner),admin?'该用户已禁用预约，请在「用户管理」解除禁用后再操作。':
  '当前账号已禁用预约，如需恢复请联系管理员。')
}

function updateBookings(state,x,admin,user,field,feedback,accounts){
 const {bookings}=state
 const {action,id}=x
 const timestamp=Date.now()
 const now=new Date(timestamp+28800000)
 const today=now.toISOString().slice(0,10)
 const minute=now.getUTCHours()*60+now.getUTCMinutes()
 const original=bookings.find(b=>b.id===id)
 // A public phone number is not proof of ownership. An administrator must
 // confirm each legacy record separately. Existing accounts cannot be reassigned.
 if(action==='linkBooking'){
  check(admin,'请先登录管理员账号')
  check(original,'找不到该预约记录')
  check(!accounts.byOwner(original.ownerHash),'此记录已关联个人账号')
  const target=accounts.byName(x.username)
  check(target,'请确认预约人已注册，并填写正确的用户名')
  const {phone}=phoneNumber(original.phone||x.phone)
  check(phone&&phone===target.phone,'手机号与该账号不一致，无法关联')
  if(!original.phone)original.phone=phone
  original.ownerHash=target.owner
  return {}
 }
 const upcoming=when=>original.day>today||original.day===today&&when>minute
 if(action==='approve'||action==='reject'){
  check(original&&!original.canceled&&original.review==='pending','该申请不存在或已处理，请刷新列表')
  if(action==='reject'){
   original.review='rejected'
   original.reason=x.reason==null?'':field('reason',120,false)
  }else{
   checkBookingAccess(accounts,original.ownerHash,true)
   checkSlot(state,original,original,today,minute)
   // An application submitted before a previous slot ended may now be blocked.
   checkFeedbackGate(bookings,feedback,original.ownerHash,original.phone,true,timestamp)
   publish(bookings,original)
  }
  return {}
 }
 if(action==='cancel'){
  check(original&&!original.canceled&&original.review==='approved'&&upcoming(original.end),'只能取消尚未结束的已批准预约')
  original.canceled=true
  return {}
 }
 check(action==='book','操作无效')
 if(id!=null){
  check(original&&!original.canceled&&original.review==='approved'&&upcoming(original.start),'只能修改尚未开始的已批准预约')
 }
 const {day,start,end,device}=x
 const applicant=original?accounts.byOwner(original.ownerHash):admin?accounts.byName(x.username):user
 checkBookingAccess(accounts,applicant?.owner,admin)
 const contact=bookingContact(x,original)
 check(!contact.invalid,contact.message)
 const slot={day,start,end,device,...contact,note:field('note',200,false)}
 if(!original)check(applicant,admin?'请填写预约人已注册的用户名':'请先登录个人账号')
 if(applicant)check(applicant.phone===contact.phone,'手机号码必须与申请人注册手机号一致')
 checkSlot(state,slot,original,today,minute)
 if(!original)checkFeedbackGate(bookings,feedback,applicant.owner,slot.phone,admin,timestamp)
 if(!admin)check(!bookings.some(r=>!r.canceled&&r.review==='pending'&&r.device===device&&
   r.day===day&&r.start===start&&r.end===end&&r.ownerHash===applicant.owner),'相同的申请正在等待审批，请勿重复提交')
 const booking=original||{id:bookings.reduce((max,r)=>Math.max(max,r.id),state.originalMaxId||0)+1,review:'pending',ownerHash:applicant.owner}
 Object.assign(booking,slot)
 if(!original)bookings.push(booking)
 if(admin)publish(bookings,booking)
 return {id:booking.id,review:booking.review}
}

// Export only the requested columns, and evaluate access on this request,
// independently of the records that may still be rendered in an open tab.
function exportBookings(bookings,x,admin,owner,feedback){
 const personal=x.scope==='mine'
 check(personal||x.scope==='admin','请选择导出范围')
 if(personal)check(owner,'请先登录个人账号再导出')
 else check(admin,'请先登录管理员账号')
 const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&
  Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
 const validTime=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t)
 const {from,to,begin='00:00',finish='23:59',filter='all'}=x
 check(validDay(from)&&validDay(to)&&validTime(begin)&&validTime(finish),'请选择有效日期和时间')
 const since=from+'T'+begin,until=to+'T'+finish
 check(since<until,'结束时间必须晚于开始时间')
 check(['all','approved','pending','rejected','expired','canceled'].includes(filter),'请选择导出状态')
 const now=new Date(Date.now()+28800000).toISOString().slice(0,16)
 const moment=(day,m)=>day+'T'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
 const rows=[]
 for(const b of bookings){
  if(personal&&b.ownerHash!==owner)continue
  const {id,person,phone='',day,start,end}=b
  const first=moment(day,start),last=moment(day,end)
  if(last<=since||first>=until)continue
  const kind=b.canceled?'canceled':b.review==='pending'&&first<=now?'expired':b.review
  if(filter!=='all'&&kind!==filter)continue
  const status={pending:'待审批',approved:now>=last?'已结束':now>=first?'使用中':'已批准',
   canceled:'已取消',rejected:'已驳回',expired:'已过期'}[kind]
  // Only fetch notes after ownership, interval and status filters have passed.
  const completed=kind==='approved'&&now>=last
  const report=completed?feedback.details(id):null
  const instrumentStatus=report?(report.normal?'正常':'异常'):completed&&b.ownerHash?'待反馈':''
  rows.push({id,person,phone,day,start,end,status,instrumentStatus,feedbackNote:report?.note||''})
 }
 rows.sort((a,b)=>a.day.localeCompare(b.day)||a.start-b.start||a.id-b.id)
 return {rows}
}

function clearCookie(headers){
 headers['Set-Cookie']='clamp=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'
}

async function startSession(state,headers){
 const cookie=crypto.randomUUID()
 state.sessions=Object.fromEntries(Object.entries(state.sessions).filter(([,v])=>v>Date.now()).slice(-9))
 state.sessions[await digest(cookie)]=Date.now()+28800000
 headers['Set-Cookie']='clamp='+cookie+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'
}

export default {async fetch(req,env){
 const path=new URL(req.url).pathname,feedbackRoute=path==='/api/feedback'
 if(!feedbackRoute&&path!='/api')return new Response(page,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})
 const headers={'Cache-Control':'no-store','X-Server-Time':String(Date.now())}
 const send=(res,status=200)=>Response.json(res,{status,headers})
 try{
 const db=env.DB
 const row=await db.prepare('SELECT * FROM state WHERE id=1').first()
 const s=row?JSON.parse(row.data):{devices:[],bookings:[],sessions:{},fails:0}
 normalizeState(s)
 const token=await digest((req.headers.get('Cookie')||'').match(/(?:^|; *)clamp=([^;]+)/)?.[1]||'')
 const admin=s.sessions[token]>Date.now()
 const user=admin?null:env.accounts.session(token)
 const owner=user?.owner
 if(!feedbackRoute&&req.method==='GET'){
  const contactAccess=env.accounts.canViewContacts(owner)
  return send({
   user:user?{username:user.username,phone:user.phone,...env.accounts.access(owner),...(contactAccess?{contactAccess:true}:{})}:null,
   admin,usingDefault:admin&&!s.pass,devices:s.devices,
   bookings:visibleBookings(s.bookings,admin,owner,env.feedback,env.accounts,contactAccess),
   mail:env.mail?.status(env.sender,admin,owner)??{ready:false,admin:'',applicant:''}
  })
 }
 check(req.method==='POST'&&req.headers.get('Content-Type')==='application/json'&&Number(req.headers.get('content-length')||0)<(feedbackRoute?450000:12000))
 const x=await req.json()
 check(x&&typeof x==='object'&&!Array.isArray(x)&&typeof x.action==='string')
 const a=x.action
 const active=()=>!!owner&&env.accounts.session(token)?.owner===owner
 if(user)check(active(),'登录已失效，请重新登录')
 if(feedbackRoute){
  const booking=Number.isSafeInteger(x.id)&&x.id>0&&s.bookings.find(b=>b.id===x.id&&publicBooking(b))
  return send(await handleFeedback(env,x,booking,row?.rev,owner,admin,active))
 }
 if(['register','userLogin','userPassword','userLogout'].includes(a)){
  check(!admin,'请先退出管理员账号')
  if(a==='userLogout'){
   env.accounts.logout(token)
   clearCookie(headers)
  }else{
   const result=await env.accounts.authenticate(x,token,phoneNumber,env.clientIp||'local')
   if(result.mustChangePassword)return send(result)
   headers['Set-Cookie']=result
  }
  return send({})
 }
 if(a==='adminSetDisabled'){
  check(admin,'请先登录管理员账号')
  return send(env.accounts.setDisabled(x.username,x.disabled,row.rev,s.sessions[token],x))
 }
 if(a==='adminSetContactAccess'){
  check(admin,'请先登录管理员账号')
  return send(env.accounts.setContactAccess(x.username,x.contactAccess,row.rev,s.sessions[token]))
 }
 if(a==='adminUsers'||a==='adminBlockHistory'){
  check(admin&&s.sessions[token]>Date.now()&&(await db.prepare('SELECT rev FROM state WHERE id=1').first())?.rev===row.rev,
    '请先登录管理员账号或刷新后重试')
  if(a==='adminBlockHistory')return send({history:env.accounts.blockHistory(x.username)})
  return send({users:env.accounts.list(s.bookings)})
 }
 if(a==='bookingPhone'){
  check(admin||user,'请先登录有查看权限的账号')
  check((await db.prepare('SELECT rev FROM state WHERE id=1').first())?.rev===row.rev,'排期已更新，请刷新后重试')
  // Recheck the live session and grant on every lookup, even from an old tab.
  const booking=Number.isSafeInteger(x.id)&&x.id>0&&s.bookings.find(b=>b.id===x.id&&publicBooking(b))
  check(booking&&(s.sessions[token]>Date.now()||active()&&
    (booking.ownerHash===owner||env.accounts.canViewContacts(owner))),'该预约已不可查看或无查看权限，请刷新日历')
  return send({phone:booking.phone||''})
 }
 if(a==='exportBookings'){
  if(x.scope==='admin')check(admin&&(await db.prepare('SELECT rev FROM state WHERE id=1').first())?.rev===row.rev,'请重新登录管理员账号或刷新后再导出')
  return send(exportBookings(s.bookings,x,admin,owner,env.feedback))
 }
 if(a.startsWith('mail')){
  check(env.mail,'邮件功能不可用')
  if(admin)check((await db.prepare('SELECT rev FROM state WHERE id=1').first())?.rev===row.rev,'资料已更新，请刷新后重试')
  await env.mail.action(env.sender,x,admin,owner,token)
  return send({})
 }
 let error='',response={},events=[],resetProof
 function field(k,n,required=true){
  if(x[k]==null&&!required)return ''
  check(typeof x[k]==='string'&&x[k].length<=n&&(!required||x[k].trim()))
  return x[k].trim()
 }
 if(a==='resetCode'){
  check(env.mail,'邮件功能不可用')
  env.mail.requestReset(env.sender,x.email)
  return send({})
 }
 if(user&&['login','logout','reset'].includes(a))throw Error('请先退出个人账号')
 const resetUser=a==='adminResetUser'
 if(a==='login'||a==='password'||a==='reset'||resetUser){
  const reset=a==='reset'
  if(a==='password'||resetUser)check(admin,'请先登录管理员账号')
  if(reset){
   check(env.mail&&typeof x.email==='string'&&typeof x.code==='string','请通过绑定邮箱获取验证码')
   resetProof=env.mail.authorizeReset(x.email,x.code)
  }else check(!s.lock||Date.now()>s.lock,'尝试次数过多，请稍后再试')
  const checkPassword=async password=>s.pass?await hash(password,s.salt)===s.pass:password==='admin'
  if(!reset&&!(await checkPassword(field('password',128)))){
   if(++s.fails>=8){s.lock=Date.now()+60000;s.fails=0}
   error=resetUser?'管理员密码不正确':'密码不正确'
  }else if(resetUser){
   return send(await env.accounts.resetUser(field('username',64),row.rev,s.sessions[token]))
  }else{
   s.fails=0
   delete s.lock
   if(a!=='login'){
    const p=field('newpass',128)
    check(p.length>=8&&!(await checkPassword(p)),'新密码至少 8 位，且需不同于原密码')
    s.salt=crypto.randomUUID()
    s.pass=await hash(p,s.salt)
    s.sessions={}
   }
   if(reset)clearCookie(headers)
   else await startSession(s,headers)
  }
 }else if(a==='logout'){
  delete s.sessions[token]
  clearCookie(headers)
 }else{
  if(!admin){
   check(a==='book'&&x.id==null,'请先登录管理员账号')
   check(user,'请先注册并登录个人账号再预约')
  }
  if(a==='device'){
   check(x.id===1,'系统仅支持一台电压钳')
   check([true,false,1,0].includes(x.active),'请选择有效的预约状态')
   const d={name:field('name',30),model:field('model',50,false),active:!!x.active,color:x.color??s.devices[0].color}
   check(Number.isInteger(d.color)&&d.color>=0&&d.color<6)
   Object.assign(s.devices[0],d)
  }else{
   const before=new Map(s.bookings.map(b=>[b.id,b.review]))
   response=updateBookings(s,x,admin,user,field,env.feedback,env.accounts)
   events=s.bookings.filter(b=>!b.canceled&&(
    b.review==='pending'?!before.has(b.id):before.get(b.id)==='pending'
   ))
  }
 }
 // Recheck in the same SQLite statement as the write in case a second
 // connection disabled this account after validation. Keep the mail queue atomic.
 const targetId=a==='book'?response.id:a==='approve'?x.id:null
 const targetOwner=targetId==null?null:s.bookings.find(b=>b.id===targetId)?.ownerHash
 const write=db.prepare(`INSERT INTO state SELECT 1,?,?
  WHERE NOT EXISTS(SELECT 1 FROM booking_blocks WHERE owner=? AND (expires IS NULL OR expires>?))
  ON CONFLICT(id) DO UPDATE SET data=excluded.data,rev=excluded.rev WHERE state.rev=?`)
  .bind((row?.rev||0)+1,JSON.stringify(s),targetOwner??null,Date.now(),row?.rev||0)
 let result
 if(resetProof||(!error&&a==='password'&&env.mail))result=env.mail.commitPassword(write,resetProof)
 else if(events.length&&env.mail)result=env.mail.commit(write,events)
 else result=await write.run()
 if(!result.meta.changes&&targetOwner)checkBookingAccess(env.accounts,targetOwner,admin)
 check(result.meta.changes,'排期刚刚发生变更，请刷新重试')
 return error?send(error,403):send(response)
 }catch(e){
  // Never replace an existing login cookie when a concurrent write failed.
  delete headers['Set-Cookie']
  return send(/[\u4e00-\u9fa5]/.test(e.message)?e.message:'无法处理请求，请检查输入后重试',400)
 }
}}
