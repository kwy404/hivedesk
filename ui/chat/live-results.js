// Live, interactive results inside an answer: charts, tables, calculators, diagrams and small apps run in a
// sandboxed frame right under the code block that describes them. The frame has scripts but no access to the
// app (no same origin, no network: a strict Content-Security-Policy), so a mini app the model wrote cannot reach
// the person's chats, files or the engine. liveDoc() is pure (tested in node); enhanceLive() adds the frames.
//
// Blocks the model writes (the "Interactive" tool asks for them; any answer may have them):
//   ```chart    {"type":"bar"|"line"|"pie","title":"...","labels":["a","b"],"series":[{"name":"...","values":[1,2]}]}
//   ```table    CSV with a header line (or a JSON array of objects): sortable, with a filter box
//   ```calc     {"title":"...","inputs":[{"id":"p","label":"Price","value":100}],"outputs":[{"label":"Total","formula":"p*1.1"}]}
//   ```diagram  one arrow per line: "Start -> Read the data: first", or mermaid style "A[Start] --> B[End]"
//   ```html / ```svg   a mini app or a drawing

export const LIVE_KINDS = ['chart', 'table', 'calc', 'diagram', 'mermaid', 'html', 'svg'];

/** The instructions the "Interactive" tool adds to a question. */
export const LIVE_HINT = 'When a chart, table, calculator, diagram or small app helps, add it as a fenced block: '
  + '```chart with JSON {"type":"bar|line|pie","title","labels":[...],"series":[{"name","values":[...]}]}, '
  + '```table with CSV, ```calc with JSON {"title","inputs":[{"id","label","value"}],"outputs":[{"label","formula"}]} (formulas in JavaScript using the input ids), '
  + '```diagram with one "A -> B: label" per line, or ```html with a complete small app (inline CSS and JavaScript, no external files).';

