"use strict";
function readMusicXML(xml,file){
  if(/<!ENTITY/i.test(xml))throw Error("外部实体");
  const doc=new DOMParser().parseFromString(xml,"application/xml");
  if(doc.querySelector("parsererror,backup,forward,chord,grace,transpose")||doc.querySelectorAll("score-partwise > part").length!==1)
    throw Error("需要单声部实音谱");
  const rows=[];
  let divisions=1,key=0,meter="4/4",r;
  const text=(el,q)=>el.querySelector(q)?.textContent.trim();
  const bars=Array.from(doc.querySelectorAll("part > measure"));
  if(!bars.length||bars.length>300)throw Error("请分段导入");
  for(const [j,bar] of bars.entries()){
    divisions=Number(text(bar,"divisions")||divisions);
    key=Number(text(bar,"fifths")??key);
    if(text(bar,"beats"))meter=text(bar,"beats")+"/"+text(bar,"beat-type");
    if(!(divisions>0)||!Number.isInteger(key)||Math.abs(key)>7||!Array.from($("meter").options).some(o=>o.value===meter))
      throw Error("不支持的拍号或调号");
    const items=Array.from(bar.querySelectorAll("note"));
    if(!r||r.key!==key||r.meter!==meter||r.count>=3||r.notes.length+items.length>28){
      r={key,meter,count:0,notes:[],fit:[[100,10]],l:0,r:800,g:10,y:100};
      rows.push(r);
    }
    const active={};
    for(const [i,el] of items.entries()){
      const rest=!!el.querySelector("rest");
      const letter=text(el,"step"),oct=Number(text(el,"octave")),alt=Number(text(el,"alter")||0);
      const step=rest?4:oct*7+"CDEFGAB".indexOf(letter)-30;
      if(!rest&&(!letter||!"CDEFGAB".includes(letter)||!Number.isInteger(step)||step< -10||step>24||![-1,0,1].includes(alt)))
        throw Error("超出音域");
      const tuple=Number(text(el,"actual-notes")||0);
      const len=12*Number(text(el,"duration"))/divisions*(tuple===3?1.5:tuple===5?1.25:1);
      const snapped=Score.lengths.find(([n])=>Math.abs(n-len)<.035)?.[0];
      if(![0,3,5].includes(tuple)||!snapped||(snapped===60&&!rest))throw Error("不支持的时值");
      const n={step,rest,cut:i===0&&r.count>0,len:snapped,tuple,tie:!!el.querySelector('tie[type="start"]')};
      if(!rest&&Score.alter(n,key,active)!==alt){n.acc=alt;active[step]=alt}
      r.notes.push(n);
    }
    if(!items.length)throw Error("空小节");
    r.count++;
  }
  const piece=text(doc,"work-title")||file.name.replace(/\.[^.]+$/,"");
  return {id:"xml-"+file.name+file.size+file.lastModified,name:file.name,piece:piece.slice(0,100),
    digital:true,w:800,h:200,key:rows[0].key,meter:rows[0].meter,rows,firstBar:Number(bars[0].getAttribute("number"))||1};
}

// Keep one local recording per starting page. Only restore when the material matches.
function takeStore(id,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("xianyin.audio",1);
    req.onerror=()=>reject(req.error);
    req.onupgradeneeded=()=>req.result.createObjectStore("takes");
    req.onsuccess=()=>{
      const conn=req.result;
      const tx=conn.transaction("takes",value===undefined?"readonly":"readwrite");
      const store=tx.objectStore("takes");
      const op=value===undefined?store.get(id):value===null?store.delete(id):store.put(value,id);
      tx.oncomplete=()=>{conn.close();resolve(op.result)};
      tx.onabort=()=>{conn.close();reject(tx.error)};
    };
  });
}
function removeAudio(p){return takeStore(p.id,null).catch(()=>toast("本地录音清除失败"))}
$("scale").onclick=()=>{
  const p={id:"scale-d",name:"音阶",piece:"D 大调音阶",digital:true,w:800,h:200,key:2,meter:"4/4",firstBar:1,
    rows:[{key:2,meter:"4/4",fit:[[100,10]],l:0,r:800,g:10,y:100,done:true,
      notes:[-1,0,1,2,3,4,5,6,5,4,3,2,1,0,-1].map((step,i)=>({step,len:i===14?24:12,cut:i>0&&i%4===0}))}]};
  pages.push(p);save(p);openPage(p);
};

