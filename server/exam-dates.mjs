const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const month = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const sep = '[\\s./-]+';
const dates = new RegExp('\\b(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.](?:\\d{4}|\\d{2})|\\d{1,2}(?:st|nd|rd|th)?'+sep+month+sep+'\\d{2,4}|'+month+'\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})\\b','gi');
const weekdayWords = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/gi;
const sessionWords = /\b(?:morning|afternoon|evening|forenoon|fn|an|session|shift|slot)\b/gi;
const timeSpan = /\b\d{1,2}[:.]\d{2}\s*(?:am|pm)?\s*(?:[-–—to]+\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?)?/gi;
const headerNoise = /^(?:page\s+\d+|date\s*(?:,|and|\||\/)?\s*(?:paper|subject|course|time)|s\.?\s*no\.?\b|sr\.?\s*no\.?\b|controller\s+of\s+examinations?|university|school\s+of\b|department\s+of\b|instructions?|note\s*:|[-_=|]+$)/i;

function isoDate(raw) {
  const parts = raw.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g,'$1').split(/[\s,./-]+/);
  let [day, mon, year] = parts;
  if (day.length === 4 && /^\d+$/.test(day)) [year,mon,day] = parts;
  else if (/^[a-z]/.test(day)) [mon,day,year] = parts;
  if (/^[a-z]/.test(mon)) mon = months.indexOf(mon.slice(0,3)) + 1;
  const iso = [year.length === 2 ? '20'+year : year, String(mon).padStart(2,'0'), day.padStart(2,'0')].join('-');
  const time = Date.parse(iso+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(iso+'T') ? iso : null;
}

function isPureDateHeader(line) {
  const stripped = line
    .replace(dates, ' ')
    .replace(timeSpan, ' ')
    .replace(weekdayWords, ' ')
    .replace(sessionWords, ' ')
    .replace(/[\s,:;|()[\]{}\-–—./]+/g, '');
  return stripped.length === 0;
}

export function examDates(text) {
  const rows = [];
  let activeDate = null;
  for (const rawLine of text.split(/\r\n?|\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const matches = [...trimmed.matchAll(dates)];
    if (matches.length) {
      let validInLine = null;
      let added = false;
      for (const match of matches) {
        const date = isoDate(match[0]);
        if (date) {
          validInLine = date;
          if (!isPureDateHeader(trimmed)) {
            rows.push({date, label:trimmed.slice(0,400)});
            added = true;
          }
        }
      }
      activeDate = !added && validInLine ? validInLine : null;
      continue;
    }
    if (activeDate && trimmed.length >= 3 && !headerNoise.test(trimmed)) {
      rows.push({date:activeDate, label:`${activeDate} · ${trimmed}`.slice(0,400)});
    }
  }
  return rows;
}
