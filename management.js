// Keep the directory scoped to the open admin dialog. Closing it or changing
// roles discards the controls and their event handlers along with the list.
let directoryTimer
function stopDirectoryTimer(){if(!dlg.open)clearTimeout(directoryTimer)}

// Only refresh the active list or detail. A form opened in the meantime must
// retain what the administrator has typed, even when a restriction expires.
function watchDirectoryExpiry(users,update){
 clearTimeout(directoryTimer)
 const panel=$('.directory')
 const active=()=>panel.isConnected&&dlg.open&&state?.admin
 const until=users.reduce((t,u)=>Math.min(t,u.disabledUntil??Infinity),Infinity)
 if(!Number.isFinite(until))return
 dlg.addEventListener('close',stopDirectoryTimer)
 const check=async()=>{
  if(!active())return
  const delay=until-serverNow()
  if(delay>0){
   directoryTimer=setTimeout(check,Math.min(delay+300,2147483647))
   return
  }
  try{
   const result=await requestAction({action:'adminUsers'})
   if(!active())return
   await refresh(false)
   if(active())update(result.users)
  }catch{
   if(active())directoryTimer=setTimeout(check,30000)
  }
 }
 directoryTimer=setTimeout(check,Math.min(2147483647,Math.max(1000,until-serverNow()+300)))
}

async function manageUsers(term=''){
 if(!state?.admin)return
 modal('用户管理','<div class="directory" role="status">正在加载用户…</div>')
 const panel=$('.directory')
 const active=()=>panel.isConnected&&dlg.open&&state?.admin
 try{
  let {users}=await requestAction({action:'adminUsers'})
  if(!active())return
  await refresh(false)
  if(!active())return
  panel.removeAttribute('role')
  panel.innerHTML='<div class="controls"><div class="search">'+icon('search')+
   '<input type="search" aria-label="按用户名或手机号搜索" placeholder="用户名或手机号" autocomplete="off"></div>'+
   '<button type="button" class="link" aria-label="刷新用户列表">'+icon('refresh')+'刷新</button></div>'+
   '<div class="caption" role="status"></div><div class="directory-rows"></div>'
  const input=panel.querySelector('input'),rows=panel.querySelector('.directory-rows')
  input.value=term
  panel.querySelector('button').onclick=()=>manageUsers(input.value)
  const render=()=>{
   const q=input.value.normalize('NFKC').trim().toLowerCase()
   const matches=users.filter(u=>u.username.toLowerCase().includes(q)||u.phone.includes(q))
   panel.querySelector('.caption').textContent=q?'匹配到 '+matches.length+' 位用户':'共 '+users.length+' 位注册用户'
   rows.innerHTML=matches.map(u=>'<button type="button" class="directory-row">'+
    '<span class="directory-avatar" aria-hidden="true">'+esc(Array.from(u.username)[0])+'</span>'+
    '<span><b>'+esc(u.username)+'</b><small>'+esc(u.phone)+'</small></span>'+
    '<span class="directory-count">'+disabledLabel(u)+u.bookingCount+' 条预约</span>'+icon('right')+'</button>').join('')||
    '<p class="directory-empty">'+(q?'没有匹配的用户':'暂无注册用户')+'</p>'
   rows.querySelectorAll('button').forEach((button,i)=>{
    button.onclick=()=>managedBookings(matches[i],input.value)
   })
  }
  input.oninput=render
  const display=list=>{
   users=list
   render()
   watchDirectoryExpiry(users,display)
  }
  display(users)
 }catch(e){
  if(!active())return
  panel.innerHTML='用户列表加载失败。'+btn('manageUsers()','重试','link')
  $('#error').textContent=e.message
  await refresh(false)
 }
}

function managementBack(label,handler){
 const back=document.createElement('button')
 back.type='button'
 back.className='link directory-back'
 back.innerHTML=icon('left')+label
 back.onclick=handler
 dlg.querySelector('.bar').after(back)
}

function disabledLabel(user){
 return user.disabled?'<span class="directory-disabled">已禁用</span>':''
}

