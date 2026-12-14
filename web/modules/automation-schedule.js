/* Readable automation schedules and run times. */
function automationClockLabel(schedule){
  const time=schedule.time||'09:00';
  return schedule.timezone?`${time} · ${schedule.timezone}`:time;
}
function automationScheduleLabel(item){
  const kind=item&&item.schedule_kind||"interval",schedule=item&&item.schedule||{};
  if(kind==="daily")return `每天 ${automationClockLabel(schedule)}`;
  if(kind==="weekly"){
    const labels=["周一","周二","周三","周四","周五","周六","周日"];
    return `${(schedule.weekdays||[]).map(day=>labels[Number(day)]).filter(Boolean).join("、")||"每周"} ${automationClockLabel(schedule)}`;
  }
  const value=Math.max(60,Number(item&&item.interval_sec)||3600);
  if(value%604800===0)return value===604800?"每周":`每 ${value/604800} 周`;
  if(value%86400===0)return value===86400?"每天":`每 ${value/86400} 天`;
  if(value%3600===0)return value===3600?"每小时":`每 ${value/3600} 小时`;
  return value===600?"每 10 分钟":`每 ${Math.round(value/60)} 分钟`;
}
function automationRunTime(value){
  if(!value)return '—';
  const date=new Date(String(value).replace(' ','T'));
  if(Number.isNaN(date.getTime()))return value;
  const english=window.RunTeamsLocale?.language==='en';
  return date.toLocaleString(english?'en':'zh-CN',{
    year:'numeric',month:english?'short':'numeric',day:'numeric',hour:english?'numeric':'2-digit',minute:'2-digit',
    timeZoneName:'shortOffset',...(english?{}:{hourCycle:'h23'})
  });
}
function automationRunTimeMarkup(value){
  return `<time data-automation-run-time="${esc(value||'')}">${esc(automationRunTime(value))}</time>`;
}
function automationListSchedule(item){
  if(window.RunTeamsLocale?.language!=='en')return automationScheduleLabel(item);
  const kind=item.schedule_kind||'interval',schedule=item.schedule||{},time=automationClockLabel(schedule);
  if(kind==='daily')return `Every day at ${time}`;
  if(kind==='weekly'){
    const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    const selected=(schedule.weekdays||[]).map(day=>days[Number(day)]).filter(Boolean);
    return selected.length?`${selected.join(', ')} at ${time}`:`Every week at ${time}`;
  }
  const seconds=Math.max(60,Number(item.interval_sec)||3600);
  const [unit,count]=seconds%604800===0?['week',seconds/604800]:seconds%86400===0?['day',seconds/86400]:seconds%3600===0?['hour',seconds/3600]:['minute',Math.round(seconds/60)];
  return count===1?`Every ${unit}`:`Every ${count} ${unit}s`;
}
