const express=require('express'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const app=express();app.use(express.json({limit:'10mb'}));
const DIR=process.env.DATA_DIR||path.join(__dirname,'data'),FILE=path.join(DIR,'db.json');
const TZ=process.env.TZ||'America/Sao_Paulo',PASS=process.env.APP_PASSWORD;
const PROMPT=fs.readFileSync(path.join(__dirname,'prompt.md'),'utf8');
const uid=()=>crypto.randomBytes(4).toString('hex');
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:TZ});
const ALL=[0,1,2,3,4,5,6];
const DBURL=process.env.DATABASE_URL||process.env.POSTGRES_URL||'';
let pool=null;
if(DBURL){
 let Pool;try{({Pool}=require('pg'))}catch{throw new Error('DATABASE_URL está definida, mas o pacote "pg" não está instalado. Rode: npm install pg')}
 const ssl=process.env.PGSSL==='require'?{rejectUnauthorized:false}:(process.env.PGSSL==='disable'||/railway\.internal|localhost|127\.0\.0\.1/.test(DBURL))?false:{rejectUnauthorized:false};
 pool=new Pool({connectionString:DBURL,ssl,max:5});
 pool.on('error',e=>console.error('[pg]',e.message));
}

// Acesso protegido por senha (usuário qualquer + APP_PASSWORD)
app.use((q,s,n)=>{
  if(!PASS)return s.status(503).send('Defina a variável APP_PASSWORD no Railway.');
  const h=q.headers.authorization||'',p=Buffer.from(h.slice(6),'base64').toString().split(':').slice(1).join(':');
  if(h.startsWith('Basic ')&&p===PASS)return n();
  s.set('WWW-Authenticate','Basic realm="ATLAS"').status(401).send('Acesso restrito');
});

const R=(days,start,end,title,note='')=>({id:uid(),days,start,end,title,note});
const G=title=>({id:uid(),title,horizon:'a definir',status:'desejo',motivation:'',deadline:'',nextAction:'',progress:0});
const P=name=>({id:uid(),name,status:'confirmar',notes:''});
const seed=()=>({routine:[
 R(ALL,'07:00','','Acordar'),R(ALL,'07:10','07:20','Meditação matinal'),R(ALL,'07:20','07:35','Higiene e organização do quarto'),
 R(ALL,'07:35','08:00','Café da manhã'),R(ALL,'08:00','08:15','Planejamento do dia'),R(ALL,'12:30','','Almoço'),
 R(ALL,'16:00','','Lanche'),R(ALL,'19:00','','Jantar'),R(ALL,'21:45','22:00','Meditação noturna'),R(ALL,'22:30','','Deitar'),R(ALL,'23:00','','Dormir'),
 R([1,3,5],'08:30','09:30','Academia'),R([1,3,5],'09:45','10:45','Filosofia'),
 R([1,2],'11:00','11:30','Inglês'),R([4],'09:30','10:00','Inglês'),
 R([2,6],'08:30','09:15','Corrida'),R([2,6],'10:00','10:50','Leitura de obras de arte'),
 R([2,4],'14:30','15:15','Estudos profissionais'),R([4],'10:15','10:45','Oratória'),R([5],'15:00','15:30','Revisão de estudos'),
 R([4,0],'08:30','','Yoga','Confirmar: 08:00 ou 08:30'),R([0],'','','Revisão semanal'),R([0],'','','Lazer e organização da semana seguinte')],
 goals:['Tirar carteira de motorista','Comprar um carro','Rotina consistente de meditação','Praticar yoga','Frequentar academia','Completar a primeira maratona'].map(G),
 projects:['O Atrito / Miu','O Boleto da Dopamina','Citevibe','Identidades visuais e websites','Jogos investigativos brasileiros'].map(P),
 tasks:[],journal:[],checks:{},chat:[],sessions:[]});