function managedProfile(user){
 return '<div class="member-profile managed-profile">'+icon('user')+
  '<div><b>'+esc(user.username)+'</b>'+phoneLink(user.phone)+'</div>'+disabledLabel(user)+'</div>'
}

function managedContact(user){
 const granted=user.contactAccess===true
 return '<section class="managed-contact" aria-label="联系方式权限">'+
  '<div><b>联系方式权限</b><span class="badge'+(granted?' approved':'')+'">'+(granted?'已授权':'未授权')+'</span>'+
  '<button type="button" class="link" id="toggleContactAccess">'+(granted?'撤销授权':'授权查看')+'</button></div>'+
  '<small>'+(user.disabled?'禁用期间暂停查看。解除禁用后，仅已授权账号可查看。':
   '授权后可查看已获批的预约中其他人的姓名和手机号。')+'</small></section>'
}

function managedBookings(user,term){
 if(!state?.admin)return
 // Only the server-resolved username connects a booking with this account.
 const bookings=state.bookings.filter(b=>b.username===user.username)
  .sort((a,b)=>b.day.localeCompare(a.day)||b.start-a.start||b.id-a.id)
 const summary='<div class="managed-actions">'+
  '<button type="button" class="link" id="resetUser">重置密码</button>'+
  '<button type="button" id="toggleUser" class="'+(user.disabled?'link':'danger')+'">'+
  (user.disabled?'解除禁用':'禁用用户')+'</button></div>'+
  (user.disabled?'<div class="managed-block">'+blockDetails(user)+
   '<button type="button" class="link" id="editBlock">'+icon('edit')+'修改禁用设置</button></div>':'')+
  managedContact(user)+
  '<button type="button" class="menu" id="blockHistory">'+icon('history')+'禁用历史'+icon('right')+'</button>'+
  '<div class="managed-head"><b>预约记录 · '+bookings.length+'</b></div>'
 const rows=bookings.map(b=>'<button type="button" class="directory-row">'+
  '<span><b>'+esc(b.day)+'　'+times(b)+'</b><small>'+esc(b.person)+' · #'+b.id+'</small></span>'+
  '<span class="badge">'+status(b)+'</span>'+icon('right')+'</button>').join('')
 modal('用户详情','<div class="directory">'+managedProfile(user)+summary+
  (rows||'<p class="directory-empty">该账号暂无关联的预约记录</p>')+'</div>')
 managementBack('用户管理',()=>manageUsers(term))
 $('#resetUser').onclick=()=>confirmUserReset(user,term)
 $('#toggleUser').onclick=()=>confirmBookingAccess(user,term)
 $('#toggleContactAccess').onclick=()=>confirmContactAccess(user,term)
 $('#blockHistory').onclick=()=>managedBlockHistory(user,term)
 if(user.disabled)$('#editBlock').onclick=()=>confirmBookingAccess(user,term,true)
 watchDirectoryExpiry([user],users=>{
  const current=users.find(u=>u.username===user.username)
  if(current)managedBookings(current,term)
  else manageUsers(term)
 })
 dlg.querySelectorAll('.directory-row').forEach((button,i)=>{
  button.onclick=()=>{
   const booking=find(bookings[i].id)
   if(!state?.admin||booking?.username!==user.username)return
   detail(booking.id)
   managementBack('用户详情',()=>managedBookings(user,term))
  }
 })
}

function confirmContactAccess(user,term){
 if(!state?.admin)return
 const contactAccess=user.contactAccess!==true
 const text=contactAccess?
  '<p>请确认此账号属于课题组成员。授权后，该用户可在已批准且未取消的预约中查看预约人姓名，并点击查看手机号，方便协调仪器使用。</p>'+
  '<p class="hint">该用户仍不能查看他人的备注和反馈、导出他人记录或管理预约。</p>'+
  (user.disabled?'<p class="warning">该账号正在禁用中。授权将在解除禁用后生效。</p>':''):
  '<p>撤销后，该用户将无法查看其他预约人的姓名和手机号。本人预约和使用反馈仍然保留。</p>'
 modal(contactAccess?'授权查看联系方式':'撤销联系方式权限',managedProfile(user)+text,async()=>{
  if(!state?.admin||saving)return
  const ok=await post({action:'adminSetContactAccess',username:user.username,contactAccess},
   contactAccess?'已授权查看联系方式':'已撤销联系方式权限',result=>{user={...user,contactAccess:result.contactAccess}})
  if(ok&&state?.admin&&!dlg.open)managedBookings(user,term)
 },contactAccess?'确认授权':'确认撤销')
 const back=()=>managedBookings(user,term)
 managementBack('用户详情',back)
 dlg.querySelector('footer .secondary').onclick=back
}

