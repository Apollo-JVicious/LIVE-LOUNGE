import './title.css';

const campaign='kimuki_harbor_ward_save_v1';
const active='kimuki.activeSlot';
const pref='kimuki.autoSkip';
let slot='original';
export function saveKey(base:string){return slot==='original'?base:base+'.'+slot}
export function autoSkip(){return read(pref)==='yes'}
function read(k:string){try{return localStorage.getItem(k)}catch{return null}}
function list(){
  const ids=['original'];
  try {
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(k?.startsWith(campaign+'.run-'))ids.push(k.slice(campaign.length+1));
    }
  }catch{}
  return ids.flatMap(id=>{
    try{
      const data=JSON.parse(read(id==='original'?campaign:campaign+'.'+id)??'null');
      if(!Number.isFinite(data?.level)||!Number.isFinite(data?.chapterIndex))return [];
      return [{id,level:data.level,chapter:data.chapterIndex+1}];
    }catch{return []}
  });
}

export function titleMenu(start:()=>void){
  const el=document.createElement('main');
  el.id='harbor-title';
  el.innerHTML=`<section aria-label="Main menu">
    <div class="ward"><i></i> AURELIA DEFENSE · ACTION RPG</div>
    <h1>Kimuki</h1><div class="harbor">HARBOR WARD</div>
    <div class="choices">
    <button class="resume">Continue <span>›</span></button>
    <select aria-label="Saved campaigns"></select>
    <button class="fresh">New Game <span>+</span></button>
    </div>
    <label>Cutscenes <select aria-label="Cutscenes"><option value="watch">Play with Skip</option><option value="skip">Auto-skip</option></select></label>
    <p role="status"></p></section>`;
  document.body.append(el);
  const resume=el.querySelector<HTMLButtonElement>('.resume')!;
  const fresh=el.querySelector<HTMLButtonElement>('.fresh')!;
  const choices=el.querySelector('select')!;
  const scenes=el.querySelector<HTMLSelectElement>('label select')!;
  const msg=el.querySelector('p')!;
  const saves=list();
  for(const [i,s] of saves.entries()){
    const label=s.id==='original'?'Original':new Date(Number(s.id.slice(4))).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    choices.add(new Option(label+' · Ch. '+s.chapter+' · Lv. '+s.level,s.id,false,s.id===read(active)));
  }
  resume.disabled=!saves.length;
  choices.hidden=!saves.length;
  scenes.value=autoSkip()?'skip':'watch';
  msg.textContent=saves.length?'New Game keeps your other saves.':'Start a new game to unlock Continue.';
  const launch=(freshGame:boolean)=>{
    const id=freshGame?'run-'+Date.now():choices.value;
    if(!id)return;
    try{
      if(freshGame){
        const name=campaign+'.'+id;
        if(read(name))return;
        localStorage.setItem(name,JSON.stringify({chapterIndex:0,level:1,xp:0}));
        localStorage.setItem('kimuki.sofa.v1.'+id,'new');
      }
      localStorage.setItem(active,id);
      localStorage.setItem(pref,scenes.value==='skip'?'yes':'no');
    }catch{msg.textContent='Browser storage unavailable. Enable storage to save this game.';return}
    slot=id;
    el.remove();
    start();
  };
  resume.onclick=()=>launch(false);fresh.onclick=()=>launch(true);
  (saves.length?resume:fresh).focus();
}