// ===== Armazenamento: PostgreSQL (DATABASE_URL) ou arquivo JSON (só para desenvolvimento) =====
// checks: { "AAAA-MM-DD|idDoBloco": 1 (feito) | -1 (não feito) }
const KEYS=['routine','goals','tasks','journal','projects','checks','chat','sessions'];
let db=null;const last={},dirtyDays=new Set();
const readFile=()=>{try{return JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{return null}};
async function loadDb(){
 let fresh=true;
 if(pool){
  await pool.query(`create table if not exists atlas_data(collection text primary key,data jsonb not null,updated_at timestamptz not null default now())`);
  await pool.query(`create table if not exists daily_progress(day date primary key,total int not null default 0,done int not null default 0,missed int not null default 0,focus_seconds int not null default 0,detail jsonb not null default '[]'::jsonb,updated_at timestamptz not null default now())`);
  const r=await pool.query('select collection,data from atlas_data');
  if(r.rows.length){db={};r.rows.forEach(x=>{db[x.collection]=x.data;last[x.collection]=JSON.stringify(x.data)});fresh=false;console.log('[db] carregado do PostgreSQL ('+r.rows.length+' coleções)')}
  else{const f=readFile();db=f||seed();console.log(f?'[db] PostgreSQL vazio: importei o db.json existente':'[db] PostgreSQL vazio: criei os dados iniciais')}
  db.days={};
  const d=await pool.query(`select to_char(day,'YYYY-MM-DD') d,total,done,missed,focus_seconds,detail from daily_progress where day>=current_date-400`);
  d.rows.forEach(x=>db.days[x.d]={total:x.total,done:x.done,missed:x.missed,focus:x.focus_seconds,detail:x.detail});
 }else{
  db=readFile()||seed();db.days=db.days||{};
  console.warn('[db] DATABASE_URL não definida: usando o arquivo '+FILE+' (sem volume, perde tudo a cada deploy)');
 }
 for(const k of KEYS)if(db[k]==null)db[k]=k==='checks'?{}:[];
 if(!db.days)db.days={};
 return fresh;
}
let q0=Promise.resolve();
const save=()=>{q0=q0.then(flush).catch(e=>console.error('[db] erro ao salvar (vou tentar de novo):',e.message));return q0};
async function flush(){
 if(pool){
  for(const k of KEYS){const j=JSON.stringify(db[k]);if(j===last[k])continue;
   await pool.query('insert into atlas_data(collection,data) values($1,$2::jsonb) on conflict (collection) do update set data=excluded.data,updated_at=now()',[k,j]);last[k]=j}
  for(const d of [...dirtyDays]){const x=db.days[d];
   if(x)await pool.query('insert into daily_progress(day,total,done,missed,focus_seconds,detail) values($1::date,$2,$3,$4,$5,$6::jsonb) on conflict (day) do update set total=excluded.total,done=excluded.done,missed=excluded.missed,focus_seconds=excluded.focus_seconds,detail=excluded.detail,updated_at=now()',[d,x.total,x.done,x.missed,x.focus,JSON.stringify(x.detail||[])]);
   dirtyDays.delete(d)}
 }else{
  fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE);
 }
}