function blockEntry({status,reason,since,expires,releasedAt}){
 const stamp=ms=>new Date(ms+28800000).toISOString().slice(0,19).replace('T',' ')
 const active=status==='active'
 const label=active?'禁用中':status==='manual'?'手动解除':'到期自动解除'
 const end=active?(expires==null?'由管理员手动解除':stamp(expires)):stamp(releasedAt)
 return '<li class="block-entry"><span class="badge '+(active?'rejected':'approved')+'">'+label+'</span>'+
  '<dl><dt>禁用原因</dt><dd>'+esc(reason||'管理员未填写')+'</dd>'+
  '<dt>禁用时间</dt><dd>'+stamp(since)+'</dd>'+
  '<dt>'+(active&&expires!=null?'预计解除时间':'解除时间')+'</dt><dd>'+end+'</dd></dl></li>'
}

async function managedBlockHistory(user,term){
 if(!state?.admin)return
 modal('禁用历史','<div class="directory block-history" role="status">正在加载禁用历史…</div>')
 const panel=$('.block-history')
 const active=()=>panel.isConnected&&dlg.open&&state?.admin
 const reload=()=>managedBlockHistory(user,term)
 managementBack('用户详情',()=>managedBookings(user,term))
 try{
  const {history}=await requestAction({action:'adminBlockHistory',username:user.username})
  if(!active())return
  const current=history.find(row=>row.status==='active')
  user={...user,disabled:!!current,disabledReason:current?.reason,disabledUntil:current?.expires}
  panel.removeAttribute('role')
  panel.innerHTML=managedProfile(user)+
   '<div class="managed-head"><small>共 '+history.length+' 条 · 北京时间</small>'+
   '<button type="button" class="link">'+icon('refresh')+'刷新</button></div>'+
   (history.length?'<ol>'+history.map(blockEntry).join('')+'</ol>':'<p class="directory-empty">暂无禁用记录</p>')
  panel.querySelector('button').onclick=reload
  watchDirectoryExpiry([user],reload)
 }catch(e){
  if(!active())return
  panel.innerHTML='禁用历史加载失败。<button type="button" class="link">重试</button>'
  panel.querySelector('button').onclick=reload
  $('#error').textContent=e.message
  await refresh(false)
 }
}

