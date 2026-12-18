import {autoSkip,saveKey} from '../ui/TitleMenu.ts';
import * as T from 'three';
import type { KimukiThreeApp as App } from '../main.ts';
type Mode = 'first'|'replay'|'home';
const key='kimuki.sofa.v1';
const V=T.Vector3;
const ease=(t:number,a:number,b:number)=>T.MathUtils.smoothstep(t,a,b);

export class SofaScene {
  private stage = (()=> {
    try { return localStorage.getItem(saveKey(key)) ?? (localStorage.getItem(saveKey('kimuki_harbor_ward_save_v1')) ? 'old' : 'new'); }
    catch { return 'new'; }
  })();
  private mode?:Mode;
  private time=0;
  private landing=false;
  siren=false;
  private panel=document.createElement('div');
  private line=document.createElement('div');
  private frame?:T.Object3D;
  private remote=new T.Group();
  private readonly remoteRing=new T.Mesh(
    new T.RingGeometry(.112,.136,36),
    new T.MeshBasicMaterial({color:0x7effdf,transparent:true,opacity:.65,side:T.DoubleSide,depthWrite:false})
  );
  private monster?:T.Group;
  private restore=()=>{};
  private resumeFight=this.stage==="fight";
  private app?:App;
  private healPlayed=false;
  private pullPlayed=false;
  private lastFootHalfCycle=-1;
  private save(s:string){ this.stage=s;try { localStorage.setItem(saveKey(key),s); } catch { /* session only */ } }
  private button(label:string,action:()=>void){
    const b=document.createElement('button');
    b.textContent=label;
    b.style.cssText="font:700 13.5px 'Outfit','Inter',system-ui,sans-serif;letter-spacing:.03em;color:#f6f4ef;border:1px solid rgba(92,242,226,0.52);border-left:3px solid #fab243;background:linear-gradient(155deg,rgba(16,24,42,0.92),rgba(9,13,24,0.94));clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));border-radius:4px;padding:9px 18px;margin:6px;cursor:pointer;pointer-events:auto;box-shadow:0 8px 22px rgba(0,0,0,0.48)";
    b.onclick=()=>{
      this.app?.companion.unlockOnFirstGesture();
      action();
    };
    this.panel.append(b);return b;
  }
  // A paper cut, then an unobserved recovery. The same mint color marks HP recovery.
  private readonly sleeve=new T.Group();
  private readonly nick=new T.Mesh(new T.SphereGeometry(.009,12,8),new T.MeshBasicMaterial({color:0xbc4560,depthTest:false}));
  private readonly halo=new T.Mesh(new T.RingGeometry(.8,1,36),new T.MeshBasicMaterial({color:0x89ffe4,transparent:true,depthTest:false,side:T.DoubleSide}));
  private readonly trail=new T.Group();
  private buildSleeve(g:App){
    const paper=new T.Mesh(new T.BoxGeometry(.32,.32,.012),new T.MeshStandardMaterial({color:0x196269}));
    const label=new T.Mesh(new T.CircleGeometry(.108,32),new T.MeshBasicMaterial({color:0xffb45b,side:T.DoubleSide}));
    label.position.z=.008;
    const dot=new T.Mesh(new T.CircleGeometry(.027,16),new T.MeshBasicMaterial({color:0x281631}));
    dot.position.z=.009;
    this.sleeve.add(paper,label,dot);
    this.nick.renderOrder=10;this.halo.renderOrder=11;
    this.nick.material.transparent=true;
    this.trail.add(this.nick,this.halo);
    this.trail.visible=this.sleeve.visible=false;
    g.scene.add(this.trail,this.sleeve);
  }
  private discovery(g:App,t:number,dt:number){
    const rig=g.avatar.sceneRig!,body=g.avatar.root,cam=g.camera;
    const s=(a:number,b:number)=>ease(t,a,b);
    const setBone=(n:Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0],rx:number,ry:number,rz:number)=>{
      const node=rig.humanoid.getNormalizedBoneNode(n);
      if(node)node.rotation.set(rx,ry,rz);
    };
    const inspect=s(2.14,2.62)-s(4.74,5.47);
    const stepIn=s(0,0.16)-s(0.95,1.18);
    const walkToSofa=s(5.25,5.72)-s(8.52,8.96);
    const walk=Math.max(stepIn*0.78,walkToSofa);
    const phase=t*Math.PI*2.4;
    const sw=Math.sin(phase);
    const cw=Math.cos(phase);
    const legSwing=0.62*walk;
    const armSwing=0.44*walk;
    const start=s(0,1.15),turn=s(4.92,5.79),path=s(5.36,8.92);
    const x=2.16-.57*(1-start)-3.76*path;
    const z=.92-.38*(1-start)-2.0*s(5.43,7.57);
    body.position.set(x,12.83+0.042*walk*Math.abs(Math.sin(phase)),z);
    body.rotation.y=.63*(1-start)-2.53*turn+.96*s(6.82,7.72)+1.57*s(8.15,9);

