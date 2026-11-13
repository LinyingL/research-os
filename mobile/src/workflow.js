/** The phone reads the same attempt/task/handback projections as the Mac. */
export function createWorkflow(ui) {
  const {state, root, node, button, begin, api, notice, fail, visit, refresh, taskForm,
    openRun, openDocument, openFile, openLiterature, openVariables, openVariable, startTask, markdown} = ui;
  const writable = () => ['single', 'pi', 'member'].includes(state.workspace?.mode);
  const mayAssess = () => ['single', 'pi'].includes(state.workspace?.mode);
  const same = (key, project) => state.detail === key && state.project?.path === project;
  const attemptName = a => a.attrs?.description || a.title || a.label || a.id;
  const number = a => a.attrs?.number || a.number || a.id.split('#').at(-1);
  const attemptById = id => state.attempts.find(a => a.id === id);
  const timestamp = text => { const d = new Date(text); return Number.isNaN(d.valueOf()) ? '' : d.toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}); };
  function section(title) { const box=node('section',null,'section');box.append(node('h2',title));root.append(box);return box; }
  function empty(host, text) { host.append(node('p',text,'empty')); }
  function assessment(a) {
    const code=a.verdict_status?.code || a.status || '', label=a.verdict_status?.label || '';
    const badge=node('span',label,'badge '+code);
    return badge;
  }
  function attemptCard(a, host, stats) {
    const row=node('section',null,'card');
    row.append(button('#'+number(a)+' '+attemptName(a),()=>attempt(a.id),'text-link card-title'));
    const meta=node('div',null,'row');meta.append(assessment(a));
    if(a.attrs?.date || a.date)meta.append(node('span',a.attrs?.date || a.date,'meta'));
    row.append(meta);
    const work=stats || state.now?.progress?.attempts?.find(p=>p.id===a.id)?.work;
    const tasks=state.workspace.tasks.filter(t=>t.attempt===a.id);
    row.append(node('p',work ? `${work.tasks} 项任务 · ${work.unfinished} 项未结束` : `${tasks.length} 项任务`,'meta'));
    if(work?.latest?.line)row.append(node('p',work.latest.line,'excerpt'));
    host.append(row);
  }
  function taskCard(task, host) {
    const row=node('section',null,'card');row.append(node('h3',task.text));
    const run=state.runs.find(r=>r.task_id===task.id), current=state.now?.home?.tasks?.[task.id];
    const codes={not_started:'待开始',running:'运行中',preparing:'准备中',needs_input:'等你回答',needs_answer:'等你回答',answer:'等你回答',unopened:'等你看',to_read:'等你看',done:'已交回',failed:'运行失败',interrupted:'已中断',out_of_bounds:'需要检查改动'};
    row.append(node('p',[task.owner?.replace(/^agent:/,'').replace(':',' · '), task.due].filter(Boolean).join(' · '),'meta'));
    const code=typeof current==='string'?current:current?.state;
    row.append(node('span',codes[code] || (run ? codes[run.state] || run.state : task.done?'已完成':'待开始'),'badge '+(code || run?.state || '')));
    const actions=node('div',null,'row actions');
    if(task.report)actions.append(button('查看交回',()=>handback(task.report),'text-link'));
    if(run)actions.append(button('运行详情',()=>openRun(run.id),'text-link'));
    if(!task.done && task.owner?.startsWith('agent:') && !['running','preparing'].includes(run?.state))
      actions.append(button('运行',()=>startTask(task)));
    if(writable() && !task.owner?.startsWith('agent:'))actions.append(button(task.done?'重新打开':'标记完成',()=>toggleTask(task)));
    if(writable())actions.append(button('接着安排任务',()=>taskForm(task.attempt || '',task.id),'text-link'));
    if(!task.attempt && writable())actions.append(button('选择所属尝试',()=>assign(task),'text-link'));
    row.append(actions);host.append(row);
  }
  async function toggleTask(task){
    try{await api('/api/workspace/tasks',{project:state.project.path,revision:state.workspace.tasks_revision,tasks:state.workspace.tasks.map(t=>t.id===task.id?{...t,done:!task.done}:t)});
      await ui.reload();if(task.attempt)attempt(task.attempt);else attempts();notice(task.done?'任务已重新打开':'任务已完成');
    }catch(e){if(e.state==='workspace_conflict'){await ui.reload();if(task.attempt)attempt(task.attempt);else attempts();notice('Mac 上的任务已更新，请核对后重新操作。',true);}else fail(e);}
  }
  function home() {
    begin('现在在做什么',false);
    root.append(button('刷新',refresh,'quiet refresh'));
    const needs=section('等你处理'), rows=state.now?.needs?.rows || [];
    if(!rows.length)empty(needs,'暂时没有需要你处理的事项。');
    for(const item of rows) {
      const row=node('section',null,'card');
      if(item.kind==='handback') {
        const report=item.report || item.handback?.report;
        row.append(node('span','交回待查看','badge pending'),node('h3',item.title || item.handback?.title || item.headline || '任务交回'));
        if(item.headline)row.append(node('p',item.headline));
        if(report)row.append(button('查看交回',()=>handback(report),'text-link'));
      } else if(['answer','failed','out_of_bounds'].includes(item.kind)) {
        row.append(node('span',({answer:'等你回答',failed:'运行失败',out_of_bounds:'需要检查改动'})[item.kind],'badge '+item.kind),node('h3',item.task?.text || '任务'));
        if(item.question)row.append(node('p',item.question));
        row.append(button(item.kind==='answer'?'回答':'运行详情',()=>openRun(item.run),'text-link'));
      } else {
        const labels={proposal:'团队提议待审阅',mine:'你的提议有更新',official:'有新的正式版本',review:'关联需要复核',line_missing:'研究路线的关联需要补全'};
        row.append(node('h3',labels[item.kind] || '项目有待处理的事项'),node('p','请在 Mac 上处理这项团队或关联操作。','muted'));
        if(item.attempt?.id)row.append(button('查看所属尝试',()=>attempt(item.attempt.id),'text-link'));
      }
      needs.append(row);
    }
    const ongoing=section('进行中的尝试'), progress=state.now?.progress?.attempts || [];
    for(const item of progress) { const a=attemptById(item.id); if(a)attemptCard(a,ongoing,item.work); }
    if(!progress.length) {
      empty(ongoing,'还没有进行中的任务。可以先选一条尝试，再安排工作。');
      ongoing.append(button('查看研究尝试',attempts));
    }
    const overview=state.workspace.documents.find(d=>d.kind==='overview');
    if(overview)root.append(button('研究问题与计划',()=>openDocument(overview.path),'text-link full'));
    root.append(node('p',state.syncedAt?'上次更新 '+timestamp(state.syncedAt):'','meta'));
    if(state.runs.some(r=>['running','preparing','needs_input'].includes(r.state)))ui.schedule();
  }
  function attempts() {
    if(state.detail!==null)visit('attempts');
    begin('研究尝试',state.detail!==null);
    if(mayAssess())root.append(button('新增尝试',newAttempt,'primary'));
    const search=node('input');search.type='search';search.placeholder='搜索方向、编号或研究判断';search.setAttribute('aria-label','搜索尝试');
    root.append(search);const list=node('div');root.append(list);
    function draw(){list.replaceChildren();const q=search.value.trim().toLowerCase();
      for(const a of state.attempts)if([number(a),attemptName(a),a.verdict,a.result].join(' ').toLowerCase().includes(q))attemptCard(a,list);
      if(!list.children.length)empty(list,state.attempts.length?'没有找到相符的尝试。':'还没有研究尝试。');}
    search.addEventListener('input',draw);draw();
    const legacy=state.workspace.tasks.filter(t=>!t.attempt);
    if(legacy.length){const box=section('未归入尝试的旧任务');legacy.forEach(t=>taskCard(t,box));}
  }
  function attempt(id) {
    visit('attempt:'+id);const a=attemptById(id);begin(a?'#'+number(a)+' '+attemptName(a):'研究尝试');
    if(!a){empty(root,'这条尝试已不在当前项目里。');return;}
    root.append(assessment(a));
    if(a.verdict_status?.words)root.append(node('p',a.verdict_status.words));
    if(a.result)root.append(node('p',a.result,'prewrap'));
    if(writable())root.append(button('添加任务',()=>taskForm(id),'primary'));
    const box=section('任务'), tasks=state.workspace.tasks.filter(t=>t.attempt===id);
    tasks.forEach(t=>taskCard(t,box));if(!tasks.length)empty(box,'这条尝试还没有任务。');
    const reports=state.workspace.documents.filter(d=>d.kind==='result' && state.now?.home?.reports?.[d.path]===id);
    if(reports.length){const host=section('报告');reports.forEach(d=>host.append(button(d.title,()=>openDocument(d.path),'text-link full')));}
  }
  async function assign(task) {
    visit('assign:'+task.id);begin('选择所属尝试');
    if(!state.attempts.length){empty(root,'请先创建一条研究尝试。');return;}
    const chosen=ui.field('所属尝试',ui.select(state.attempts.map(a=>[a.id,'#'+number(a)+' '+attemptName(a)])));
    const save=button('保存归属',async()=>{save.disabled=true;
      try{const saved=await api('/api/workspace/tasks',{project:state.project.path,revision:state.workspace.tasks_revision,tasks:state.workspace.tasks.map(t=>t.id===task.id?{...t,attempt:chosen.value}:t)});
        state.workspace.tasks=saved.tasks;state.workspace.tasks_revision=saved.tasks_revision;state.formDirty=false;await ui.reload();attempt(chosen.value);
      }catch(e){fail(e);save.disabled=false;}
    },'primary');root.append(save);
  }
  async function newAttempt() {
    visit('attempt-form');begin('新增尝试');const project=state.project.path;
    root.append(node('p','正在准备…','muted'));
    try {
      await api('/api/attempts/initialize',{project,language:'zh'});
      if(!same('attempt-form',project))return;
      begin('新增尝试');state.formDirty=false;
      const description=ui.field('研究方向',ui.input('textarea'));description.placeholder='这次想弄清什么，准备怎样尝试？';
      let allocated=null;
      const save=button('创建尝试',async()=>{
        if(!description.value.trim()){description.focus();return;}save.disabled=true;
        if(allocated && allocated.fields.description!==description.value.trim())allocated=null;
        async function finish(){state.formDirty=false;await ui.reload();const a=state.attempts.find(a=>String(a.attrs?.number)===allocated.number);
          if(a)attempt(a.id);else{state.detail=null;ui.render();}notice('尝试已创建');}
        let writing=false;
        try {
          if(!allocated){const data=await api('/api/attempts');const next=String(Math.max(0,...data.attempts.map(a=>Number(a.attrs?.number)||0))+1);
            const pending=data.statuses.find(s=>s.code==='pending') || data.statuses.find(s=>s.status==='待定');
            allocated={project,op:'append',number:next,fields:{description:description.value.trim(),date:new Date().toISOString().slice(5,10),verdict:pending?.marker || ''}};}
          await api('/api/attempts/preview',allocated);writing=true;await api('/api/attempts/write',allocated);await finish();
        } catch(e){
          if(allocated){try{const current=(await api('/api/attempts')).attempts.find(a=>String(a.attrs?.number)===allocated.number);
            if(current){if(writing && Object.entries(allocated.fields).every(([k,v])=>(k==='verdict'?current.verdict:current.attrs?.[k])===v)){await finish();return;}
              allocated=null;notice('Mac 上的尝试已更新。输入已保留，请再次创建。',true);save.disabled=false;return;}
          }catch(ignored){}}
          fail(e);save.disabled=false;
        }
      },'primary');root.append(save);
    }catch(e){fail(e);}
  }
  async function handback(report) {
    visit('handback:'+report);begin('任务交回');root.append(node('p','正在读取…','muted'));const project=state.project.path,key=state.detail;
    try {
      const [view,record]=await Promise.all([api('/api/workspace/handback?report='+encodeURIComponent(report)),api('/api/workspace/research-record?report='+encodeURIComponent(report)).catch(()=>null)]);if(!same(key,project))return;
      begin(view.title || '任务交回');
      if(view.attempt)root.append(button('#'+view.attempt.number+' '+(attemptById(view.attempt.id)?.attrs?.description || view.attempt.label || ''),()=>attempt(view.attempt.id),'text-link full'));
      if(view.run)root.append(node('p',[view.run.label,view.run.by_name,timestamp(view.run.ended)].filter(Boolean).join(' · '),'meta'));
      if(view.headline)root.append(node('p',view.headline,'headline'));
      if(view.key_numbers?.length){const box=section('关键数字');for(const n of view.key_numbers){const row=node('div',null,'number-row');row.append(node('span',n.what),node('strong',n.value),button(n.file,()=>openFile(n.file),'text-link source-link'));
        if(n.check && n.check!=='found')row.append(node('span',n.check==='missing'?'原文件中未找到这个数字，请核对。':'原文件暂时无法读取，请核对。','notice error'));box.append(row);}}
      for(const [field,title] of [['undone','未完成'],['limits','局限'],['next_step','下一步']])if(view[field])section(title).append(node('p',view[field],'prewrap'));
      if(view.decide?.length){const box=section('需要你决定');view.decide.forEach(q=>box.append(node('p',q)));}
      if(view.context_error)root.append(node('p','报告可以阅读，但要点暂时无法读取。','notice error'));
      const assessment=section('研究判断');
      if(view.confirmed)assessment.append(node('p','已确认：'+view.confirmed.status),node('p',view.confirmed.reason || '', 'muted'));
      else if(view.suggested){assessment.append(node('p','Agent 建议：'+view.suggested.status),node('p',view.suggested.reason));
        if(mayAssess() && view.suggested.known && !view.run_active)assessment.append(button('核对后确认',()=>assessmentForm(view),'primary'));
      } else empty(assessment,'这次交回没有提出研究判断。');
      if(view.mode==='member')assessment.append(node('p','团队提议和批准请在 Mac 上处理。','muted'));
      if(view.run_active)assessment.append(node('p','此任务有新的运行未结束，暂不能确认这一份。','muted'));
      if(view.outputs?.length){const box=section('输出文件');view.outputs.forEach(file=>{const row=node('div',null,'card');row.append(button(file.title || file.path,()=>openFile(file.path),'text-link full'),node('p',file.path,'meta'));box.append(row);});}
      const related=[...new Set([...(record?.context?.materials || []),...(record?.context?.references || [])])].filter(path=>!view.outputs?.some(o=>o.path===path));
      if(related.length){const box=section('相关材料');related.forEach(path=>box.append(button(path,()=>openFile(path),'text-link full')));}
      if(record?.context?.variables?.length){const box=section('相关变量');record.context.variables.forEach(v=>box.append(button(v.id+' v'+v.version,()=>openVariable(v.id,v.version),'text-link full')));}
      const detail=node('details');detail.append(node('summary','阅读完整报告'),markdown(view.text,report));root.append(detail);
      if(view.run)root.append(button('回答或继续任务',()=>openRun(view.run.id),'text-link full'));
      await api('/api/workspace/handback/opened',{project,report});
      if(same(key,project) && state.now?.needs?.rows)state.now.needs.rows=state.now.needs.rows.filter(r=>(r.report || r.handback?.report)!==report);
    }catch(e){if(same(key,project)){fail(e);root.append(button('重试',()=>handback(report),'quiet'));}}
  }
  function assessmentForm(view) {
    visit('assessment:'+view.report);begin('确认研究判断');state.formDirty=false;
    const status=ui.field('研究判断',ui.select(view.statuses.map(s=>[s.status,s.status]),view.suggested?.status));
    const reason=ui.field('理由',ui.input('textarea',view.suggested?.reason || ''));
    const result=ui.field('结果（放弃时填写）',ui.input('textarea',view.attempt?.result || ''));
    const note=node('p','确认会更新这条尝试的研究判断。','muted');root.append(note);
    const save=button('确认',async()=>{
      const chosen=view.statuses.find(s=>s.status===status.value);
      if((chosen?.abandons || chosen?.other) && !reason.value.trim()){reason.focus();notice('请填写理由',true);return;}
      if(chosen?.abandons && !result.value.trim()){result.focus();notice('放弃路线时需要保留结果',true);return;}
      if(!confirm('将这条尝试的研究判断更新为“'+status.value+'”？'))return;
      save.disabled=true;
      try{const answer=await api('/api/workspace/handback/confirm',{project:state.project.path,report:view.report,status:status.value,reason:reason.value.trim(),was:view.attempt?.verdict,result:result.value.trim(),abandon_reason:chosen?.abandons?reason.value.trim():''});
        state.formDirty=false;await ui.reload();await handback(view.report);
        notice(answer.history_error || answer.context_error ? '研究判断已保存，但部分记录未能写入，请在 Mac 查看详情。':'研究判断已确认',!!(answer.history_error || answer.context_error));
      }catch(e){if(e.state?.endsWith('handback_moved'))notice('Mac 上的研究判断已更新。请返回交回重新核对，当前输入已保留。',true);else fail(e);save.disabled=false;}
    },'primary');root.append(save);
  }
  function resources() {
    begin('资料',false);
    const links=node('div',null,'resource-grid');links.append(button('报告',()=>documents('result')),button('笔记与计划',()=>documents('notes')),button('文献',openLiterature),button('变量',openVariables));root.append(links);
    const reports=state.workspace.documents.filter(d=>d.kind==='result');const box=section('最近的报告');
    reports.slice(0,8).forEach(d=>box.append(button(d.title,()=>openDocument(d.path),'text-link full')));
    if(!reports.length)empty(box,'还没有报告。');
  }
  function documents(kind) {
    visit('documents:'+kind);begin(kind==='result'?'报告':'笔记与计划');
    const docs=state.workspace.documents.filter(d=>kind==='result'?d.kind==='result':d.kind!=='result');
    docs.forEach(d=>root.append(button(d.title,()=>openDocument(d.path),'text-link full')));
    if(!docs.length)empty(root,'这里还没有文档。');
  }
  return {home,attempts,attempt,handback,assessmentForm,resources,documents,assign,newAttempt};
}
