// Frame-perfect recording of the invitation: the page runs on a virtual clock
// (timers, requestAnimationFrame, CSS animations and transitions), so every frame is
// captured exactly 1/FPS apart, however long the machine takes to render it.
// Usage: node record.js <index.html> <out.mp4>   (needs playwright-core and ffmpeg-static)
const {chromium}=require('playwright-core');
const fs=require('fs'),path=require('path'),{spawn,execFileSync}=require('child_process');
const ffmpeg=require('ffmpeg-static');
const SRC=path.resolve(process.argv[2]),OUT=path.resolve(process.argv[3]),LIMIT=+process.argv[4]||Infinity;
const FPS=60,DT=1000/FPS,W=360,H=780,DPR=3;
const CHROME=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));

const SHIM=`(()=>{
  let vt=0;const T0=Date.now();const timers=new Map();let tid=1,rafs=[],rid=1;
  window.__vt=()=>vt;performance.now=()=>vt;Date.now=()=>T0+vt;
  window.setTimeout=(fn,ms,...a)=>{const id=tid++;timers.set(id,{t:vt+Math.max(0,+ms||0),fn,a});return id};
  window.setInterval=(fn,ms,...a)=>{const id=tid++,iv=Math.max(4,+ms||0);timers.set(id,{t:vt+iv,fn,a,iv});return id};
  window.clearTimeout=window.clearInterval=id=>{timers.delete(id)};
  window.requestAnimationFrame=fn=>{const id=rid++;rafs.push({id,fn});return id};
  window.cancelAnimationFrame=id=>{rafs=rafs.filter(r=>r.id!==id)};
  const T=new WeakMap();
  const running=a=>{try{if(!(a instanceof CSSAnimation))return true;const ef=a.effect,el=ef&&ef.target;if(!el)return true;const cs=getComputedStyle(el,ef.pseudoElement||null);const n=cs.animationName.split(',').map(s=>s.trim()),st=cs.animationPlayState.split(',').map(s=>s.trim());const i=Math.max(0,n.indexOf(a.animationName));return (st[i%st.length]||'running')==='running'}catch(e){return true}};
  const sync=dt=>{for(const a of document.getAnimations()){if(!T.has(a)){T.set(a,0);try{a.pause()}catch(e){}}else if(running(a))T.set(a,T.get(a)+dt);try{a.currentTime=T.get(a)}catch(e){}}};
  window.__step=dt=>{const end=vt+dt;
    for(;;){let b=null,bid=0;for(const [id,t] of timers)if(t.t<=end&&(!b||t.t<b.t)){b=t;bid=id}
      if(!b)break;vt=Math.max(vt,b.t);if(b.iv)b.t+=b.iv;else timers.delete(bid);try{typeof b.fn==='function'&&b.fn(...b.a)}catch(e){console.error(e)}}
    vt=end;const rs=rafs;rafs=[];for(const r of rs){try{r.fn(vt)}catch(e){console.error(e)}}
    sync(dt);};
  window.__smooth=(y,d)=>{const y0=scrollY,t0=performance.now();const s=t=>{const k=Math.min(1,(t-t0)/d),e=k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;scrollTo(0,y0+(y-y0)*e);if(k<1)requestAnimationFrame(s)};requestAnimationFrame(s)};
  addEventListener('DOMContentLoaded',()=>{const st=document.createElement('style');st.textContent='.__t{position:fixed;z-index:99999;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.75),rgba(255,255,255,.35));border:2px solid rgba(184,137,47,.85);box-shadow:0 3px 12px rgba(0,0,0,.25);pointer-events:none}.__t.tap{animation:__tap .75s ease-out forwards}.__t.out{animation:__out .35s ease-out forwards}@keyframes __tap{0%{transform:scale(.4);opacity:0}25%{transform:scale(.85);opacity:1}100%{transform:scale(1.5);opacity:0}}@keyframes __out{to{transform:scale(1.4);opacity:0}}';document.head.appendChild(st)});
  let fg=null;
  window.__touch=(x,y)=>{const e=document.createElement('div');e.className='__t tap';e.style.left=x+'px';e.style.top=y+'px';document.body.appendChild(e);setTimeout(()=>e.remove(),900)};
  window.__finger=(x,y,on)=>{if(on){if(!fg){fg=document.createElement('div');fg.className='__t';document.body.appendChild(fg)}fg.style.left=x+'px';fg.style.top=y+'px'}else if(fg){const e=fg;fg=null;e.className='__t out';setTimeout(()=>e.remove(),400)}};
})();`;

