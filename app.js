const $ = q => document.querySelector(q)
const dlg=$('dialog'), main=$('main')
const paths = {
 phone:'M5 3h3l2 5-2.5 2.5a15 15 0 0 0 6 6L16 14l5 2v3q0 2-2 2C10 21 3 14 3 5q0-2 2-2Z',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 mail:'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M3 6l9 7 9-7',
 calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M7 14h1m4 0h1m4 0h.2M7 17h1m4 0h1',
 list:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6m-6 4h5',
 history:'M3 12a9 9 0 1 1 2 5M3 6v6h5m4-5v5l3 2',
 review:'M4 5h4m8 0h4v16H4V5m4-2h8v4H8zM8 14l3 3 5-6',
 users:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a8 5 0 0 1 16 0v2M17 5a3.5 3.5 0 0 1 0 6.5M20 15q2 1 2 4v2',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.1',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.1',
 plus:'M5 12h14M12 5v14',left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',close:'M6 6l12 12M6 18L18 6',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',check:'M5 12l5 5L20 7',
 morning:'M2 18h20M6 21h12M6 17a6 6 0 0 1 12 0M12 8V3m-2 2 2-2 2 2M3 10l2 2m16-2-2 2M2 15h1m18 0h1',
 sun:'M12 7a5 5 0 1 1 0 10 5 5 0 1 1 0-10M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.6 1.6M18.4 18.4 20 20M20 4l-1.6 1.6M4 20l1.6-1.6',
 moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11ZM17 4v5m-2.5-2.5h5',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 refresh:'M20 11a8 8 0 1 0-2 7M20 5v6h-6',edit:'M14 5l5 5M3 21l5-1 13-13-4-4L4 16Z'
}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const iso=d=>d.toISOString().slice(0,10), add=(s,n)=>iso(new Date(+new Date(s)+n*86400000))
const week='一二三四五六日', weekday=s=>(new Date(s).getUTCDay()+6)%7,monday=s=>add(s,-weekday(s))
const cn=s=>+s.slice(5,7)+'月'+ +s.slice(8)+'日',ym=s=>s.slice(0,4)+'年'+ +s.slice(5,7)+'月'
const clock=()=>new Date(Date.now()+28800000),today=()=>iso(clock()),minute=()=>clock().getUTCHours()*60+clock().getUTCMinutes()
const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const past=(s,m)=>s<today()||(s===today()&&m<=minute())
const btn=(fn,t,c='',attr='')=>'<button type="button" class="'+c+'" onclick="'+fn+'" '+attr+'>'+t+'</button>'
const arrow=(fn,dir,label)=>btn(fn,icon(dir),'arrow','aria-label="'+label+'"')
let date=today(), month=date.slice(0,7)+'-01', tab=0,mode=0,state, timer,query='', filter='全部'
let range=null, saving=false, requestId=0, lastMinute=-1
const device=()=>state.devices[0], find=id=>Number.isSafeInteger(id)&&state.bookings.find(b=>b.id===id)
const approved=b=>!b.canceled&&b.review==='approved'
const status=b=>b.canceled?'已取消':b.review==='rejected'?'已驳回':b.review==='pending'?(past(b.day,b.start)?'已过期':'待审批'):past(b.day,b.end)?'已结束':past(b.day,b.start)?'使用中':'已批准'
const pending=b=>status(b)==='待审批'
const canCoordinate=()=>state.admin||state.user?.contactAccess===true
const canOpen=b=>!!b&&Number.isSafeInteger(b.id)&&(b.mine||canCoordinate())
const occupied=(s,a,b)=>state.bookings.find(r=>approved(r)&&r.day===s&&r.start<b&&a<r.end)
const conflicts=(s,a,b)=>state.bookings.filter(r=>pending(r)&&r.day===s&&r.start<b&&a<r.end)
const duration=(a,b)=>(b-a<60?b-a+' 分钟':(b-a)/60+' 小时')
const times=b=>time(b.start)+' – '+time(b.end)
const dateLabel=s=>cn(s)+' 周'+week[weekday(s)]
// Use the server clock for deadlines, including on devices in other time zones.
let serverOffset=0,permissionTimer
const serverNow=()=>Date.now()+serverOffset
const beijingInput=ms=>new Date(ms+28800000).toISOString().slice(0,16)
const beijingLabel=ms=>ms==null?'由管理员手动解除':beijingInput(ms).replace('T',' ')+'（北京时间）'
function blockDetails(user){
 return '<div class="block-details"><div><strong>禁用原因</strong><span>'+esc(user.disabledReason||'管理员未填写')+'</span></div>'+
  '<div><strong>解除时间</strong><span>'+beijingLabel(user.disabledUntil)+'</span></div></div>'
}
function permissionNotice(){
 const user=state.user
 if(!user?.disabled)return ''
 return '<section class="feedback-prompt permission-notice" role="status"><div><b>'+icon('clock')+'当前账号已禁用预约</b>'+
  blockDetails(user)+'<small>'+(user.disabledUntil?'到期后自动恢复预约权限。':'如需恢复预约请联系管理员。')+
  '已批准的预约仍有效，可查看记录和提交反馈。</small></div></section>'
}
function watchPermission(){
 clearTimeout(permissionTimer)
 const until=state.user?.disabledUntil
 if(!until)return
 // A server refresh confirms an expiry or extension; never unlock based on local time.
 permissionTimer=setTimeout(()=>{
  if(canRefresh())refresh(false)
 },Math.min(2147483647,Math.max(300,until-serverNow()+100)))
}
function toast(msg){
 clearTimeout(timer)
 $('output').textContent=msg
 $('output').hidden=false
 timer=setTimeout(()=>$('output').hidden=true,3300)
}
async function refresh(force=true,error=null){
 const request=++requestId
 try{
  const r=await fetch('/api',{cache:'no-store'})
  if(!r.ok)throw Error()
  const next=await r.json()
  if(request!==requestId)return
  const timestamp=Number(r.headers.get('X-Server-Time'))
  if(timestamp)serverOffset=timestamp-Date.now()
  const same=JSON.stringify(state)===JSON.stringify(next)
  if(state&&(!saving||state.admin||state.user)&&(state.admin!==next.admin||state.user?.username!==next.user?.username)){
   if(dlg.open)dlg.close()
   tab=0;filter='全部';query='';range=null
   toast('登录状态已更新')
  }
  if(state?.user?.contactAccess&&!next.user?.contactAccess)query=''
  state=next
  // Discard an open contact card if the grant or the approved booking disappeared.
  const card=dlg.querySelector('[data-contact-id]')
  if(card){
   const current=find(Number(card.dataset.contactId))
   if(!canOpen(current)||!approved(current)){
    dlg.close()
    dlg.replaceChildren()
   }
  }
  watchPermission()
  if(!same&&dlg.open&&$('#memberPermission'))$('#memberPermission').innerHTML=permissionNotice()
  if(state.user?.disabled){
   range=null
   if(dlg.open&&dlg.querySelector('.formdevice'))dlg.close()
  }
  if((!state.admin&&tab===3)||(!state.user&&tab===1)){tab=0;filter='全部';query=''}
  if(!same&&dlg.open&&$('#mailQuota')){
   if(!state.admin)dlg.close()
   else if(!state.mail?.quota)$('#mailQuota').remove()
   else $('#quotaStats').innerHTML=quotaStats(state.mail.quota)
  }
  if(range&&(!device().active||past(date,range.start)||occupied(date,range.start,range.end)))range=null
  if(force||!same||lastMinute!==minute())draw()
  lastMinute=minute()
 }catch{
  if(!state)main.innerHTML='<p class="loading">暂时无法加载排期 '+btn('refresh()','重试','link')+'</p>'
  if(error?.isConnected)error.textContent='连接失败，请刷新后重试'
  else toast('连接失败，请刷新后重试')
 }
}
async function requestAction(data){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 const body=await r.json()
 if(!r.ok)throw Error(body)
 return body
}
async function post(data,msg,done){
 if(saving)return
 saving=true
 const error=$('#error')
 if(error)error.textContent=''
 const controls=Array.from(dlg.querySelectorAll('button:not(:disabled)'))
 controls.forEach(el=>el.disabled=true)
 try{
  const body=await requestAction(data)
  if(data.action==='userLogin'&&body.mustChangePassword)return body
  dlg.close()
  if(!['register','userLogin'].includes(data.action))range=null
  if(['logout','userLogout','login','reset','register','userLogin','password','userPassword'].includes(data.action)){
   if(['logout','userLogout','reset'].includes(data.action))clearPrivateView()
   accountUpdates?.postMessage('refresh')
  }
  done?.(body)
  await refresh()
  toast(typeof msg==='function'?msg(body):msg)
  return true
 }catch(e){
  if(dlg.open&&error)error.textContent=e.message
  else toast(e.message)
  await refresh()
  // The previous session may have ended while the booking form was open.
  if(data.action==='book'&&!data.id&&!state.admin&&dlg.open&&error?.isConnected){
   const due=dueFeedback()
   if(due.length)error.innerHTML=esc(e.message)+btn('feedbackForm('+due[0].id+')','补交反馈','link')
  }
 }finally{
  saving=false
  controls.forEach(el=>el.disabled=false)
 }
}
function go(i){
 if(!state)return
 if(i===1&&!state.user)return userAccess(false,()=>go(1))
 tab=i;query='';filter=i===3?'待审批':'全部';range=null
 draw(); window.scrollTo(0,0)
 refresh(false)
}
function choose(s,view=mode){
 date=s;month=s.slice(0,7)+'-01';range=null;mode=view
 draw()
}
function shiftMonth(n,mini=false){
 const d=new Date(month)
 d.setUTCMonth(d.getUTCMonth()+n)
 month=iso(d)
 if(mini&&mode!==2)draw()
 else choose(month,mode)
}
function move(n){
 if(mode===2)return shiftMonth(n)
 choose(add(date,n*(mode===1?7:1)))
}
function dueFeedback(){
 return state.bookings.filter(b=>b.mine&&b.feedbackDue).sort((a,b)=>b.day.localeCompare(a.day)||b.end-a.end)
}
function bookingButton(disabled=false){
 if(state.user?.disabled)return btn('','预约已禁用','primary','disabled')
 const blocked=!state.admin&&dueFeedback().length>0
 const guest=!state.admin&&!state.user
 const label=blocked?'先补交反馈':state.admin?'新建预约':guest?'登录预约':'申请预约'
 return btn('book()',icon(blocked?'list':guest?'user':'plus')+label,'primary',disabled&&!blocked?'disabled':'aria-haspopup="dialog"')
}
function feedbackPrompt(due){
 if(tab>1||!due.length)return ''
 const b=due[0]
 return '<section class="feedback-prompt" aria-label="使用反馈提醒"><div><b>有 '+due.length+' 条使用反馈待提交</b>'+
  '<small>'+esc(b.day)+' · '+times(b)+'</small>'+(state.user?.disabled?'':'<small>补齐反馈后才能再次预约。</small>')+'</div>'+
  btn('feedbackForm('+b.id+')','填写反馈','primary','aria-haspopup="dialog"')+'</section>'
}
function draw(){
 const titles=['仪器预约','我的申请','预约记录','申请审批']
 const count=state.bookings.filter(pending).length
 const due=dueFeedback()
 $('#booking-tabs').innerHTML=titles.slice(0,state.admin?4:3).map((t,i)=>state.admin&&i===1?'':btn('go('+i+')',
  icon(['calendar','list','history','review'][i])+t+(i===3&&count?'<em>'+count+'</em>':i===1&&due.length?'<em aria-label="'+due.length+' 条待反馈">'+due.length+'</em>':''),i===tab?'on':'',i===tab?'aria-current="page"':'')).join('')
 $('#help').innerHTML=icon('help')
 drawAccount()
 const title=['预约日历',...titles.slice(1)][tab]
 const switcher='<div class="switch">'+['日','周','月'].map((t,i)=>btn("choose(date,"+i+")",t,mode===i?'selected':'','aria-pressed="'+(i===mode)+'"')).join('')+'</div>'
 const action=tab===3?btn('refresh()',icon('refresh')+'刷新','link'):bookingButton()
 const exportScope=tab===1?'mine':state.admin&&(tab===2||tab===3)?'admin':''
 const exportButton=exportScope?btn("exportPanel('"+exportScope+"')",icon('download')+'导出','link export-open','aria-haspopup="dialog"'):''
 const focused=$('#query')&&document.activeElement===$('#query')
 const cursor=focused?$('#query').selectionStart:null
 main.innerHTML=(state.usingDefault?'<div class="reminder">请尽快修改默认管理员密码。'+btn("account('password')",'修改密码','link')+'</div>':'')+
  '<div class="title"><h1>'+title+'</h1>'+(!tab?switcher:'<div class="page-actions">'+exportButton+action+'</div>')+'</div>'+
  permissionNotice()+
  feedbackPrompt(due)+(tab===0?'<div class="layout"><aside>'+instrument()+mini()+guide()+'</aside><section class="schedule">'+calendar()+'</section></div>':records())
 if(tab!==0)renderBookingList()
 if(focused&&$('#query')){$('#query').focus({preventScroll:true});$('#query').setSelectionRange(cursor,cursor)}
}
function instrument(){
 const d=device()
 return '<section class="summary">'+$('#instrument').innerHTML+'<div><div class="availability '+(d.active?'':'paused')+'">'+(d.active?'开放预约':'暂停预约')+'</div><h2>'+esc(d.name)+'</h2>'+(d.model?'<small>'+esc(d.model)+'</small>':'')+'<div class="hours">'+icon('clock')+'08:00 – 22:00</div></div>'+(state.admin?btn('equipment()',icon('edit'),'edit','aria-label="仪器设置"'):'')+'</section>'
}
function guide(){
 if(state.user?.disabled)return '<div class="guide"><b>'+icon('info')+'预约须知</b><p>在「我的申请」中查看原预约、导出记录或填写使用反馈。</p></div>'
 return '<div class="guide"><b>'+icon('info')+'预约须知</b><p>每格 30 分钟，按北京时间显示。点击首尾两格，选择连续时段。</p><p>'+(state.admin?'管理员可为已注册用户新建预约，提交后直接生效。':'注册并登录后可提交预约。获批后生效，进度见「我的申请」。')+'</p><p>使用结束后，请在「我的申请」填写仪器状态，提交反馈后即可再次预约。照片选填。</p></div>'
}
function mini(){
 const first=monday(month)
 const length=add(first,35).slice(0,7)===month.slice(0,7)?42:35
 return '<section class="mini"><div class="bar"><b>'+ym(month)+'</b>'+arrow('shiftMonth(-1,true)','left','上个月')+arrow('shiftMonth(1,true)','right','下个月')+'</div><div class="dates">'+seq(7,i=>'<small>'+week[i]+'</small>')+seq(length,i=>{
  const s=add(first,i),busy=state.bookings.some(b=>approved(b)&&b.day===s)
  return btn("choose('"+s+"',0)",'<span>'+ +s.slice(8)+'</span>',[s===date?'chosen':s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'',busy?'has':''].join(' '),'aria-label="'+s+'"')
 })+'</div></section>'
}
function calendar(){
 const start=monday(date),end=add(start,6)
 const title=mode===2?ym(month):mode?cn(start)+' – '+cn(end):cn(date)+'<span>周'+week[weekday(date)]+'</span>'
 const bar='<div class="calbar"><h2>'+title+'</h2>'+btn('choose(today())','今天','today-btn')+
  '<div class="arrows">'+arrow('move(-1)','left','上一'+['天','周','月'][mode])+arrow('move(1)','right','下一'+['天','周','月'][mode])+'</div></div>'
 if(mode===2){
  const first=monday(month)
  return bar+'<div class="month">'+seq(7,i=>'<small>周'+week[i]+'</small>')+seq(42,i=>{
   const s=add(first,i),n=state.bookings.filter(b=>approved(b)&&b.day===s).length
   return btn("choose('"+s+"',0)",'<b>'+ +s.slice(8)+'</b><small>'+(n?n+' 条':'')+'</small>',s===today()?'today':s.slice(0,7)!==month.slice(0,7)?'dim':'')
  })+'</div><p class="caption">点击日期选择时段，数字表示已批准的预约数。</p>'
 }
 if(mode===1){
  return bar+'<div class="week">'+seq(7,i=>{
   const s=add(start,i),rows=state.bookings.filter(b=>approved(b)&&b.day===s).sort((a,b)=>a.start-b.start)
   return '<div class="weekrow">'+btn("choose('"+s+"',0)",'<small>周'+week[i]+'</small><b>'+ +s.slice(8)+'</b>',s===today()?'today':'')+
    '<div>'+(rows.length?rows.map(b=>btn(canOpen(b)?'detail('+b.id+')':'',times(b)+slotPerson(b),'event',slotAction(b))).join(''):'<small>暂无预约</small>')+'</div>'+
    btn("choose('"+s+"',0)",'查看'+icon('right'),'link')+'</div>'
  })+'</div>'
 }
 const strip='<div class="strip">'+seq(7,i=>{
  const s=add(start,i)
  return btn("choose('"+s+"')",'<small>周'+week[i]+'</small><b>'+ +s.slice(8)+'</b>',s===date?'chosen':'')
 })+'</div>'
 return bar+strip+'<div class="legend"><b>选择时段</b><span>可选</span><span>已选</span><span>已预约</span><span>不可选</span></div>'+
 [[480,8,'上午','morning'],[720,12,'下午','sun'],[1080,8,'晚上','moon']].map(([base,n,name,k])=>
  '<div class="group"><h3 class="'+k+'">'+icon(k)+name+'</h3><div class="slots">'+seq(n,i=>slot(base+i*30))+'</div></div>').join('')+
  '<div class="selection">'+selection()+'</div>'
}
function slotPerson(b){
 return b?'<small class="slot-person">'+(canOpen(b)?esc(b.person):'已占用')+'</small>':''
}
function slotAction(b){
 return canOpen(b)?'title="'+esc(b.person)+' · 查看预约"':'disabled'
}
function slot(m){
 const b=occupied(date,m,m+30),disabled=state.user?.disabled||past(date,m)||!device().active
 const selected=range&&m>=range.start&&m<range.end
 const label=time(m)+' – '+time(m+30)
 return btn(b?(canOpen(b)?'detail('+b.id+')':''):'pick('+m+')',time(m)+'<span> – '+time(m+30)+'</span>'+slotPerson(b),
  b?'taken':disabled?'unavailable':selected?'picked':'free',
  'data-slot="'+m+'" aria-label="'+label+(b?(canOpen(b)?' 已预约，'+esc(b.person):' 已占用'):'')+'" '+(b?slotAction(b):disabled?'disabled':'aria-pressed="'+!!selected+'"'))
}
function pick(m){
 if(state.user?.disabled||past(date,m)||!device().active||occupied(date,m,m+30))return refresh()
 if(!range||range.end-range.start>30)range={start:m,end:m+30}
 else if(m===range.start)range=null
 else{
  const start=Math.min(range.start,m),end=Math.max(range.end,m+30)
  if(occupied(date,start,end))return toast('所选时段内已有预约，请选择连续空闲时段')
  range={start,end}
 }
 paintSelection()
}
function paintSelection(){
 document.querySelectorAll('.slots button[aria-pressed]').forEach(el=>{
  const m=Number(el.dataset.slot)
  const hit=!!range&&m>=range.start&&m<range.end
  el.className=hit?'picked':'free'
  el.setAttribute('aria-pressed',hit)
 })
 $('.selection').innerHTML=selection()
}
function selection(){
 if(state.user?.disabled)return '<div>原预约仍可查看</div>'+btn('go(1)',icon('list')+'我的申请','primary')
 let line=device().active?'请选择预约时段':'仪器暂停预约'
 if(past(date,1290))line='当天已无可选时段'
 if(range)line='<b>'+times(range)+'</b><small>共 '+duration(range.start,range.end)+'</small>'+btn('range=null;paintSelection()','清空','link')
 return '<div>'+(range?line:'<span>'+line+'</span><small class="slot-tip">每格 30 分钟，点击首尾可连选</small>')+'</div>'+bookingButton(!device().active)
}
function modal(title,html,submit,save='确认'){
 dlg.innerHTML='<form method="post"><div class="bar"><h2 id="dialog-title">'+title+'</h2>'+btn('dlg.close()',icon('close'),'close','aria-label="关闭"')+'</div>'+html+
  '<div id="error" role="alert"></div>'+(submit?'<footer>'+btn('dlg.close()','取消','secondary')+'<button class="primary">'+save+'</button></footer>':'')+'</form>'
 const f=dlg.querySelector('form')
 f.onsubmit=e=>{e.preventDefault();submit?.(Object.fromEntries(new FormData(f)))}
 if(!dlg.open)dlg.showModal()
 dlg.scrollTop=0
}
function field(label,key,val='',type='text',extra='required maxlength="128"'){
 return '<label>'+label+'<input name="'+key+'" value="'+esc(val)+'" type="'+type+'" '+extra+'></label>'
}
function options(a,v){return a.map(([key,label])=>'<option value="'+key+'" '+(key==v?'selected':'')+'>'+esc(label)+'</option>').join('')}
function book(b){
 if(!state.user&&!state.admin)return userAccess(false,()=>book())
 if(state.user?.disabled||b?.bookingDisabled)return toast('该账号已禁用预约')
 if(!b&&!state.admin){
  const due=dueFeedback()
  if(due.length)return feedbackForm(due[0].id)
 }
 if(!device().active)return toast('仪器已暂停预约')
 let day=b?.day||date,start=b?.start??range?.start,end=b?.end??range?.end
 if(start==null){
  if(day<today())day=today()
  start=day===today()?Math.max(480,Math.ceil((minute()+1)/30)*30):480
  while(start<1320&&occupied(day,start,start+30))start+=30
  while(start>=1320){
   day=add(day,1);start=480
   while(start<1320&&occupied(day,start,start+30))start+=30
  }
  end=start+30
 }
 const slots=Array.from({length:29},(_,i)=>[480+i*30,time(480+i*30)])
 const label=b?'修改预约':state.admin?'新建预约':'申请预约'
 const legacy=b&&!b.phone
 const username=state.admin&&!b?field('申请人用户名','username','','text',
  'required maxlength="24" placeholder="请输入申请人已注册的用户名" autocomplete="off"'):''
 const phone=state.user?.phone||b?.phone
 const fixedPhone=!!state.user||!!b?.username
 modal(label,
  '<div class="formdevice">'+icon('calendar')+esc(device().name)+'<small>北京时间</small></div>'+
  field('预约日期','day',day,'date','required min="'+today()+'" max="9999-12-31"')+
  '<div class="pair"><label>开始时间<select name="start" onchange="this.form.elements.end.value=+this.value+30">'+options(slots.slice(0,-1),start)+'</select></label><label>结束时间<select name="end">'+options(slots.slice(1),end)+'</select></label></div>'+
  username+field('真实姓名','person',b?.person,'text','required maxlength="48" placeholder="请输入预约人真实姓名" autocomplete="name" aria-describedby="contactHint"')+
  field(fixedPhone?'手机号码（已注册）':legacy?'手机号码（原预约可不填）':'手机号码','phone',phone,'tel',
   fixedPhone?'readonly aria-describedby="contactHint"':(legacy?'':'required ')+'maxlength="32" inputmode="tel" autocomplete="off" placeholder="请输入预约人手机号码" aria-describedby="contactHint"')+
  '<p class="hint contact-hint" id="contactHint">公开日历只显示时段。预约获批后，管理员授权的组内成员可查看姓名和手机号，仅用于协调预约。再次预约前，须在「我的申请」补齐已结束预约的使用反馈，照片选填。</p>'+
  field('备注（选填）','note',b?.note,'text','maxlength="200" placeholder="填写实验用途或其他说明"')+
  '<p class="hint">'+(state.admin?'管理员提交后直接生效，同时段的待审批申请将自动驳回。':'管理员批准后生效。'+(state.mail?.ready?(state.mail.applicant?'审批结果将通知 '+esc(maskAddress(state.mail.applicant))+'。':'可在「我的申请」绑定邮箱，接收审批结果。'):'请在「我的申请」查看进度。'))+'</p>',
  x=>{
   const contact=bookingContact(x,b)
   if(contact.invalid){
    const input=dlg.querySelector('input[name="'+contact.invalid+'"]')
    input.setCustomValidity(contact.message)
    input.oninput=()=>input.setCustomValidity('')
    input.reportValidity()
    return
   }
   const data={...x,...contact,action:'book',device:device().id,start:+x.start,end:+x.end,id:b?.id}
   if(data.end<=data.start)return $('#error').textContent='结束时间必须晚于开始时间'
   if(past(data.day,data.start))return $('#error').textContent='请选择尚未开始的时段'
   if(state.admin&&conflicts(data.day,data.start,data.end).length&&!confirm('这个时段还有待审批申请，继续后会自动驳回。确定保存吗？'))return
   post(data,result=>result.review==='pending'?'申请已提交，等待管理员审批':b?'修改成功':'预约已生效',result=>{
    date=x.day;month=date.slice(0,7)+'-01';mode=0;filter='全部';query=''
    tab=result.review==='pending'?1:0
    window.scrollTo(0,0)
   })
  },b?'保存修改':state.admin?'确认预约':'提交申请')
}
function exportPeriod(which){
 const form=dlg.querySelector('form')
 const mine=form.dataset.scope==='mine'
 const dates=state.bookings.filter(b=>!mine||b.mine).map(b=>b.day).sort()
 const now=today()
 const monthStart=now.slice(0,7)+'-01'
 const start=which==='all'?dates[0]||now:which==='last'?add(monthStart,-1).slice(0,7)+'-01':monthStart
 form.elements.from.value=start
 form.elements.to.value=which==='all'?dates.at(-1)||now:add(add(start,32).slice(0,7)+'-01',-1)
 form.elements.begin.value='00:00'
 form.elements.finish.value='23:59'
}
function exportPanel(scope){
 const mine=scope==='mine'
 if(mine&&!state.user)return userAccess(false,()=>exportPanel('mine'))
 if(!mine&&!state.admin)return account()
 const title=mine?'我的申请':'预约记录'
 const choices=[['all','全部状态'],['approved','已批准（含使用中、已结束）'],['pending','待审批'],['rejected','已驳回'],['expired','已过期'],['canceled','已取消']]
 const group=(label,day,time)=>'<div class="pair export-dates">'+
  field(label+'日期',day,'','date','required min="1900-01-01" max="9999-12-31"')+
  field(label+'时间',time,'','time','required')+'</div>'
 modal(mine?'导出我的申请':'导出预约记录',
  '<p class="hint">'+(mine?'仅导出当前账号的申请。':'可导出所有预约人的记录，文件含个人信息，请妥善保管。')+'</p>'+
  '<div class="export-presets">'+[['last','上月'],['month','本月'],['all','全部日期']].map(([k,t])=>btn("exportPeriod('"+k+"')",t,'link')).join('')+'</div>'+
  group('开始','from','begin')+group('结束','to','finish')+
  '<label>预约状态<select name="filter">'+options(choices,mine?'all':'approved')+'</select></label>'+
  '<p class="hint">按北京时间筛选。与所选区间有重叠的预约会完整列出，包含预约人、手机号、日期、起止时间、编号、预约状态、仪器状态和情况说明。</p>',
  x=>downloadBookings(scope,title,x),'导出 Excel')
 dlg.querySelector('form').dataset.scope=scope
 exportPeriod(mine?'all':'month')
}
async function downloadBookings(scope,title,selection){
 if(saving)return
 const err=$('#error')
 if(selection.from+'T'+selection.begin>=selection.to+'T'+selection.finish){
  err.textContent='结束时间必须晚于开始时间'
  return
 }
 saving=true
 err.textContent=''
 const controls=Array.from(dlg.querySelectorAll('button,input,select'))
 controls.forEach(el=>el.disabled=true)
 try{
  const {rows}=await requestAction({...selection,action:'exportBookings',scope})
  if(!rows.length){err.textContent='此范围内没有符合条件的记录，请调整日期或状态';return}
  const blob=new Blob([bookingWorkbook(rows,title)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  const link=document.createElement('a')
  link.href=URL.createObjectURL(blob)
  link.download='电压钳-'+title+'-'+selection.from+'至'+selection.to+'.xlsx'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
  dlg.close()
  toast('已生成 Excel，共 '+rows.length+' 条记录')
 }catch(e){
  err.textContent=/[\u4e00-\u9fa5]/.test(e.message)?e.message:'生成文件失败，请重试'
 }finally{
  saving=false
  controls.forEach(el=>el.disabled=false)
 }
}

function feedbackFilters(){
 if(!state.admin||tab===1)return ''
 const counts=[['待反馈',b=>b.feedbackDue],['已反馈',b=>b.feedback],['仪器异常',b=>b.feedback?.normal===false]]
 const items=counts.map(([key,test])=>[key,state.bookings.filter(test).length])
 if(!items[0][1]&&!items[1][1])return ''
 return '<div class="feedback-filters">'+items.map(([label,n])=>btn("setFeedbackFilter('"+label+"')",label+' '+n,
  label==='仪器异常'&&n?'has-fault':'','aria-pressed="'+(filter===label)+'"')).join('')+'</div>'
}
function setFeedbackFilter(label){
 filter=filter===label?'全部':label
 query=''
 draw()
}
function matchesFilter(b){
 if(filter==='待反馈')return !!b.feedbackDue
 if(filter==='已反馈')return !!b.feedback
 if(filter==='仪器异常')return b.feedback?.normal===false
 return filter==='全部'||(filter==='已批准'&&tab!==2?approved(b):status(b)===filter)
}
function records(){
 const limited=tab===2&&!canCoordinate()
 const placeholder=limited?'日期或时段':state.admin?'姓名、用户名或 #编号':'姓名、日期或 #编号'
 const choices=tab===2?['全部','已批准','使用中','已结束']:['全部','待审批','已批准','已驳回','已过期','已取消']
 if(tab===1||state.admin)choices.push('待反馈','已反馈','仪器异常')
 const caption=['待反馈','已反馈','仪器异常'].includes(filter)&&tab!==1?'打开记录详情可查看已提交的反馈和照片。仅原申请人能提交反馈。':
  tab===1?'登录同一账号即可跨设备查看和补交反馈。如需关联注册前的预约，请联系管理员核实身份。':tab===3?'请在开始时间前处理申请。批准后，相同时段的其他申请会自动驳回。':limited?'公开排期只显示占用时段。查看其他预约人的姓名和手机号需要管理员授权。':'日历和预约记录只展示已获批准的预约。'
 return (tab===1||tab===3?mailBanner():'')+'<section class="records"><div class="controls"><div class="search">'+icon('search')+'<input type="search" id="query" value="'+esc(query)+'" oninput="query=this.value;renderBookingList()" placeholder="'+placeholder+'"></div><select aria-label="筛选状态" onchange="filter=this.value;draw()">'+options(choices.map(v=>[v,v==='全部'?'全部状态':v]),filter)+'</select></div>'+feedbackFilters()+'<p class="caption">'+caption+'</p><div id="list"></div></section>'
}
function badge(b){
 if(b.feedbackDue)return '<span class="badge waiting">待反馈</span>'
 if(b.feedback)return b.feedback.normal?'<span class="badge approved">仪器正常</span>':'<span class="badge rejected">仪器异常</span>'
 const label=status(b)
 return '<span class="badge '+(pending(b)?'waiting':label==='已驳回'?'rejected':['已批准','使用中'].includes(label)?'approved':'')+'">'+label+'</span>'
}
function renderBookingList(){
 const q=query.toLowerCase().trim()
 const rows=state.bookings.filter(b=>tab===1?b.mine:tab===2?approved(b):state.admin)
 .filter(matchesFilter)
 .filter(b=>q.startsWith('#')?canOpen(b)&&q==='#'+b.id:[canOpen(b)?b.person:'',b.day,cn(b.day),times(b),state.admin?b.username:''].join(' ').toLowerCase().includes(q))
 .sort((a,b)=>tab===1?b.id-a.id:tab===3&&filter==='待审批'?a.day.localeCompare(b.day)||a.start-b.start||a.id-b.id:b.day.localeCompare(a.day)||b.start-a.start||(b.id||0)-(a.id||0))
 const zero=q||['待反馈','已反馈','仪器异常'].includes(filter)?'没有匹配的申请':tab===3&&filter==='待审批'?'暂无待审批申请':tab===1&&filter==='全部'?'还没有提交申请':'暂无记录'
 $('#list').innerHTML=rows.map(b=>{
  const when='<div class="when">'+b.day+' 周'+week[weekday(b.day)]+'<small>'+times(b)+'</small></div>'
  if(!canOpen(b))return '<div class="record occupancy"><div class="who"><b>'+esc(device().name)+'</b></div>'+when+
   '<span class="badge">'+(status(b)==='已结束'?'已结束':'已占用')+'</span></div>'
  return btn('detail('+b.id+')','<div class="who"><b>'+esc(b.person)+'</b><small>'+esc(device().name)+' · #'+b.id+'</small></div>'+
   when+badge(b)+icon('right'),'record')
 }).join('')||
  '<div class="empty">'+icon(tab===3?'review':'calendar')+'<h3>'+zero+'</h3>'+(tab===1&&!q?btn('go(0)','查看预约日历','link'):'')+'</div>'
}
function phoneLink(value){
 if(!value)return '未填写'
 const number=String(value)
 if(!/^\+?[0-9]{7,15}$/.test(number))return esc(number)
 return '<a class="call-number" href="tel:'+number+'" aria-label="拨打 '+number+'">'+icon('phone')+number+'</a>'
}
async function revealPhone(button,id){
 if(!canOpen(find(id)))return refresh()
 const row=button.parentElement,error=$('#error')
 button.disabled=true
 button.textContent='正在查询…'
 error.textContent=''
 try{
  const {phone}=await requestAction({action:'bookingPhone',id})
  if(!button.isConnected||!dlg.open||!canOpen(find(id)))return
  row.innerHTML=phoneLink(phone)
  row.querySelector('a')?.focus({preventScroll:true})
 }catch(e){
  if(!button.isConnected||!dlg.open)return
  button.disabled=false
  button.innerHTML=icon('phone')+'查看手机号'
  error.textContent=/[\u4e00-\u9fa5]/.test(e.message)?e.message:'查询失败，请重试'
  await refresh(false)
 }
}
function detail(id){
 const b=find(id)
 if(!canOpen(b))return toast('记录已更新，请刷新后查看')
 let extra='',actions=''
 if(state.admin&&pending(b)){
  const other=conflicts(b.day,b.start,b.end).length-1
  if(other>0)extra='<p class="warning">批准将自动驳回另外 '+other+' 条时间冲突的申请。</p>'
  if(!device().active)extra='<p class="warning">仪器暂停预约，请先开放预约再批准。</p>'
  if(b.bookingDisabled)extra='<p class="warning">该用户已禁用预约。自动或手动解除后，可批准未过期的申请。</p>'
  actions=btn('reject('+id+')','驳回','danger')+btn("post({action:'approve',id:"+id+"},'已批准预约')",icon('check')+'批准','primary',device().active&&!b.bookingDisabled?'':'disabled')
 }else if(state.admin&&approved(b)&&!past(b.day,b.end)){
  if(b.bookingDisabled)extra='<p class="warning">该用户已禁用预约。本次预约仍有效，解除禁用后才能修改预约。</p>'
  actions=btn('cancelBooking('+id+')','取消预约','danger')+(!b.bookingDisabled&&!past(b.day,b.start)?btn('book(find('+id+'))','修改预约','primary'):'')
 }else if(pending(b))extra=state.user?.disabled?'<p class="hint">申请已保留。解除禁用后，管理员可在开始时间前审批。</p>':'<p class="hint">正在等待管理员审批，尚未占用此时段。</p>'
 else if(status(b)==='已过期')extra='<p class="hint">开始前未获批准，请重新申请。</p>'
 const pairs=[['申请编号','#'+b.id],['仪器',device().name],['申请人',b.person],['预约日期',b.day+' 周'+week[weekday(b.day)]],['使用时间',times(b)]]
 const privateView=b.mine||state.admin
 if(privateView||state.user?.contactAccess&&approved(b)){
  const contact=privateView?phoneLink(b.phone):btn('revealPhone(this,'+b.id+')',icon('phone')+'查看手机号','link reveal-phone')
  pairs.splice(3,0,['手机号码',null,contact])
 }
 if(state.admin)pairs.splice(3,0,b.username?['用户名',b.username]:
  ['旧记录',null,btn('linkBooking('+id+')','关联个人账号'+icon('right'),'link link-owner')])
 if(privateView)pairs.push(['备注',b.note||'无'])
 if(privateView&&b.feedback){
  actions=btn('feedbackView('+id+')','查看使用反馈','primary','aria-haspopup="dialog"')
 }else if(privateView&&b.feedbackDue){
  if(b.mine){
   extra='<p class="hint feedback-explain">本次预约已结束，请填写仪器状态。照片选填。</p>'
   actions=btn('feedbackForm('+id+')','填写使用反馈','primary','aria-haspopup="dialog"')
  }else extra='<p class="hint feedback-explain">本次预约已结束，等待申请人提交使用反馈。</p>'
 }
 if(b.reason)pairs.push(['驳回原因',b.reason])
 modal('申请详情','<dl'+(privateView?'':' data-contact-id="'+b.id+'"')+'><div><dt>状态</dt><dd>'+badge(b)+'</dd></div>'+pairs.map(([k,v,contact])=>'<div><dt>'+k+'</dt><dd'+(contact?' aria-live="polite"':'')+'>'+(contact??esc(v))+'</dd></div>').join('')+'</dl>'+extra+(actions?'<footer>'+actions+'</footer>':''))
}
function reject(id){
 modal('驳回申请',field('驳回原因（选填）','reason','','text','maxlength="120" placeholder="申请人可查看驳回原因"'),x=>post({...x,action:'reject',id},'申请已驳回'),'确认驳回')
}
function cancelBooking(id){
 modal('取消预约','<p>取消后该时段将重新开放预约。</p>',()=>post({action:'cancel',id},'预约已取消'),'确认取消')
}
function equipment(){
 if(!state.admin)return account()
 const d=device()
 modal('仪器设置',field('仪器名称','name',d.name,'text','required maxlength="30"')+field('型号（选填）','model',d.model,'text','maxlength="50"')+
  '<label>预约状态<select name="active">'+options([[1,'开放预约'],[0,'暂停预约（保留已有预约）']],+d.active)+'</select></label>',
  x=>post({...x,color:0,active:!!+x.active,id:d.id,action:'device'},'仪器已保存'),'保存')
}
function account(action='login',onLogin){
 if(!state)return
 if(state.user)return switchAccount(()=>account(action,onLogin))
 if(state.admin&&action==='login'){
  return modal('管理员',btn('dlg.close();go(3)',icon('review')+'申请审批'+icon('right'),'menu')+
   btn('manageUsers()',icon('users')+'用户管理'+icon('right'),'menu')+
   btn("exportPanel('admin')",icon('download')+'导出预约记录'+icon('right'),'menu')+
   btn("mailPanel('admin')",icon('mail')+'邮件通知'+icon('right'),'menu')+
   btn('equipment()',icon('edit')+'仪器设置'+icon('right'),'menu')+
   btn("account('password')",icon('user')+'修改密码'+icon('right'),'menu')+
   btn("post({action:'logout'},'已退出登录',()=>{tab=0;query=''})",'退出登录','signout'))
 }
 const reset=action==='reset',change=action==='password'
 const password=reset?
  field('已绑定的管理员邮箱','email','','email','required maxlength="254" autocomplete="email" placeholder="请输入完整邮箱地址"')+
  verificationFields('reset','仅可通过已绑定的管理员邮箱找回密码。未绑定或无法收件，请联系站点维护者。'):
  field(change?'原密码':'管理员密码','password','','password','required maxlength="128" autocomplete="current-password"')
 const input=(label,k)=>field(label,k,'','password','required minlength="8" maxlength="128" autocomplete="new-password"')
 const extra=change||reset?input('新密码（至少 8 位）','newpass')+input('确认新密码','repeat'):btn("account('reset')",'忘记密码？','link forgot')
 modal(reset?'重置管理员密码':change?'修改密码':'管理员登录',password+extra,x=>{
  if(x.newpass!==x.repeat)return $('#error').textContent='两次输入的密码不一致'
  const data=reset?{action,email:x.email.trim(),code:x.code.trim(),newpass:x.newpass}:{action,password:x.password,newpass:x.newpass}
  post(data,reset?'密码已重置，请使用新密码登录':change?'密码已修改':'登录成功',()=>{
   if(action==='login'){tab=3;filter='待审批';query='';window.scrollTo(0,0)}
   if(reset){tab=0;query=''}
  }).then(ok=>{
   if(ok&&action==='login'&&state.admin)onLogin?.()
  })
 },reset?'重置密码':change?'保存密码':'登录')
}
const mailScope=()=>tab===3&&state.admin?'admin':'applicant'
function mailBanner(){
 const scope=mailScope(),admin=scope==='admin',m=state.mail||{}
 const address=m[scope]
 const label=admin?'新申请提醒':'审批结果通知'
 const setup=admin&&!m.ready&&m.configurable&&!address
 const desc=!m.ready?(setup?'配置发件服务后可绑定管理员邮箱':admin?'发件服务未启用，请检查邮件设置':'邮件暂未开启，审批结果可在本页查看'):
   address?(admin&&m.paused?'提醒已暂停 · ':'已绑定 ')+maskAddress(address):admin?'绑定邮箱，用于找回密码和接收新申请提醒':'绑定邮箱，批准或驳回时自动提醒'
 const action=setup?'配置发信':address?'管理':!m.ready?'了解详情':'绑定邮箱'
 const status=admin&&m.failed?' · '+m.failed+' 封待重试':''
 const quota=admin&&m.quota?btn("mailPanel('admin')",quotaUsage(m.quota,true)+icon('right'),'quota-row','aria-haspopup="dialog"'):''
 return '<section class="mail-banner"><div class="mail-summary"><i>'+icon('mail')+'</i><div><b>'+label+'</b><small>'+esc(desc)+status+'</small></div>'+
  btn(setup?'setupSender()':m.ready&&!address?'bindEmail(mailScope())':'mailPanel(mailScope())',action,'link')+'</div>'+quota+'</section>'
}
function quotaUsage(q,compact=false){
 const notice={warning:'邮件额度偏低，',critical:'邮件额度即将用尽，',exhausted:'邮件额度已用尽，通知和验证码可能无法发送。'}[q.level]
 const range=q.cycleStart.replaceAll('-','.')+' – '+add(q.resetAt,-1).replaceAll('-','.')
 return '<span class="quota-usage" data-level="'+esc(q.level)+'">'+
  (compact?'<b>邮件额度</b>':'')+
  '<span class="quota-used">'+(compact?'本周期':'')+'已用 '+q.used+' / '+q.limit+' 封</span>'+
  '<progress aria-label="本周期已用邮件额度" value="'+Math.min(q.used,q.limit)+'" max="'+q.limit+'"></progress>'+
  '<strong>预计剩余 <b>'+q.remaining+'</b> 封</strong>'+
  (compact?'':'<small>'+esc(range)+'</small>')+
  '<small class="quota-reset">'+cn(q.resetAt)+'重置</small>'+
  (notice?'<span class="quota-notice">'+icon('info')+notice+'站内预约和审批不受影响。</span>':'')+'</span>'
}
function quotaStats(q){
 const synced=q.syncedAt?new Date(q.syncedAt+28800000).toISOString():null
 return quotaUsage(q)+'<div class="quota-meta"><span>本月已记录 '+q.monthUsed+' 封</span><span>'+
  (synced?'上次同步 '+cn(synced.slice(0,10))+' '+synced.slice(11,16):'尚未同步 EmailJS 记录')+'</span></div>'+
  (q.partial?'<div class="quota-partial">本周期记录可能不完整，实际用量可能更高。</div>':'')
}
function quotaPanel(m){
 return '<section id="mailQuota"><div class="quota-head"><b>邮件额度</b><small>每月 '+ +m.quota.resetAt.slice(8)+' 日重置</small>'+
  (m.ready?btn('syncMailQuota()',icon('refresh')+'同步记录','link','id="quotaSync" title="同步近期 EmailJS 发送记录，每分钟可同步一次"'):'')+'</div>'+
  '<div id="quotaError" role="alert"></div><div id="quotaStats" aria-live="polite">'+quotaStats(m.quota)+'</div>'+
  '<div class="hint">按发送成功记录估算，实际额度以 <a href="https://dashboard.emailjs.com/admin" target="_blank" rel="noreferrer">EmailJS</a> 为准。</div></section>'
}
let quotaSyncing=false,quotaRetryAt=0,quotaTimer
function updateQuotaButton(){
 clearTimeout(quotaTimer)
 const button=$('#quotaSync')
 if(!button||!dlg.open)return
 const left=Math.ceil((quotaRetryAt-Date.now())/1000)
 button.disabled=quotaSyncing||left>0
 if(!quotaSyncing&&left>0)button.textContent=left+' 秒后可同步'
 else button.innerHTML=icon('refresh')+(quotaSyncing?'同步中…':'同步记录')
 if(left>0&&!quotaSyncing)quotaTimer=setTimeout(updateQuotaButton,1000)
}
async function syncMailQuota(){
 const error=$('#quotaError')
 if(!state.admin||!error||saving||quotaSyncing||quotaRetryAt>Date.now())return
 error.textContent=''
 quotaSyncing=true
 quotaRetryAt=Date.now()+60000
 updateQuotaButton()
 try{
  await requestAction({action:'mailQuotaSync'})
  await refresh(true,error)
 }catch(e){
  error.textContent=e.message
 }finally{
  quotaSyncing=false
  updateQuotaButton()
 }
}
function maskAddress(address){
 const [name,domain]=address.split('@')
 return name.slice(0,2)+'•••@'+domain
}
function mailPanel(scope){
 const admin=scope==='admin',m=state.mail||{}
 if(admin&&!state.admin)return account()
 if(!admin&&!state.user)return userAccess(false,()=>mailPanel('applicant'))
 const address=m[scope]
 const summary=admin?'管理员邮箱用于找回密码和接收新申请提醒。暂停提醒不影响找回密码。':'绑定后，当前账号的申请获批或被驳回时，你会收到邮件。'
 let body=(admin&&m.quota?quotaPanel(m):'')+'<p class="hint">'+summary+'</p>'
 if(!m.ready)body+='<p class="warning">'+(admin&&!m.configurable?'发件服务由服务器管理，请联系站点维护者。':'发件服务尚未启用。预约与审批可正常进行。')+'</p>'
 if(address)body+='<div class="bound">'+icon('check')+esc(address)+'</div>'
 if(admin&&address)body+=btn("post({action:'mailPause',scope:'admin',paused:"+!m.paused+"},'"+(m.paused?'已恢复新申请提醒':'已暂停新申请提醒，仍可通过邮箱找回密码')+"')",
  '新申请提醒<span>'+(m.paused?'已暂停':'已开启')+'</span><i></i>','mail-toggle','id="mailPause" role="switch" aria-checked="'+!m.paused+'" aria-label="新申请提醒"')
 if(m.ready)body+=btn("bindEmail('"+scope+"')",address?'更换邮箱':'绑定邮箱','primary wide')
 if(address&&!admin)body+=btn('removeEmail()','解除绑定','link wide')
 if(admin){
  body+='<div class="mail-service"><b>发件服务</b><p class="hint">EmailJS · '+(m.ready?'已启用':'尚未启用')+'</p>'+
   (m.configurable?btn('setupSender()',m.ready?'更换发件配置':'配置发件服务','link'):'')+'</div>'
  if(m.ready)body+='<p class="hint">等待发送 '+m.pending+' 封　发送失败 '+m.failed+' 封</p>'
  if(m.failed&&m.ready)body+=btn("post({action:'mailRetry'},'已重新加入发送队列')",'重试失败邮件','secondary wide')
 }
 modal(admin?'管理员邮件通知':'审批结果通知',body)
 if(admin&&m.quota)updateQuotaButton()
}
function codeInput(label,name='code'){
 return field(label,name,'','text','required inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6 位验证码"')
}
function verificationFields(scope,notice,old=false){
 return '<div class="code-line">'+(old?codeInput(scope==='setup'?'原发件服务验证码':'原邮箱验证码','oldCode'):codeInput('邮箱验证码'))+
  btn("sendCode('"+scope+"')",'获取验证码','secondary','id="getCode"')+'</div>'+
  '<p class="hint" id="codeHint" role="status">'+notice+'</p>'
}
function verificationSteps(scope,step=1){
 const labels=scope==='setup'?['验证原发件服务','验证新发件服务']:['验证原邮箱','验证新邮箱']
 return '<div class="verification-steps">'+labels.map((label,i)=>
  '<span'+(step===i+1?' aria-current="step"':'')+'><i>'+(i+1)+'</i>'+label+'</span>').join('')+'</div>'
}
function setupRequest(x,action){
 return {action,provider:'emailjs',serviceId:x.serviceId.trim(),templateId:x.templateId.trim(),
  publicKey:x.publicKey.trim(),privateKey:x.privateKey.trim(),email:x.email.trim(),
  ...(action==='mailSetup'?{code:x.code.trim()}:{})}
}
function setupSender(){
 if(!state.admin)return account()
 if(!state.mail?.configurable)return mailPanel('admin')
 const changing=!!state.mail.admin
 const link=(path,text)=>'<a href="https://dashboard.emailjs.com/'+path+'" rel="noreferrer" target="_blank">'+text+'</a>'
 const secret='required minlength="8" maxlength="256" autocomplete="new-password" placeholder="粘贴密钥"'
 const setup=(changing?verificationSteps('setup'):'')+
  (state.usingDefault?'<p class="warning">建议先到「管理员 → 修改密码」更改公开的默认密码，再配置发信。</p>':'')+
  '<details class="setup-guide"><summary>如何设置 EmailJS 免费版？</summary><ol class="mail-steps">'+
  '<li>'+link('sign-up','注册免费账号')+'，在 '+link('admin','Email Services')+' 连接发件邮箱，复制 Service ID。</li>'+
  '<li>在 '+link('admin/templates','Email Templates')+' 新建模板，按下表替换内容，保存后复制 Template ID。不要填固定收件人，清空抄送、密送和自动回复。</li></ol>'+
  '<div class="template-vars">'+[['To Email','to_email'],['Subject','subject'],['Content','message']].map(([label,v])=>
   '<div><span>'+label+'</span><code>{{'+v+'}}</code>'+btn('copyVariable(this)','复制','link')+'</div>').join('')+'</div>'+
  '<ol class="mail-steps" start="3"><li>在 '+link('admin/account/security','Security')+' 选择 Server-side，允许服务器通过私钥发信。从 '+link('admin/account','Account')+' 复制两项密钥。请勿在聊天中分享。</li>'+
  '<li>填写下方设置。'+(changing?'原发件服务和新发件服务将依次向同一个管理员邮箱发送验证码。':'用管理员邮箱收取验证码。')+'验证后点击「验证并启用」。</li></ol></details>'+
  '<div class="setup-fields">'+
  field('Service ID','serviceId','','text','required maxlength="100" autocomplete="off" placeholder="service_…"')+
  field('Template ID','templateId','','text','required maxlength="100" autocomplete="off" placeholder="template_…"')+
  field('Public Key','publicKey','','password',secret)+field('Private Key','privateKey','','password',secret)+'</div>'+
  field('管理员收件邮箱','email',state.mail.admin,'email',changing?'readonly':'required maxlength="254" autocomplete="email" placeholder="用于找回密码和接收新申请提醒"')+
  verificationFields('setup',changing?'先通过原发件服务获取验证码，再验证新发件服务。如需更换收件邮箱，请在「邮件通知」中单独操作。':'验证码 10 分钟内有效。验证后将加密保存配置，并绑定管理员邮箱用于找回密码和接收新申请提醒。',changing)
 modal(changing?'更换发件配置':'配置发件服务',setup,
  x=>changing?verifyCurrent('setup',x):post(setupRequest(x,'mailSetup'),'EmailJS 已启用，管理员邮箱已绑定'),
  changing?'验证并继续':'验证并启用')
}
async function copyVariable(button){
 const element=button.previousElementSibling
 try{
  await navigator.clipboard.writeText(element.textContent)
  button.textContent='已复制'
  setTimeout(()=>button.textContent='复制',1800)
 }catch{
  const range=document.createRange()
  range.selectNodeContents(element)
  const selection=window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  button.textContent='请复制'
 }
}
function bindEmail(scope){
 const admin=scope==='admin',changing=admin&&!!state.mail.admin
 const notice=changing?'先向原邮箱 '+esc(maskAddress(state.mail.admin))+' 发送验证码。验证通过后，系统会向新邮箱发送验证码。':
  '验证码 10 分钟内有效。'+(admin?'绑定后可通过此邮箱找回密码和接收新申请提醒。':'仅关联当前账号的申请，可随时解除绑定。')
 modal(changing?'更换管理员邮箱':admin?'绑定管理员邮箱':'绑定申请人邮箱',
  (changing?verificationSteps(scope):'')+
  field(changing?'新邮箱':'收件邮箱','email','','email','required maxlength="254" autocomplete="email" placeholder="QQ、163 或学校邮箱"')+
  verificationFields(scope,notice,changing),
  x=>changing?verifyCurrent(scope,x):post({action:'mailBind',scope,email:x.email.trim(),code:x.code.trim()},'绑定成功，已开启邮件通知'),
  changing?'验证并继续':'确认绑定')
}
function allowRestart(scope){
 const back=dlg.querySelector('footer .secondary')
 back.id='restartVerification'
 back.textContent='重新开始'
 back.onclick=()=>scope==='setup'?setupSender():bindEmail('admin')
}
async function requestVerification(data,button,done){
 if(saving)return
 saving=true
 const form=button.form,err=$('#error'),label=button.textContent
 const controls=Array.from(form.querySelectorAll('button:enabled,input:enabled'))
 err.textContent=''
 controls.forEach(el=>el.disabled=true)
 button.textContent='发送中…'
 try{
  await requestAction(data)
 }catch(e){
  err.textContent=e.message
  return
 }finally{
  controls.forEach(el=>el.disabled=false)
  button.textContent=label
  saving=false
 }
 if(form.isConnected&&dlg.open)done()
}
function sendCode(scope){
 const form=dlg.querySelector('form'),button=$('#getCode'),old=form.elements.oldCode
 const fields=scope==='setup'?Array.from(form.querySelectorAll('input:not([name=code],[name=oldCode])')):[form.elements.email]
 if(saving||!fields.every(el=>el.reportValidity()))return
 const email=form.elements.email.value.trim()
 const data=scope==='setup'?setupRequest(Object.fromEntries(new FormData(form)),old?'mailSetupOldCode':'mailSetupCode'):
  scope==='reset'?{action:'resetCode',email}:{action:old?'mailOldCode':'mailCode',scope,email}
 const code=old||form.elements.code
 code.value=''
 requestVerification(data,button,()=>{
  if(old){
   fields.forEach(el=>el.readOnly=true)
   allowRestart(scope)
  }
  form.querySelector('#codeHint').textContent=scope==='reset'?
   '若与已绑定邮箱一致，验证码将发送至该邮箱。验证码 10 分钟内有效。未绑定或无法收件，请联系站点维护者。':
   (old?'验证码已发送至原邮箱 '+maskAddress(state.mail.admin):'验证码已发出')+'，10 分钟内有效。若未收到，请查看垃圾邮件。'
  code.focus()
  let left=60
  const tick=()=>{
   if(!button.isConnected||!dlg.open)return
   button.disabled=left>0
   button.textContent=left>0?left+' 秒后重发':'重新发送'
   if(left>0){left--;setTimeout(tick,1000)}
  }
  tick()
 })
}
function verifyCurrent(scope,x){
 const setup=scope==='setup'
 const data=setup?setupRequest(x,'mailSetupCode'):{action:'mailCode',scope,email:x.email.trim()}
 requestVerification({...data,oldCode:x.oldCode.trim()},dlg.querySelector('footer .primary'),()=>{
  confirmNew(scope,data)
 })
}
function confirmNew(scope,data){
 const setup=scope==='setup'
 modal(setup?'更换发件配置':'更换管理员邮箱',verificationSteps(scope,2)+
  '<p id="codeHint" role="status">'+(setup?'新发件服务已向 ':'验证码已发送至新邮箱 ')+esc(data.email)+(setup?' 发送验证码。':'。')+'</p>'+
  codeInput(setup?'新发件服务验证码':'新邮箱验证码')+
  '<p class="hint">验证码 10 分钟内有效。若未收到，请查看垃圾邮件或重新开始验证。</p>',
  x=>post({...data,action:setup?'mailSetup':'mailBind',code:x.code.trim()},setup?'发件配置已更新':'管理员邮箱已更换'),
  setup?'验证并启用':'确认更换')
 allowRestart(scope)
 dlg.querySelector('input').focus()
}
function removeEmail(token){
 if(token)return modal('停止邮件通知','<p>管理员将暂停新申请提醒，仍可通过原邮箱找回密码。申请人将解除邮箱绑定。已有申请和预约不受影响。</p>',
  ()=>post({action:'mailUnsubscribe',token},'已处理退订请求'),'确认退订')
 modal('解除邮箱绑定','<p>解除后将不再收到审批结果邮件。已有申请和预约将保留。</p>',
  ()=>post({action:'mailUnbind',scope:'applicant'},'已解除邮箱绑定'),'确认解绑')
}
function mailRoute(){
 const route=location.hash.slice(1)
 if(!state||!route)return
 history.replaceState(null,'',location.pathname+location.search)
 if(route==='mine')go(1)
 else if(route==='review')state.admin?go(3):account()
 else if(route==='notifications'){
  const openSettings=()=>state.mail?.ready?mailPanel('admin'):setupSender()
  state.admin?openSettings():account('login',openSettings)
 }
 else if(/^unsubscribe=[0-9a-f-]{36}$/i.test(route))removeEmail(route.slice('unsubscribe='.length))
}
function help(){
 modal('预约帮助','<p>首次预约请在右上角选择「登录 / 注册」，使用本人手机号、用户名和密码注册。下次可用用户名或手机号登录，手机和电脑都能查看自己的申请。公共设备用完请退出登录。</p><p>开放时段为北京时间 08:00 至 22:00。点击第一格和最后一格，即可选择连续时段。也可在申请表中调整时间。</p><p>新预约请填写真实姓名，手机号由账号自动带入。公开日历只显示空闲和占用时段。除本人和管理员外，只有管理员授权的组内成员能看到已批准预约的姓名，并可点击「查看手机号」协调预约。注册不会自动获得此权限。</p><p>到达预约结束时间后，在「我的申请」选择待反馈记录，填写仪器状态。如有异常，请说明情况。照片选填。补齐所有待反馈记录后即可再次预约。反馈和照片仅申请人及管理员可以查看，点击照片可双指或滚轮缩放。</p><p>个人申请获批后才会出现在日历上。管理员批准一份申请后，系统会驳回同时段的其他申请。开始前未获批准的申请会过期。</p><p>登录后打开「我的申请」，可查看进度或按时间段导出 Excel。导出包含仪器状态和情况说明。注册前的预约需联系管理员，核实身份后逐条关联。</p><p>如需取消或修改，请联系管理员。管理员登录后可审批申请、为已注册用户新建预约，或在「预约记录」导出指定时间段的记录。在旧预约详情中点击「关联个人账号」，核实本人后即可关联。</p><p>管理员可在「管理员 → 用户管理」按用户名或手机号查找用户，查看该账号的预约记录，可填写禁用原因，选择禁用期限，也可修改设置或提前解除。核实组内成员身份后，可在「联系方式权限」中授权查看，也可随时撤销。禁用期间暂停查看他人联系方式。在用户详情中打开「禁用历史」，可按时间倒序查看该用户历次禁用的原因、开始时间和解除情况。用户登录后可在预约日历和「我的账号」查看原因和解除时间。到达指定的北京时间，系统将自动恢复预约权限。禁用期间已批准的预约保留，仍可查看记录和提交反馈。个人忘记密码时，请联系管理员核实身份并重置密码。临时密码在 30 分钟内有效，登录后需设置新密码。</p><p>申请人可在「我的申请」绑定邮箱，接收审批结果，也可随时解除绑定。</p><p>管理员可在「邮件通知」绑定邮箱并查看邮件额度。暂停新申请提醒后，仍可用此邮箱找回密码。更换管理员邮箱或发件配置时，需先通过原邮箱验证。</p><p>忘记管理员密码时，请在登录页选择「忘记密码？」并用已绑定的管理员邮箱接收验证码。未绑定或无法收件，请联系站点维护者。</p>')
}
dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault()})
dlg.addEventListener('close',()=>{if(!dlg.open)dlg.replaceChildren()})
const canRefresh=()=>!document.hidden&&!saving&&!quotaSyncing
document.addEventListener('visibilitychange',()=>{if(canRefresh())refresh()})
window.addEventListener('hashchange',mailRoute)
refresh().then(mailRoute)
setInterval(()=>{if(canRefresh())refresh(false)},30000)