const RUNTIME = `
const D=JSON.parse(document.getElementById('d').textContent);const K=D.kind;const root=document.getElementById('r');
const h=(t,a={},...k)=>{const e=document.createElement(t);for(const[x,v]of Object.entries(a))x==='text'?e.textContent=v:e.setAttribute(x,v);for(const c of k)if(c!=null)e.append(c);return e};
const S='http://www.w3.org/2000/svg';const s=(t,a={},txt)=>{const e=document.createElementNS(S,t);for(const[x,v]of Object.entries(a))e.setAttribute(x,v);if(txt!=null)e.textContent=txt;return e};
const fmt=(n)=>typeof n==='number'?(Math.abs(n)>=1000?n.toLocaleString():String(Math.round(n*1000)/1000)):String(n);
const COLORS=['var(--ac)','var(--c2)','var(--c3)','var(--c4)','var(--c5)'];
function err(m){root.replaceChildren(h('p',{class:'err',text:m}))}
function chart(c){let labels=c.labels||[],series=c.series||[];if(Array.isArray(c.data)){labels=c.data.map(x=>x.label??x.name??x.x);series=[{name:c.title||'',values:c.data.map(x=>Number(x.value??x.y))}]}
series=series.map(x=>({name:x.name||'',values:(x.values||x.data||[]).map(Number)}));if(!labels.length||!series.length)return err(D.L.bad);
const W=560,H=300,P=40;const svg=s('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':c.title||''});
if(c.title)root.append(h('h3',{text:c.title}));
if(c.type==='pie'){const v=series[0].values;const tot=v.reduce((a,b)=>a+Math.max(0,b),0)||1;let a0=-Math.PI/2;v.forEach((x,i)=>{const a1=a0+2*Math.PI*Math.max(0,x)/tot;const r=110,cx=150,cy=150;const p=s('path',{d:'M'+cx+','+cy+' L'+(cx+r*Math.cos(a0))+','+(cy+r*Math.sin(a0))+' A'+r+','+r+' 0 '+((a1-a0)>Math.PI?1:0)+' 1 '+(cx+r*Math.cos(a1))+','+(cy+r*Math.sin(a1))+' Z',fill:COLORS[i%5],stroke:'var(--bg)'});p.append(s('title',{},labels[i]+': '+fmt(x)));svg.append(p);svg.append(s('text',{x:300,y:40+i*22,fill:'var(--fg)'},labels[i]+' '+Math.round(x/tot*100)+'%'));svg.append(s('rect',{x:282,y:29+i*22,width:12,height:12,fill:COLORS[i%5]}));a0=a1});root.append(svg);return}
const all=series.flatMap(x=>x.values).filter(Number.isFinite);const max=Math.max(0,...all),min=Math.min(0,...all),span=(max-min)||1;const y=v=>H-P-(v-min)/span*(H-2*P);
svg.append(s('line',{x1:P,y1:y(0),x2:W-10,y2:y(0),stroke:'var(--line)'}));for(let i=0;i<=4;i++){const v=min+span*i/4;svg.append(s('text',{x:4,y:y(v)+4,fill:'var(--mut)','font-size':'11'},fmt(v)))}
const n=labels.length,bw=(W-P-10)/n;labels.forEach((l,i)=>svg.append(s('text',{x:P+bw*i+bw/2,y:H-P+16,fill:'var(--mut)','font-size':'11','text-anchor':'middle'},String(l).slice(0,14))));
series.forEach((ser,k)=>{if(c.type==='line'){const pts=ser.values.map((v,i)=>(P+bw*i+bw/2)+','+y(v)).join(' ');svg.append(s('polyline',{points:pts,fill:'none',stroke:COLORS[k%5],'stroke-width':2.5}));ser.values.forEach((v,i)=>{const d=s('circle',{cx:P+bw*i+bw/2,cy:y(v),r:4,fill:COLORS[k%5]});d.append(s('title',{},labels[i]+': '+fmt(v)));svg.append(d)})}
else{const w=bw*0.8/series.length;ser.values.forEach((v,i)=>{const r=s('rect',{x:P+bw*i+bw*0.1+w*k,y:Math.min(y(v),y(0)),width:Math.max(1,w-2),height:Math.abs(y(v)-y(0)),fill:COLORS[k%5],rx:2});r.append(s('title',{},labels[i]+': '+fmt(v)));svg.append(r)})}});
root.append(svg);if(series.length>1)root.append(h('p',{class:'lg'},...series.map((x,k)=>h('span',{style:'--c:'+COLORS[k%5]},h('i'),x.name))))}
function parseCsv(t){const rows=[];for(const line of t.split(/\\r?\\n/)){if(!line.trim())continue;const out=[];let cur='',q=false;const sep=line.includes('\\t')?'\\t':(line.split(';').length>line.split(',').length?';':',');for(let i=0;i<line.length;i++){const ch=line[i];if(q){if(ch==='"'&&line[i+1]==='"'){cur+='"';i++}else if(ch==='"')q=false;else cur+=ch}else if(ch==='"')q=true;else if(ch===sep){out.push(cur.trim());cur=''}else cur+=ch}out.push(cur.trim());rows.push(out)}return rows}
function table(src){let rows;try{const j=JSON.parse(src);if(Array.isArray(j)&&j.length&&typeof j[0]==='object'){const cols=Object.keys(j[0]);rows=[cols,...j.map(o=>cols.map(c=>o[c]??''))]}}catch{}rows=rows||parseCsv(src);if(rows.length<2)return err(D.L.bad);
const head=rows[0],body=rows.slice(1);let sortBy=-1,dir=1;const num=v=>{const x=Number(String(v).replace(/[^0-9,.-]/g,'').replace(',','.'));return Number.isFinite(x)&&/\\d/.test(v)?x:null};
const filter=h('input',{type:'search',placeholder:D.L.filter,'aria-label':D.L.filter});const tb=h('tbody');const paint=()=>{const f=filter.value.toLowerCase();let r=body.filter(x=>x.join(' ').toLowerCase().includes(f));if(sortBy>=0)r=[...r].sort((a,b)=>{const x=num(a[sortBy]),y=num(b[sortBy]);return(x!=null&&y!=null?x-y:String(a[sortBy]).localeCompare(String(b[sortBy])))*dir});tb.replaceChildren(...r.map(x=>h('tr',{},...head.map((_,i)=>h('td',{text:x[i]??''})))))};
const th=head.map((c,i)=>{const b=h('button',{type:'button',text:c});b.onclick=()=>{dir=sortBy===i?-dir:1;sortBy=i;paint()};return h('th',{},b)});filter.oninput=paint;root.append(filter,h('div',{class:'tw'},h('table',{},h('thead',{},h('tr',{},...th)),tb)));paint()}
function calc(c){if(c.title)root.append(h('h3',{text:c.title}));const ins=(c.inputs||[]).filter(x=>/^[A-Za-z_]\\w*$/.test(x.id||''));const out=h('div',{class:'out'});const form=h('div',{class:'ins'});
const vals={};ins.forEach(x=>{const i=h('input',{type:'number',value:String(x.value??0),step:'any',id:'i_'+x.id});i.oninput=run;form.append(h('label',{for:'i_'+x.id,text:x.label||x.id}),i);vals[x.id]=i});
const fns=(c.outputs||[]).map(o=>{try{return{label:o.label||'',f:new Function(...ins.map(x=>x.id),'Math','return ('+String(o.formula||'0')+')')}}catch{return{label:o.label||'',f:null}}});
function run(){out.replaceChildren(...fns.map(o=>{let v;try{v=o.f?o.f(...ins.map(x=>Number(vals[x.id].value)),Math):D.L.bad}catch{v=D.L.bad}return h('p',{},h('span',{text:o.label}),h('b',{text:fmt(v)}))}))}
root.append(form,out);run()}
function diagram(src){const edges=[];const name={};for(const raw of src.split(/\\r?\\n|;/)){const l=raw.trim();if(!l||/^(graph|flowchart)\\b/i.test(l))continue;const pm=/^(.+?)\\s*-+>+\\s*\\|([^|]*)\\|\\s*(.+)$/.exec(l);const m=pm||/^(.+?)\\s*-+>+\\s*(.+?)(?::\\s*(.+))?$/.exec(l);if(!m)continue;let a,b,lab;if(pm){a=m[1];lab=m[2]||'';b=m[3]}else{a=m[1];b=m[2];lab=m[3]||''}
const node=x=>{const k=/^\\s*([\\w-]+)\\s*[\\[({]+(.+?)[\\])}]+\\s*$/.exec(x);if(k){name[k[1]]=k[2];return k[1]}return x.trim()};edges.push([node(a),node(b),lab.trim()])}
if(!edges.length)return err(D.L.bad);const ids=[...new Set(edges.flatMap(e=>[e[0],e[1]]))];const lvl={};ids.forEach(i=>lvl[i]=0);for(let k=0;k<ids.length;k++)for(const[a,b]of edges)if(lvl[b]<=lvl[a]&&lvl[a]<ids.length)lvl[b]=lvl[a]+1;
const rows={};ids.forEach(i=>(rows[lvl[i]]=rows[lvl[i]]||[]).push(i));const L=Object.keys(rows).length;const BW=150,BH=40,GX=30,GY=50;const maxN=Math.max(...Object.values(rows).map(r=>r.length));const W=Math.max(300,maxN*(BW+GX)),H=L*(BH+GY);
const pos={};Object.entries(rows).forEach(([l,r])=>r.forEach((id,i)=>pos[id]={x:(W-r.length*(BW+GX))/2+i*(BW+GX)+GX/2,y:Number(l)*(BH+GY)+10}));
const svg=s('svg',{viewBox:'0 0 '+W+' '+H,role:'img'});const defs=s('defs');const mk=s('marker',{id:'a',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto'});mk.append(s('path',{d:'M0,0 L10,5 L0,10 z',fill:'var(--mut)'}));defs.append(mk);svg.append(defs);
for(const[a,b,lab]of edges){const p=pos[a],q=pos[b];const x1=p.x+BW/2,y1=p.y+BH,x2=q.x+BW/2,y2=q.y;svg.append(s('path',{d:'M'+x1+','+y1+' C'+x1+','+(y1+GY/2)+' '+x2+','+(y2-GY/2)+' '+x2+','+y2,fill:'none',stroke:'var(--mut)','marker-end':'url(#a)'}));if(lab)svg.append(s('text',{x:(x1+x2)/2+4,y:(y1+y2)/2,fill:'var(--mut)','font-size':'11'},lab))}
for(const id of ids){const p=pos[id];svg.append(s('rect',{x:p.x,y:p.y,width:BW,height:BH,rx:6,fill:'var(--card)',stroke:'var(--ac)'}));svg.append(s('text',{x:p.x+BW/2,y:p.y+BH/2+4,'text-anchor':'middle',fill:'var(--fg)','font-size':'12'},String(name[id]||id).slice(0,22)))}root.append(svg)}
try{if(K==='chart')chart(JSON.parse(D.src));else if(K==='table')table(D.src);else if(K==='calc')calc(JSON.parse(D.src));else diagram(D.src)}catch(e){err(D.L.bad)}
const post=()=>parent.postMessage({hdLive:D.id,height:document.documentElement.scrollHeight},'*');new ResizeObserver(post).observe(document.body);post();
`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The document of the sandboxed frame for one block.
 * @param {string} kind one of LIVE_KINDS
 * @param {string} src the block's text
 * @param {{ id?: string, colors?: Record<string, string>, labels?: { bad?: string, filter?: string } }} [o]
 */