(async()=>{
  const b=await chromium.launch({executablePath:CHROME,headless:true,args:['--hide-scrollbars','--force-color-profile=srgb']});
  const ctx=await b.newContext({viewport:{width:W,height:H},deviceScaleFactor:DPR,isMobile:true,hasTouch:true});
  await ctx.addInitScript(SHIM);
  const p=await ctx.newPage();
  p.on('pageerror',e=>console.error('page error:',e.message));
  const cdp=await ctx.newCDPSession(p);
  const tmpV=OUT.replace(/\.mp4$/,'')+'.video.mp4';
  const enc=spawn(ffmpeg,['-y','-loglevel','error','-f','image2pipe','-framerate',String(FPS),'-c:v','mjpeg','-i','-',
    '-vf','scale=1080:2340:flags=lanczos,format=yuv420p','-c:v','libx264','-preset','slow','-crf','17','-profile:v','high','-r',String(FPS),'-movflags','+faststart',tmpV],{stdio:['pipe','inherit','inherit']});
  let frames=0,tapFrame=0;const t0=Date.now();
  const shot=async()=>{
    const r=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:94,optimizeForSpeed:true});
    const buf=Buffer.from(r.data,'base64');if(!enc.stdin.write(buf))await new Promise(r=>enc.stdin.once('drain',r));
    frames++;if(frames%300===0)console.log(`frame ${frames} (${(frames/FPS).toFixed(1)}s video, ${((Date.now()-t0)/frames).toFixed(0)} ms/frame)`);
  };
  const step=async()=>{await p.evaluate(dt=>window.__step(dt),DT);await shot()};
  const hold=async ms=>{for(let i=0,n=Math.round(ms/DT);i<n&&frames<LIMIT;i++)await step()};
  const scrollToEl=async(sel,off,ms)=>{await p.evaluate(([sel,off,ms])=>{const y=Math.min(document.documentElement.scrollHeight-innerHeight,document.querySelector(sel).getBoundingClientRect().top+scrollY+off);window.__smooth(y,ms)},[sel,off,ms]);await hold(ms)};
  const center=async sel=>{const r=await p.locator(sel).boundingBox();return [r.x+r.width/2,r.y+r.height/2,r]};
  const tap=async(x,y)=>{await p.evaluate(([x,y])=>window.__touch(x,y),[x,y]);await hold(120);await p.mouse.click(x,y)};
  const drag=async(x,y,dx,dy,n)=>{await p.evaluate(([x,y])=>window.__finger(x,y,1),[x,y]);await step();await p.mouse.move(x,y);await p.mouse.down();
    for(let i=1;i<=n;i++){const k=i/n,e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2,X=x+dx*e,Y=y+dy*e;await p.mouse.move(X,Y);await p.evaluate(([x,y])=>window.__finger(x,y,1),[X,Y]);await step()}
    await p.mouse.up();await p.evaluate(()=>window.__finger(0,0,0));};

  await p.goto('file:///'+SRC.replace(/\\/g,'/'),{waitUntil:'domcontentloaded'});
  // 1. loader, then the box
  for(let i=0;i<FPS*15;i++){await step();if(await p.evaluate(()=>document.querySelector('#intro.ready')!==null))break}
  await hold(2400);
  // 2. tap the box
  const [bx,by]=await center('#bx');tapFrame=frames+7;await tap(bx,by-10);
  await hold(11800);
  // 3. save the date: pull the tassel
  await scrollToEl('#save',-6,2200);await hold(900);
  const [tx,ty]=await center('#tas');await drag(tx,ty-12,0,135,46);
  await hold(3400);
  await scrollToEl('#cd',-330,1700);await hold(2600);
  // 4. festivities carousel: swipe through
  await scrollToEl('#festS',0,2300);await hold(1500);
  for(let i=0;i<4;i++){const [cx,cy]=await center('#fest');await drag(cx+90,cy,-170,0,16);await hold(1800)}
  // 5. our story
  await scrollToEl('#storyS',-6,2300);await hold(1300);
  for(let i=0;i<3;i++){const [cx,cy]=await center('#story');await drag(cx+90,cy,-170,0,16);await hold(2000)}
  // 6. reception, location, closing
  await scrollToEl('#recS',-24,2300);await hold(3900);
  await scrollToEl('#locS',-6,2300);await hold(5400);
  await scrollToEl('#closeS',100000,2800);await hold(5200);
  enc.stdin.end();await new Promise(r=>enc.on('close',r));
  await b.close();
  const secs=frames/FPS,tapAt=tapFrame/FPS;
  console.log(`captured ${frames} frames = ${secs.toFixed(2)} s; box tapped at ${tapAt.toFixed(2)} s; ${((Date.now()-t0)/1000).toFixed(0)} s wall time`);
  // SONG=<audio file> [SONG_START=<seconds into the song>] uses a real song; otherwise the synthesised demo music
  const SONG=process.env.SONG,SS=+process.env.SONG_START||0;
  const wav=OUT.replace(/\.mp4$/,'')+'.music.wav';if(!SONG)writeMusic(wav,secs,tapAt);
  const ms=Math.round((tapAt+.15)*1000);
  const ain=SONG?['-ss',String(SS),'-i',SONG]:['-i',wav];
  const af=SONG?`adelay=${ms}|${ms},afade=t=in:st=${(tapAt+.15).toFixed(2)}:d=2.5,apad,afade=t=out:st=${(secs-3).toFixed(2)}:d=3`:`afade=t=out:st=${(secs-2.5).toFixed(2)}:d=2.5`;
  execFileSync(ffmpeg,['-y','-loglevel','error','-i',tmpV,...ain,'-vf',`fade=t=in:st=0:d=0.6:color=0xefe9df,fade=t=out:st=${(secs-1.4).toFixed(2)}:d=1.4:color=0xf5f1ea`,'-c:v','libx264','-preset','slow','-crf','17','-profile:v','high','-pix_fmt','yuv420p',
    '-af',af,'-t',secs.toFixed(3),'-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',OUT],{stdio:'inherit'});
  fs.unlinkSync(tmpV);if(!SONG)fs.unlinkSync(wav);
  console.log('wrote',OUT);
})().catch(e=>{console.error(e);process.exit(1)});

