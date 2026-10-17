const BASE='https://www.chillichess.ir'
const one=async(u,o)=>{const t=performance.now();const r=await fetch(u,{cache:'no-store',...o});await r.arrayBuffer();return Math.round(performance.now()-t)}
const rows=[]
for(let i=0;i<90;i++){
  const s=await one(`${BASE}/favicon.ico`)      // CDN only
  const d=await one(`${BASE}/api/health`)        // + serverless function
  rows.push({s,d}); await new Promise(r=>setTimeout(r,700))
}
const cnt=(k,th)=>rows.filter(r=>r[k]>th).length
// dynamic-minus-static isolates the function's own contribution
const dOnly=rows.filter(r=>r.d>800 && r.s<=800).length
const both=rows.filter(r=>r.d>800 && r.s>800).length
const sOnly=rows.filter(r=>r.s>800 && r.d<=800).length
console.log(`n=${rows.length}`)
console.log(`static >800ms : ${cnt('s',800)}  (network/CDN, no function involved)`)
console.log(`dynamic >800ms: ${cnt('d',800)}`)
console.log(`\n  both slow        : ${both}  <- my network, not the app`)
console.log(`  only dynamic slow: ${dOnly}  <- genuine cold start candidate`)
console.log(`  only static slow : ${sOnly}`)
const dd=rows.map(r=>r.d-r.s).sort((a,b)=>a-b)
console.log(`\ndynamic minus static: p50=${dd[Math.floor(dd.length/2)]}ms p90=${dd[Math.floor(dd.length*.9)]}ms max=${dd[dd.length-1]}ms`)
console.log(dd[Math.floor(dd.length*.9)]<400 ? '\n=> the function adds little beyond network; spikes are mostly network' : '\n=> the function itself is sometimes slow (cold start)')
