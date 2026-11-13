import { Capacitor, registerPlugin } from '@capacitor/core';
import { createWorkflow } from './workflow.js';

const Native = Capacitor.isNativePlatform() ? registerPlugin('ResearchOS') :
  (__RESEARCHOS_TEST__ && location.hostname === '127.0.0.1' && window.__RESEARCHOS_TEST_BRIDGE) || {
    status: async () => ({ paired: false }), pair: async () => { throw Error('请安装 Android APK 后连接 Mac。'); }, forget: async () => {},
  };
const root = document.getElementById('app'), nav = document.getElementById('navigation');
const state = { paired: false, project: null, projects: [], workspace: null, runs: [], view: 'home', epoch: 0, detail: null, busy: false, catalogs: {}, attempts: [], now: null, stack: [], formDirty: false, writes: 0 };
let refreshTimer,runRead=0;
const replyDrafts=new Map();
const words = {preparing:'准备中',running:'运行中',needs_input:'需要回答',done:'已完成',ended:'已结束',failed:'失败',stopped:'已停止',interrupted:'已中断',out_of_bounds:'需要检查改动'};
function node(tag, text, className) { const value = document.createElement(tag); if (text != null) value.textContent = text; if (className) value.className = className; return value; }
function button(text, action, className='') { const value = node('button', text, className); value.type='button'; value.addEventListener('click', action); return value; }
function notice(text='', error=false) { const value=document.getElementById('notice'); value.hidden=!text; value.textContent=text; value.className='notice'+(error?' error':''); }
function fail(error) { notice(error.message || String(error), true); }
function mayLeave() {
  if(state.writes){notice('正在保存，请稍候。');return false;}
  return !state.formDirty || confirm('离开这个表单？未保存的内容会丢失。');
}
function isForm(key){return key==='task-form'||key==='attempt-form'||key?.startsWith('assessment:')||key?.startsWith('assign:');}
function visit(key){
  clearTimeout(refreshTimer);
  if(state.detail!==key){
    notice();
    if(!isForm(state.detail))state.stack.push({detail:state.detail,view:state.view,scroll:window.scrollY});
    else if(state.stack.at(-1)?.detail===key)state.stack.pop();
    state.detail=key;state.formDirty=false;
  }
}
function goBack(){
  if(!mayLeave())return;
  const previous=state.stack.pop();state.formDirty=false;state.detail=previous?.detail || null;
  if(previous)state.view=previous.view;
  if(state.detail){const key=state.detail;Promise.resolve(showDetail()).then(()=>{if(state.detail===key)window.scrollTo(0,previous?.scroll || 0);});}else if(state.project)refresh();else render();
}
function showDetail(){
  const key=state.detail || '';
  if(key.startsWith('attempt:'))return workflow.attempt(key.slice(8));
  if(key.startsWith('handback:'))return workflow.handback(key.slice(9));
  if(key.startsWith('run:'))return openRun(key.slice(4));
  if(key.startsWith('document:'))return openDocument(key.slice(9));
  if(key.startsWith('file:'))return openFile(key.slice(5));
  if(key.startsWith('variable:')){const [id,version]=key.slice(9).split(':');return openVariable(decodeURIComponent(id),version?Number(version):undefined);}
  if(key.startsWith('documents:'))return workflow.documents(key.slice(10));
  if(key==='literature')return openLiterature();
  if(key==='variables')return openVariables();
  if(key==='projects')return renderProjects();
  if(key==='connection')return renderConnection();
  if(key==='attempts')return workflow.attempts();
  state.detail=null;render();
}
root.addEventListener('input',()=>{if(isForm(state.detail))state.formDirty=true;});
root.addEventListener('change',()=>{if(isForm(state.detail))state.formDirty=true;});
async function api(path, body) {
  if(body===undefined&&state.project&&!['/api/projects','/api/agents','/api/agents/models','/api/mobile/compat'].includes(path.split('?')[0])&&!/[?&]project=/.test(path))path+=(path.includes('?')?'&':'?')+'project='+encodeURIComponent(state.project.path);
  if(body!==undefined)state.writes++;
  let response;
  try{response=await Native.api({path,method:body===undefined?'GET':'POST',body:body===undefined?'{}':JSON.stringify(body)});}
  finally{if(body!==undefined)state.writes--;}

  let value; try { value=response.binary?response:JSON.parse(response.body); } catch { throw Error('Mac 返回了无法读取的内容。'); }
  if (response.status >= 400) { const error=Error(value.message || value.detail || value.error || '操作未完成'); error.status=response.status; error.state=value.state; throw error; }
  return value;
}
function field(label, input) { const id='field-'+crypto.randomUUID(); input.id=id; const lab=node('label',label); lab.htmlFor=id; root.append(lab,input); return input; }
function input(type='text',value='') { const valueNode=node(type==='textarea'?'textarea':'input'); if(type!=='textarea')valueNode.type=type; valueNode.value=value; return valueNode; }
function select(entries, selected='') { const value=node('select'); entries.forEach(([id,label])=>{const option=node('option',label);option.value=id;value.append(option);});value.value=selected;return value; }
function begin(title, back=true) { root.replaceChildren(); if(back)root.append(button('返回',goBack,'quiet back')); if(title)root.append(node('h1',title)); window.scrollTo(0,0); }
function query(path) { return '?path='+encodeURIComponent(path)+'&project='+encodeURIComponent(state.project.path); }
function runningFor(id) { return state.runs.find(run=>run.task_id===id); }
function render() {
  clearTimeout(refreshTimer); state.detail=null;
  document.getElementById('project-name').textContent=state.project?.label || '选择项目';
  nav.hidden=!state.paired;
  nav.querySelectorAll('button').forEach(value=>value.setAttribute('aria-current',value.dataset.view===state.view?'page':'false'));
  if(!state.paired)return renderConnection();
  if(!state.project || !state.workspace)return renderProjects();
  if(state.view==='home')workflow.home();else if(state.view==='attempts')workflow.attempts();else workflow.resources();
}
async function boot() {
  try {Object.assign(state,await Native.status());}catch(error){state.paired=false;render();fail(error);return;}
  if(!state.paired){render();return;}
  try{await loadProjects();}catch(error){renderConnection();fail(error);}
}
async function loadProjects() {
  const route=state.detail;
  try{state.compat=await api('/api/mobile/compat');if(state.compat.protocol<2)throw Error('unsupported');state.hostUpgrade=false;}
  catch(error){if(error.status===403||error.status===404||error.message==='unsupported'){
    state.hostUpgrade=true;throw Error('这台 Mac 的配套版本较旧。请安装适配 Research OS 1.0 的 Mac 配套更新，再点“重新连接”。');
  }throw error;}
  const data=await api('/api/projects');if(state.detail!==route)return; state.projects=data.projects || [];
  const current=state.projects.find(value=>value.path===data.current)||state.projects.find(value=>value.id===data.current_id);
  state.project=data.current?{...(current||{}),path:data.current,id:data.current_id,label:current?.label||data.current_label||data.current.split('/').at(-1)}:null;
  if(state.project)await refresh();else render();
}
async function reload() {
  const project=state.project.path,epoch=state.epoch;
  const [workspace,runs,now,attempts]=await Promise.all([
    api('/api/workspace?project='+encodeURIComponent(project)),api('/api/agents/runs'),
    api('/api/workspace/now'),api('/api/attempts')]);
  if(epoch!==state.epoch||state.project?.path!==project)return false;
  if(workspace.project!==project)throw Error('Mac 当前项目已切换，请重新选择项目。');
  Object.assign(state,{workspace,runs:runs.runs||[],now,attempts:attempts.attempts||[],syncedAt:new Date().toISOString()});return true;
}
async function refresh(){
  const epoch=++state.epoch,detail=state.detail,project=state.project.path,scroll=window.scrollY;
  try{if(!await reload())return;if(epoch!==state.epoch||state.detail!==detail||state.project?.path!==project)return;
    notice();state.detail=null;render();window.scrollTo(0,scroll);
  }catch(error){if(epoch===state.epoch&&state.detail===detail&&state.project?.path===project)fail(error);}
}
function renderConnection() {
  begin(state.paired?'连接':'连接你的 Mac',state.paired);
  root.append(node('p','在 Mac 的 Research OS 设置中打开“手机连接”，生成异地连接码，再粘贴到这里。','muted'));
  if(state.paired){root.append(node('p',state.server || '','connection-box'),button('重新连接',async()=>{notice('正在连接…');try{await loadProjects();notice('已连接');}catch(error){fail(error);}},'primary'),button('忘记这台 Mac',async()=>{if(!confirm('忘记手机上保存的连接？Mac 上的设备授权可在“手机连接”中撤销。'))return;await Native.forget();state.epoch++;replyDrafts.clear();Object.assign(state,{paired:false,workspace:null,project:null,catalogs:{}});render();},'quiet'));}
  root.append(node('p','手机版 '+__RESEARCHOS_VERSION__+(state.compat?.engine_version?' · Mac '+state.compat.engine_version:''),'meta'));
  const network=node('section',null,'connection-box');root.append(network);
  async function diagnostics(){network.replaceChildren(node('h2','连接检查'));
    if(!Native.networkStatus){network.append(node('p','异地连接时，两端 Tailscale 需使用同一账号并保持连接。'));return;}
    try{const n=await Native.networkStatus();if(!network.isConnected)return;
      network.append(node('p',!n.connected?'手机目前没有可用网络。':n.vpn?'此 App 当前使用 VPN 网络。':'此 App 当前未使用 VPN 网络。'));
      network.append(node('p','异地连接请开启 Tailscale，并确认 Research OS 没有被排除在其应用列表之外。','muted'));
    }catch(e){network.append(node('p','暂时无法读取手机网络状态。','muted'));}
    if(Native.openTailscale)network.append(button('打开 Tailscale',async()=>{try{await Native.openTailscale();}catch(e){fail(e);}},'quiet'));
    network.append(button('重新检查',diagnostics,'text-link'));
  }diagnostics();
  const name=field('手机名称',input('text','我的 Android 手机'));name.maxLength=80;
  const code=field('连接码',input('textarea'));code.rows=5;code.spellcheck=false;code.maxLength=4096;code.placeholder='researchos://pair/…';
  if(Native.clipboardCode)root.append(button('粘贴连接码',async()=>{try{const result=await Native.clipboardCode();code.value=result.code || '';code.focus();}catch(e){fail(e);}},'quiet'));
  const connect=button('配对并连接',async()=>{connect.disabled=true;notice('正在连接…');try{const result=await Native.pair({code:code.value.trim(),name:name.value.trim()});Object.assign(state,result);notice('已连接');await loadProjects();}catch(error){fail(error);connect.disabled=false;}},'primary');
  const actions=node('div',null,'form-actions');actions.append(connect);root.append(actions);
  root.append(node('p','Mac 需要保持开机，并运行 Research OS。同一 Wi-Fi 下可直接连接；异地访问需先让两端接入同一私网。','muted'));
}
function renderProjects() {
  begin('选择项目',false);
  root.append(node('p','手机与 Mac 共享当前打开的项目。','muted'));
  state.projects.forEach(project=>{const row=node('section',null,'card');row.append(node('h2',project.label),node('p',project.path,'meta'));
    if(project.checking)row.append(node('p','正在检查项目位置…','muted'));
    const open=button('打开',async()=>{open.disabled=true;try{await api('/api/projects/switch',{path:project.path,id:project.id});state.epoch++;Object.assign(state,{project,workspace:null,runs:[],attempts:[],now:null,stack:[],detail:null,formDirty:false});await refresh();}catch(error){fail(error);open.disabled=false;}});open.disabled=project.available===false || project.initialized===false;row.append(open);root.append(row);});
  if(!state.projects.length)root.append(node('p','请先在 Mac 上添加研究项目。','empty'));
}
async function taskForm(attemptId='',afterId='') {
  clearTimeout(refreshTimer);visit('task-form');state.formDirty=false;const epoch=state.epoch,draftId=crypto.randomUUID();begin('新任务');
  const text=field('任务',input('textarea'));text.placeholder='描述要做的工作，以及你希望看到的结果';text.maxLength=2000;
  const choices=state.attempts.map(a=>({id:a.id,label:'#'+a.attrs.number+' '+a.attrs.description}));
  if(!choices.length){root.append(node('p','请先创建一条研究尝试，再添加任务。','empty'),button('新增尝试',()=>workflow.newAttempt(),'primary'));return;}
  const attempt=field('所属尝试',select(choices.map(a=>[a.id,a.label]),attemptId || choices[0].id));
  const after=field('接续任务（可选）',select([['','不接续任务'],...state.workspace.tasks.filter(t=>t.attempt===attempt.value).map(t=>[t.id,t.text])],afterId));
  attempt.addEventListener('change',()=>{after.replaceChildren(...select([['','不接续任务'],...state.workspace.tasks.filter(t=>t.attempt===attempt.value).map(t=>[t.id,t.text])]).children);});
  const feedback=node('p','正在读取 Mac 上的执行者…','muted');root.append(feedback);
  try{const info=await api('/api/agents');if(epoch!==state.epoch||state.detail!=='task-form')return;feedback.remove();
    const agents=[...(info.agents||[]).filter(agent=>agent.available&&agent.mcp),{runner:null,model:'',label:'我'}];
    const agent=field('负责人',select(agents.map((value,index)=>[String(index),value.label]),'0'));
    const model=field('模型版本',input('text',agents[0].model));model.maxLength=120;model.setAttribute('list','models');const modelList=node('datalist');modelList.id='models';root.append(modelList);
    const effort=field('推理强度',select([['','使用默认设置']],''));
    const context=field('研究背景（可选）',select([['','不指定'],...state.workspace.documents.filter(doc=>doc.kind==='result').map(doc=>[doc.path,doc.title])],''));
    let catalog={};let catalogEpoch=0;
    function levels(){const chosen=agents[Number(agent.value)];
      for(const control of [model,effort]){control.hidden=!chosen.runner;control.previousElementSibling.hidden=!chosen.runner;}
      const runButton=root.querySelector('[data-action=task-run]');if(runButton){runButton.hidden=!chosen.runner;}
      const saveButton=root.querySelector('[data-action=task-save]');if(saveButton)saveButton.classList.toggle('primary',!chosen.runner);
      const available=catalog.reasoning_efforts?.[model.value]||info.reasoning_efforts?.[chosen.runner]?.[model.value]||[];
      const previous=effort.value;effort.replaceChildren(...[['','使用默认设置'],...available.map(value=>[value,value])].map(([id,label])=>{const option=node('option',label);option.value=id;return option;}));effort.value=available.includes(previous)?previous:'';}
    async function models(){const mark=++catalogEpoch;const chosen=agents[Number(agent.value)];if(!chosen.runner){catalog={};levels();return;}try{const result=state.catalogs[chosen.runner]||await api('/api/agents/models?runner='+encodeURIComponent(chosen.runner));if(mark!==catalogEpoch||state.detail!=='task-form')return;state.catalogs[chosen.runner]=result;catalog=result;modelList.replaceChildren(...result.models.map(value=>{const option=node('option');option.value=value;return option;}));levels();}catch(error){notice('模型列表暂时不可用，可以填写 Mac 支持的完整模型名称。');levels();}}
    agent.addEventListener('change',()=>{model.value=agents[Number(agent.value)].model;catalog={};levels();models();});model.addEventListener('input',levels);models();
    const actions=node('div',null,'form-actions');const save=button('保存任务',()=>submit(false)),run=button('保存并运行',()=>submit(true),'primary');save.dataset.action='task-save';run.dataset.action='task-run';actions.append(save,run);root.append(actions);levels();
    async function submit(start){if(!text.value.trim()){text.focus();return;}save.disabled=run.disabled=true;const selected=agents[Number(agent.value)];
      const task={id:draftId,text:text.value.trim(),done:false,owner:selected.runner?'agent:'+selected.runner+':'+model.value.trim():'我',due:'',attempt:attempt.value};if(after.value)task.after=after.value;if(context.value)task.context={report:context.value};
      try{const saved=await api('/api/workspace/tasks',{project:state.project.path,revision:state.workspace.tasks_revision,tasks:[...state.workspace.tasks,task]});
        state.workspace.tasks=saved.tasks;state.workspace.tasks_revision=saved.tasks_revision;
        state.formDirty=false;await reload();workflow.attempt(task.attempt);notice('任务已保存');if(start&&selected.runner)await startTask(task,effort.value||undefined);
      }catch(error){
        if(epoch===state.epoch&&state.detail==='task-form'){
          try{const fresh=await api('/api/workspace?project='+encodeURIComponent(state.project.path));
            if(epoch===state.epoch&&state.detail==='task-form'){
              state.workspace.tasks=fresh.tasks;state.workspace.tasks_revision=fresh.tasks_revision;
              if(fresh.tasks.some(value=>value.id===draftId)){state.formDirty=false;await reload();workflow.attempt(task.attempt);notice('任务已保存在 Mac 上，可从列表继续操作。');return;}
              if(error.state==='workspace_conflict')error=Error('Mac 上的任务列表已更新。输入已保留，请再次保存。');
            }
          }catch(ignored){}
        }
        fail(error);save.disabled=run.disabled=false;}}
  }catch(error){fail(error);feedback.textContent='执行者列表暂时无法读取。';}
}
async function startTask(task,effort) {
  if(state.busy)return;state.busy=true;notice('正在启动…');try{const body={project:state.project.path,task:task.id};if(effort!==undefined)body.reasoning_effort=effort;const run=await api('/api/agents/runs',body);notice('任务已启动');await openRun(run.id||run.run?.id);}catch(error){fail(error);}finally{state.busy=false;}
}
async function openRun(id) {
  clearTimeout(refreshTimer);const epoch=state.epoch,read=++runRead;visit('run:'+id);
  begin('运行详情');root.append(node('p','正在读取…','muted'));
  try{const data=await api('/api/agents/runs/'+encodeURIComponent(id));if(epoch!==state.epoch||state.detail!=='run:'+id||read!==runRead)return;const run=data.run||data;
    begin('运行详情');root.append(node('h2',run.task_text||'任务'),node('p',words[run.state]||run.state,'badge'),node('p',[run.runner,run.model,run.reasoning_effort].filter(Boolean).join(' · '),'meta'));
    if(run.question)root.append(node('h3','需要你回答'),node('p',run.question,'prewrap'));
    if(run.summary)root.append(node('p',run.summary,'prewrap'));if(run.error)root.append(node('p',run.error.message||run.error.message_zh||run.error.code,'notice error'));
    if(run.report)root.append(button('查看交回',()=>workflow.handback(run.report),'primary'));
    if(['running','preparing'].includes(run.state))root.append(button('停止运行',async()=>{if(!confirm('停止这次运行？已产生的文件会保留。'))return;try{await api('/api/agents/runs/'+id+'/stop',{project:state.project.path});await openRun(id);}catch(error){fail(error);}},'quiet'));
    if(['needs_input','done','ended','failed','interrupted','stopped'].includes(run.state)){
      const reply=field(run.state==='needs_input'?'回答':'继续任务',input('textarea',replyDrafts.get(id)||''));
      reply.addEventListener('input',()=>replyDrafts.set(id,reply.value));
      const send=button('发送并继续',async()=>{
        if(!reply.value.trim()){reply.focus();return;}
        runRead++;const detail=state.detail,controls=[...root.querySelectorAll('button')],message=reply.value.trim();
        controls.forEach(control=>control.disabled=true);reply.disabled=true;send.textContent='正在继续…';
        try{
          const result=await api('/api/agents/runs/'+id+'/reply',{project:state.project.path,message});
          if(replyDrafts.get(id)?.trim()===message)replyDrafts.delete(id);
          if(epoch!==state.epoch||state.detail!==detail)return;
          await openRun(result.id||result.run?.id);
        }catch(error){
          if(epoch!==state.epoch||state.detail!==detail)return;
          fail(error);controls.forEach(control=>control.disabled=false);reply.disabled=false;send.textContent='发送并继续';
        }
      },'primary');const actions=node('div',null,'form-actions');actions.append(send);root.append(actions);}
    const steps=data.steps||data.events||[];if(steps.length){const details=node('details');details.append(node('summary','运行日志'));steps.slice(-30).forEach(step=>details.append(node('p',step.text||step.message||step.summary||JSON.stringify(step),'meta prewrap')));root.append(details);}
    root.append(button('刷新',()=>openRun(id),'quiet full'));
  }catch(error){if(epoch!==state.epoch||state.detail!=='run:'+id||read!==runRead)return;begin('运行详情');root.append(button('重试',()=>openRun(id),'primary'));fail(error);}
}
function markdown(text,path){const host=node('article',null,'markdown');let fence=false,code=[],list=null;
  const inline=(target,value)=>{const regex=/\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g;let start=0,match;
    while((match=regex.exec(value))){target.append(document.createTextNode(value.slice(start,match.index)));if(match[1])target.append(button(match[1],()=>fileLink(match[2],path),'text-link'));else target.append(node(match[3]?'code':'strong',match[3]||match[4]));start=regex.lastIndex;}target.append(document.createTextNode(value.slice(start)));};
  text.split('\n').forEach(line=>{if(line.startsWith('```')){if(fence){host.append(node('pre',code.join('\n')));code=[];}fence=!fence;return;}if(fence){code.push(line);return;}if(!line.trim()){list=null;return;}
    const heading=line.match(/^(#{1,4})\s+(.*)$/),item=line.match(/^\s*[-*]\s+(.*)$/);let target;
    if(heading){target=node('h'+Math.min(heading[1].length+1,4));host.append(target);inline(target,heading[2]);}
    else if(item){if(!list){list=node('ul');host.append(list);}target=node('li');list.append(target);inline(target,item[1]);}
    else{target=node('p');host.append(target);inline(target,line);list=null;}});if(code.length)host.append(node('pre',code.join('\n')));return host;}
function normalizeFile(value,from){if(/^[a-z][a-z0-9+.-]*:/i.test(value)||value.startsWith('//'))throw Error('请在 Mac 上打开外部链接。');let decoded;try{decoded=decodeURIComponent(value.split('#')[0]);}catch{throw Error('文件链接无效');}
  if(!decoded||decoded.startsWith('/')||decoded.includes('\\'))throw Error('文件链接无效');const parts=(from?from.slice(0,from.lastIndexOf('/')+1):'').split('/').filter(Boolean);
  decoded.split('/').forEach(part=>{if(part==='..'){if(!parts.length)throw Error('文件不在项目内');parts.pop();}else if(part&&part!=='.')parts.push(part);});return parts.join('/');}
async function fileLink(value,from){try{let path=normalizeFile(value,from);if(!state.workspace.files.some(file=>file.path===path)&&state.workspace.files.some(file=>file.path===value))path=value;
  if(/^research\/(notes|results)\/[^/]+\.md$/.test(path)||path==='research/overview.md')await openDocument(path);else await openFile(path);}catch(error){fail(error);}}
async function openDocument(path){const epoch=state.epoch;visit('document:'+path);try{const doc=await api('/api/workspace/document'+query(path));if(epoch!==state.epoch||state.detail!=='document:'+path)return;begin(doc.title);root.append(markdown(doc.content,path));
    if(doc.kind==='result'){try{const record=await api('/api/workspace/research-record?report='+encodeURIComponent(path)+'&project='+encodeURIComponent(state.project.path));if(state.detail!=='document:'+path)return;
      const context=record.context||{},box=node('section',null,'card');box.append(node('h2','要点'));[['question','问题'],['method','方法'],['finding','发现'],['limits','局限与待确认'],['next_step','下一步']].forEach(([key,label])=>{if(context[key])box.append(node('h3',label),node('p',context[key],'prewrap'));});
      (record.notices||[]).forEach(value=>box.append(node('p',value.message_zh||value.message,'notice error')));
      (context.variables||[]).forEach(value=>box.append(button(value.id+' v'+value.version,()=>openVariable(value.id,value.version),'full')));
      [...new Set([...(context.materials||[]),...(context.references||[]),...(record.outputs||[]).map(value=>value.path)])].forEach(file=>{box.append(button(file,()=>openFile(file),'text-link full'));if(context.purposes?.[file])box.append(node('p',context.purposes[file],'meta'));});root.append(box);
    }catch(error){notice('正文已打开，研究关联暂时无法读取。',true);}}
  }catch(error){fail(error);}}
function tablePreview(rows){const scroll=node('div',null,'table-scroll'),table=node('table');for(const cells of rows){const row=node('tr');cells.forEach(value=>row.append(node('td',String(value??''))));table.append(row);}scroll.append(table);return scroll;}
async function openFile(path){
  visit('file:'+path);const epoch=state.epoch;
  try{begin(path);
    if(/\.(png|jpe?g|gif|webp)$/i.test(path)){
      const response=await api('/api/workspace/asset'+query(path));if(epoch!==state.epoch||state.detail!=='file:'+path)return;
      const img=node('img',null,'file-image');img.alt=path;img.src='data:'+response.contentType+';base64,'+response.body;root.append(img);return;
    }
    const file=await api('/api/file?path='+encodeURIComponent(path));if(epoch!==state.epoch||state.detail!=='file:'+path)return;
    if(file.kind==='docx'){
      const article=node('article',null,'markdown');for(const block of file.blocks||[]){if(block.kind==='table')article.append(tablePreview(block.rows));else article.append(node(block.kind==='heading'?'h'+Math.min((block.level||1)+1,4):'p',block.text));}root.append(article);
    }else if(file.kind==='dta'){
      const data=file.dta||{};root.append(node('p',data.label||'Stata 数据'),node('p',String(data.rows??'')+' 行 · '+(data.variables||[]).length+' 个变量','meta'),node('p','这里只读取数据结构。','muted'),tablePreview([['变量','标签','类型','格式'],...(data.variables||[]).map(v=>[v.name,v.label,v.type,v.format])]));
    }else{
      const content=file.content||file.text||'';
      if(/\.svg$/i.test(path)){const img=node('img',null,'file-image');img.alt=path;img.src='data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(content)));root.append(img);}
      else root.append(/\.md$/i.test(path)?markdown(content,path):node('pre',content,'file-text'));
    }
    if(file.truncated)root.append(node('p','文件内容已截断，请在 Mac 查看完整文件。','notice'));
  }catch(error){fail(error);root.append(node('p','此文件暂时无法在手机预览，可以在 Mac 上查看原文件。','muted'));}
}
async function openLiterature(){visit('literature');begin('文献');try{const data=await api('/api/citations');if(state.detail!=='literature')return;const items=data.library?.items||[];
    const search=input('search');search.placeholder='搜索标题、作者或摘要';search.setAttribute('aria-label','搜索文献');root.append(search);const list=node('div');root.append(list);
    function draw(){list.replaceChildren();const q=search.value.trim().toLowerCase();const found=items.filter(i=>[i.title,...(i.authors||[]),i.year,i.abstract].join(' ').toLowerCase().includes(q));
      for(const item of found){const row=node('section',null,'card');row.append(node('h2',item.title),node('p',[...(item.authors||[]),item.year].filter(Boolean).join(' · '),'meta'),node('h3','摘要'),node('p',item.abstract||'尚未收录摘要。','prewrap'));
        (item.files||[]).forEach(path=>row.append(button(path,()=>openFile(path),'text-link full')));list.append(row);}
      if(!found.length)list.append(node('p',items.length?'没有找到相符的文献。':'项目里还没有收录文献。','empty'));}search.addEventListener('input',draw);draw();
  }catch(error){fail(error);}}
async function openVariables(){visit('variables');begin('变量');try{const data=await api('/api/variables');if(state.detail!=='variables')return;const cards=data.cards||[];cards.forEach(card=>root.append(button(card.name||card.id,()=>openVariable(card.id),'full')));if(!cards.length)root.append(node('p','项目里还没有变量定义。','empty'));}catch(error){fail(error);}}
function definitionText(value){if(typeof value==='string')return value;if(Array.isArray(value))return value.map(definitionText).filter(Boolean).join('\n\n');if(!value||typeof value!=='object')return '';
  const names={dataset:'数据',fields:'字段',data_version:'数据版本',variable:'变量',formula:'公式',filter:'筛选',aggregation:'聚合',missing:'缺失值',transform:'转换',params:'参数',why:'理由',decided_by:'决定人',adopted_on:'采用日期'};
  return Object.entries(value).map(([key,v])=>{const text=definitionText(v);return text?(names[key]||key)+'：'+text:'';}).filter(Boolean).join('\n');}
async function openVariable(id,selectedVersion){const route='variable:'+encodeURIComponent(id)+':'+(selectedVersion||'');visit(route);begin(id);try{const data=await api('/api/variables/card?id='+encodeURIComponent(id));if(state.detail!==route)return;const card=data.card||data;root.append(node('p','当前使用：'+(card.in_use?'v'+card.in_use:'尚未确认'),'badge'));
    const versions=(card.versions||[]).filter(v=>!selectedVersion||v.version===selectedVersion);
    if(selectedVersion&&!versions.length)root.append(node('p','报告引用的 v'+selectedVersion+' 暂时无法读取。','notice error'));
    versions.forEach(version=>{const box=node('section',null,'card');box.append(node('h2','v'+version.version+(version.status==='draft'?' · 草稿':'')));const content=version.content||{};[['name','名称'],['meaning','含义'],['unit','单位'],['granularity','粒度'],['input','输入'],['construction','构建方法'],['decision','决策理由']].forEach(([key,label])=>{const text=definitionText(content[key]);if(text)box.append(node('h3',label),node('p',text,'prewrap'));});if(version.problems?.length)box.append(node('p','此版本有需要在 Mac 上处理的问题。','notice error'));root.append(box);});}catch(error){fail(error);}}
document.getElementById('project-name').addEventListener('click',()=>{if(state.paired&&mayLeave()){visit('projects');renderProjects();}});
document.getElementById('connection').addEventListener('click',()=>{if(!mayLeave())return;clearTimeout(refreshTimer);visit('connection');renderConnection();});
nav.querySelectorAll('button').forEach(value=>value.addEventListener('click',()=>{if(!mayLeave())return;state.stack=[];state.formDirty=false;state.view=value.dataset.view;state.detail=null;notice();render();if(state.project)refresh();}));
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(refreshTimer);else if(state.paired&&state.project&&!state.detail)refresh();});
window.addEventListener('researchosBack',()=>{if(state.detail)goBack();else if(mayLeave()&&Native.minimize)Native.minimize();});
const workflow=createWorkflow({state,root,node,button,begin,api,notice,fail,visit,refresh,reload,render,taskForm,openRun,openDocument,openFile,openLiterature,openVariables,openVariable,startTask,markdown,field,input,select,
  schedule:()=>{refreshTimer=setTimeout(()=>{if(!state.detail)refresh();},7000);}});
boot();
