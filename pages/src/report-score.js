import {attendanceTimeText} from '../public/attendance-time.js';

function stripRepeatedDate(text,date){
  const match=/^(\d{1,2})月(?:(\d{1,2})日)?$/.exec(date);
  const escaped=date.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  let prefix=escaped;
  if(match?.[2]){
    const [,month,day]=match;
    const m=month.length===1?'0?'+month:month;
    const d=day.length===1?'0?'+day:day;
    prefix=m+'(?:月'+d+'日?|[.．]'+d+')(?![0-9])';
  }else if(match)prefix=escaped+'(?![0-9])';
  const repeated=new RegExp('^(?:'+prefix+')[ \\t]*');
  let result=String(text??'').trim();
  while(result && repeated.test(result))result=result.replace(repeated,'');
  return result;
}

export function normalizeReportOriginal(text,occurredOn,monthDay){
  const date=monthDay(occurredOn);
  const detail=stripRepeatedDate(text,date);
  return detail===text.trim()?text:date+detail;
}

function attendanceLabel(kind){
  return kind==='late'?'迟到':kind==='absent'?'旷课':'';
}

function attendanceDescription(text,date,label){
  let description=stripRepeatedDate(text,date);
  while(label&&description.endsWith(label))description=description.slice(0,-label.length).trimEnd();
  return description;
}

export function formatReportAttendance(row,monthDay){
  const label=attendanceLabel(row.kind);
  const date=monthDay(row.occurred_on);
  if(label)return date+attendanceDescription(row.original_text||attendanceTimeText(row.periods),date,label)+label;
  if(row.original_text)return normalizeReportOriginal(row.original_text,row.occurred_on,monthDay);
  return date+attendanceTimeText(row.periods)+'因'+row.reason_text+'请假';
}

export function formatReportScore(score,attendance,monthDay){
  const key=score.submission_id||'';
  if(key.startsWith('attendance:')){
    const record=attendance.find(row=>'attendance:'+row.id===key);
    const marker=/^考勤自动关联：(迟到|旷课)(?:；时间说明：([\s\S]*))?$/.exec(score.source_note||'');
    const kind=record?.kind==='late'?'迟到':record?.kind==='absent'?'旷课':marker?.[1]||score.reason_name;
    const description=record?attendanceTimeText(record.periods):marker?.[2];
    const date=monthDay(score.occurred_on);
    return date+attendanceDescription(description,date,kind)+kind+score.score_tenths/10;
  }
  if(score.original_text)return normalizeReportOriginal(score.original_text,score.occurred_on,monthDay);
  return monthDay(score.occurred_on)+score.reason_name+(score.source_note?'（'+score.source_note+'）':'')+(score.score_tenths>0?'+':'')+score.score_tenths/10;
}