/* Same demo music as the page: raag Bhupali on a plucked (Karplus-Strong) string, tanpura drone, hall reverb */
function writeMusic(file,secs,tapAt){
  const sr=44100,n=Math.ceil(secs*sr),L=new Float32Array(n),Rr=new Float32Array(n);
  let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const ks=(f,dur,decay,bright)=>{const m=Math.floor(sr*dur),p=Math.round(sr/f),b=new Float32Array(m);let lp=0,mx=0;for(let i=0;i<=p;i++){lp+=((rnd()*2-1)-lp)*bright;b[i]=lp}for(let i=p+1;i<m;i++)b[i]=decay*.5*(b[i-p]+b[i-p-1]);for(let i=0;i<m;i++)mx=Math.max(mx,Math.abs(b[i]));const fi=Math.floor(sr*.004);for(let i=0;i<m;i++)b[i]=b[i]/mx*(i<fi?i/fi:1);return b};
  const NOTES=[261.63,293.66,329.63,392,440,523.25,587.33,659.25,783.99];
  const PHR=[4,-1,5,4,3,-1,2,-1,3,4,3,2,0,-1,-1,-1,2,3,4,-1,5,-1,6,5,4,-1,3,-1,2,-1,-1,-1,5,6,7,-1,6,5,4,-1,5,-1,4,3,2,-1,3,-1,4,3,2,0,1,-1,2,-1,0,-1,-1,-1,-1,-1,-1,-1];
  const mel=NOTES.map(f=>ks(f,2.6,.9965,.55)),tan=[98,130.81,130.81,65.41].map(f=>ks(f,4.5,.9993,.35));
  const add=(buf,t,v,pan)=>{const i0=Math.floor(t*sr),gl=v*Math.cos((pan+1)*Math.PI/4),gr=v*Math.sin((pan+1)*Math.PI/4);for(let j=0;j<buf.length&&i0+j<n;j++){L[i0+j]+=buf[j]*gl;Rr[i0+j]+=buf[j]*gr}};
  const start=tapAt+.15,st=60/72/2;
  for(let k=0,t=start;t<secs;k++,t+=st){const x=PHR[k%PHR.length];if(x>=0)add(mel[x],t,.5,.15)}
  for(let k=0,t=start-.1;t<secs;k++,t+=.82)add(tan[k%4],t,.26,-.2);
  // Freeverb-style hall
  const rev=(inp,sp)=>{const combs=[1116,1188,1277,1356,1422,1491,1557,1617].map(d=>({b:new Float32Array(d+sp),i:0,f:0})),aps=[556,441,341,225].map(d=>({b:new Float32Array(d+sp),i:0})),out=new Float32Array(n);
    for(let s=0;s<n;s++){const x=inp[s]*.015;let y=0;for(const c of combs){const o=c.b[c.i];c.f=o*.8+c.f*.2;c.b[c.i]=x+c.f*.86;c.i=(c.i+1)%c.b.length;y+=o}for(const a of aps){const o=a.b[a.i];a.b[a.i]=y+o*.5;a.i=(a.i+1)%a.b.length;y=o-y}out[s]=y}return out};
  const wl=rev(L,0),wr=rev(Rr,23);
  const out=Buffer.alloc(44+n*4);out.write('RIFF',0);out.writeUInt32LE(36+n*4,4);out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(2,22);out.writeUInt32LE(sr,24);out.writeUInt32LE(sr*4,28);out.writeUInt16LE(4,32);out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(n*4,40);
  for(let s=0;s<n;s++){const t=s/sr,g=t<tapAt?0:Math.min(.75,(t-tapAt)/4*.75);const l=(L[s]*.8+wl[s]*1.1)*g*.62,r=(Rr[s]*.8+wr[s]*1.1)*g*.62;out.writeInt16LE(Math.max(-1,Math.min(1,l))*32767|0,44+s*4);out.writeInt16LE(Math.max(-1,Math.min(1,r))*32767|0,46+s*4)}
  fs.writeFileSync(file,out);
}
