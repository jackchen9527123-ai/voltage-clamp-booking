// Images stay in this dialog until the applicant explicitly submits a report.
async function feedbackRequest(body){
 const response=await fetch('/api/feedback',{
  method:'POST',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',
  body:JSON.stringify(body),signal:AbortSignal.timeout(45000)
 })
 const data=await response.json()
 if(!response.ok)throw Error(typeof data==='string'?data:'暂时无法处理反馈，请稍后重试')
 return data
}
function feedbackSummary(b){
 return '<div class="feedback-summary">'+icon('calendar')+'<div><b>'+esc(device().name)+' · #'+b.id+
  '</b><small>'+esc(b.day)+'　'+times(b)+'</small></div><span>'+esc(b.person)+'</span></div>'
}
async function feedbackImage(file){
 if(!file.size||file.size>25*1024*1024)throw Error('请选择不超过 25 MB 的照片')
 const type=file.type||'image/'+file.name.split('.').pop()
 if(!/^image\/(?:jpe?g|png|webp|heic|heif|avif)$/i.test(type))throw Error('请选用 JPG、PNG 或手机相机照片')
 const url=URL.createObjectURL(file)
 const img=new Image(),canvas=document.createElement('canvas')
 try{
  // The browser applies EXIF orientation when decoding. Drawing onto a new
  // canvas bakes it into the pixels and omits the source file's GPS and EXIF.
  img.src=url
  await img.decode()
  const w=img.naturalWidth,h=img.naturalHeight
  if(!w||!h||w*h>64000000)throw Error('照片分辨率过高，请选择较小的照片')
  const ctx=canvas.getContext('2d',{alpha:false})
  for(let edge=1440;edge>=360;edge=Math.floor(edge*.75)){
   const scale=Math.min(1,edge/Math.max(w,h))
   canvas.width=Math.max(1,Math.round(w*scale))
   canvas.height=Math.max(1,Math.round(h*scale))
   ctx.fillStyle='#fff'
   ctx.fillRect(0,0,canvas.width,canvas.height)
   ctx.drawImage(img,0,0,canvas.width,canvas.height)
   for(const quality of [.84,.72,.6]){
    const photo=canvas.toDataURL('image/jpeg',quality)
    if(photo.startsWith('data:image/jpeg;base64,')&&photo.length<=320*1024*4/3)return photo
   }
  }
  throw Error('无法压缩照片，请换一张重试')
 }finally{
  canvas.width=canvas.height=0
  URL.revokeObjectURL(url)
 }
}
function feedbackForm(id){
 const b=find(id)
 if(!b?.mine||!approved(b)||!(b.feedbackDue||b.feedback))return toast('请在预约结束后使用提交申请的浏览器填写反馈')
 if(b.feedback)return feedbackView(id)
 const camera='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/></svg>'
 const gallery='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m4 18 5-5 3 3 5-6 4 4"/></svg>'
 modal('使用反馈','<div class="feedback-form">'+feedbackSummary(b)+
  '<fieldset><legend>本次使用仪器是否正常？</legend><div class="feedback-choice">'+
  '<label><input type="radio" name="condition" value="normal" required><span>正常</span></label>'+
  '<label><input type="radio" name="condition" value="abnormal" required><span>异常</span></label></div></fieldset>'+
  '<label class="feedback-note"><span>使用说明（选填）</span><textarea name="note" rows="2" maxlength="300" placeholder="可补充使用情况，最多 300 字"></textarea></label>'+
  '<fieldset><legend>使用后照片（必填 1 张）</legend>'+
  '<div class="feedback-preview" hidden><img id="feedbackPreview" alt="待提交的仪器照片"><button type="button" aria-label="移除照片">'+icon('close')+'</button></div>'+
  '<div class="feedback-pickers"><button type="button">'+camera+'拍照</button><button type="button">'+gallery+'选择照片</button></div>'+
  '<input type="file" id="feedbackCamera" accept="image/*" capture="environment" hidden>'+
  '<input type="file" id="feedbackFile" accept="image/*" hidden>'+
  '<div class="feedback-message" role="status"></div></fieldset>'+
  '<small>请拍摄使用后的仪器，避开个人信息。反馈和照片仅本人及管理员可见。</small></div>',submit,'提交反馈')

 const form=dlg.querySelector('form'),error=$('#error')
 const note=form.elements.note,preview=$('#feedbackPreview'),box=preview.parentElement
 const status=form.querySelector('.feedback-message'),send=form.querySelector('footer .primary')
 const pickers=form.querySelectorAll('.feedback-pickers button')
 let photo='',processing=false
 function fail(message){
  error.textContent=message
  error.scrollIntoView({block:'nearest'})
 }
 form.querySelectorAll('input[name=condition]').forEach(input=>input.onchange=()=>{
  note.required=input.value==='abnormal'
  note.previousElementSibling.textContent=note.required?'异常说明（必填）':'使用说明（选填）'
  note.placeholder=note.required?'请描述异常现象，最多 300 字':'可补充使用情况，最多 300 字'
  note.setCustomValidity('')
  error.textContent=''
 })
 note.oninput=()=>note.setCustomValidity('')
 function clear(){
  photo=''
  preview.removeAttribute('src')
  box.hidden=true
  status.textContent=error.textContent=''
 }
 box.querySelector('button').onclick=clear
 form.querySelectorAll('input[type=file]').forEach((input,i)=>{
  pickers[i].onclick=()=>input.click()
  input.onchange=async()=>{
   const file=input.files[0]
   if(!file||processing||saving)return
   input.value=''
   clear()
   processing=send.disabled=true
   pickers.forEach(button=>button.disabled=true)
   status.textContent='正在处理照片…'
   try{
    photo=await feedbackImage(file)
    if(!form.isConnected||!dlg.open)return
    preview.src=photo
    box.hidden=false
    status.textContent='照片已就绪，可重新拍摄或选择照片。'
    send.scrollIntoView({block:'nearest'})
   }catch(e){
    status.textContent=''
    if(form.isConnected&&dlg.open)fail(/[\u4e00-\u9fa5]/.test(e.message)?e.message:'无法读取照片，请换用 JPG 或 PNG 格式')
   }finally{
    processing=send.disabled=false
    pickers.forEach(button=>button.disabled=false)
   }
  }
 })
 async function submit(data){
  if(saving||processing)return
  if(!data.condition)return fail('请选择仪器是否正常')
  const normal=data.condition==='normal',text=data.note.trim()
  if(!normal&&!text){
   note.setCustomValidity('请描述仪器异常现象')
   note.reportValidity()
   return
  }
  if(!photo)return fail('请拍摄或选择一张使用后的仪器照片')
  saving=true
  error.textContent=''
  const controls=form.querySelectorAll('button,input,textarea')
  controls.forEach(el=>el.disabled=true)
  send.textContent='提交中…'
  try{
   await feedbackRequest({action:'submitFeedback',id,normal,note:text,photo})
   if(form.isConnected)dlg.close()
   await refresh()
   toast('使用反馈已提交')
  }catch(e){
   if(form.isConnected)fail(/[\u4e00-\u9fa5]/.test(e.message)?e.message:'提交未确认，请检查网络后重试')
  }finally{
   saving=false
   controls.forEach(el=>el.disabled=false)
   send.textContent='提交反馈'
  }
 }
}