// ===== Histórico diário: um "retrato" de cada dia, que não muda quando a rotina é editada depois =====
const addDays=(d,n)=>{const t=new Date(d+'T12:00:00');t.setDate(t.getDate()+n);return t.toLocaleDateString('sv-SE')};
function snap(date){
 if(!date||!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
 const wd=new Date(date+'T12:00:00').getDay(),detail=[];let total=0,done=0,missed=0;
 const st=v=>v===1?'d':v===-1?'m':'p';
 for(const r of db.routine.filter(r=>r.days.includes(wd)).sort((a,b)=>(a.start||'99').localeCompare(b.start||'99'))){
  const v=+db.checks[date+'|'+r.id]||0;total++;if(v===1)done++;else if(v===-1)missed++;detail.push({k:'routine',id:r.id,t:r.title,s:st(v)})}
 for(const t of db.tasks.filter(t=>t.date===date)){
  const v=t.done?1:t.missed?-1:0;total++;if(v===1)done++;else if(v===-1)missed++;detail.push({k:'tasks',id:t.id,t:t.title,s:st(v)})}
 const focus=db.sessions.filter(x=>x.date===date).reduce((a,x)=>a+(+x.seconds||0),0);
 db.days[date]={total,done,missed,focus,detail};dirtyDays.add(date);
}
function snapFor(c,it,old){
 if(c==='routine')snap(today());
 else if(c==='tasks'){[it&&it.date,old&&old.date].filter(Boolean).forEach(snap);if((it&&!it.date)||(old&&!old.date))snap(today())}
 else if(c==='sessions'){const d=(it&&it.date)||(old&&old.date);if(d)snap(d)}
}
function freeze(){const t=today();for(let i=1;i<=3;i++){const d=addDays(t,-i);if(!db.days[d])snap(d)}snap(t)}

const COLS={
 routine:'{title, days:[0-6, 0=domingo] ou "all", start:"HH:MM", end:"HH:MM" (opcional), note}',
 goals:'{title, horizon:curto|medio|longo, status:desejo|compromisso|andamento|concluida, motivation, deadline, nextAction, progress:0-100}',
 tasks:'{title, date:"YYYY-MM-DD", done:boolean, missed:boolean (marcada como NÃO FEITA)}',
 journal:'{date:"YYYY-MM-DD", text}',
 projects:'{name, status:ativo|arquivado|confirmar, notes}',
 sessions:'{kind:routine|tasks, itemId, title, date:"YYYY-MM-DD", start:ISO, seconds, mode:up|down|until, status}'};
function norm(c,it,patch){
 if(c==='routine'){it.days=Array.isArray(it.days)?it.days.map(Number).filter(n=>n>=0&&n<=6):ALL;}
 if(c==='journal'&&!it.date)it.date=today();
 if(c==='goals'&&it.progress!=null)it.progress=+it.progress||0;
 if(c==='tasks'){
  if('done' in it)it.done=!!it.done;if('missed' in it)it.missed=!!it.missed;
  if(patch&&patch.done===true&&patch.missed!==true)it.missed=false;
  if(patch&&patch.missed===true&&patch.done!==true)it.done=false;
 }
 if(c==='sessions'){it.seconds=Math.max(0,Math.min(172800,Math.round(+it.seconds||0)));if(!it.date)it.date=today()}
 return it;
}
const col={type:'string',enum:Object.keys(COLS)};
const tools=[
 {name:'list_items',description:'Lista os itens de uma coleção do site.',input_schema:{type:'object',properties:{collection:col},required:['collection']}},
 {name:'add_item',description:'Cria um item no site. Campos por coleção: '+JSON.stringify(COLS),input_schema:{type:'object',properties:{collection:col,fields:{type:'object'}},required:['collection','fields']}},
 {name:'update_item',description:'Edita campos de um item existente (use o id do estado atual).',input_schema:{type:'object',properties:{collection:col,id:{type:'string'},fields:{type:'object'}},required:['collection','id','fields']}},
 {name:'delete_item',description:'Remove um item pelo id.',input_schema:{type:'object',properties:{collection:col,id:{type:'string'}},required:['collection','id']}}];
function run(name,i){
 const c=i.collection;if(!COLS[c])return'coleção inválida';
 if(name==='list_items')return JSON.stringify(db[c]);
 if(name==='add_item'){const f=i.fields||{};if(f.days==='all')delete f.days;const it=norm(c,{...f,id:uid()},f);db[c].push(it);snapFor(c,it);return'criado id '+it.id;}
 const it=db[c].find(x=>x.id===i.id);if(!it)return'id não encontrado';
 if(name==='update_item'){const f=i.fields||{},old={...it};if(f.days==='all')f.days=ALL;Object.assign(it,f,{id:it.id});norm(c,it,f);snapFor(c,it,old);return'atualizado';}
 db[c]=db[c].filter(x=>x!==it);snapFor(c,null,it);return'removido';
}
function system(){
 const now=new Date(),hoje=today(),dia=now.toLocaleDateString('pt-BR',{timeZone:TZ,weekday:'long'});
 return PROMPT+`\n\nHOJE: ${hoje} (${dia}), fuso ${TZ}. Hora: ${now.toLocaleTimeString('pt-BR',{timeZone:TZ,hour:'2-digit',minute:'2-digit'})}.\nCOLEÇÕES E CAMPOS: ${JSON.stringify(COLS)}\nESTADO ATUAL DO SITE: ${JSON.stringify({routine:db.routine,goals:db.goals,tasks:db.tasks.filter(t=>!t.done||t.date===hoje),projects:db.projects,journal:db.journal.slice(-5)})}`;
}

// Provedores de IA (todos falam o formato OpenAI). Usa o primeiro com chave; se falhar, tenta o próximo.
const PROV={
 gemini:{key:'GEMINI_API_KEY',url:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',model:process.env.GEMINI_MODEL||'gemini-2.5-flash'},
 mistral:{key:'MISTRAL_API_KEY',url:'https://api.mistral.ai/v1/chat/completions',model:process.env.MISTRAL_MODEL||'mistral-large-latest'},
 groq:{key:'GROQ_API_KEY',url:'https://api.groq.com/openai/v1/chat/completions',model:process.env.GROQ_MODEL||'llama-3.3-70b-versatile'},
 cohere:{key:'COHERE_API_KEY',url:'https://api.cohere.ai/compatibility/v1/chat/completions',model:process.env.COHERE_MODEL||'command-a-03-2025'}};
const ORDER=(process.env.AI_ORDER||'gemini,mistral,groq,cohere').split(',').map(x=>x.trim()).filter(x=>PROV[x]&&process.env[PROV[x].key]);
const fnTools=tools.map(t=>({type:'function',function:{name:t.name,description:t.description,parameters:t.input_schema}}));
async function ai(messages){
 if(!ORDER.length)throw new Error('Nenhuma chave de IA configurada (GEMINI_API_KEY, MISTRAL_API_KEY, GROQ_API_KEY ou COHERE_API_KEY).');
 const errs=[];
 for(const n of ORDER){const p=PROV[n];
  try{
   const r=await fetch(p.url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env[p.key]},body:JSON.stringify({model:p.model,messages,tools:fnTools,max_tokens:2000})});
   const j=await r.json().catch(()=>({}));
   const m=j.choices?.[0]?.message;
   if(!r.ok||!m)throw new Error(JSON.stringify(j.error||j).slice(0,200));
   return m;
  }catch(e){errs.push(n+': '+e.message)}
 }
 throw new Error(errs.join(' | '));
}
app.post('/api/chat',async(q,s)=>{
 const text=String(q.body.message||'').trim();if(!text)return s.status(400).json({error:'vazio'});
 const msgs=[{role:'system',content:system()},...db.chat.slice(-30),{role:'user',content:text}];let reply='',changed=false;
 try{
  for(let n=0;n<8;n++){
   const m=await ai(msgs);
   msgs.push({role:'assistant',content:m.content||'',...(m.tool_calls?.length?{tool_calls:m.tool_calls}:{})});
   reply=typeof m.content==='string'?m.content:(m.content||[]).map(b=>b.text||'').join('');
   if(!m.tool_calls?.length)break;
   for(const c of m.tool_calls){let a={};try{a=JSON.parse(c.function.arguments||'{}')}catch{}
    if(c.function.name!=='list_items')changed=true;
    msgs.push({role:'tool',tool_call_id:c.id,name:c.function.name,content:run(c.function.name,a)})}
  }
 }catch(e){await save();return s.status(500).json({error:e.message})}
 db.chat.push({role:'user',content:text},{role:'assistant',content:reply||'Feito.'});db.chat=db.chat.slice(-60);await save();
 s.json({reply,changed});
});
const SINCE=()=>addDays(today(),-120);
// O app recebe só os últimos 120 dias (o banco guarda tudo).
app.get('/api/state',(q,s)=>{const since=SINCE(),checks={},days={};
 for(const k in db.checks)if(k.slice(0,10)>=since)checks[k]=db.checks[k];
 for(const d in db.days)if(d>=since){const{total,done,missed,focus}=db.days[d];days[d]={total,done,missed,focus}}
 s.json({...db,checks,days,sessions:db.sessions.filter(x=>(x.date||'')>=since)});
});
app.get('/api/health',async(q,s)=>{let ok=null;if(pool){try{await pool.query('select 1');ok=true}catch{ok=false}}s.json({ok:1,storage:pool?'postgres':'arquivo',db:ok})});
// Backup completo (inclui todo o histórico) e restauração.
app.get('/api/export',(q,s)=>{s.set('Content-Disposition','attachment; filename="atlas-backup-'+today()+'.json"');s.json(db)});
app.post('/api/import',async(q,s)=>{
 const b=q.body;if(!b||typeof b!=='object'||!Array.isArray(b.routine)||!Array.isArray(b.tasks))return s.status(400).json({error:'arquivo de backup inválido'});
 if(q.query.confirmar!=='1')return s.status(400).json({error:'adicione ?confirmar=1 para substituir TODOS os dados atuais'});
 const nd={days:b.days&&typeof b.days==='object'?b.days:{}};for(const k of KEYS)nd[k]=b[k]!=null?b[k]:(k==='checks'?{}:[]);
 db=nd;for(const k of KEYS)delete last[k];Object.keys(db.days).forEach(d=>dirtyDays.add(d));freeze();await save();s.json({ok:1});
});
app.post('/api/check',async(q,s)=>{
 const k=String(q.body.key||'');if(!/^\d{4}-\d{2}-\d{2}\|.+/.test(k))return s.status(400).json({error:'chave inválida'});
 let v=q.body.state;if(v===undefined||v===null)v=db.checks[k]?0:1;v=+v; // sem "state": alterna (compatível com versões antigas do app)
 if(![1,-1,0].includes(v))return s.status(400).json({error:'estado inválido'});
 if(v)db.checks[k]=v;else delete db.checks[k];
 snap(k.slice(0,10));await save();s.json({ok:1,state:v});
});
const ok=(q,s,n)=>COLS[q.params.c]?n():s.status(404).json({error:'coleção inválida'});
app.post('/api/:c',ok,async(q,s)=>{const it=norm(q.params.c,{...q.body,id:uid()},q.body);db[q.params.c].push(it);snapFor(q.params.c,it);await save();s.json(it)});
app.put('/api/:c/:id',ok,async(q,s)=>{const it=db[q.params.c].find(x=>x.id===q.params.id);if(!it)return s.status(404).json({});const old={...it};Object.assign(it,q.body,{id:it.id});norm(q.params.c,it,q.body);snapFor(q.params.c,it,old);await save();s.json(it)});
app.delete('/api/:c/:id',ok,async(q,s)=>{const old=db[q.params.c].find(x=>x.id===q.params.id);db[q.params.c]=db[q.params.c].filter(x=>x.id!==q.params.id);if(old)snapFor(q.params.c,null,old);await save();s.json({ok:1})});
app.use(express.static(path.join(__dirname,'public')));
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,async()=>{console.log(sig+': salvando antes de sair...');await save();if(pool)await pool.end().catch(()=>{});process.exit(0)});
loadDb().then(async fresh=>{
 if(fresh)Object.keys(db.days).forEach(d=>dirtyDays.add(d));
 freeze();await save();
 setInterval(()=>{freeze();save()},3600e3).unref();
 app.listen(process.env.PORT||3000,()=>console.log('ATLAS no ar ('+(pool?'PostgreSQL':'arquivo')+')'));
}).catch(e=>{console.error('Falha ao iniciar (não vou subir com dados vazios):',e.message);process.exit(1)});
