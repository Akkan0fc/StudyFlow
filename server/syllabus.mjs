import {examDates} from './exam-dates.mjs';
import {providerFromEnv, publicProvider, requestProvider} from './provider.mjs';
import {spawn, execFile} from 'node:child_process';
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec = promisify(execFile);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const cleanHeader = line => line.trim().replace(/^#{1,6}\s+/, '').replace(/\*\*|__/g, '').trim();
const unitPattern = /^(?:unit|module|chapter)\s+[\divxlc]+\b/i;
const codeLinePattern = /^([a-z]{2,6}[- ]?\d{2,4}[a-z]?)\s*[:–—-]\s*(.+)$/i;
const nonCodePrefix = /^(?:unit|module|chapter|week|lecture|session|topic|part|page|semester|sem|year|term)\b/i;
function splitInlineCode(raw) {
  const inline = raw.match(/^(.*?)\s*[(\[]\s*([a-z]{2,6}[- ]?\d{2,4}[a-z]?)\s*[)\]]\s*$/i);
  if (inline && inline[1].trim()) return {name:inline[1].trim(), code:inline[2].trim().toUpperCase()};
  return {name:raw.trim(), code:''};
}
// Prefer a labelled course title over the document heading (often a university name).
function syllabusTitle(lines) {
  const header = lines.slice(0, 40).map(cleanHeader);
  const label = /^(?:(?:course|subject|paper)\s+(?:name|title|[\divxlc]+)\b\s*[:–—-]?\s*|(?:course|subject|paper)\s*[:–—-]\s*)(.*)$/i;
  const generic = /^(?:syllabus|course outline|course content|topics?|credits?|semester|course code|subject code|paper code|course outcomes?|course objectives?|learning outcomes?|prerequisites?|pre-requisites?|textbooks?|references?|assessment|evaluation|grading|department|faculty|school|university|institute|programme|program|curriculum|academic year|b\.?tech\b|m\.?tech\b|b\.?sc\b|m\.?sc\b|b\.?c\.?a\b|m\.?c\.?a\b|b\.?b\.?a\b|m\.?b\.?a\b|b\.?e\.?\b|degree\b|page\s*\d|table of contents)\b/i;
  const usable = name => name && name.length <= 120 && /\p{L}/u.test(name) && !generic.test(name) && !unitPattern.test(name);
  for (const [index, line] of header.entries()) {
    const match = line.match(label);
    if (!match) continue;
    let end = index;
    if (!match[1]) {
      while (end + 1 < header.length && !header[end + 1]) end++;
      end++;
    }
    const raw = match[1] || header[end];
    if (usable(raw) && !label.test(raw)) return {...splitInlineCode(raw), start:index, end};
  }
  for (const [index, line] of header.entries()) {
    if (nonCodePrefix.test(line)) continue;
    const match = line.match(codeLinePattern);
    if (match && usable(match[2])) {
      const parsed = splitInlineCode(match[2]);
      return {name:parsed.name, code:parsed.code || match[1].trim().toUpperCase(), start:index, end:index};
    }
  }
  for (const [index, line] of header.entries()) {
    const match = line.match(/^(?:syllabus|course outline)\s*(?:for\s+|[:–—-]\s*)(.+)$/i)
      || line.match(/^(.+?)\s+(?:[-–—:]\s*)?(?:syllabus|course outline)$/i);
    if (match && usable(match[1])) return {...splitInlineCode(match[1]), start:index, end:index};
  }
  const first = header.findIndex(line => line && !generic.test(line));
  const raw = header[first];
  const after = header.slice(first + 1).filter(Boolean).slice(0, 4);
  if (usable(raw) && !/^[-*•\d]/.test(raw) && !/\b(?:university|college|institute)\b/i.test(raw) &&
      (/^#{1,2}\s/.test(lines[first].trim()) || after.some(line => unitPattern.test(line) ||
        /^(?:syllabus|course outline|course code|subject code|credits?|exam(?:ination)?\s+date)\b/i.test(line)))) {
    return {...splitInlineCode(raw), start:first, end:first};
  }
}
export function topicCandidates(text) {
  const warnings=[],topics=[],seen=new Set();
  for(let line of text.replace(/\r/g,'').split(/\n|[;•●]/)) {
    line=line.trim().replace(/^\s*(?:[-*–▪]\s*|\d+(?:\.\d+)*[.)]?\s+|[a-z][.)]\s+)/i,'').replace(/^#{1,6}\s*/,'');
    if(/^(?:syllabus|course (?:outline|content|code|title|name|outcomes|objectives)|(?:subject|paper)\s+(?:code|title|name)|references|textbooks|assessment|evaluation|credits|page\s*\d|total hours|learning outcomes|prerequisites?|pre-requisites?|semester\b|academic year\b|department of\b|school of\b)\b/i.test(line))continue;
    line=line.replace(/^(?:unit|module|chapter)\s+[\divxlc]+\s*[:–—.-]?\s*/i,'').replace(/\s*\(\d+\s*(?:hours?|hrs?|lectures?)\)\s*$/i,'').trim();
    if(line.length<3 || /^[-\d\s/]+$/.test(line))continue;
    if(line.length>200){warnings.push('Some long lines need editing; only their first 200 characters were suggested.');line=line.slice(0,200);}
    const key=line.toLowerCase();if(!seen.has(key)){seen.add(key);topics.push(line);}
  }
  if(topics.length>50)warnings.push('More than 50 topics were found. Review the first 50, or import separate subjects.');
  return {topics:topics.slice(0,50),warnings:[...new Set(warnings)]};
}
const imageMime = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp'};
function validImage(ext, data) {
  if (ext === 'png') return data.length >= 8 && data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (ext === 'jpg' || ext === 'jpeg') return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (ext === 'webp') return data.length >= 12 && data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP';
  return false;
}
async function renderPdfPngs(data) {
  const dir = await mkdtemp(join(tmpdir(), 'studyflow-ai-ocr-'));
  try {
    const pdfPath = join(dir, 'doc.pdf');
    await writeFile(pdfPath, data);
    await exec('pdftoppm', ['-png', '-r', '160', '-f', '1', '-l', '6', pdfPath, join(dir, 'page')], {timeout: 15000});
    const pages = (await readdir(dir)).filter(f => f.startsWith('page-') && f.endsWith('.png')).sort();
    return Promise.all(pages.map(async p => ({mimeType:'image/png', filename:p, base64:(await readFile(join(dir, p))).toString('base64')})));
  } catch {
    return [];
  } finally {
    await rm(dir, {recursive:true, force:true}).catch(() => {});
  }
}
async function ocrWithProvider({data, ext, base64, filename, kind, provider, env, fetchImpl}) {
  const settings = provider || (env ? providerFromEnv(env) : null);
  if (!settings || !publicProvider(settings).configured) return '';
  let attachments = [];
  if (ext === 'pdf') {
    attachments = settings.protocol === 'chat-completions'
      ? await renderPdfPngs(data)
      : [{mimeType:'application/pdf', filename, base64}];
  } else if (imageMime[ext]) {
    attachments = [{mimeType:imageMime[ext], filename, base64}];
  }
  if (!attachments.length) return '';
  const instructions = 'You perform verbatim OCR transcription. Read the attached document and return only the extracted plain text, keeping each table row, course code, subject name, topic, or exam date cleanly on its own line. Do not summarize or add commentary.';
  const input = kind === 'dates'
    ? 'Transcribe all exam dates, course codes, subject names, and timings from this date sheet, one entry per line.'
    : 'Transcribe all course codes, subject titles, exam dates, and syllabus topics from this document verbatim, one item per line.';
  try {
    const res = await requestProvider({provider:settings, env, fetchImpl, instructions, input, structured:false, maxOutputTokens:8000, attachments});
    return res.rawOutput || '';
  } catch {
    return '';
  }
}
export async function extractSyllabus({filename,base64,kind='syllabus',provider,env,fetchImpl}={}) {
  if(typeof filename!=='string'||!filename.trim()||filename.length>240)throw fail('Choose a syllabus file with a short filename.');
  const ext=filename.toLowerCase().match(/\.(pdf|docx|txt|md|csv|png|jpe?g|webp)$/)?.[1];
  if(!ext || (ext==='csv' && kind!=='dates'))throw fail('Use a PDF, DOCX, TXT, Markdown, or image syllabus.');
  if(typeof base64!=='string'||!base64.length||base64.length>7_000_000)throw fail('Upload a non-empty file up to 5 MB.',413);
  if(base64.length%4 || /[^A-Za-z0-9+/=]/.test(base64))throw fail('The file encoding is invalid. Select the file again.');
  const data=Buffer.from(base64,'base64');if(!data.length||data.length>5*1024*1024)throw fail('Upload a non-empty file up to 5 MB.',413);
  if(data.toString('base64')!==base64)throw fail('The file encoding is invalid. Select the file again.');
  if(ext==='pdf'&&!data.subarray(0,1024).includes(Buffer.from('%PDF-')))throw fail('This file is not a readable PDF.',422);
  if(imageMime[ext]&&!validImage(ext,data))throw fail('This file is not a readable image.',422);
  if(ext==='docx')validateZip(data);
  let text;
  if(['txt','md','csv'].includes(ext)) {
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{throw fail('Save the text syllabus as UTF-8 and try again.',422);}
  } else text=await parseDocument(data,ext,kind);
  text=text.replace(/\0/g,'').trim();
  if(text.length<5 && (ext==='pdf' || imageMime[ext])) {
    text=(await ocrWithProvider({data,ext,base64,filename:filename.split(/[\\/]/).at(-1),kind,provider,env,fetchImpl})).replace(/\0/g,'').trim();
  }
  if(text.length<5)throw fail('No readable text was found. Scanned PDFs and images need OCR first (connect Gemini, Claude, or OpenAI in AI settings for automatic OCR, or install Tesseract locally), or upload a text-based PDF, DOCX, TXT, or CSV.',422);
  if(text.length>100000)throw fail('The extracted syllabus exceeds 100,000 characters. Upload a smaller subject section.',413);
  if (kind === 'dates') return {dates:examDates(text), text};
  const filenameOnly = filename.split(/[\\/]/).at(-1);
  const lines = text.split(/\r\n?|\n/);
  const explicitHeading = /^[#*\s]*(?:course|subject|paper)\s*(?:(?:name|title|[\divxlc]+)\b\s*[:–—-]?|[:–—-])/i;
  const isCodeHeading = line => !nonCodePrefix.test(cleanHeader(line)) && codeLinePattern.test(cleanHeader(line)) && Boolean(syllabusTitle([line]));
  const markdownHeading = /^#\s+(.+)/;
  const subHeading = /^##\s+(.+)/;
  const isCourseStart = lines.some(line => explicitHeading.test(line))
    ? line => explicitHeading.test(line)
    : lines.some(isCodeHeading)
      ? isCodeHeading
      : lines.some(line => markdownHeading.test(line) && syllabusTitle([line]))
        ? line => markdownHeading.test(line) && Boolean(syllabusTitle([line]))
        : line => subHeading.test(line) && Boolean(syllabusTitle([line]));
  const sections = [];
  let section = [], hasHeader = false;
  for (const line of lines) {
    if (isCourseStart(line)) {
      if (hasHeader) { sections.push(section); section = []; }
      else section = section.filter(prev => /\b(?:course|subject|paper)\s+code\b/i.test(prev));
      hasHeader = true;
    }
    section.push(line);
  }
  sections.push(section);
  const examLinePattern = /\b(?:exam(?:ination)?\s+date\b|date of exam\b|(?:final|mid[- ]?term|end[- ]?term)?\s*exam(?:ination)?\s*[:–-])/i;
  const courses = sections.map(lines => {
    const title = syllabusTitle(lines);
    const content = lines.filter((line, i) => !(title && i >= title.start && i <= title.end)
      && !/^\s*(?:exam(?:ination)?\s+date\b|date of exam\b|(?:final|mid[- ]?term|end[- ]?term)?\s*exam(?:ination)?\s*[:–-])/i.test(line)).join('\n');
    const examLines = lines.filter(line => examLinePattern.test(line));
    const dates = [...new Set(examDates(examLines.join('\n')).map(row => row.date))];
    const code = title?.code || lines.join('\n').match(/\b(?:course|subject|paper)\s+code\s*[:–-]?\s*([a-z]{2,}[- ]?\d[\w-]*)/i)?.[1] || '';
    return {subjectName:title?.name || '', code, examDate:dates.length===1 ? dates[0] : '', ...topicCandidates(content)};
  });
  return {filename:filenameOnly, text, ...courses[0], courses,
    warnings:['Review the suggested topics: headings, references and wrapped PDF lines may need editing.', ...courses[0].warnings]};
}
function validateZip(data) {
  // Inspect central-directory size declarations before handing DOCX to the parser.
  let end=-1;for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--)if(data.readUInt32LE(i)===0x06054b50){end=i;break;}
  if(end<0)throw fail('This file is not a readable DOCX document.',422);
  const count=data.readUInt16LE(end+10);let at=data.readUInt32LE(end+16),size=0,document=false;
  if(count>2000||data.readUInt16LE(end+4)!==0)throw fail('The DOCX archive is too complex.',413);
  for(let n=0;n<count;n++){
    if(at+46>data.length||data.readUInt32LE(at)!==0x02014b50)throw fail('The DOCX archive is damaged.',422);
    size+=data.readUInt32LE(at+24);const len=data.readUInt16LE(at+28),extra=data.readUInt16LE(at+30),comment=data.readUInt16LE(at+32);
    if(size>30*1024*1024)throw fail('The DOCX expands beyond the 30 MB limit. Remove embedded media.',413);
    if(data.subarray(at+46,at+46+len).toString()==='word/document.xml')document=true;
    at+=46+len+extra+comment;
  }
  if(!document)throw fail('The archive does not contain a Word document.',422);
}
function parseDocument(data,ext,kind) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--max-old-space-size=256',fileURLToPath(new URL('./syllabus-worker.mjs',import.meta.url))],{stdio:['pipe','pipe','ignore'],windowsHide:true});
    child.stdout.setEncoding('utf8');
    let output='',settled=false;
    function finish(error,value){if(settled)return;settled=true;clearTimeout(timer);child.kill();error?reject(error):resolve(value);}
    const timer=setTimeout(()=>finish(fail('This document took too long to read. Upload a smaller subject section.',422)),25000);
    child.stdout.on('data',chunk=>{output+=chunk.toString('utf8');if(output.length>1_000_000)finish(fail('The extracted syllabus is too large. Upload a smaller section.',413));});
    child.on('error',()=>finish(fail('The document reader could not start. Try a TXT syllabus.',422)));
    child.stdin.on('error',()=>{});
    child.on('close',()=>{if(settled)return;try{const result=JSON.parse(output);finish(result.error?fail(result.error,422):null,result.text);}catch{finish(fail('The document could not be read. Try a smaller unencrypted PDF, DOCX or TXT.',422));}});
    child.stdin.end(JSON.stringify({ext,kind,base64:data.toString('base64')}));
  });
}
