import {newTimer,restoreTimer,settingsValid,toggleTimer,tick,timeLeft,resetPhase} from './timer-core.js';

export function createFeatures({state,api,post,saveConfig,render,toast,icon,esc}) {
  const $=s=>document.querySelector(s), timerKey='studyflow-pomodoro';
  let timer;try{timer=restoreTimer(JSON.parse(localStorage.getItem(timerKey)));}catch{timer=newTimer();}
  const provider={loaded:false,busy:false,error:'',message:'',saved:null,form:null};
  const presets={
    openai:{label:'OpenAI',protocol:'responses',endpoint:'https://api.openai.com/v1/responses',model:'gpt-4o-mini',structuredOutputs:true},
    gemini:{label:'Google Gemini',protocol:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta/models',model:'gemini-2.5-flash',structuredOutputs:true},
    anthropic:{label:'Anthropic (Claude)',protocol:'anthropic',endpoint:'https://api.anthropic.com/v1/messages',model:'claude-sonnet-4-20250514',structuredOutputs:false},
    groq:{label:'Groq',protocol:'chat-completions',endpoint:'https://api.groq.com/openai/v1/chat/completions',model:'llama-3.3-70b-versatile',structuredOutputs:false},
    openrouter:{label:'OpenRouter',protocol:'chat-completions',endpoint:'https://openrouter.ai/api/v1/chat/completions',model:'openrouter/auto',structuredOutputs:false},
    deepseek:{label:'DeepSeek',protocol:'chat-completions',endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-chat',structuredOutputs:false},
    mistral:{label:'Mistral',protocol:'chat-completions',endpoint:'https://api.mistral.ai/v1/chat/completions',model:'mistral-small-latest',structuredOutputs:false},
    ollama:{label:'Ollama (Local)',protocol:'chat-completions',endpoint:'http://localhost:11434/v1/chat/completions',model:'llama3.2',structuredOutputs:false},
  };
  const presetModels=new Set(Object.values(presets).map(x=>x.model));
  const detectKey=k=>{const v=String(k||'').trim();if(v.startsWith('AIza'))return 'gemini';if(v.startsWith('sk-ant-'))return 'anthropic';if(v.startsWith('gsk_'))return 'groq';if(v.startsWith('sk-or-'))return 'openrouter';if(v.startsWith('sk-proj-'))return 'openai';return null;};
  const phases={focus:'Focus',short:'Short break',long:'Long break'};
  const field=(label,name,value,type='text',attrs='')=>`<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
  const remaining=()=>{const s=Math.ceil(timeLeft(timer)/1000);return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
  const persist=()=>{try{localStorage.setItem(timerKey,JSON.stringify(timer));}catch{}};
  async function completeSession(id) {
    if (!id) return;
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(id)}`, { method:'PATCH', body:JSON.stringify({ completed:true }) });
      state.plan = result.plan;
      render();
      toast('Session complete! Marked done in your calendar.');
    } catch {}
  }
  function updateTimer(){
    const next=tick(timer);
    if(next!==timer){
      const doneId = next.completedSessionId && next.planId===state.plan?.id ? next.completedSessionId : '';
      timer={...next,completedSessionId:''};persist();toast(timer.notice);
      if(doneId) completeSession(doneId);
      else if(state.route==='focus')render();
    }
    document.querySelectorAll('[data-timer-clock]').forEach(e=>e.textContent=remaining());
    document.querySelectorAll('[data-timer-phase]').forEach(e=>e.textContent=phases[timer.phase]);
    document.querySelectorAll('[data-action="timer-toggle"]').forEach(e=>{e.textContent=timer.running?'Pause':`Start ${timer.phase==='focus'?'focus':'break'}`;e.setAttribute('aria-label',timer.running?'Pause timer':`Start ${phases[timer.phase].toLowerCase()} timer`);});
    const baseMs=(timer.phase==='focus'&&timer.sessionDuration>0?timer.sessionDuration:timer.settings[timer.phase])*60000;
    const dock=$('#timer-dock');if(dock){const show=state.route!=='focus'&&(timer.running||timer.remainingMs!==baseMs);dock.hidden=!show;if(show&&!dock.firstChild)dock.innerHTML=`<div class="timer-dock"><a href="#focus" aria-label="Open focus timer">${icon('clock',16)} <span data-timer-phase>${phases[timer.phase]}</span> <strong data-timer-clock>${remaining()}</strong></a><button data-action="timer-toggle">${timer.running?'Pause':'Start focus'}</button></div>`;}
  }
  setInterval(updateTimer,500);
  window.addEventListener('storage',e=>{if(e.key===timerKey){try{timer=restoreTimer(JSON.parse(e.newValue));if(state.route==='focus')render();updateTimer();}catch{}}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateTimer();});
  function renderFocus(){
    const selected=timer.planId===state.plan?.id?state.plan?.sessions.find(s=>s.id===timer.sessionId):null;
    const subjectSessions=selected?(state.plan?.sessions||[]).filter(s=>s.subjectId===selected.subjectId):[];
    const subjectObj=selected?(state.plan?.input?.subjects||state.config?.subjects||[]).find(s=>s.id===selected.subjectId):null;
    const subjectTopics=subjectObj?.topics?.length?subjectObj.topics:[...new Set(subjectSessions.map(s=>s.topic))];
    const topicSide=selected?`<section class="panel" style="margin-bottom:20px"><div class="panel-heading"><div><h2>${esc(selected.subjectName)} · Topics</h2><p>${esc(selected.topic)}</p></div><span class="badge">${selected.durationMinutes} min</span></div><div class="panel-body">${selected.reason?`<div class="settings-summary" style="margin-top:0"><strong>Study method</strong><p>${esc(selected.reason)}</p></div>`:''}<div class="focus-topic-list">${subjectTopics.map(topic=>{const matching=subjectSessions.filter(s=>s.topic===topic);const allDone=matching.length>0&&matching.every(s=>s.completed);const active=topic===selected.topic;const targetSession=matching.find(s=>!s.completed)||matching[0];return `<div class="focus-topic-item ${active?'active':''} ${allDone?'done':''}"><div><strong>${esc(topic)}</strong><small>${matching.length} block${matching.length===1?'':'s'}${allDone?' · Completed':''}</small></div>${targetSession&&targetSession.id!==selected.id?`<button class="button light small-btn" data-action="focus-session" data-id="${esc(targetSession.id)}">Start</button>`:active?'<span class="badge">Active</span>':''}</div>`;}).join('')}</div><div class="form-actions" style="margin-top:14px"><button class="button light small-btn" data-action="focus-complete" ${selected.completed?'disabled':''}>${selected.completed?'Session completed ✓':'Mark this session complete'}</button><button class="button light small-btn" data-action="session-detail" data-id="${esc(selected.id)}">Edit time / topic</button></div><p class="small muted" style="margin-top:8px">Finishing the countdown automatically ticks off this session in your calendar.</p></div></section>`:'';
    const headingTitle=selected?esc(selected.subjectName):'One thing at a time.';
    const headingSub=selected?`${esc(selected.topic)} · ${selected.durationMinutes} min (${esc(selected.date)} · ${esc(selected.start)}–${esc(selected.end)})`:'A focused stretch, a real break, and room to begin again.';
    return `<div class="page-heading"><div><h1>${headingTitle}</h1><p>${headingSub}</p></div><span class="badge">${selected?`${selected.durationMinutes}m session`:'Focus timer'}</span></div><div class="feature-grid"><section class="panel timer-card"><div class="panel-body"><div class="segmented timer-phases" aria-label="Timer phase">${Object.entries(phases).map(([key,label])=>`<button data-action="timer-phase" data-phase="${key}" aria-pressed="${timer.phase===key}" class="${timer.phase===key?'selected':''}" ${timer.running?'disabled':''}>${label}</button>`).join('')}</div><div class="timer-circle"><span class="eyebrow" data-timer-phase>${phases[timer.phase]}</span><div class="timer-digits" data-timer-clock role="timer" aria-live="off">${remaining()}</div><span class="muted small">${timer.running?'You have time. Stay with this one thing.':'Ready when you are.'}</span></div><div class="timer-actions"><button class="button" data-action="timer-toggle">${timer.running?'Pause':`Start ${timer.phase==='focus'?'focus':'break'}`}</button><button class="button light" data-action="timer-reset">Reset this round</button></div><p class="timer-notice" role="status">${esc(timer.notice)}</p><div class="timer-stats"><div><strong>${timer.rounds}</strong><span>Focus rounds finished</span></div><div><strong>${timer.focusMinutes} min</strong><span>Completed focus time</span></div></div><label class="field timer-session"><span>Work on any scheduled session (start anytime)</span><select id="focus-session" ${timer.running?'disabled':''}><option value="">Free focus · ${timer.settings.focus} min default</option>${(state.plan?.sessions||[]).map(s=>`<option value="${esc(s.id)}" ${s.id===timer.sessionId && timer.planId===state.plan?.id?'selected':''}>${esc(s.date)} ${esc(s.start)} · ${esc(s.subjectName)} · ${esc(s.topic)} (${s.durationMinutes}m)${s.completed?' ✓':''}</option>`).join('')}</select></label>${!selected&&timer.sessionId?'<p class="small muted">The linked session is no longer in your current timetable. Choose a new session or use free focus.</p>':''}</div></section><div>${topicSide}<section class="panel"><div class="panel-heading"><h2>Default timer rhythm</h2>${icon('leaf',19)}</div><form id="timer-settings" class="panel-body"><div class="form-grid">${field('Focus (minutes)','focus',timer.settings.focus,'number','min="1" max="120" required')}${field('Short break (minutes)','short',timer.settings.short,'number','min="1" max="120" required')}${field('Long break (minutes)','long',timer.settings.long,'number','min="1" max="120" required')}${field('Rounds before long break','cycles',timer.settings.cycles,'number','min="1" max="12" required')}</div><button class="button light full section-space" ${timer.running?'disabled':''}>Save timer settings</button><p class="small muted section-space">Clicking any calendar card automatically sets this timer to that session’s duration. Free focus uses the default above.</p></form></section><section class="panel section-space"><div class="panel-body"><h3>Plan with Pomodoro blocks</h3><p class="small muted">Prepare 25-minute sessions and 5-minute minimum breaks in Availability, then save and regenerate.</p><button class="button light" data-action="pomodoro-plan">Use 25 / 5 planning preset</button></div></section></div></div>`;
  }
  async function loadProvider(){try{provider.error='';const result=await api('/api/provider');provider.saved=result.settings;provider.form={...result.settings,apiKey:'',clearApiKey:false};provider.loaded=true;}catch(e){provider.error=e.message;}if(state.route==='settings')render();}
  function renderSettings(){
    if(!provider.loaded)return `<div class="page-heading"><h1>AI connection</h1></div><section class="panel"><div class="panel-body"><p>${esc(provider.error||'Loading your connection settings…')}</p>${provider.error?'<button class="button" data-action="load-provider">Try again</button>':''}</div></section>`;
    const p=provider.form;
    const providerOpts=[...Object.entries(presets).map(([k,v])=>`<option value="${k}" ${p.provider===k?'selected':''}>${v.label}</option>`),`<option value="custom" ${p.provider==='custom'?'selected':''}>Custom / compatible API</option>`].join('');
    const protoOpts=[['responses','Responses (OpenAI)'],['chat-completions','Chat Completions (OpenAI-compatible)'],['gemini','Google Gemini (generateContent)'],['anthropic','Anthropic Claude (messages)']].map(([k,l])=>`<option value="${k}" ${p.protocol===k?'selected':''}>${l}</option>`).join('');
    return `<div class="page-heading"><div><h1>Your AI, your choice</h1><p>Connect OpenAI, Gemini, Claude, Groq, OpenRouter, DeepSeek, Mistral, Ollama, or any compatible API.</p></div><span class="badge ${provider.saved.configured?'':'warn'}">${provider.saved.configured?'Connection saved':'Setup needed'}</span></div><div class="feature-grid"><section class="panel"><div class="panel-heading"><h2>Provider connection</h2>${icon('spark',18)}</div><form id="provider-form" class="panel-body" autocomplete="off"><div class="form-grid"><label class="field"><span>Provider</span><select name="provider">${providerOpts}</select></label><label class="field"><span>API format</span><select name="protocol">${protoOpts}</select></label><label class="field full"><span>API endpoint URL</span><input name="endpoint" type="url" value="${esc(p.endpoint)}" required ${p.provider==='openai'?'readonly':''} placeholder="https://your-provider.example/v1/chat/completions"><small>Auto-filled for presets. For Gemini, enter the models base URL; for Custom, enter the full endpoint URL.</small></label>${field('Model ID','model',p.model,'text','maxlength="200" required placeholder="e.g. gemini-2.5-flash, gpt-4o-mini, llama-3.3-70b-versatile"')}<label class="field"><span>API key ${provider.saved.hasApiKey?'· saved key hidden':''}</span><input type="password" name="apiKey" value="${esc(p.apiKey)}" autocomplete="new-password" placeholder="${provider.saved.hasApiKey?'Leave blank to keep the current key':'Paste any API key (Gemini, Claude, Groq, OpenAI…)'}"><small>Pasting a Gemini, Claude, Groq, OpenRouter, or OpenAI key auto-selects the matching preset. Optional for local Ollama.</small></label></div><label class="checkbox-row section-space"><input type="checkbox" name="structuredOutputs" ${p.structuredOutputs?'checked':''}>Provider supports strict JSON schema outputs</label><p class="small muted">If unsupported or unsure, turn this off. The app requests JSON in the prompt and still validates every result.</p><label class="checkbox-row"><input type="checkbox" name="clearApiKey" ${p.clearApiKey?'checked':''}>Remove the saved API key on save</label><div class="form-actions"><button class="button light" type="button" data-action="test-provider" ${provider.busy||!provider.saved.configured?'disabled':''}>Test saved connection</button><button class="button" ${provider.busy?'disabled':''}>${provider.busy?'Working…':'Save connection'}</button></div>${provider.error?`<p class="form-error" role="alert">${esc(provider.error)}</p>`:''}${provider.message?`<div class="alert info section-space" role="status">${esc(provider.message)}</div>`:''}</form></section><section class="panel"><div class="panel-body"><h3>Works with any major API key</h3><p class="small muted">Choose a preset or paste your key directly: supports <strong>Google Gemini</strong> (<code>AIza...</code>), <strong>Anthropic Claude</strong> (<code>sk-ant-...</code>), <strong>Groq</strong> (<code>gsk_...</code>), <strong>OpenRouter</strong> (<code>sk-or-...</code>), <strong>DeepSeek</strong>, <strong>Mistral</strong>, <strong>OpenAI</strong>, local <strong>Ollama</strong>, and any OpenAI-compatible gateway.</p><h3>Security &amp; local storage</h3><p class="small muted">Remote endpoints require HTTPS; local servers may use HTTP on localhost, 127.0.0.1 or [::1]. Keys are saved privately in <code>data/ai-settings.json</code> on this computer and excluded from timetable exports. Changing the destination clears the old key unless you supply a new one.</p><h3>When data is sent</h3><p class="small muted">Saving does not contact the provider. Testing sends a tiny OK prompt. AI planning and chat send your reviewed study inputs to the selected provider and validate every returned JSON plan before accepting it.</p></div></section></div>`;
  }
  function applyPreset(name, form){
    const pr=presets[name]; if(!pr)return;
    provider.form.provider=name; provider.form.protocol=pr.protocol; provider.form.endpoint=pr.endpoint; provider.form.structuredOutputs=pr.structuredOutputs;
    if(!provider.form.model||presetModels.has(provider.form.model))provider.form.model=pr.model;
    if(form){form.provider.value=name;form.protocol.value=pr.protocol;form.endpoint.value=pr.endpoint;form.endpoint.readOnly=name==='openai';form.model.value=provider.form.model;form.structuredOutputs.checked=pr.structuredOutputs;}
  }
  function readProviderForm(){const form=$('#provider-form');if(!form)return;const d=new FormData(form);provider.form={...provider.form,...Object.fromEntries(d),structuredOutputs:d.has('structuredOutputs'),clearApiKey:d.has('clearApiKey')};}
  document.addEventListener('input',e=>{
    if(!e.target.closest('#provider-form'))return;
    readProviderForm();
    if(e.target.name==='apiKey'&&provider.form.provider!=='custom'){
      const detected=detectKey(provider.form.apiKey);
      if(detected&&detected!==provider.form.provider){applyPreset(detected,$('#provider-form'));toast(`Detected ${presets[detected].label} API key.`);}
    }
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='focus-session'){const s=state.plan?.sessions.find(x=>x.id===e.target.value);timer=resetPhase({...timer,phase:'focus',sessionId:s?s.id:'',planId:state.plan?.id,sessionDuration:s?Number(s.durationMinutes)||0:0,completedSessionId:''});persist();render();}
    if(e.target.closest('#provider-form')){readProviderForm();if(['provider','protocol'].includes(e.target.name)){const p=provider.form;p.apiKey='';p.clearApiKey=false;if(e.target.name==='provider'){if(presets[p.provider])applyPreset(p.provider);else{p.protocol='chat-completions';p.endpoint='';p.structuredOutputs=false;}}else if(p.provider==='openai'){p.endpoint=`https://api.openai.com/v1/${p.protocol==='responses'?'responses':'chat/completions'}`;}render();}}
  });
  document.addEventListener('click',async e=>{
    const el=e.target.closest('[data-action]');if(!el||el.disabled)return;const action=el.dataset.action;
    try{
      if(action==='timer-toggle'){timer=toggleTimer(timer);persist();if(state.route==='focus')render();updateTimer();}
      if(action==='timer-reset'){timer=resetPhase(timer);persist();render();}
      if(action==='timer-phase'&&!timer.running){timer=resetPhase({...timer,phase:el.dataset.phase});persist();render();}
      if(action==='focus-session') {if(timer.running){toast('Pause the current focus timer before switching sessions.',true);return;}const s=state.plan?.sessions.find(x=>x.id===el.dataset.id);if(!s)return;timer=resetPhase({...timer,phase:'focus',sessionId:s.id,planId:state.plan?.id,sessionDuration:Number(s.durationMinutes)||0,completedSessionId:''});persist();$('#modal')?.close();location.hash='focus';}
      if(action==='pomodoro-plan'){state.availabilityDraft={...(state.availabilityDraft||structuredClone(state.config)),sessionMinutes:25,breakMinutes:5};location.hash='availability';toast('25 / 5 preset prepared. Review and save Availability to use it.');}
      if(action==='focus-complete'){const s=state.plan?.sessions.find(s=>s.id===timer.sessionId);if(!s||s.completed||timer.planId!==state.plan?.id)return;el.disabled=true;const result=await api(`/api/sessions/${encodeURIComponent(s.id)}`,{method:'PATCH',body:JSON.stringify({completed:true})});state.plan=result.plan;render();toast('Study session marked complete.');}
      if(action==='load-provider')await loadProvider();
      if(action==='test-provider'){readProviderForm();provider.busy=true;provider.error='';provider.message='';render();try{const r=await post('/api/provider/test',{});provider.message=r.message;}catch(e){provider.error=e.message;}finally{provider.busy=false;render();}}
    }catch(error){toast(error.message,true);el.disabled=false;}
  });
  document.addEventListener('submit',async e=>{
    if(!['timer-settings','provider-form'].includes(e.target.id))return;e.preventDefault();
    const form=e.target,d=new FormData(form);
    try{
      if(form.id==='timer-settings'){if(timer.running)return;const settings=Object.fromEntries(['focus','short','long','cycles'].map(k=>[k,Number(d.get(k))]));if(!settingsValid(settings))throw new Error('Use whole minutes from 1 to 120, and 1–12 rounds.');timer=resetPhase({...timer,settings,sessionDuration:timer.sessionId?timer.sessionDuration:0});persist();render();toast('Focus rhythm saved.');}
      if(form.id==='provider-form'){
        if(provider.busy)return;readProviderForm();provider.busy=true;provider.error='';provider.message='';const p=provider.form;const body=Object.fromEntries(['provider','protocol','endpoint','model','apiKey','structuredOutputs','clearApiKey'].map(k=>[k,p[k]]));render();
        try{const result=await api('/api/provider',{method:'PUT',body:JSON.stringify(body)});provider.saved=result.settings;provider.form={...result.settings,apiKey:'',clearApiKey:false};provider.message='Connection saved. Test it now, or select AI in the planner and chat.';state.health=await api('/api/health');}
        catch(e){provider.error=e.message;}finally{provider.busy=false;render();}
      }
    }catch(error){toast(error.message,true);}
  });
  loadProvider();
  return {renderFocus,renderSettings,afterRender:updateTimer};
}
