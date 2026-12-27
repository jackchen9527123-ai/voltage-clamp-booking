// Keep the directory scoped to the open admin dialog. Closing it or changing
// roles discards the controls and their event handlers along with the list.
async function manageUsers(term=''){
 if(!state?.admin)return
 modal('用户管理','<div class="directory" role="status">正在加载用户…</div>')
 const panel=$('.directory')
 const active=()=>panel.isConnected&&dlg.open&&state?.admin
 try{
  const {users}=await requestAction({action:'adminUsers'})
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
  render()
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

function managedBookings(user,term){
 if(!state?.admin)return
 // Only the server-resolved username connects a booking with this account.
 const bookings=state.bookings.filter(b=>b.username===user.username)
  .sort((a,b)=>b.day.localeCompare(a.day)||b.start-a.start||b.id-a.id)
 const summary='<div class="managed-actions">'+
  '<button type="button" class="link" id="resetUser">重置密码</button>'+
  '<button type="button" id="toggleUser" class="'+(user.disabled?'link':'danger')+'">'+
  (user.disabled?'解除禁用':'禁用用户')+'</button></div>'+
  (user.disabled?'<p class="hint">已暂停该用户的新预约。已有预约保留，用户仍可查看记录和提交反馈。</p>':'')+
  '<div class="managed-head"><b>预约记录 · '+bookings.length+'</b></div>'
 const rows=bookings.map(b=>'<button type="button" class="directory-row">'+
  '<span><b>'+esc(b.day)+'　'+times(b)+'</b><small>'+esc(b.person)+' · #'+b.id+'</small></span>'+
  '<span class="badge">'+status(b)+'</span>'+icon('right')+'</button>').join('')
 modal('用户详情','<div class="directory">'+managedProfile(user)+summary+
  (rows||'<p class="directory-empty">该账号暂无关联的预约记录</p>')+'</div>')
 managementBack('用户管理',()=>manageUsers(term))
 $('#resetUser').onclick=()=>confirmUserReset(user,term)
 $('#toggleUser').onclick=()=>confirmBookingAccess(user,term)
 dlg.querySelectorAll('.directory-row').forEach((button,i)=>{
  button.onclick=()=>{
   const booking=find(bookings[i].id)
   if(!state?.admin||booking?.username!==user.username)return
   detail(booking.id)
   managementBack('用户详情',()=>managedBookings(user,term))
  }
 })
}

function confirmBookingAccess(user,term){
 if(!state?.admin)return
 const disabled=!user.disabled
 const text=disabled?
  '<p class="warning">禁用后，该用户不能提交新申请。管理员也不能为其代约、改期或批准待审批申请。</p>'+
  '<p>所有记录和已批准的预约均保留。用户仍可登录、查看记录和补交反馈。解除禁用后，可继续审批未过期的申请。</p>':
  '<p>解除禁用后，该用户可按原预约规则提交申请。仍在等待审批的申请需要管理员单独审批。</p>'
 modal(disabled?'禁用用户':'解除禁用',managedProfile(user)+text,async()=>{
  if(!state?.admin||saving)return
  const ok=await post({action:'adminSetDisabled',username:user.username,disabled},
   disabled?'已禁用该用户的预约权限':'已解除禁用',result=>{user.disabled=result.disabled})
  if(ok&&state?.admin&&!dlg.open)managedBookings(user,term)
 },disabled?'确认禁用':'确认解除')
 if(disabled)dlg.querySelector('footer .primary').className='danger'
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