(()=>{
  const studio=$("studio"),player=$("player"),feedback=$("feedback");
  const detector=PitchDetector.forFloat32Array(2048);
  const now=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-")};
  function logDay(day){
    try{return JSON.parse(localStorage.getItem("practice-"+day)||'{"sessions":[],"note":""}')}
    catch{return {sessions:[],note:""}}
  }
  function saveDay(day,value){
    try{localStorage.setItem("practice-"+day,JSON.stringify(value));return true}
    catch{toast("当前环境不支持本地保存");return false}
  }
  function loadDay(){
    const d=logDay($("practiceDate").value);
    $("sessions").textContent=d.sessions.join("\n")||"当天暂无记录";
    $("memo").value=d.note;
  }
  $("diary").onclick=()=>{$("practiceDate").value=now();loadDay();$("journal").showModal()};
  $("practiceDate").onchange=loadDay;
  $("saveDay").onclick=()=>{
    const day=$("practiceDate").value;if(!day)return;
    const d=logDay(day);d.note=$("memo").value;
    if(saveDay(day,d))$("journal").close();else $("sessions").textContent="当前环境无法保存";
  };
  $("clearDay").onclick=()=>{if(confirm("清空当天练习记录和笔记？")&&saveDay($("practiceDate").value,{sessions:[],note:""}))loadDay()};

  let ctx,stream,rec,interval,clicker,url,loop,targets=[],glyphs=[],tools=false,session=0,fromBar=1,focusRows=null,barSources=[],playToken=0;
  const val=(id,lo,hi)=>Math.max(lo,Math.min(hi,Number($(id).value)));
  const bpm=()=>val("tempo",30,240),a4=()=>val("reference",400,480);
  function audio(){
    if(!ctx)ctx=new AudioContext();
    if(ctx.state==="suspended")ctx.resume();
    return ctx;
  }
  function stopClicks(){clearInterval(clicker);clicker=null;$("tick").textContent="开节拍"}
  $("tick").onclick=()=>{
    if(clicker){stopClicks();return}
    const c=audio();
    const tick=()=>{
      const o=c.createOscillator(),g=c.createGain();
      o.frequency.value=1050;g.gain.setValueAtTime(.12,c.currentTime);g.gain.exponentialRampToValueAtTime(.0001,c.currentTime+.04);
      o.connect(g).connect(c.destination);o.start();o.stop(c.currentTime+.05);
    };
    tick();clicker=setInterval(tick,60000/bpm());$("tick").textContent="停节拍";
  };
  $("tempo").onchange=()=>{if(clicker){stopClicks();$("tick").click()}};
  function stopInput(){
    clearInterval(interval);interval=null;
    if(rec&&rec.state==="recording")rec.stop();
    rec=null;stream?.getTracks().forEach(t=>t.stop());stream=null;
    $("mic").textContent=tools?"开始调音":"开始录音";
    $("pickBars").disabled=$("scope").disabled=$("loadTake").disabled=$("reference").disabled=false;
  }
  function clearPlayer(){
    playToken++;player.pause();loop=null;player.removeAttribute("src");
    if(url)URL.revokeObjectURL(url);url=null;
    $("listening").hidden=true;$("repeat").textContent="循环偏差段";
    $("repeat").onclick=$("again").onclick=null;
  }
  const signature=()=>JSON.stringify([a4(),targets.map(n=>[n.key,n.beat,n.bar,n.length])]);
function allRows(){
    const list=[];
    for(const pg of piecePages())for(const r of pg.rows){
      const ms=Score.measures(pg,r);
      list.push({pg,r,ms});
    }
    let bar=piecePages()[0].firstBar||1;
    for(const entry of list){entry.start=bar;bar+=entry.ms.length;entry.end=bar-1}
    return list;
  }
  function choose(start,end,label){
    session++;focusRows={start,end};
    $("scope").lastElementChild.hidden=false;
    $("scope").lastElementChild.textContent=label+" "+start+"–"+end;
    $("scope").value="focus";render();studio.scrollTop=0;
  }
  $("pickBars").onclick=()=>{
    const list=allRows(),lo=list[0].start,hi=list.at(-1).end;
    $("availableBars").textContent=page.piece+" · 第 "+lo+"–"+hi+" 小节";
    for(const input of [$("barFrom"),$("barTo")]){input.min=lo;input.max=hi;input.setCustomValidity("")}
    $("barFrom").value=fromBar;$("barTo").value=fromBar+barSources.length-1;
    $("shortcuts").replaceChildren();
    for(const [a,b] of piecePages()[0].ranges||[]){
      if(a<lo||b>hi)continue;
      const item=button(a+"–"+b+" 小节",()=>{$("range").close();choose(a,b,"选段")});
      item.type="button";$("shortcuts").append(item);
    }
    $("range").showModal();
  };
  $("backToScore").onclick=()=>$("range").close();
  $("rangeForm").oninput=()=>$("barTo").setCustomValidity("");
  $("rangeForm").onsubmit=e=>{
    e.preventDefault();
    const a=+$("barFrom").value,b=+$("barTo").value;
    if(a>b){$("barTo").setCustomValidity("结束小节不能早于起始小节");$("barTo").reportValidity();return}
    $("range").close();choose(a,b,"选段");
  };
  function showOriginal(active){
    $("originalScore").hidden=!active;$("practiceScore").hidden=active;
    $("toggleOriginal").textContent=active?"看电子谱":"看原谱";
  }
  $("toggleOriginal").onclick=()=>{showOriginal($("originalScore").hidden);studio.scrollTop=0};
  function drawRange(){
    const area=$("originalScore");area.replaceChildren();
    const list=allRows(),scope=$("scope").value;
    const selected=list.filter(o=>focusRows?o.start<=focusRows.end&&o.end>=focusRows.start:
      scope==="all"||o.pg===page&&(scope==="page"||o.r===row()));
    fromBar=focusRows?.start??selected[0].start;
    const rows=[];
    for(const {pg,r,ms,start,end} of selected){
      const lo=Math.max(start,fromBar),hi=Math.min(end,focusRows?.end??end);
      const sliced=ms.slice(lo-start,hi-start+1);
      const key=sliced[0].key,meter=sliced[0].num+"/"+sliced[0].den;
      const nr={key,meter,notes:sliced.flatMap((m,j)=>m.items.map(({n},i)=>({...n,cut:j>0&&i===0})))};
      rows.push(nr);barSources.push(...sliced);
      const wrap=document.createElement("section"),music=document.createElement("div"),label=document.createElement("strong");
      label.textContent="第 "+lo+(hi===lo?"":"–"+hi)+" 小节";
      wrap.append(label,music);$("practiceScore").append(wrap);
      engrave(music,nr,null,pg);music.style.minWidth="0";
      glyphs.push(...music.querySelectorAll("g.abcjs-note,g.abcjs-rest"));
      if(!pg.digital&&pg.src){
        const section=document.createElement("section"),box=document.createElement("div"),img=new Image(),tag=document.createElement("strong");
        const b=sourceBox(pg,r);
        tag.textContent="原谱 "+start+"–"+end+" 小节"+(start!==lo||end!==hi?"　练习 "+lo+"–"+hi:"");
        Object.assign(box.style,{aspectRatio:b.w+"/"+b.h,overflow:"hidden",position:"relative",maxWidth:"1280px",margin:"auto",background:"#fff"});
        Object.assign(img.style,{position:"absolute",maxWidth:"none",width:100*pg.w/b.w+"%",left:-100*b.x/b.w+"%",top:-100*b.y/b.h+"%"});
        img.alt=tag.textContent;img.src=pg.src;box.append(img);section.append(tag,box);area.append(section);
      }
    }
    $("toggleOriginal").hidden=area.children.length!==rows.length;
    if($("toggleOriginal").hidden)showOriginal(false);
    targets=Practice.plan({...page,firstBar:fromBar},rows);
  }
  $("exportStats").onclick=()=>{
    try{
      const sessions=[];
      for(const k of Object.keys(localStorage).filter(k=>/^practice-\d{4}-\d\d-\d\d$/.test(k)).sort()){
        sessions.push(...(logDay(k.slice(9)).stats||[]));
      }
      if(!sessions.length){$("sessions").textContent="暂无可导出的数据，请先完成一次录音复盘";return}
      const payload=JSON.stringify({format:"xianyin.practice.1",sessions},null,2);
      const native=window.webkit?.messageHandlers?.saveScore;
      const name="Xianyin-"+now()+".json";
      if(native){native.postMessage({name,stats:payload});return}
      const a=document.createElement("a");a.download=name;a.href=URL.createObjectURL(new Blob([payload],{type:"application/json"}));
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
    }catch{$("sessions").textContent="未能读取本机练习数据"}
  };

  function render(check=true){
    $("recentTake").hidden=true;clearPlayer();glyphs=[];targets=[];
    $("practiceScore").replaceChildren();
    if(tools){feedback.textContent="请拉一个长音";return}
    barSources=[];
    drawRange();
    const token=session,version=signature();
    if(check&&$("scope").value!=="focus")takeStore(page.id).then(last=>{
      if(last&&last.signature===version&&version===signature()&&session===token&&studio.open&&!stream&&!url){
        $("recentTake").hidden=false;
        $("recentTake").onclick=()=>analyse(last.blob,++session,true);
      }
    }).catch(()=>{});
    feedback.textContent="第 "+fromBar+"–"+(fromBar+barSources.length-1)+" 小节 · "+targets.length+" 个目标音 · 可自由速度练习，打拍请戴耳机";
  }
  function open(isTools){
    session++;tools=isTools;focusRows=null;
    showOriginal(false);$("pickBars").hidden=$("toggleOriginal").hidden=tools;
    $("studioName").textContent=tools?"调音与节拍":page.piece;
    $("scope").lastElementChild.hidden=true;$("scope").value="row";$("scope").hidden=$("loadTake").hidden=tools;
    $("mic").textContent=tools?"开始调音":"开始录音";
    studio.classList.toggle("tuner",tools);
    studio.showModal();studio.scrollTop=0;render();
  }
  $("study").onclick=()=>open(false);$("tools").onclick=()=>open(true);
  $("scope").onchange=()=>{session++;focusRows=null;$("scope").lastElementChild.hidden=true;render()};
  $("exitStudio").onclick=()=>studio.close();
  studio.onclose=()=>{session++;stopClicks();stopInput();clearPlayer()};
  window.addEventListener("pagehide",()=>{session++;stopInput();stopClicks();clearPlayer()});
  $("discard").onclick=async()=>{
    const token=++session;
    if($("scope").value!=="focus"){
      try{await takeStore(page.id,null)}catch{feedback.textContent="本地录音清除失败";return}
    }
    if(token===session){render(false);feedback.textContent="本次录音已清除，练习日历保留"}
  };
  player.ontimeupdate=()=>{if(loop&&player.currentTime>=loop[1]){player.currentTime=loop[0];player.play()}};
  player.onended=()=>{if(loop){player.currentTime=loop[0];player.play()}};
  function listen(lo,hi,repeat){
    const seq=++playToken;
    loop=repeat?[lo,hi]:null;$("repeat").textContent=repeat?"停止循环":"循环偏差段";
    player.currentTime=lo;player.play();
    if(!repeat){
      const once=()=>{
        if(seq!==playToken||loop||player.paused||player.currentTime<lo)return;
        if(player.currentTime>=hi)player.pause();else requestAnimationFrame(once);
      };
      requestAnimationFrame(once);
    }
  }
  function report(result,duration,restored){
    const {pairs,good,tuned,worst,rhythm,score}=result;
    const average=good.reduce((sum,n)=>sum+n.db,0)/Math.max(1,good.length);
    const summary=(score==null?"匹配不足，暂不打分":"音准 "+score+" 分")+" · 匹配 "+good.length+"/"+targets.length+
      (rhythm==null?"":" · 节奏稳定 "+rhythm+"%");
    feedback.textContent=summary+" · 点音符回听";
    showOriginal(false);
    for(const n of pairs)for(const i of n.slots){
      const g=glyphs[i];if(!g)continue;
      const d=n.cents, known=Math.abs(d)<=50;
      const color=!known?"#97a3b3":Math.abs(d)<=10?"#007760":d>0?"#c44532":"#2d5fc3";
      g.setAttribute("fill",color);g.querySelectorAll("path").forEach(p=>p.setAttribute("fill",color));
      g.onclick=()=>{
        feedback.textContent="第 "+n.bar+" 小节 · "+n.label+" · "+(known?(d>0?"+":"")+d+" 音分 · 相对响度 "+Math.round(n.db-average)+" dB":"匹配不确定")+"　"+summary;
        if(n.start!=null)listen(Math.max(0,n.start-.09),n.end+.15,false);
      };
    }
    $("repeat").disabled=$("again").disabled=!worst;
    if(worst){
      const [a,b]=worst,lo=Math.max(0,a.start-.7),hi=Math.min(duration,b.end+.7);
      feedback.textContent=summary+" · 建议慢练第 "+a.bar+"–"+b.bar+" 小节";
      $("repeat").onclick=()=>{if(loop){loop=null;player.pause();$("repeat").textContent="循环偏差段"}else listen(lo,hi,true)};
      $("again").onclick=()=>{
        $("tempo").value=Math.max(30,Math.round(bpm()*.75));stopClicks();
        choose(a.bar,b.bar,"慢练");
        feedback.textContent="慢练第 "+a.bar+"–"+b.bar+" 小节 · "+bpm()+" BPM · 再次录音仅评这一段";
      };
    }
    if($("scope").value==="focus")feedback.textContent+=" · 选段录音仅本次回听";
    if(restored)return;
    const day=logDay(now());
    const toBar=fromBar+barSources.length-1;
    (day.stats??=[]).push({time:new Date().toISOString(),piece:page.piece,fromBar,toBar,referenceHz:a4(),tempoSetting:bpm(),
      durationSec:Math.round(duration*10)/10,targets:targets.length,matched:good.length,
      played:pairs.filter(n=>n.start!=null).length+result.extra,score,rhythm,
      suggested:worst?.map(n=>n.bar)??null,
      deviations:good.map(n=>[n.bar,Math.round(n.start*1000),n.cents])});
    day.sessions.push(new Date().toTimeString().slice(0,5)+"  "+page.piece+" "+fromBar+"–"+toBar+" 小节 · "+Math.round(duration)+" 秒 · "+summary);
    if(!saveDay(now(),day))feedback.textContent+=" · 日历未保存";
  }
  async function analyse(blob,token,restored=false){
    if(token!==session||!studio.open)return;
    stopClicks();render(false);feedback.textContent="正在分析录音…";
    try{
      const c=audio(),decoded=await c.decodeAudioData(await blob.arrayBuffer());
      if(token!==session||!studio.open)return;
      if(decoded.duration>305)throw Error("单次最多五分钟");
      let samples=decoded.getChannelData(0),rate=decoded.sampleRate;
      if(rate!==48000){
        const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*48000),48000);
        const src=offline.createBufferSource();src.buffer=decoded;src.connect(offline.destination);src.start();
        samples=(await offline.startRendering()).getChannelData(0);rate=48000;
        if(token!==session||!studio.open)return;
      }
      const played=Practice.events(samples,rate,a4(),detector);
      url=URL.createObjectURL(blob);player.src=url;$("listening").hidden=false;
      report(Practice.align(targets,played),decoded.duration,restored);
      if(!restored&&played.length&&$("scope").value!=="focus")takeStore(page.id,{signature:signature(),blob}).catch(()=>{
        if(token===session)feedback.textContent+=" · 录音仅供本次回听";
      });
    }catch(err){if(token===session)feedback.textContent="请检查文件，使用五分钟以内的录音。"+err.message}
  }
  $("loadTake").onclick=()=>$("audioFile").click();
  $("audioFile").onchange=e=>{
    const file=e.target.files[0];e.target.value="";
    if(file&&file.size<=60000000)analyse(file,++session);
    else feedback.textContent="请选择小于 60 MB 的录音";
  };
  $("mic").onclick=async()=>{
    if(stream){stopInput();return}
    const token=++session;
    try{
      const c=audio();$("mic").disabled=true;
      const incoming=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}});
      if(token!==session||!studio.open){incoming.getTracks().forEach(t=>t.stop());return}
      stream=incoming;
      $("mic").textContent=tools?"停止调音":"完成录音";
      $("pickBars").disabled=$("scope").disabled=$("loadTake").disabled=$("reference").disabled=true;
      if(tools){
        const analyser=c.createAnalyser();analyser.fftSize=2048;
        c.createMediaStreamSource(stream).connect(analyser);
        const samples=new Float32Array(2048),values=[];
        interval=setInterval(()=>{
          analyser.getFloatTimeDomainData(samples);
          const [f,q]=detector.findPitch(samples,c.sampleRate);
          if(q<.82||!(f>155&&f<2650)){values.length=0;feedback.textContent="—";return}
          values.push(69+12*Math.log2(f/a4()));if(values.length>5)values.shift();
          const midi=values.slice().sort((a,b)=>a-b)[values.length>>1],key=Math.round(midi),d=Math.round(100*(midi-key));
          feedback.textContent=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"][key%12]+(Math.floor(key/12)-1)+"　"+(d>0?"+":"")+d+" 音分";
        },50);
      }else{
        render(false);const chunks=[];
        rec=new MediaRecorder(stream);
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
        rec.onstop=()=>analyse(new Blob(chunks,{type:chunks[0]?.type||"audio/webm"}),token);
        rec.start();const started=c.currentTime;
        interval=setInterval(()=>{
          const t=c.currentTime-started;
          feedback.textContent="录音中 · "+Math.floor(t)+" 秒";
          if(t>=300)stopInput();
        },250);
      }
    }catch{stopInput();feedback.textContent="无法使用麦克风，请检查权限或导入已有录音"}
    finally{$("mic").disabled=false}
  };
})();
