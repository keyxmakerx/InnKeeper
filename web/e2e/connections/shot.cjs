const { chromium } = require('playwright'); const http=require('http'),fs=require('fs'),path=require('path');
const root='/tmp/connections';const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml'};
const s=http.createServer((q,r)=>{const f=path.join(root,q.url.split('?')[0].replace(/\/$/,'/index.html'));if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':types[path.extname(f)]||'x'});r.end(fs.readFileSync(f))}).listen(5190);
(async()=>{const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium'});const out='/tmp/shots';fs.mkdirSync(out,{recursive:true});
for(const a of process.argv.slice(2)){const [name,size,q,...acts]=a.split('|');const [w,h]=size.split('x').map(Number);
const p=await b.newPage({viewport:{width:w,height:h}});p.on('pageerror',e=>console.log(name,'ERR',e.message));p.on('console',m=>m.type()==='error'&&console.log(name,m.text()));
await p.goto('http://localhost:5190/?'+q);await p.waitForTimeout(900);
for(const x of acts){if(x.startsWith('wait'))await p.waitForTimeout(+x.slice(4));else if(x.startsWith('to:'))await p.getByText(x.slice(3)).first().scrollIntoViewIfNeeded();else await p.getByRole('button',{name:new RegExp(x)}).first().click({timeout:4000}).catch(e=>console.log(name,x,e.message.slice(0,300)));await p.waitForTimeout(650)}
const over=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(over>0)console.log(name,'wide',over);
await p.screenshot({path:`${out}/${name}.png`});await p.close()}
await b.close();s.close()})();