async function feedbackView(id){
 const b=find(id)
 if(!b?.feedback||!(b.mine||state.admin))return toast('暂无可查看的使用反馈')
 modal('使用反馈',feedbackSummary(b)+'<div class="feedback-view" role="status">正在加载反馈…</div>')
 const view=dlg.querySelector('.feedback-view')
 try{
  const data=await feedbackRequest({action:'readFeedback',id})
  if(!view.isConnected||!dlg.open)return
  const sent=new Date(data.submittedAt+28800000).toISOString().slice(0,16).replace('T',' ')
  view.innerHTML='<div class="feedback-result"><span class="badge '+(data.normal?'approved':'rejected')+'">'+
   (data.normal?'仪器正常':'仪器异常')+'</span><small>'+sent+' 提交</small></div>'+
   (data.note?'<p class="feedback-text">'+esc(data.note)+'</p>':'')+
   '<button type="button" class="feedback-zoom" aria-label="放大查看" aria-pressed="false"><span><img class="feedback-photo" alt="使用后仪器照片"></span><b>放大查看</b></button>'
  if(!data.photo?.startsWith('data:image/jpeg;base64,'))throw Error()
  const zoom=view.querySelector('.feedback-zoom')
  view.querySelector('img').src=data.photo
  zoom.onclick=()=>{
   const full=zoom.getAttribute('aria-pressed')!=='true'
   zoom.setAttribute('aria-pressed',String(full))
   const label=full?'缩小照片':'放大查看'
   zoom.querySelector('b').textContent=label
   zoom.setAttribute('aria-label',label)
  }
 }catch(e){
  if(!view.isConnected||!dlg.open)return
  view.textContent=/[\u4e00-\u9fa5]/.test(e.message)?e.message:'反馈加载失败，请稍后重试'
  view.appendChild(document.createElement('button'))
  const retry=view.lastChild
  retry.type='button'
  retry.className='link'
  retry.textContent='重试'
  retry.onclick=()=>feedbackView(id)
 }
}
