import {createReadStream,statSync} from 'node:fs'
import {pipeline} from 'node:stream'

// Only published guide artifacts are addressable. Never derive a file path from the URL.
const assets=new Map()
function publish(path,file,type,download=false){
  assets.set(path,{url:new URL('./guide/'+file,import.meta.url),type,download:download?file:null})
}
publish('/guide','index.html','text/html; charset=utf-8')
publish('/guide/guide.css','guide.css','text/css; charset=utf-8')
for(const name of ['commander','mount','entry','voltages','response','end','page-1','page-2','page-3','page-4']){
  publish('/guide/'+name+'.webp',name+'.webp','image/webp')
}
const manual='TEVC-900A-1550B-Daily'
publish('/guide/'+manual+'.pdf',manual+'.pdf','application/pdf',true)
publish('/guide/'+manual+'.docx',manual+'.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',true)

export function serveGuide(req,res,path){
  const asset=assets.get(path==='/guide/'?'/guide':path)
  if(!asset)return false
  if(req.method!=='GET'&&req.method!=='HEAD'){
    res.writeHead(405,{Allow:'GET, HEAD'})
    res.end()
    return true
  }
  const {url,type,download}=asset
  const {size,mtimeMs}=statSync(url)
  const etag='"'+size+'-'+mtimeMs+'"'
  const headers={
    'Content-Type':type,
    'Cache-Control':'public, no-cache',
    'ETag':etag,
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'"
  }
  if(download)headers['Content-Disposition']='attachment; filename="'+download+'"'
  if(req.headers['if-none-match']===etag){
    res.writeHead(304,headers)
    res.end()
    return true
  }
  res.writeHead(200,{...headers,'Content-Length':size})
  if(req.method==='HEAD')res.end()
  else pipeline(createReadStream(url),res,err=>{if(err)res.destroy()})
  return true
}
