// Ephemeral per-connection counters. Never store text, annotations, or identifiers.
// Latency includes the provider request and validation, not time waiting in a queue.
const sampleLimit=256;
const ratingKeys=['helpful','falseAlarm','missed'];
function counters() {
  return {requests:0,completed:0,failed:0,measured:0,input:0,hit:0,
    priced:0,min:0,max:0,findings:0,forwarded:0,times:[],
    rated:0,helpful:0,falseAlarm:0,missed:0};
}

function summarize({times,...counts}) {
  const sorted=[...times].sort((a,b)=>a-b);
  const n=sorted.length;
  const cost=counts.priced===counts.requests && counts.priced>0?
    {min:counts.min,max:counts.max}:null;
  const {min,max,...rest}=counts;
  return {...rest,cost,samples:n,
    median:n?(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null,
    p95:n?sorted[Math.ceil(n*.95)-1]:null};
}

export function createCheckUsage() {
  const totals={requests:0,reused:0,measured:0,input:0,hit:0};
  const overall=counters(),groups=new Map(),kinds=new Map(),contexts=new Map();
  // Only reports produced by this meter can affect it. Eviction releases
  // the reference without removing that review from the session totals.
  const receipts=new WeakMap();
  function series(map,name) {
    if (!map.has(name)) map.set(name,counters());
    return map.get(name);
  }
  const breakdown=map=>Object.fromEntries([...map].map(([name,row])=>[name,summarize(row)]));
  function start(trigger,withSources,context='draft') {
    const rows=[overall,series(groups,trigger),series(kinds,withSources?'sources':'basic'),series(contexts,context)];
    for(const row of rows) row.requests++;
    totals.requests++;
    if (trigger!=='manual') totals.automatic=(totals.automatic||0)+1;
    if (withSources) totals.withSources=(totals.withSources||0)+1;
    let closed=false;
    return (usage,report)=>{
      if (closed) return;
      closed=true;
      if (report) receipts.set(report,rows);
      for(const row of rows) {
        if (usage?.hit!=null && usage.input!=null) {
          row.measured++;
          row.input+=usage.input;
          row.hit+=usage.hit;
        }
        if (usage?.cost) {
          row.priced++;
          row.min+=usage.cost.min;
          row.max+=usage.cost.max;
        }
        if (!report) {row.failed++;continue;}
        row.completed++;
        row.findings+=report.issues.filter(issue=>!issue.local).length;
        row.times.push(report.elapsed);
        if (row.times.length>sampleLimit) row.times.shift();
      }
      for (const key of ['measured','input','hit']) totals[key]=overall[key];
    };
  }
  function rate(report,tag,enabled) {
    const rows=receipts.get(report);
    if (!rows || !ratingKeys.includes(tag) || typeof enabled!=='boolean') return;
    const prior=report.ratings || [];
    if (prior.includes(tag)===enabled) return prior;
    const next=enabled ? [...prior,tag] : prior.filter(k=>k!==tag);
    for (const row of rows) {
      row.rated+=Number(!!next.length)-Number(!!prior.length);
      row[tag]+=enabled?1:-1;
    }
    report.ratings=next;
    return next;
  }
  function delivered(report,selected) {
    const rows=receipts.get(report);
    if (!rows) return;
    const picked=new Set(selected.map(row=>row.id));
    const n=report.issues.filter(issue=>!issue.local && picked.has(issue.id)).length;
    for (const row of rows) row.forwarded+=n;
  }
  function summary(details) {
    if (!details) return {...totals};
    return {...totals,...summarize(overall),
      groups:breakdown(groups),kinds:breakdown(kinds),contexts:breakdown(contexts)};
  }
  return {totals,start,rate,delivered,summary};
}
