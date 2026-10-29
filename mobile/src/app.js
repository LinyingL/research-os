import { Capacitor, registerPlugin } from '@capacitor/core';

const Native = Capacitor.isNativePlatform() ? registerPlugin('ResearchOS') :
  (__RESEARCHOS_TEST__ && location.hostname === '127.0.0.1' && window.__RESEARCHOS_TEST_BRIDGE) || {
    status: async () => ({ paired: false }), pair: async () => { throw Error('请安装 Android APK 后连接 Mac。'); }, forget: async () => {},
  };
const root = document.getElementById('app'), nav = document.getElementById('navigation');
const state = { paired: false, project: null, projects: [], workspace: null, runs: [], view: 'tasks', epoch: 0, detail: null, busy: false, catalogs: {} };
let refreshTimer,runRead=0;
const replyDrafts=new Map();
const words = {preparing:'准备中',running:'运行中',needs_input:'需要回答',done:'已完成',ended:'已结束',failed:'失败',stopped:'已停止',interrupted:'已中断',out_of_bounds:'需要检查改动'};
function node(tag, text, className) { const value = document.createElement(tag); if (text != null) value.textContent = text; if (className) value.className = className; return value; }
function button(text, action, className='') { const value = node('button', text, className); value.type='button'; value.addEventListener('click', action); return value; }
function notice(text='', error=false) { const value=document.getElementById('notice'); value.hidden=!text; value.textContent=text; value.className='notice'+(error?' error':''); }
function fail(error) { notice(error.message || String(error), true); }
function mayLeave() { return state.detail !== 'task-form' || !root.querySelector('textarea')?.value.trim() || confirm('离开新任务表单？未保存的内容会丢失。'); }
async function api(path, body) {
  if(body===undefined&&state.project&&!['/api/projects','/api/agents','/api/agents/models'].includes(path.split('?')[0])&&!/[?&]project=/.test(path))path+=(path.includes('?')?'&':'?')+'project='+encodeURIComponent(state.project.path);
  const response = await Native.api({ path, method:body === undefined?'GET':'POST', body:body === undefined?'{}':JSON.stringify(body) });
  let value; try { value=response.binary?response:JSON.parse(response.body); } catch { throw Error('Mac 返回了无法读取的内容。'); }
  if (response.status >= 400) { const error=Error(value.message || value.detail || value.error || '操作未完成'); error.status=response.status; error.state=value.state; throw error; }
  return value;
}
function field(label, input) { const id='field-'+crypto.randomUUID(); input.id=id; const lab=node('label',label); lab.htmlFor=id; root.append(lab,input); return input; }
function input(type='text',value='') { const valueNode=node(type==='textarea'?'textarea':'input'); if(type!=='textarea')valueNode.type=type; valueNode.value=value; return valueNode; }
function select(entries, selected='') { const value=node('select'); entries.forEach(([id,label])=>{const option=node('option',label);option.value=id;value.append(option);});value.value=selected;return value; }
function begin(title, back=true) { root.replaceChildren(); if(back)root.append(button('返回',()=>{if(!mayLeave())return;state.detail=null;render();},'quiet back')); if(title)root.append(node('h1',title)); window.scrollTo(0,0); }
function query(path) { return '?path='+encodeURIComponent(path)+'&project='+encodeURIComponent(state.project.path); }
function runningFor(id) { return state.runs.find(run=>run.task_id===id); }
function render() {
  clearTimeout(refreshTimer); state.detail=null;
  document.getElementById('project-name').textContent=state.project?.label || '选择项目';
  nav.hidden=!state.paired;
  nav.querySelectorAll('button').forEach(value=>value.setAttribute('aria-current',value.dataset.view===state.view?'page':'false'));
  if(!state.paired)return renderConnection();
  if(!state.project || !state.workspace)return renderProjects();
  if(state.view==='tasks')renderTasks();else if(state.view==='results')renderResults();else renderProject();
}
async function boot() {
  try {Object.assign(state,await Native.status());}catch(error){state.paired=false;render();fail(error);return;}
  if(!state.paired){render();return;}
  try{await loadProjects();}catch(error){renderConnection();fail(error);}
}
async function loadProjects() {
  const data=await api('/api/projects'); state.projects=data.projects || [];
  const current=state.projects.find(value=>value.path===data.current)||state.projects.find(value=>value.id===data.current_id);
  state.project=data.current?{...(current||{}),path:data.current,id:data.current_id,label:current?.label||data.current_label||data.current.split('/').at(-1)}:null;
  if(state.project)await refresh();else render();
}
async function refresh() {
  const epoch=++state.epoch,detail=state.detail,project=state.project.path;
  try { const [workspace,runs]=await Promise.all([api('/api/workspace?project='+encodeURIComponent(state.project.path)),api('/api/agents/runs')]);
    if(epoch!==state.epoch||state.detail!==detail||state.project?.path!==project)return; if(workspace.project!==state.project.path)throw Error('Mac 当前项目已切换，请重新选择项目。');
    state.workspace=workspace; state.runs=runs.runs || [];render();
  }catch(error){if(epoch===state.epoch&&state.detail===detail&&state.project?.path===project)fail(error);}
}
function renderConnection() {
  begin(state.paired?'连接':'连接你的 Mac',state.paired);
  root.append(node('p','在 Mac 的 Research OS 中打开“手机连接”，生成连接码，然后粘贴到这里。','muted'));
  if(state.paired){root.append(node('p',state.server || '','connection-box'),button('重新连接',async()=>{notice('正在连接…');try{await loadProjects();notice('已连接');}catch(error){fail(error);}},'primary'),button('忘记这台 Mac',async()=>{if(!confirm('忘记手机上保存的连接？Mac 上的设备授权可在“手机连接”中撤销。'))return;await Native.forget();state.epoch++;replyDrafts.clear();Object.assign(state,{paired:false,workspace:null,project:null,catalogs:{}});render();},'quiet'));}
  const name=field('手机名称',input('text','我的 Android 手机'));name.maxLength=80;
  const code=field('连接码',input('textarea'));code.rows=5;code.spellcheck=false;code.maxLength=4096;code.placeholder='researchos://pair/…';
  const connect=button('配对并连接',async()=>{connect.disabled=true;notice('正在连接…');try{const result=await Native.pair({code:code.value.trim(),name:name.value.trim()});Object.assign(state,result);notice('已连接');await loadProjects();}catch(error){fail(error);connect.disabled=false;}},'primary');
  const actions=node('div',null,'form-actions');actions.append(connect);root.append(actions);
  root.append(node('p','Mac 需要保持开机，并运行 Research OS。同一 Wi-Fi 下可直接连接；异地访问需先让两端接入同一私网。','muted'));
}
function renderProjects() {
  begin('选择项目',false);
  root.append(node('p','手机与 Mac 共享当前打开的项目。','muted'));
  state.projects.forEach(project=>{const row=node('section',null,'card');row.append(node('h2',project.label),node('p',project.path,'meta'));
    if(project.checking)row.append(node('p','正在检查项目位置…','muted'));
    const open=button('打开',async()=>{open.disabled=true;try{await api('/api/projects/switch',{path:project.path,id:project.id});state.project=project;await refresh();}catch(error){fail(error);open.disabled=false;}});open.disabled=project.available===false || project.initialized===false;row.append(open);root.append(row);});
  if(!state.projects.length)root.append(node('p','请先在 Mac 上添加研究项目。','empty'));
}
function renderTasks() {
  begin('任务',false);const actions=node('div',null,'row between');actions.append(button('新任务',taskForm,'primary'),button('刷新',refresh,'quiet'));root.append(actions);
  if(!state.workspace.tasks.length)root.append(node('p','还没有任务。','empty'));
  [...state.workspace.tasks].reverse().forEach(task=>{const run=runningFor(task.id),row=node('section',null,'card');row.append(node('h2',task.text),node('p',task.owner || '未指定负责人','meta'));
    row.append(node('span',run?words[run.state]||run.state:task.done?'已完成':'待开始','badge'));
    const actions=node('div',null,'row');
    if(run)actions.append(button('运行详情',()=>openRun(run.id)));
    if(!task.done && !['preparing','running'].includes(run?.state) && task.owner?.startsWith('agent:'))actions.append(button('运行',()=>startTask(task)));
    if(task.report)actions.append(button('打开结果',()=>openDocument(task.report)));
    row.append(actions);root.append(row);});
  if(state.runs.some(run=>['preparing','running'].includes(run.state)))refreshTimer=setTimeout(async()=>{if(state.detail===null && state.view==='tasks'){const y=window.scrollY;await refresh();window.scrollTo(0,y);}},6000);
}
async function taskForm() {
  clearTimeout(refreshTimer);state.detail='task-form';const epoch=state.epoch,draftId=crypto.randomUUID();begin('新任务');
  const text=field('任务',input('textarea'));text.placeholder='描述要做的工作，以及你希望看到的结果';text.maxLength=2000;
  const feedback=node('p','正在读取 Mac 上的执行者…','muted');root.append(feedback);
  try{const info=await api('/api/agents');if(epoch!==state.epoch||state.detail!=='task-form')return;feedback.remove();
    const agents=(info.agents||[]).filter(agent=>agent.available&&agent.mcp);
    if(!agents.length){root.append(node('p','Mac 上还没有可用的 AI 执行者。请先在 Mac 的 AI 执行者设置中配置。','empty'));return;}
    const agent=field('执行者',select(agents.map((value,index)=>[String(index),value.label]),'0'));
    const model=field('模型版本',input('text',agents[0].model));model.maxLength=120;model.setAttribute('list','models');const modelList=node('datalist');modelList.id='models';root.append(modelList);
    const effort=field('推理强度',select([['','使用默认设置']],''));
    const context=field('研究背景（可选）',select([['','不指定'],...state.workspace.documents.filter(doc=>doc.kind==='result').map(doc=>[doc.path,doc.title])],''));
    let catalog={};let catalogEpoch=0;
    function levels(){const chosen=agents[Number(agent.value)];const available=catalog.reasoning_efforts?.[model.value]||info.reasoning_efforts?.[chosen.runner]?.[model.value]||[];
      const previous=effort.value;effort.replaceChildren(...[['','使用默认设置'],...available.map(value=>[value,value])].map(([id,label])=>{const option=node('option',label);option.value=id;return option;}));effort.value=available.includes(previous)?previous:'';}
    async function models(){const mark=++catalogEpoch;const chosen=agents[Number(agent.value)];try{const result=state.catalogs[chosen.runner]||await api('/api/agents/models?runner='+encodeURIComponent(chosen.runner));if(mark!==catalogEpoch||state.detail!=='task-form')return;state.catalogs[chosen.runner]=result;catalog=result;modelList.replaceChildren(...result.models.map(value=>{const option=node('option');option.value=value;return option;}));levels();}catch(error){notice('模型列表暂时不可用，可以填写 Mac 支持的完整模型名称。');levels();}}
    agent.addEventListener('change',()=>{model.value=agents[Number(agent.value)].model;catalog={};levels();models();});model.addEventListener('input',levels);models();
    const actions=node('div',null,'form-actions');const save=button('保存任务',()=>submit(false)),run=button('保存并运行',()=>submit(true),'primary');actions.append(save,run);root.append(actions);
    async function submit(start){if(!text.value.trim()){text.focus();return;}save.disabled=run.disabled=true;const selected=agents[Number(agent.value)];
      const task={id:draftId,text:text.value.trim(),done:false,owner:'agent:'+selected.runner+':'+model.value.trim(),due:''};if(context.value)task.context={report:context.value};
      try{const saved=await api('/api/workspace/tasks',{project:state.project.path,revision:state.workspace.tasks_revision,tasks:[...state.workspace.tasks,task]});
        state.workspace.tasks=saved.tasks;state.workspace.tasks_revision=saved.tasks_revision;
        state.detail=null;render();notice('任务已保存');if(start)await startTask(task,effort.value||undefined);
      }catch(error){
        if(epoch===state.epoch&&state.detail==='task-form'){
          try{const fresh=await api('/api/workspace?project='+encodeURIComponent(state.project.path));
            if(epoch===state.epoch&&state.detail==='task-form'){
              state.workspace.tasks=fresh.tasks;state.workspace.tasks_revision=fresh.tasks_revision;
              if(fresh.tasks.some(value=>value.id===draftId)){state.detail=null;render();notice('任务已保存在 Mac 上，可从列表继续操作。');return;}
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
  clearTimeout(refreshTimer);const epoch=state.epoch,read=++runRead;state.detail='run:'+id;
  begin('运行详情');root.append(node('p','正在读取…','muted'));
  try{const data=await api('/api/agents/runs/'+encodeURIComponent(id));if(epoch!==state.epoch||state.detail!=='run:'+id||read!==runRead)return;const run=data.run||data;
    begin('运行详情');root.append(node('h2',run.task_text||'任务'),node('p',words[run.state]||run.state,'badge'),node('p',[run.runner,run.model,run.reasoning_effort].filter(Boolean).join(' · '),'meta'));
    if(run.question)root.append(node('h3','需要你回答'),node('p',run.question,'prewrap'));
    if(run.summary)root.append(node('p',run.summary,'prewrap'));if(run.error)root.append(node('p',run.error.message||run.error.message_zh||run.error.code,'notice error'));
    if(run.report)root.append(button('打开结果',()=>openDocument(run.report),'primary'));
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
    const steps=data.steps||data.events||[];if(steps.length){const details=node('details');details.append(node('summary','运行记录'));steps.slice(-30).forEach(step=>details.append(node('p',step.text||step.message||step.summary||JSON.stringify(step),'meta prewrap')));root.append(details);}
    root.append(button('刷新',()=>openRun(id),'quiet full'));
  }catch(error){if(epoch!==state.epoch||state.detail!=='run:'+id||read!==runRead)return;begin('运行详情');root.append(button('重试',()=>openRun(id),'primary'));fail(error);}
}
function renderResults() {
  begin('结果',false);const tabs=node('div',null,'subnav');tabs.append(button('结果记录',renderResults,'selected'),button('文献',openLiterature),button('变量',openVariables));root.append(tabs);
  state.workspace.documents.filter(doc=>doc.kind==='result').forEach(documentRow);
  if(!state.workspace.documents.some(doc=>doc.kind==='result'))root.append(node('p','还没有结果记录。','empty'));
}
function documentRow(doc){const row=node('section',null,'card');row.append(button(doc.title,()=>openDocument(doc.path),'text-link full'),node('p',doc.excerpt||'','meta'));root.append(row);}
function renderProject(){begin(state.project.label,false);root.append(button('切换项目',renderProjects,'quiet'),button('刷新',refresh,'quiet'));state.workspace.documents.filter(doc=>doc.kind!=='result').forEach(documentRow);}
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
async function openDocument(path){const epoch=state.epoch;state.detail='document:'+path;try{const doc=await api('/api/workspace/document'+query(path));if(epoch!==state.epoch||state.detail!=='document:'+path)return;begin(doc.title);root.append(markdown(doc.content,path));
    if(doc.kind==='result'){try{const record=await api('/api/workspace/research-record?report='+encodeURIComponent(path)+'&project='+encodeURIComponent(state.project.path));if(state.detail!=='document:'+path)return;
      const context=record.context||{},box=node('section',null,'card');box.append(node('h2','研究记录'));[['question','问题'],['method','方法'],['finding','发现'],['limits','局限与待确认'],['next_step','下一步']].forEach(([key,label])=>{if(context[key])box.append(node('h3',label),node('p',context[key],'prewrap'));});
      (record.notices||[]).forEach(value=>box.append(node('p',value.message_zh||value.message,'notice error')));
      (context.variables||[]).forEach(value=>box.append(button(value.id+' v'+value.version,()=>openVariable(value.id),'full')));
      [...new Set([...(context.materials||[]),...(context.references||[]),...(record.outputs||[]).map(value=>value.path)])].forEach(file=>{box.append(button(file,()=>openFile(file),'text-link full'));if(context.purposes?.[file])box.append(node('p',context.purposes[file],'meta'));});root.append(box);
    }catch(error){notice('正文已打开，研究关联暂时无法读取。',true);}}
  }catch(error){fail(error);}}
async function openFile(path){state.detail='file:'+path;const epoch=state.epoch;try{begin(path);if(/\.(png|jpe?g|gif|webp)$/i.test(path)){const response=await api('/api/workspace/asset'+query(path));if(epoch!==state.epoch||state.detail!=='file:'+path)return;const img=node('img',null,'file-image');img.alt=path;img.src='data:'+response.contentType+';base64,'+response.body;root.append(img);}else{const file=await api('/api/file?path='+encodeURIComponent(path));if(epoch!==state.epoch||state.detail!=='file:'+path)return;const content=file.content||file.text||'';if(/\.svg$/i.test(path)){const image=node('img',null,'file-image');image.alt=path;image.src='data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(content)));root.append(image);}else root.append(/\.md$/i.test(path)?markdown(content,path):node('pre',content,'file-text'));if(file.truncated)root.append(node('p','文件内容已截断，请在 Mac 查看完整文件。','notice'));}}
  catch(error){fail(error);root.append(node('p','此文件暂时无法在手机预览，可以在 Mac 上查看原文件。','muted'));}}
async function openLiterature(){state.detail='literature';begin('文献');try{const data=await api('/api/citations');if(state.detail!=='literature')return;(data.library?.items||[]).forEach(item=>{const row=node('section',null,'card');row.append(node('h2',item.title),node('p',[...(item.authors||[]),item.year].filter(Boolean).join(' · '),'meta'));const detail=node('details');detail.append(node('summary','摘要'),node('p',item.abstract||'尚未收录摘要。'));row.append(detail);root.append(row);});}catch(error){fail(error);}}
async function openVariables(){state.detail='variables';begin('变量');try{const data=await api('/api/variables');if(state.detail!=='variables')return;(data.cards||[]).forEach(card=>root.append(button(card.name||card.id,()=>openVariable(card.id),'full')));}catch(error){fail(error);}}
async function openVariable(id){state.detail='variable:'+id;begin(id);try{const data=await api('/api/variables/'+encodeURIComponent(id));if(state.detail!=='variable:'+id)return;const card=data.card||data;root.append(node('p','当前使用：'+(card.in_use?'v'+card.in_use:'尚未确认'),'badge'));(card.versions||[]).forEach(version=>{const box=node('section',null,'card');box.append(node('h2','v'+version.version));const content=version.content||{};['name','meaning','unit','source','construction','notes'].forEach(key=>{if(content[key])box.append(node('p',typeof content[key]==='string'?content[key]:JSON.stringify(content[key]),'prewrap'));});root.append(box);});}catch(error){fail(error);}}
document.getElementById('project-name').addEventListener('click',()=>{if(state.paired&&mayLeave()){state.detail='projects';renderProjects();}});
document.getElementById('connection').addEventListener('click',()=>{if(!mayLeave())return;clearTimeout(refreshTimer);state.detail='connection';renderConnection();});
nav.querySelectorAll('button').forEach(value=>value.addEventListener('click',()=>{if(!mayLeave())return;state.view=value.dataset.view;render();}));
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(refreshTimer);else if(state.paired&&state.project&&!state.detail)refresh();});
window.addEventListener('researchosBack',()=>{if(!mayLeave())return;if(state.detail){state.detail=null;render();}else if(Native.minimize)Native.minimize();});
boot();
