const fs = require('fs'), path = require('path'), http = require('http'), https = require('https'), os = require('os');
const {spawn} = require('child_process');
const {test} = require('node:test');
const {chromium} = require('playwright');
const base=fs.mkdtempSync(path.join(os.tmpdir(),'researchos-phone-test-'));
const screenshots=process.env.RESEARCHOS_MOBILE_SCREENSHOTS || base;
fs.mkdirSync(screenshots,{recursive:true});
const assets=path.resolve(__dirname,'../dist'), repo=path.resolve(__dirname,'../..');
let credentials=null,config,offline=false,dropSave=false,pairCount=0;
function call(method,target,body,pairing=false){return new Promise((resolve,reject)=>{
  const request=https.request({hostname:'127.0.0.1',port:config.gateway,path:target,method,
    ca:fs.readFileSync(config.certificate),checkServerIdentity:(_,cert)=>cert.fingerprint256.replaceAll(':','').toLowerCase()===config.fingerprint?undefined:Error('certificate mismatch'),
    headers:{'Content-Type':'application/json',...(!pairing&&credentials?{Authorization:'Bearer '+credentials.token}:{}),'X-ResearchOS-Lang':'zh'}},response=>{
      let chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>{let data=Buffer.concat(chunks),type=response.headers['content-type'];const binary=type.startsWith('image/');resolve({status:response.statusCode,body:data.toString(binary?'base64':'utf8'),binary,contentType:type});});});
  request.on('error',reject);request.end(method==='POST'?JSON.stringify(body||{}):undefined);
});}
const server=http.createServer((request,response)=>{const pathname=new URL(request.url,'http://127.0.0.1').pathname,file=pathname==='/'?'index.html':pathname.slice(1);if(!['index.html','app.js','app.css'].includes(file)){response.writeHead(404);response.end();return;}response.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');response.end(fs.readFileSync(path.join(assets,file)));});
test('phone pairing, research context, agent question and reply, result, preview and conflict recovery',{timeout:120000},async()=>{
const fixture=spawn(process.env.RESEARCHOS_PYTHON || 'python3',[path.join(__dirname,'fixture.py'),base],{cwd:repo,env:{...process.env,PYTHONPATH:path.join(repo,'src')},stdio:['ignore','pipe','pipe']});
let fixtureErrors='';fixture.stderr.on('data',chunk=>{fixtureErrors+=chunk.toString();});
let browser,page,errors=[];
try{
for(let index=0;!fs.existsSync(base+'/config.json');index++){if(index>300||fixture.exitCode!==null)throw Error('Fixture did not start: '+fixtureErrors);await new Promise(resolve=>setTimeout(resolve,100));}
config=JSON.parse(fs.readFileSync(base+'/config.json'));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,...(process.env.RESEARCHOS_CHROMIUM?{executablePath:process.env.RESEARCHOS_CHROMIUM}:{})});
page=await browser.newPage({viewport:{width:393,height:852},deviceScaleFactor:1});page.on('pageerror',error=>errors.push(error.message));
await page.exposeFunction('__phoneApi',async options=>{if(offline)throw Error('Mac offline');const result=await call(options.method,options.path,JSON.parse(options.body||'{}'));if(dropSave&&options.method==='POST'&&options.path==='/api/workspace/tasks'){dropSave=false;throw Error('Response lost after save');}if(options.path.endsWith('/reply'))await new Promise(resolve=>setTimeout(resolve,1000));return result;});
await page.exposeFunction('__phonePair',async options=>{pairCount++;const decoded=JSON.parse(Buffer.from(options.code.split('/').at(-1),'base64url'));if(decoded.fingerprint!==config.fingerprint)throw Error('wrong pin');const response=await call('POST','/pair',{code:decoded.code,name:options.name},true);if(response.status!==200)throw Error(response.body);credentials=JSON.parse(response.body);return{paired:true,server:decoded.server,name:'Fictional Mac'};});
await page.addInitScript(()=>{window.__RESEARCHOS_TEST_BRIDGE={status:async()=>({paired:location.search.includes('saved=1'),server:'Saved Mac'}),pair:options=>window.__phonePair(options),api:options=>window.__phoneApi(options),forget:async()=>{}};});
await page.goto('http://127.0.0.1:'+server.address().port);await page.getByLabel('连接码',{exact:true}).fill(config.code);await page.getByRole('button',{name:'配对并连接',exact:true}).click();
await page.getByRole('heading',{name:'任务',exact:true}).waitFor();await page.screenshot({path:screenshots+'/01-tasks.png',fullPage:true});
await page.getByRole('button',{name:'新任务',exact:true}).click();await page.getByLabel('任务',{exact:true}).fill('Compare the morning tray observations.');await page.getByLabel('模型版本',{exact:true}).waitFor();await page.getByLabel('模型版本',{exact:true}).fill('gpt-6-sol');await page.getByLabel('模型版本',{exact:true}).dispatchEvent('input');
await page.getByLabel('推理强度',{exact:true}).selectOption('high');await page.getByLabel('研究背景（可选）',{exact:true}).selectOption('research/results/'+'a'.repeat(32)+'.md');await page.screenshot({path:screenshots+'/02-new-task.png',fullPage:true});await page.getByRole('button',{name:'保存并运行',exact:true}).click();
await page.getByRole('heading',{name:'运行详情',exact:true}).waitFor();for(let i=0;i<20;i++){if(await page.getByText('Which tray should I compare first?',{exact:true}).count())break;await page.waitForTimeout(400);await page.getByRole('button',{name:'刷新',exact:true}).click();}
await page.getByLabel('回答',{exact:true}).fill('Use the morning tray first.');await page.screenshot({path:screenshots+'/03-agent-question.png',fullPage:true});await page.getByRole('button',{name:'发送并继续',exact:true}).click();
if(!await page.getByRole('button',{name:'刷新',exact:true}).isDisabled())throw Error('Refresh can reopen the old run while a reply is pending');
await page.getByRole('button',{name:'正在继续…',exact:true}).waitFor({state:'detached'});
for(let i=0;i<20;i++){if(await page.getByRole('button',{name:'打开结果',exact:true}).count())break;await page.waitForTimeout(400);await page.getByRole('button',{name:'刷新',exact:true}).click();}
await page.getByRole('button',{name:'打开结果',exact:true}).click();await page.getByRole('heading',{name:'研究记录',exact:true}).waitFor();await page.screenshot({path:screenshots+'/04-result.png',fullPage:true});
await page.getByRole('button',{name:'figures/pilot.svg',exact:true}).click();await page.locator('img.file-image').waitFor();await page.screenshot({path:screenshots+'/05-figure.png',fullPage:true});
const final=JSON.parse((await call('GET','/api/workspace')).body);const task=final.tasks.find(value=>value.text==='Compare the morning tray observations.');if(!task.done||task.owner!=='agent:codex:gpt-6-sol'||!task.context)throw Error('task binding mismatch');
const runs=JSON.parse((await call('GET','/api/agents/runs')).body);if(runs.runs.some(run=>run.reasoning_effort!=='high'))throw Error('run effort changed');
await page.locator('nav button[data-view=tasks]').click();await page.getByRole('button',{name:'新任务',exact:true}).click();await page.getByLabel('任务',{exact:true}).fill('Keep this draft after a concurrent Mac update.');
await page.getByRole('button',{name:'保存任务',exact:true}).waitFor();page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'连接',exact:true}).click();
if(await page.getByLabel('任务',{exact:true}).inputValue()!=='Keep this draft after a concurrent Mac update.')throw Error('Navigation lost draft');
await page.getByRole('button',{name:'保存任务',exact:true}).click();await page.getByText('Mac 上的任务列表已更新。输入已保留，请再次保存。',{exact:true}).waitFor();
if(await page.getByLabel('任务',{exact:true}).inputValue()!=='Keep this draft after a concurrent Mac update.')throw Error('Conflict lost draft');
await page.getByRole('button',{name:'保存任务',exact:true}).click();await page.getByRole('heading',{name:'任务',exact:true}).waitFor();
const latest=JSON.parse((await call('GET','/api/workspace')).body);if(latest.tasks.filter(value=>value.text==='Keep this draft after a concurrent Mac update.').length!==1)throw Error('Retry duplicated task');
await page.getByRole('button',{name:'新任务',exact:true}).click();await page.getByLabel('任务',{exact:true}).fill('Keep the task if its save response is lost.');await page.getByRole('button',{name:'保存任务',exact:true}).waitFor();dropSave=true;await page.getByRole('button',{name:'保存任务',exact:true}).click();await page.getByRole('heading',{name:'任务',exact:true}).waitFor();
const afterLoss=JSON.parse((await call('GET','/api/workspace')).body);if(afterLoss.tasks.filter(value=>value.text==='Keep the task if its save response is lost.').length!==1)throw Error('Indeterminate save duplicated task');
offline=true;await page.goto('http://127.0.0.1:'+server.address().port+'/?saved=1');await page.getByRole('button',{name:'重新连接',exact:true}).waitFor();await page.screenshot({path:screenshots+'/06-offline.png',fullPage:true});offline=false;await page.getByRole('button',{name:'重新连接',exact:true}).click();await page.getByRole('heading',{name:'任务',exact:true}).waitFor();if(pairCount!==1)throw Error('An offline Mac forced pairing again');
if(errors.length)throw Error('page errors: '+errors.join(';'));
}catch(error){if(page){const text=(await page.locator('body').innerText()).replace(/researchos:\/\/pair\/[A-Za-z0-9_-]+/g,'[connection code]');console.error(text,errors);await page.screenshot({path:screenshots+'/failure.png',fullPage:true});}throw error;}
finally{if(browser)await browser.close();server.close();fixture.kill('SIGINT');await new Promise(resolve=>{fixture.once('exit',resolve);setTimeout(()=>{fixture.kill('SIGKILL');resolve();},5000).unref();});}
});
