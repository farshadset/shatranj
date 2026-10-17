const BASE='https://www.chillichess.ir'
const one=async(url,opts)=>{const t=performance.now();const r=await fetch(url,{cache:'no-store',...opts});await r.arrayBuffer();return Math.round(performance.now()-t)}
// static CDN asset = no serverless function. dynamic = one.
const STATIC=`${BASE}/favicon.ico`, DYN=`${BASE}/api/health`
for(let i=0;i<6;i++){await one(STATIC);await one(DYN)}
const rows=[]
const N=150, GAP=1200
for(let i=0;i<N;i++){
  // interleave so both see the same network conditions
  const s=await one(STATIC); const d=await one(DYN)
  rows.push({t:Date.now(),s,d})
  await new Promise(r=>setTimeout(r,GAP))
}
const stat=(k)=>{const v=rows.map(r=>r[k]).sort((a,b)=>a-b);return{min:v[0],p50:v[Math.floor(v.length/2)],p90:v[Math.floor(v.length*.9)],max:v[v.length-1]}}
console.log(`samples=${rows.length} over ${Math.round(rows.length*GAP/1000)}s, 1 gap=${GAP}ms`)
for(const k of ['s','d']){
  const q=stat(k)
  const slow=rows.filter(r=>r[k]>800).length
  console.log(`${k==='s'?'STATIC cdn ':'DYNAMIC fn '} min=${q.min} p50=${q.p50} p90=${q.p90} max=${q.max}  >800ms: ${slow} (${(100*slow/rows.length).toFixed(1)}%)`)
}
// did they spike together? (same-moment network trouble)
const sSlow=new Set(rows.map((r,i)=>r.s>800?i:-1).filter(i=>i>=0))
const dSlow=rows.map((r,i)=>r.d>800?i:-1).filter(i=>i>=0)
const both=dSlow.filter(i=>sSlow.has(i)).length
console.log(`\ndynamic-slow moments: ${dSlow.length}   of which static-also-slow: ${both}`)
console.log(both===0 ? '=> spikes are NOT network: they are the function (cold start)' : '=> some spikes are shared network trouble')
console.log('\ndynamic spike timestamps (ms gap since previous spike):')
let prev=null
for(const i of dSlow){ const now=rows[i].t; console.log(`  ${prev?Math.round((now-prev)/1000)+'s after previous':'first'}  (dyn=${rows[i].d} static=${rows[i].s})`); prev=now }
