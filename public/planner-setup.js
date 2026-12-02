const courseFiles = '.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp';
const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const compactCode = text => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g,'');
const stopWords = new Set(['and','of','for','the','in','to','with','on','a','an','paper','course','subject','lab','theory','practical']);
const stem = word => word.length > 3 ? word.replace(/s$/,'') : word;
const keywords = text => normalize(text).split(/\s+/).filter(w => w.length >= 2 && !stopWords.has(w)).map(stem);
const rowCodes = label => (String(label || '').match(/\b[a-z]{2,6}[- ]?\d{2,4}[a-z]?\b/gi) || []).map(compactCode);

export function matchCourseRows(course, dates) {
  const code = compactCode(course?.code);
  const nameNorm = normalize(course?.name || '');
  const nameTokens = keywords(course?.name || '');
  const codeMatches = code ? dates.filter(row => rowCodes(row.label).includes(code)) : [];
  if (codeMatches.length) return codeMatches;
  const exactMatches = nameNorm ? dates.filter(row => {
    if (!(' '+normalize(row.label)+' ').includes(' '+nameNorm+' ')) return false;
    const codes = rowCodes(row.label);
    return !code || !codes.length || codes.includes(code);
  }) : [];
  if (exactMatches.length) return exactMatches;
  if (nameTokens.length < 2) return [];
  return dates.filter(row => {
    const codes = rowCodes(row.label);
    if (code && codes.length && !codes.includes(code)) return false;
    const rowWords = new Set(keywords(row.label));
    const hits = nameTokens.filter(t => rowWords.has(t)).length;
    return hits === nameTokens.length || (nameTokens.length >= 3 && hits / nameTokens.length >= 0.75);
  });
}

export function matchExam(course, dates, courseCount) {
  const matches = matchCourseRows(course, dates);
  const candidates = [...new Set((matches.length ? matches : courseCount===1 && dates.length===1 ? dates : []).map(row=>row.date))];
  return candidates.length===1 ? candidates[0] : '';
}

