import {createServer} from 'node:http'
import {mkdirSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {connect} from './database.mjs'
import {serveGuide} from './guide.mjs'
import {createSender} from './sender.mjs'

process.chdir(dirname(fileURLToPath(import.meta.url)))
process.umask(0o077)
await import('./build.mjs')
const {default:app}=await import('./dist/server/index.js')
const file=resolve(process.env.DATA_DIR||'data','bookings.sqlite')
mkdirSync(dirname(file),{recursive:true})
const env=connect(file)
env.sender=createSender(dirname(file))
env.mail.start(env.sender)
const host=process.env.HOST||'127.0.0.1'
const port=Number(process.env.PORT||3000)
const server=createServer(async(req,res)=>{
  const fail=(status,msg)=>{
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify(msg))
  }
  try{
    const url=new URL(req.url,'http://localhost')
    if(serveGuide(req,res,url.pathname))return
    const feedback=url.pathname==='/api/feedback'
    if(!feedback&&!['/','/api'].includes(url.pathname))return fail(404,'地址不存在')
    if(feedback?req.method!=='POST':req.method!=='GET'&&!(url.pathname==='/api'&&req.method==='POST'))return fail(405,'请求方式错误')
    if(req.method==='POST'&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return fail(403,'请通过本站提交')
    const limit=feedback?450000:12000
    if(feedback&&Number(req.headers['content-length'])>=limit)return fail(413,'照片过大，请重新选择')
    let bytes=0
    const parts=[]
    for await(const part of req){
      bytes+=part.length
      if(bytes>=limit)return fail(413,feedback?'照片过大，请重新选择':'请求过长')
      parts.push(part)
    }
    const request=new Request(url,{method:req.method,headers:req.headers,body:bytes?Buffer.concat(parts):undefined})
    const response=await app.fetch(request,{...env,clientIp:req.socket.remoteAddress})
    res.writeHead(response.status,{...Object.fromEntries(response.headers),'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'})
    res.end(await response.text())
  }catch{
    if(!res.headersSent)fail(500,'服务暂时不可用')
    else res.end()
  }
})
server.listen(port,host,()=>{
  console.log('电压钳预约系统已启动，监听 '+host+':'+server.address().port)
  process.send?.(server.address().port)
})
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{
  await env.mail.stop()
  env.DB.close()
}))
