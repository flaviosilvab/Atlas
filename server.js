const express=require('express'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const app=express();app.use(express.json({limit:'1mb'}));
const DIR=process.env.DATA_DIR||path.join(__dirname,'data'),FILE=path.join(DIR,'db.json');
const TZ=process.env.TZ||'America/Sao_Paulo',PASS=process.env.APP_PASSWORD;
const PROMPT=fs.readFileSync(path.join(__dirname,'prompt.md'),'utf8');
const uid=()=>crypto.randomBytes(4).toString('hex');
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:TZ});
const ALL=[0,1,2,3,4,5,6];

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
 tasks:[],journal:[],checks:{},chat:[]});
let db;try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{db=seed()}
const save=()=>{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};save();

const COLS={
 routine:'{title, days:[0-6, 0=domingo] ou "all", start:"HH:MM", end:"HH:MM" (opcional), note}',
 goals:'{title, horizon:curto|medio|longo, status:desejo|compromisso|andamento|concluida, motivation, deadline, nextAction, progress:0-100}',
 tasks:'{title, date:"YYYY-MM-DD", done:boolean}',
 journal:'{date:"YYYY-MM-DD", text}',
 projects:'{name, status:ativo|arquivado|confirmar, notes}'};
function norm(c,it){
 if(c==='routine'){it.days=Array.isArray(it.days)?it.days.map(Number).filter(n=>n>=0&&n<=6):ALL;}
 if(c==='journal'&&!it.date)it.date=today();
 if(c==='goals'&&it.progress!=null)it.progress=+it.progress||0;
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
 if(name==='add_item'){const f=i.fields||{};if(f.days==='all')delete f.days;const it=norm(c,{...f,id:uid()});db[c].push(it);return'criado id '+it.id;}
 const it=db[c].find(x=>x.id===i.id);if(!it)return'id não encontrado';
 if(name==='update_item'){const f=i.fields||{};if(f.days==='all')f.days=ALL;Object.assign(it,f,{id:it.id});norm(c,it);return'atualizado';}
 db[c]=db[c].filter(x=>x!==it);return'removido';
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
 }catch(e){save();return s.status(500).json({error:e.message})}
 db.chat.push({role:'user',content:text},{role:'assistant',content:reply||'Feito.'});db.chat=db.chat.slice(-60);save();
 s.json({reply,changed});
});
app.get('/api/state',(q,s)=>s.json(db));
app.post('/api/check',(q,s)=>{const k=q.body.key;if(db.checks[k])delete db.checks[k];else db.checks[k]=1;save();s.json({ok:1})});
const ok=(q,s,n)=>COLS[q.params.c]?n():s.status(404).json({error:'coleção inválida'});
app.post('/api/:c',ok,(q,s)=>{const it=norm(q.params.c,{...q.body,id:uid()});db[q.params.c].push(it);save();s.json(it)});
app.put('/api/:c/:id',ok,(q,s)=>{const it=db[q.params.c].find(x=>x.id===q.params.id);if(!it)return s.status(404).json({});Object.assign(it,q.body,{id:it.id});norm(q.params.c,it);save();s.json(it)});
app.delete('/api/:c/:id',ok,(q,s)=>{db[q.params.c]=db[q.params.c].filter(x=>x.id!==q.params.id);save();s.json({ok:1})});
app.use(express.static(path.join(__dirname,'public')));
app.listen(process.env.PORT||3000,()=>console.log('ATLAS no ar'));