function confirmBookingAccess(user,term,editing=false){
 if(!state?.admin)return
 const disabled=editing||!user.disabled
 const choices=[['1','1 天'],['7','7 天'],['30','30 天'],['custom','自定义解除时间'],['manual','由管理员手动解除']]
 const selected=editing?(user.disabledUntil?'custom':'manual'):'7'
 const deadline=(mode,value)=>{
  if(mode==='manual')return null
  if(mode==='custom')return Date.parse(value+'+08:00')
  return Math.ceil(serverNow()/60000)*60000+Number(mode)*86400000
 }
 const text=disabled?
  '<div class="block-form"><label>禁用期限<select name="duration">'+options(choices,selected)+'</select></label>'+
  field('解除时间（北京时间）','disabledUntil',beijingInput(user.disabledUntil||deadline(7)),'datetime-local',
   'required step="60" min="'+beijingInput(serverNow()+60000)+'" max="9999-12-31T23:59"')+
  '<p class="hint" id="blockPreview" role="status"></p>'+
  '<label class="feedback-note">禁用原因（选填，用户本人可见）'+
  '<textarea rows="2" name="disabledReason" maxlength="200" placeholder="请填写禁用原因，最多 200 字">'+esc(user.disabledReason)+'</textarea></label>'+
  '<p class="warning">禁用期间不能新申请、代约、改期或批准申请。已批准的预约仍有效，原记录和反馈保留。</p></div>':
  blockDetails(user)+'<p>解除禁用后，该用户可按原预约规则提交申请。仍在等待审批的申请需要管理员单独审批。</p>'
 const title=editing?'修改禁用设置':disabled?'禁用用户':'解除禁用'
 modal(title,managedProfile(user)+text,async data=>{
  if(!state?.admin||saving)return
  const payload={action:'adminSetDisabled',username:user.username,disabled}
  if(disabled){
   const until=deadline(data.duration,data.disabledUntil)
   if(until!==null&&!(Number.isFinite(until)&&until>serverNow())){
    $('#error').textContent='请选择未来的解除时间'
    return
   }
   payload.disabledReason=data.disabledReason.trim()
   payload.disabledUntil=until
   if(editing)payload.editing=true
  }
  const message=editing?'禁用设置已更新':disabled?'已禁用该用户的预约权限':'已解除禁用'
  const ok=await post(payload,message,result=>{
   user={...user,disabledReason:'',disabledUntil:null,...result}
  })
  if(ok&&state?.admin&&!dlg.open)managedBookings(user,term)
 },editing?'保存修改':disabled?'确认禁用':'确认解除')
 if(disabled){
  const {duration,disabledUntil}=dlg.querySelector('form').elements
  const preview=$('#blockPreview')
  const change=()=>{
   const mode=duration.value
   disabledUntil.disabled=disabledUntil.parentElement.hidden=mode!=='custom'
   const until=deadline(mode,disabledUntil.value)
   preview.textContent=mode==='manual'?'手动解除前，预约权限将一直停用。':
    Number.isFinite(until)?'预计解除时间　'+beijingLabel(until):'请选择解除时间'
  }
  duration.onchange=disabledUntil.oninput=disabledUntil.onchange=change
  change()
  if(!editing)dlg.querySelector('footer .primary').className='danger'
 }
 const back=()=>managedBookings(user,term)
 managementBack('用户详情',back)
 dlg.querySelector('footer .secondary').onclick=back
}

function confirmUserReset(user,term){
 if(!state?.admin)return
 modal('重置密码',managedProfile(user)+
  '<p class="warning">重置后，该用户的原密码立即失效，所有设备退出登录。预约记录和已绑定的邮箱均会保留。</p>'+
  '<p class="hint">系统将生成有效期为 30 分钟的临时密码，仅展示一次。</p>'+
  field('当前管理员密码','password','','password','required maxlength="128" autocomplete="off" placeholder="输入管理员密码确认身份"')+
  '<label class="confirm-owner"><input type="checkbox" required>我已核实用户身份和重置请求</label>',
  async data=>{
   if(saving||!state?.admin)return
   const form=dlg.querySelector('form'),error=$('#error')
   const controls=form.querySelectorAll('button,input')
   saving=true
   error.textContent=''
   controls.forEach(el=>el.disabled=true)
   form.elements.password.value=''
   try{
    const result=await requestAction({action:'adminResetUser',username:user.username,password:data.password})
    if(form.isConnected&&dlg.open&&state?.admin)showTemporaryPassword(user,term,result)
   }catch(e){
    if(form.isConnected&&dlg.open)error.textContent=e.message
    await refresh(false)
   }finally{
    saving=false
    controls.forEach(el=>el.disabled=false)
   }
  },'确认重置')
 managementBack('用户详情',()=>managedBookings(user,term))
 dlg.querySelector('footer .secondary').onclick=()=>managedBookings(user,term)
}

function showTemporaryPassword(user,term,{temporaryPassword,expiresAt}){
 const expiry=new Date(expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
 modal('密码已重置',managedProfile(user)+
  '<p>临时密码仅展示一次，请私下交给本人。</p>'+
  '<div class="temporary-password"><code>'+esc(temporaryPassword)+'</code>'+btn('copyVariable(this)','复制','link')+'</div>'+
  '<p class="hint">北京时间 '+esc(expiry)+' 前有效。请用户使用临时密码登录并设置新密码。过期或遗失后需重新重置。</p>'+
  '<button type="button" class="primary wide">完成</button>')
 dlg.querySelector('.primary').onclick=()=>managedBookings(user,term)
}