export function liveDoc(kind, src, o = {}) {
  const c = { bg: '#ffffff', fg: '#1d1f23', mut: '#5b616b', line: '#dfe2e6', card: '#f6f7f8', ac: '#3b6fd8', c2: '#d9822b', c3: '#2f9e6f', c4: '#b5487a', c5: '#7a6bd1', ...(o.colors || {}) };
  const vars = Object.entries(c).map(([k, v]) => `--${k}:${String(v).replace(/[;{}<>]/g, '')}`).join(';');
  const csp = kind === 'html' || kind === 'svg'
    ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"
    : "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";
  const base = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<style>:root{${vars};color-scheme:light dark}html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}`
    + 'body{padding:12px}svg{width:100%;height:auto;display:block}h3{margin:0 0 8px;font-size:15px}.err{color:var(--mut)}'
    + 'input{font:inherit;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:6px;padding:6px 8px;max-width:100%;box-sizing:border-box}'
    + '.tw{overflow:auto;margin-top:8px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left}'
    + 'th button{all:unset;cursor:pointer;font-weight:600}th button:focus-visible{outline:2px solid var(--ac)}'
    + '.ins{display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;max-width:420px}.out p{display:flex;justify-content:space-between;max-width:420px;border-bottom:1px solid var(--line);padding:6px 0;margin:0}'
    + '.lg span{display:inline-flex;align-items:center;gap:4px;margin-right:12px}.lg i{width:10px;height:10px;border-radius:2px;background:var(--c)}</style>';
  const post = `<script>new ResizeObserver(()=>parent.postMessage({hdLive:${JSON.stringify(String(o.id || ''))},height:document.documentElement.scrollHeight},'*')).observe(document.documentElement)</script>`;
  // A whole page from the model goes inside our body: the parser drops its own html, head and body tags and
  // keeps its styles and scripts, so the policy above always comes first.
  if (kind === 'html') return `<!doctype html><html><head>${base}</head><body>${String(src).replace(/<!doctype[^>]*>/i, '')}${post}</body></html>`;
  if (kind === 'svg') return `<!doctype html><html><head>${base}</head><body>${String(src).replace(/<script[\s\S]*?<\/script>/gi, '')}${post}</body></html>`;
  const data = JSON.stringify({ kind: kind === 'mermaid' ? 'diagram' : kind, src: String(src), id: String(o.id || ''), L: { bad: o.labels?.bad || 'This result could not be drawn.', filter: o.labels?.filter || 'Filter' } }).replace(/</g, '\\u003c');
  return `<!doctype html><html><head>${base}</head><body><div id="r"></div><script type="application/json" id="d">${data}</script><script>${RUNTIME}</script></body></html>`;
}

let seq = 0;
let listening = false;
const frames = new Map();

/** The theme colors of the page for the frame (so a chart follows light and dark). */
function themeColors(el) {
  const cs = getComputedStyle(el);
  const v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return { bg: v('--cx-bg', '#fff'), fg: v('--cx-text', '#1d1f23'), mut: v('--cx-muted', '#5b616b'), line: v('--cx-line', '#dfe2e6'), card: v('--cx-panel', '#f6f7f8'), ac: v('--cx-accent', '#3b6fd8') };
}

/**
 * Adds a live result under every block of a known kind in an answer's body (once per block).
 * @param {HTMLElement} body the .cx-body of an answer
 * @param {{ t: (k: string) => string, auto?: boolean }} o auto: show at once (charts, tables, calculators and
 *   diagrams always do; html and svg wait for a click on "Run")
 */
export function enhanceLive(body, o) {
  if (!listening && typeof window !== 'undefined') {
    listening = true;
    window.addEventListener('message', (e) => {
      const f = e.data && typeof e.data.hdLive === 'string' ? frames.get(e.data.hdLive) : null;
      if (f && e.source === f.contentWindow && Number(e.data.height) > 0) f.style.height = `${Math.min(900, Math.ceil(Number(e.data.height)) + 4)}px`;
    });
  }
  for (const pre of body.querySelectorAll('pre[data-lang]')) {
    const kind = String(pre.dataset.lang || '').toLowerCase();
    if (!LIVE_KINDS.includes(kind)) continue;
    const box = pre.closest('.cx-code') || pre;
    if (box.nextElementSibling?.classList.contains('cx-live')) continue;
    const src = pre.textContent || '';
    const wrap = document.createElement('div');
    wrap.className = 'cx-live';
    const show = () => {
      const id = `lv${++seq}`;
      const f = document.createElement('iframe');
      f.className = 'cx-live-frame';
      f.setAttribute('sandbox', 'allow-scripts');
      f.setAttribute('title', o.t('cx.live.title'));
      f.setAttribute('loading', 'lazy');
      f.srcdoc = liveDoc(kind, src, { id, colors: themeColors(body), labels: { bad: o.t('cx.live.bad'), filter: o.t('cx.live.filter') } });
      frames.set(id, f);
      wrap.replaceChildren(f);
      // the code stays one click away
      box.classList.add('cx-code-folded');
    };
    if (kind === 'html' || kind === 'svg') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cx-btn cx-btn-s cx-live-run';
      b.textContent = o.t('cx.live.run');
      b.addEventListener('click', show);
      wrap.append(b);
    } else show();
    box.after(wrap);
  }
}