export function createSetup({state, api, post, esc, icon, render, toast, isoDate, monday}) {
  let form, pending, dates = [], sheet = '', syllabusDocs = [], busy = '', error = '', answer = '', editing = false;
  function init() {
    if (form) return;
    pending = state.intake;
    const prior = pending?.draft || state.plan?.setup;
    form = prior ? structuredClone(prior) : {courses:[], dailyHours:'', startTime:'09:00', startDate:isoDate(new Date())};
    for (const course of form.courses) course.syllabusDate = course.examDate;
  }
  function matchDates() {
    form.courses.forEach(course => {
      if (!course.manualDate) course.examDate = matchExam(course,dates,form.courses.length) || course.syllabusDate || '';
    });
  }
  function upload(label, id, accept, multiple=false) {
    return `<label class="setup-upload">${icon('file',22)}<span><strong>${label}</strong><small>${accept.slice(1).replaceAll(',.',' · ').toUpperCase()} · 5 MB per file</small></span><input type="file" data-setup-file="${id}" accept="${accept}" ${multiple?'multiple':''}></label>`;
  }
  function courseCard(course,i) {
    const candidateRows = dates.length && !course.examDate ? matchCourseRows(course, dates) : [];
    const dropdownRows = candidateRows.length ? candidateRows : dates;
    return `<article class="setup-course" data-course="${i}">
      <div class="setup-course-heading"><label class="field"><span>Subject${course.autoDetected?' (auto-detected)':''}${course.code?' · '+esc(course.code):''}</span><input data-key="name" maxlength="120" required value="${esc(course.name)}"></label>
      <label class="field"><span>Exam date</span><input data-key="examDate" type="date" required value="${esc(course.examDate)}"></label>
      <button type="button" class="icon-button" data-setup-action="remove" aria-label="Remove ${esc(course.name)}">${icon('close',16)}</button></div>
      ${dates.length && !course.examDate ? `<label class="field"><span>${candidateRows.length?'Matching dates in sheet':'Choose from the date sheet'}</span><select data-key="sheetDate"><option value="">Select an exam</option>${dropdownRows.map(row=>`<option value="${esc(row.date)}">${esc(row.label)}</option>`).join('')}</select></label>` : ''}
      <details><summary>Review topics (${course.topics.length})</summary><label class="field"><span>One topic per line</span><textarea rows="5" data-key="topics">${esc(course.topics.join('\n'))}</textarea></label></details>
      ${course.warnings?.length ? `<p class="small muted">${esc(course.warnings.join(' '))}</p>` : ''}
    </article>`;
  }
  function dateSummary() {
    if (!dates.length) return '';
    if (!form.courses.length) {
      return `<details><summary>Dates found (${dates.length})</summary><ul class="setup-dates">${dates.map(row=>`<li><time>${esc(row.date)}</time> ${esc(row.label)}</li>`).join('')}</ul></details><p class="small muted">Upload your syllabus files to automatically filter only your subjects.</p>`;
    }
    const matched = [];
    const seen = new Set();
    for (const course of form.courses) {
      for (const row of matchCourseRows(course, dates)) {
        const key = row.date+'|'+row.label;
        if (!seen.has(key)) { seen.add(key); matched.push(row); }
      }
    }
    return `<details open><summary>Your subjects in date sheet (${matched.length} matched · ${dates.length} total)</summary>${matched.length?`<ul class="setup-dates">${matched.map(row=>`<li><time>${esc(row.date)}</time> ${esc(row.label)}</li>`).join('')}</ul>`:'<p class="small muted">No automatic subject matches found; select or enter dates beside each subject below.</p>'}</details>`;
  }
  function handoff() {
    const masterText = pending.masterMarkdown || pending.prompt;
    return `<section class="panel setup-handoff" id="plan-handoff"><div class="panel-heading"><h2>Master .md prompt &amp; Web AI handoff</h2><button class="button light" data-setup-action="edit">Edit inputs</button></div>
      <div class="panel-body"><p><strong>Step 1:</strong> Download (or copy) the <code>studyflow-master-prompt.md</code> file. It includes the master instructions, your parsed syllabus text, matched date sheet, and available slots. Paste or upload it into ChatGPT, Gemini, or Claude.</p>
      <div class="form-actions"><button class="button" type="button" data-setup-action="download-md">${icon('download',15)}Download studyflow-master-prompt.md</button><button class="button light" type="button" data-setup-action="copy">${icon('file',15)}Copy master prompt</button></div>
      <details><summary>Preview master .md file</summary><textarea id="prepared-prompt" aria-label="Prepared master prompt" readonly rows="10">${esc(masterText)}</textarea></details>
      <div class="setup-return"><p><strong>Step 2:</strong> Drop the <code>studyflow-plan.json</code> file returned by the AI below to validate constraints and analyze your schedule.</p>
      <label class="setup-upload drop-zone" data-dropzone="answer">${icon('file',22)}<span><strong>Drop studyflow-plan.json here, or click to select</strong><small>Accepts .json file or paste the JSON block below</small></span><input type="file" accept=".json,application/json,.txt" data-setup-file="answer"></label>
      <label class="field"><span>Or paste the AI’s JSON answer</span><textarea data-key="answer" rows="4" placeholder="Paste the JSON response here">${esc(answer)}</textarea></label>
      <button class="button" type="button" data-setup-action="import">${icon('spark',15)}Analyze &amp; Open Timetable</button></div></div></section>`;
  }
  function page() {
    init();
    const connected = Boolean(state.health?.ai?.configured);
    const handoffReady = pending && !editing;
    return `<div class="page-heading"><div><h1>Plan from your syllabus</h1><p>Set your exam dates and the time you can actually study.</p></div></div>
      <fieldset class="setup-fields" ${busy?'disabled':''}>
      ${busy?`<p class="alert info" role="status">${esc(busy)}</p>`:''}
      ${error?`<p class="alert error" role="alert">${esc(error)}</p>`:''}
      ${handoffReady ? handoff() : `<form id="study-setup"><div class="setup-grid"><section class="panel"><div class="panel-heading"><h2>Syllabus &amp; exams</h2>${icon('book',19)}</div><div class="panel-body">
      ${upload('Upload syllabus files','courses',courseFiles,true)}
      ${upload(sheet?'Date sheet · '+esc(sheet):'Upload a date sheet (optional)','dates',courseFiles+',.csv')}
      <p class="small muted">Supports text PDFs, DOCX, TXT, Markdown, CSV — and scanned PDFs or photos (with Tesseract or a connected AI provider).</p>
      ${dateSummary()}
      ${form.courses.map(courseCard).join('')}
      </div></section><section class="panel"><div class="panel-heading"><h2>Your study time</h2>${icon('clock',19)}</div><div class="panel-body setup-time">
      <label class="field"><span>How many hours do you have per day?</span><input type="number" min="0.25" max="16" step="0.25" placeholder="e.g. 2.5" data-key="dailyHours" required value="${esc(form.dailyHours)}"><small>Includes 10-minute breaks between blocks.</small></label>
      <div class="form-grid"><label class="field"><span>First study day</span><input type="date" data-key="startDate" required value="${esc(form.startDate)}"></label>
      <label class="field"><span>Daily start time</span><input type="time" data-key="startTime" required value="${esc(form.startTime)}"></label></div>
      <p class="small muted">1st choice: connected AI. 2nd choice (no API key): download a Master <code>.md</code> file for web AI, then drag &amp; drop its JSON back. 3rd choice: offline fallback without AI. Plans cover up to 90 days.</p>
      ${state.plan?'<p class="small muted">Opening the new timetable replaces the current plan and its checkmarks.</p>':''}
      ${connected
        ? `<button class="button full" type="submit" value="generate" ${!form.courses.length?'disabled':''}>${icon('spark',16)}1. Create timetable with ${esc(state.health.ai.provider)} AI</button>`
        : `<a class="button full" href="#settings">${icon('spark',16)}1. Connect an AI API key (Gemini, Claude, OpenAI…)</a>`}
      <button class="button ${connected?'light':''} full" type="submit" value="prompt" ${!form.courses.length?'disabled':''}>${icon('file',16)}2. Generate Master .md Prompt for Web AI</button>
      <button class="button light full" type="submit" value="offline" ${!form.courses.length?'disabled':''}>${icon('calendar',16)}3. Build offline without AI (Constraint Engine)</button>
      </div></section></div></form>`}</fieldset>`;
  }
  async function run(message, fn) {
    if (busy) return;
    error = ''; busy = message; render();
    try { await fn(); }
    catch (e) { error = e.message; }
    finally { busy = ''; render(); }
  }
  async function readDocument(file, kind) {
    if (file.size > 5*1024*1024) throw new Error(file.name+' exceeds 5 MB.');
    const base64 = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Could not read '+file.name));
      reader.readAsDataURL(file);
    });
    return post('/api/syllabus/extract',{filename:file.name,base64,kind});
  }
  async function importAnswerFile(file) {
    if (!file) return;
    if (file.size>1500000) throw new Error('Choose a JSON answer under 1.5 MB.');
    answer = await file.text();
    await finish('import',{answer});
  }
  async function finish(path, payload) {
    const result = await post('/api/intake/'+path,{draftId:pending.draft.id,...payload});
    Object.assign(state,result,{intake:null, week:monday(result.plan.sessions[0].date),availabilityDraft:null});
    pending = null; answer = ''; editing = false; form = null; sheet = ''; dates = []; syllabusDocs = [];
    location.hash = 'overview';
    toast('Your timetable and schedule analysis are ready.');
  }
  document.addEventListener('input', event => {
    const key = event.target.dataset.key;
    if (!key || key === 'sheetDate' || !event.target.closest('.setup-fields')) return;
    const value = event.target.value;
    if (key === 'answer') { answer = value; return; }
    const card = event.target.closest('[data-course]');
    if (card) {
      const course = form.courses[Number(card.dataset.course)];
      course[key] = key === 'topics' ? value.split('\n').map(t=>t.trim()).filter(Boolean) : value;
      if (key === 'examDate') course.manualDate = true;
      if (key === 'topics') card.querySelector('summary').textContent = 'Review topics ('+course.topics.length+')';
    } else form[key] = value;
  });
  document.addEventListener('change', async event => {
    if (event.target.dataset.key === 'sheetDate' && event.target.value) {
      const course = form.courses[Number(event.target.closest('[data-course]').dataset.course)];
      course.examDate = event.target.value; course.manualDate = true; render(); return;
    }
    const kind = event.target.dataset.setupFile;
    if (!kind || !event.target.files?.length) return;
    const files = [...event.target.files];
    await run(kind==='answer'?'Checking the timetable…':'Reading your document…',async()=>{
      if (kind === 'answer') { await importAnswerFile(files[0]); return; }
      if (kind === 'dates') {
        const result = await readDocument(files[0],'dates'); dates = result.dates; sheet = files[0].name;
        matchDates();
        if (!dates.length) throw new Error('No dates with a year were found. Enter the exam dates beside your subjects.');
        const matchedCount = form.courses.filter(c => matchExam(c, dates, form.courses.length)).length;
        toast(form.courses.length ? `Matched ${matchedCount} of ${form.courses.length} subject${form.courses.length>1?'s':''} from ${dates.length} date-sheet entries.` : `Found ${dates.length} exam dates. Upload your syllabus to filter your subjects.`);
      } else {
        let detected = 0;
        for (const file of files) {
          const result = await readDocument(file,'syllabus');
          if (result.text) {
            syllabusDocs = [...syllabusDocs.filter(d => d.filename !== file.name), {filename:file.name, text:result.text.slice(0,20000)}];
          }
          for (const course of result.courses) {
            if (course.subjectName) detected++;
            const name = course.subjectName || file.name.replace(/\.[^.]+$/,'').replace(/[_-]/g,' ');
            const existing = form.courses.find(item => course.subjectName && normalize(item.name) === normalize(name));
            if (existing) {
              existing.topics = [...new Set([...existing.topics,...course.topics])];
              existing.syllabusDate ||= course.examDate;
              existing.code ||= course.code;
              existing.autoDetected ||= Boolean(course.subjectName);
              continue;
            }
            form.courses.push({name, autoDetected:Boolean(course.subjectName),
              code:course.code, topics:course.topics, examDate:course.examDate, syllabusDate:course.examDate, warnings:course.warnings});
          }
          matchDates();
        }
        toast(detected ? `Auto-detected ${detected} subject${detected>1?'s':''} from syllabus.` : 'Syllabus loaded. Review the subject name.');
      }
    });
  });
  document.addEventListener('dragover', event => {
    const zone = event.target.closest('[data-dropzone="answer"]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.add('dragover');
  });
  document.addEventListener('dragleave', event => {
    const zone = event.target.closest('[data-dropzone="answer"]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('dragover');
  });
  document.addEventListener('drop', async event => {
    const zone = event.target.closest('[data-dropzone="answer"]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove('dragover');
    const file = event.dataTransfer?.files?.[0];
    if (file && !busy) await run('Analyzing AI timetable…', () => importAnswerFile(file));
  });
  document.addEventListener('click',async event=>{
    const el = event.target.closest('[data-setup-action]');
    if (!el || busy) return;
    switch (el.dataset.setupAction) {
      case 'remove': form.courses.splice(Number(el.closest('[data-course]').dataset.course),1); matchDates(); render(); break;
      case 'edit': editing=true; error=''; render(); break;
      case 'download-md': {
        const md = pending.masterMarkdown || pending.prompt;
        const blob = new Blob([md], {type:'text/markdown;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = 'studyflow-master-prompt.md';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Downloaded studyflow-master-prompt.md.');
        break;
      }
      case 'copy':
        try { await navigator.clipboard.writeText(pending.masterMarkdown || pending.prompt); toast('Master prompt copied.'); }
        catch { const box=document.querySelector('#prepared-prompt'); box.parentElement.open=true; box.select(); }
        break;
      case 'import': await run('Analyzing AI timetable…',()=>finish('import',{answer})); break;
    }
  });
  function matchedDatesForDocs() {
    const out = [], seen = new Set();
    for (const c of form.courses) {
      for (const row of matchCourseRows(c, dates)) {
        const key = row.date+'|'+row.label;
        if (!seen.has(key)) { seen.add(key); out.push(row); }
      }
    }
    return out;
  }
  async function runOfflineFallback() {
    const daily = Number(form.dailyHours);
    if (!Number.isFinite(daily) || daily < 0.25 || daily > 16) throw new Error('Enter 0.25–16 available hours per day.');
    const [h, m] = form.startTime.split(':').map(Number);
    const endMin = h * 60 + m + Math.round(daily * 60);
    if (endMin > 1440) throw new Error('Choose an earlier start time so your daily study window ends by midnight.');
    const endTime = [Math.floor(endMin / 60), endMin % 60].map(n => String(n).padStart(2,'0')).join(':');
    const latestExam = form.courses.map(c => c.examDate).sort().at(-1);
    const maxEnd = new Date(Date.parse(form.startDate + 'T00:00:00Z') + 89 * 86400000).toISOString().slice(0,10);
    const dayBeforeLatest = new Date(Date.parse(latestExam + 'T00:00:00Z') - 86400000).toISOString().slice(0,10);
    const endDate = dayBeforeLatest < maxEnd ? dayBeforeLatest : maxEnd;
    if (endDate < form.startDate) throw new Error('Exam dates must be after the first study day.');
    const config = {
      startDate: form.startDate, endDate, sessionMinutes: 45, breakMinutes: 10, maxDailyHours: daily, preferredTime: 'balanced', blockedDates: [],
      availability: Array.from({length:7}, (_, day) => ({day, start: form.startTime, end: endTime})),
      subjects: form.courses.map((c, i) => ({
        id: 's'+(i+1), name: c.name.trim(), examDate: c.examDate,
        hours: Math.max(1, Math.round(c.topics.length * 0.75 * 4) / 4),
        priority: 2, difficulty: 2, topics: c.topics,
      })),
    };
    const saved = await api('/api/config', {method:'PUT', body:JSON.stringify(config)});
    const generated = await post('/api/generate', {mode:'engine', promptVersion:'v3'});
    Object.assign(state, saved, generated, {intake:null, availabilityDraft:null, week:monday(generated.plan.sessions[0]?.date || form.startDate)});
    pending = null; form = null; sheet = ''; dates = []; syllabusDocs = [];
    location.hash = 'overview';
    toast('Offline timetable built with the Constraint Engine.');
  }
  document.addEventListener('submit',async event=>{
    if (event.target.id!=='study-setup') return;
    event.preventDefault();
    const choice = event.submitter?.value || 'prompt';
    if (choice === 'offline') {
      await run('Building offline timetable…', runOfflineFallback);
      return;
    }
    const generate = choice === 'generate';
    await run(generate?'Creating your timetable…':'Preparing master .md prompt…',async()=>{
      const documents = (syllabusDocs.length || dates.length) ? {
        syllabi: syllabusDocs,
        datesheet: dates.length ? {filename: sheet || 'datesheet', totalCount: dates.length, matched: matchedDatesForDocs()} : null,
      } : undefined;
      pending = await post('/api/intake/prepare',{...form,dailyHours:Number(form.dailyHours),...(documents ? {documents} : {})});
      state.intake = pending; editing=false; answer='';
      if (generate) await finish('generate',{});
    });
  });
  return {page};
}