    const halfCycle=Math.floor(phase/Math.PI);
    if(walk>0.25){
      if(this.lastFootHalfCycle>=0 && halfCycle!==this.lastFootHalfCycle){
        g.companion.playFootstepSfx();
      }
      this.lastFootHalfCycle=halfCycle;
    }else{
      this.lastFootHalfCycle=-1;
    }

    const bend=s(.92,1.56)-s(2.13,2.53);
    setBone('hips',0,sw*0.052*walk,cw*0.026*walk);
    setBone('spine',-.22*bend-0.055*walk,-sw*0.065*walk,-cw*0.018*walk);
    setBone('chest',-0.02*walk,-sw*0.075*walk,cw*0.014*walk);
    setBone('head',-.25*start+.25*s(2.84,3.35),-.25*Math.sin(t*4)*(1-start)-.8*s(2.9,3.34)+.8*turn,0);
    setBone('rightHand',0,0,0);
    for(const k of [-1,1] as const){
      const right=k<0;
      setBone(right?'rightUpperLeg':'leftUpperLeg',k*sw*legSwing,0,k*0.02*walk);
      setBone(right?'rightLowerLeg':'leftLowerLeg',-(0.08*walk+Math.max(0,k*cw)*legSwing*0.92),0,0);
      setBone(right?'rightFoot':'leftFoot',walk*(-k*sw*0.22-Math.max(0,-k*cw)*0.18),0,0);
      setBone(right?'rightUpperArm':'leftUpperArm',-k*sw*armSwing+0.10+.78*bend+(right?.59*inspect:0),0,k*1.31);
      setBone(right?'rightLowerArm':'leftLowerArm',0,-k*(.22+.43*bend+(right?1.12*inspect:0)+Math.max(0,-k*sw)*0.32*walk),-k*0.03*walk);
    }
    rig.expressionManager?.setValue('blink',s(2.14,2.19)-s(2.32,2.44));
    rig.update(dt);
    const finger=rig.humanoid.getNormalizedBoneNode('rightIndexDistal')??rig.humanoid.getNormalizedBoneNode('rightHand')!;
    const point=finger.getWorldPosition(new V());
    this.sleeve.visible=t<5.3;
    this.sleeve.position.copy(point).add(new V(.13,-.15,.012));
    this.sleeve.rotation.set(-.13-1.44*s(2.14,2.56),.18,-.05);
    if(t<1.52)this.sleeve.position.lerp(new V(2.22,13.75,1.38),1-s(.9,1.52));
    if(t>2.14)this.sleeve.position.lerp(new V(2.3,13.573,1.58),s(2.14,2.48));
    const heal=s(3.09,4.21);
    if(heal>0.12 && !this.healPlayed){
      this.healPlayed=true;
      g.companion.playHealChimeSfx();
    }
    this.trail.visible=t>2.14&&t<4.38;
    this.trail.position.copy(point);
    this.nick.scale.set(1.42*(1-heal),.46*(1-heal),.56*(1-heal));
    this.nick.rotation.z=-.45;
    this.halo.scale.setScalar(.009+heal*.043);
    this.halo.material.opacity=Math.sin(heal*Math.PI)*.94;
    this.nick.material.color.set(heal>.22?0x8cffe1:0xbd3958);
    this.line.textContent=t<1.42?'Where’d I put it?':t>2.16&&t<3.15?'Ah, crap.':'';
    if(t>=2.87&&t<4.6){
      cam.position.copy(point).add(new V(-.085,.145,.23));cam.lookAt(point);
    }else if(t<5.38){
      cam.position.set(1.13,14.19,2.85);cam.lookAt(2.15,13.91,1.06);
    }else{
      cam.position.set(x-1.18,14.16,z+2.53);cam.lookAt(x,13.73,z);
    }
    this.trail.quaternion.copy(cam.quaternion);
    g.world.update(t,3);g.lighting.update(dt,t,x,13,z);g.renderer.toneMappingExposure=Math.min(.86,g.renderer.toneMappingExposure);
  }


  mount(g:App){
    this.app=g;
    this.buildSleeve(g);
    this.frame=g.scene.getObjectByName('harbor_sun');
    if(this.frame && ['fight','return'].includes(this.stage))this.frame.rotation.z=-.15;
    this.panel.id='sofa-scene';
    this.line.setAttribute('role','status');
    this.panel.style.cssText='position:fixed;inset:0;z-index:9999;pointer-events:none;display:flex;justify-content:center;align-items:center';
    this.line.style.cssText="font:700 clamp(17px,2vw,27px) 'Outfit','Inter',system-ui,sans-serif;color:#f8f6f0;text-shadow:0 2px 10px rgba(0,0,0,0.95),0 0 18px rgba(8,12,24,0.85);position:absolute;bottom:11%;letter-spacing:.02em;text-align:center;max-width:min(88vw,760px)";
    document.body.append(this.panel);
    const block=(ev:Event)=>{
      if(!this.mode)return;
      g.companion.unlockOnFirstGesture();
      if(ev.target instanceof Element && ev.target.closest('#sofa-scene button'))return;
      if(ev instanceof KeyboardEvent && ev.key==='Escape' && this.mode) this.end(g);
      ev.stopImmediatePropagation();
    };
    for(const event of ['pointerdown','mousedown','click','keydown','wheel','touchstart','contextmenu'])window.addEventListener(event,block,true);
    const piece=(w:number,h:number,d:number,x:number,y:number,z:number,color:number)=>{
      const p=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color}));
      p.position.set(x,y,z);this.remote.add(p);
    };
    piece(.079,.029,.198,0,0,0,0x232138);
    piece(.052,.003,.038,0,.016,-.036,0x91e2df);
    piece(.018,.005,.018,-.02,.017,-.077,0xff6260);
    for(const x of [-.018,.018])for(const z of [.012,.04,.068])piece(.021,.005,.012,x,.017,z,0xd9dce6);
    this.remoteRing.rotation.x=-Math.PI/2;
    this.remoteRing.visible=false;
    this.remote.add(this.remoteRing);
    this.remote.position.set(-2,13.278,-.23);
    g.scene.add(this.remote);
    if(this.stage==='new')this.save('new');
    if(this.stage==='return')this.offer(g);
  }
  reset(g:App){this.panel.replaceChildren();this.save('new');this.resumeFight=false;if(this.frame)this.frame.rotation.z=0;}
  get isPlaying(){return Boolean(this.mode);}
  consumeLanding(){const b=this.landing;this.landing=false;return b;}
  victory(g:App){if(this.stage==='fight'){this.save('return');this.offer(g)}}
  private offer(g:App){
    this.panel.style.alignItems='flex-end';this.panel.style.bottom='17%';
    this.button('Head back to the lounge',()=>{this.panel.replaceChildren();g.gotoZone('loft')});
    this.button('Keep exploring',()=>this.panel.replaceChildren());
  }
  play(g:App,mode:Mode){
    this.app=g;
    const rig=g.avatar.sceneRig;
    if(!rig || this.mode)return;

    this.time=0;this.mode=mode;
    this.healPlayed=false;
    this.pullPlayed=false;
    this.lastFootHalfCycle=-1;
    this.siren=false;
    const {root,modelPivot,plumbob,hoverboardGroup,swimRipple,auraGroup}=g.avatar;
    const saved=[root,modelPivot,plumbob,hoverboardGroup,swimRipple,auraGroup,g.camera,this.remote].map(o=>({o,p:o.position.clone(),q:o.quaternion.clone(),v:o.visible}));
    const pose=rig.humanoid.getNormalizedPose();
    const tilt=this.frame?.rotation.z??0;
    const hud=document.getElementById('hud-root')!;
    const old=hud.style.visibility;hud.style.visibility='hidden';
    this.panel.replaceChildren(this.line);this.line.textContent='';
    this.panel.style.cssText+=';bottom:0;align-items:center;pointer-events:auto;background:linear-gradient(#090d1966,transparent 16%,transparent 72%,#090d19cc)';
    this.button('Skip Cutscene [Esc]',()=>this.end(g)).style.cssText+=';position:absolute;right:3%;top:4%';
    this.monster=g.kaiju.introModel.clone();this.monster.visible=false;g.scene.add(this.monster);
    plumbob.visible=hoverboardGroup.visible=swimRipple.visible=auraGroup.visible=false;
    root.rotation.set(0,0,0);modelPivot.rotation.set(0,0,0);modelPivot.position.y=0;
    g.lighting.inCloseup=true;
    const savedAlert=g.lighting.redAlertAmount;
    const exposure=g.renderer.toneMappingExposure;
    g.lighting.redAlertAmount=0;
    this.restore=()=>{
      this.sleeve.visible=this.trail.visible=this.remoteRing.visible=false;
      this.monster?.removeFromParent();this.monster=undefined;
      for(const {o,p,q,v} of saved){o.position.copy(p);o.quaternion.copy(q);o.visible=v}
      rig.humanoid.resetNormalizedPose();rig.humanoid.setNormalizedPose(pose);
      rig.expressionManager?.setValue('happy',0);rig.expressionManager?.setValue('blink',0);
      rig.update(0);hud.style.visibility=old;g.lighting.inCloseup=false;g.lighting.redAlertAmount=savedAlert;g.renderer.toneMappingExposure=exposure;
      if(this.frame)this.frame.rotation.z=mode==='replay'?tilt:mode==='first'?-.15:0;
      this.panel.replaceChildren();this.panel.style.pointerEvents='none';this.panel.style.background='none';
    };
  }
  private end(g:App){
    const mode=this.mode;if(!mode)return;
    this.mode=undefined;this.restore();this.restore=()=>{};
    if(mode==='first'){
      this.save('fight');
      if(g.kaiju.phase==='calm'||g.kaiju.phase==='cleared'){
        this.landing=true;g.kaiju.triggerKaijuNow(0);
      }
      g.triggerOrInterceptKaiju();
      g.showToast('G · Telekinesis    /    F · Pulse blast',4);
    }else if(mode==='home')this.save('done');
    else if(this.stage==='return')this.offer(g);
    this.siren=false;
  }
  public applySitPoseSample(g: App, t: number, dt: number, home = false): void {
    const rig = g.avatar.sceneRig;
    if (!rig) return;
    const step = (a: number, b: number) => ease(t, a, b);
    const sit = home ? step(1.6, 2.6) : step(0, 1.2) - step(15.8, 17.3);
    const reach = home ? step(0.2, 0.8) - step(0.96, 1.6) : step(2, 3.5) - step(5.6, 6.5);
    const lift = home ? step(3, 4) : step(4.35, 5.6) - step(14.7, 15.7);
    const look = home ? 0 : step(1.7, 2.4) - step(6.6, 7.5);
    const bone = (n: Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0]) => rig.humanoid.getNormalizedBoneNode(n)!;
    const setBone = (n: Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0], rx: number, ry: number, rz: number) => {
      const node = rig.humanoid.getNormalizedBoneNode(n);
      if (node) node.rotation.set(rx, ry, rz);
    };
    setBone('hips', 0, 0, 0);
    setBone('chest', 0, 0, 0);
    setBone('leftFoot', 0, 0, 0);
    setBone('rightFoot', 0, 0, 0);
    setBone('rightHand', 0, 0, 0);
    const curl = Math.sin(Math.PI * sit);
    bone('spine').rotation.set(-0.31 * curl + 0.09 * sit - 0.23 * reach, 0, 0);
    bone('head').rotation.set(-0.28 * look - 0.12 * lift - 0.13 * step(12, 13), 0.42 * (step(10, 11) - step(12, 13)) - 0.28 * look, 0);
    for (const side of ['left', 'right'] as const) {
      const k = side === 'left' ? 1 : -1;
      const ext = side === 'right' ? reach : 0;
      bone(side === 'left' ? 'leftUpperLeg' : 'rightUpperLeg').rotation.set(1.53 * sit, 0, -0.095 * k * sit);
      bone(side === 'left' ? 'leftLowerLeg' : 'rightLowerLeg').rotation.set(-1.49 * sit, 0, 0);
      bone(side === 'left' ? 'leftUpperArm' : 'rightUpperArm').rotation.set(0.27 * sit + 0.91 * ext + (side === 'right' ? 0.13 : 0) * lift, 0, k * (1.32 - 0.1 * ext));
      bone(side === 'left' ? 'leftLowerArm' : 'rightLowerArm').rotation.set(0, -k * (0.13 + 0.88 * sit - 0.64 * ext + (side === 'right' ? 0.56 : 0) * lift), 0);
    }
    setBone('rightHand', 1.42 * lift, 0.04 * lift, 0.42 * lift);
    const grab = step(5.35 - (home ? 1.6 : 0), 5.72 - (home ? 1.6 : 0)) * lift;
    for (const name of ['rightIndexProximal', 'rightMiddleProximal', 'rightRingProximal', 'rightLittleProximal'] as const) {
      setBone(name, 0, 0, -0.14 * grab);
    }
    for (const name of ['rightIndexIntermediate', 'rightMiddleIntermediate', 'rightRingIntermediate', 'rightLittleIntermediate'] as const) {
      setBone(name, 0, 0, -0.22 * grab);
    }
    setBone('rightThumbMetacarpal', 0.10 * grab, -0.35 * grab, -0.25 * grab);
    setBone('rightThumbProximal', 0, -0.20 * grab, 0);
    rig.update(dt);
  }

  tick(g:App,dt:number){
    if(!this.mode && this.resumeFight && g.avatar.sceneRig){
      this.resumeFight=false;
      if(g.kaiju.phase==='calm'||g.kaiju.phase==='cleared'){
        this.landing=true;g.kaiju.triggerKaijuNow(0);g.triggerOrInterceptKaiju();
      }
    }
    if(!this.mode && this.stage==='new' && g.avatar.sceneRig){
      this.play(g,'first');
      if(autoSkip())this.end(g);
    }
    if(!this.mode && this.stage==='return' && g.currentZone==='loft' && ['calm','cleared'].includes(g.kaiju.phase)){
      this.play(g,'home');
      if(autoSkip())this.end(g);
    }
    if(!this.mode)return false;
    const home=this.mode==='home';
    this.time+=dt;
    if(!home && this.time<9){this.discovery(g,this.time,dt);return true}
    this.sleeve.visible=this.trail.visible=false;
    g.avatar.root.rotation.y=0;
    const t=this.time-(home?0:9);
    if(t>=(home?6.3:17.6)){this.end(g);return false}
    const rig=g.avatar.sceneRig!;
    const step=(a:number,b:number)=>ease(t,a,b);
    const sit=home?step(1.6,2.6):step(0,1.2)-step(15.8,17.3);
    const reach=home?step(.2,.8)-step(.96,1.6):step(2,3.5)-step(5.6,6.5);
    const lift=home?step(3,4):step(4.35,5.6)-step(14.7,15.7);
    const look=home?0:step(1.7,2.4)-step(6.6,7.5);
    const body=g.avatar.root;
    body.position.set(-1.6,12.83-.285*sit+.012*Math.sin(t*3),-1.08-.43*sit);
    const bone=(n:Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0])=>rig.humanoid.getNormalizedBoneNode(n)!;
    const setBone=(n:Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0],rx:number,ry:number,rz:number)=>{
      const node=rig.humanoid.getNormalizedBoneNode(n);
      if(node)node.rotation.set(rx,ry,rz);
    };
    setBone('hips',0,0,0);
    setBone('chest',0,0,0);
    setBone('leftFoot',0,0,0);
    setBone('rightFoot',0,0,0);
    setBone('rightHand',0,0,0);
    const curl=Math.sin(Math.PI*sit);
    bone('spine').rotation.set(-.31*curl+.09*sit-.23*reach,0,0);
    bone('head').rotation.set(-.28*look-.12*lift-.13*step(12,13),.42*(step(10,11)-step(12,13))-.28*look,0);
    for(const side of ['left','right'] as const){
      const k=side==='left'?1:-1;
      const ext=side==='right'?reach:0;
      bone(side==='left'?'leftUpperLeg':'rightUpperLeg').rotation.set(1.53*sit,0,-.095*k*sit);
      bone(side==='left'?'leftLowerLeg':'rightLowerLeg').rotation.set(-1.49*sit,0,0);
      bone(side==='left'?'leftUpperArm':'rightUpperArm').rotation.set(.27*sit+.91*ext+(side==='right' ? .13 : 0)*lift,0,k*(1.32-.1*ext));
      bone(side==='left'?'leftLowerArm':'rightLowerArm').rotation.set(0,-k*(.13+.88*sit-.64*ext+(side==='right' ? .56 : 0)*lift),0);
    }
    setBone('rightHand',1.42*lift,0.04*lift,0.42*lift);
    const grab=step(5.35-(home?1.6:0),5.72-(home?1.6:0))*lift;
    for (const name of ['rightIndexProximal','rightMiddleProximal','rightRingProximal','rightLittleProximal'] as const){
      setBone(name,0,0,-0.14*grab);
    }
    for (const name of ['rightIndexIntermediate','rightMiddleIntermediate','rightRingIntermediate','rightLittleIntermediate'] as const){
      setBone(name,0,0,-0.22*grab);
    }
    setBone('rightThumbMetacarpal',0.10*grab,-0.35*grab,-0.25*grab);
    setBone('rightThumbProximal',0,-0.20*grab,0);
    rig.expressionManager?.setValue('blink',home?0:Math.max(step(5.94,6)-step(6.07,6.16),step(12,12.25)-step(13.2,13.5)));
    rig.expressionManager?.setValue('happy',.38*(home?step(4,5):step(6.3,7)-step(9.5,10)));
    rig.update(dt);
    if(lift>0.08 && !this.pullPlayed){
      this.pullPlayed=true;
      g.companion.playPsychicPullSfx();
    }
    const handNode=rig.humanoid.getNormalizedBoneNode('rightHand');
    const midProxNode=rig.humanoid.getNormalizedBoneNode('rightMiddleProximal');
    const handPos=handNode?handNode.getWorldPosition(new V()):body.position.clone().add(new V(-0.22,0.85,0.3));
    const palmCenter=midProxNode?handPos.clone().lerp(midProxNode.getWorldPosition(new V()),0.5):handPos.clone();
    this.remote.position.set(-2,13.278,-.23-.085*(home?0:step(4,4.35))).lerp(palmCenter,lift);
    this.remote.position.x+=0.026*lift;
    this.remote.position.y+=.21*Math.sin(lift*Math.PI)+0.020*lift;
    this.remote.position.z+=0.012*lift;
    if(handNode){
      const handQuat=handNode.getWorldQuaternion(new T.Quaternion());
      const palmNormal=new V(0,-1,0).applyQuaternion(handQuat).normalize();
      const fingerDir=new V(1,0,0).applyQuaternion(handQuat).normalize();
      const zAxis=fingerDir.clone().addScaledVector(palmNormal,-fingerDir.dot(palmNormal)).normalize();
      const xAxis=new V().crossVectors(palmNormal,zAxis).normalize();
      const palmMat=new T.Matrix4().makeBasis(xAxis,palmNormal,zAxis);
      const targetQuat=new T.Quaternion().setFromRotationMatrix(palmMat);
      this.remote.quaternion.identity().slerp(targetQuat,lift);
    }else{
      this.remote.rotation.set(-0.63*lift,-0.09*lift,-0.65*lift);
    }
    const ringActive=lift>0.04 && lift<0.96;
    this.remoteRing.visible=ringActive;
    if(ringActive){
      const pulse=Math.sin(lift*Math.PI);
      this.remoteRing.scale.setScalar(0.85+0.25*pulse);
      this.remoteRing.rotation.x=-Math.PI/2+0.12*Math.sin(t*7);
      this.remoteRing.rotation.y=0.12*Math.cos(t*7);
      (this.remoteRing.material as T.MeshBasicMaterial).opacity=0.68*pulse;
    }
    this.line.textContent=home?'':t>1.35&&t<3.6?'Aw, crap. Forgot the remote.':t>6.35&&t<8.96?'Huh. That’s… weird.':t>12.9&&t<15.55?'Aw, crap. I just sat down.':'';
    if(!home && t>=10 && !this.siren){this.siren=true;g.companion.playKaijuSirenSfx()}
    const shake=home?0:step(11,11.09)-step(11.1,12);
    if(this.frame)this.frame.rotation.z=home?-.15*(1-step(.56,1.14)):-.15*step(11,11.2)+.07*shake*Math.sin(29*t);
    const cam=g.camera;
    const cut=!home&&t>=10.38&&t<11.68;
    this.monster!.visible=cut;
    if(cut){
      this.monster!.position.set(2,2.3*(1-step(10.4,11.06)),19.5);
      cam.position.set(3.4,.42+shake*.06*Math.sin(74*t),22.1);cam.lookAt(3,.78,19.6);
    }else if(home&&t<1.48){
      cam.position.set(.96,14.74,-2.58);cam.lookAt(.95,14.88,-4.9);
    }else{
      const close=home?0:step(4.72,6.5)-step(8.7,9.9)+step(11.5,12)-step(14.8,16);
      const table=home?0:step(1.4,2.7)-step(4.55,5.8);
      cam.position.set(-2.32-1.12*table+.33*close,14.11+.42*table-.19*close+shake*.04*Math.sin(60*t),1.04-1.24*close+Math.max(0,1.25-cam.aspect));
      cam.lookAt(-1.65,13.8-.17*table+.085*close+.28*(1-sit),-1.4+.48*table);
    }
    g.world.update(t,cut?20:3);g.lighting.update(dt,t,body.position.x,body.position.y,body.position.z);
    g.renderer.toneMappingExposure=Math.min(g.renderer.toneMappingExposure,1.0);
    return true;
  }
}



