"use strict";
const $=id=>document.getElementById(id);
const pages=[], historyStack=[];
let page, rowIndex=0, index=0, adding=false, zoom=1, timer, db;
const row=()=>page.rows[rowIndex], current=()=>row().notes[index];
const piecePages=()=>pages.filter(p=>p.piece===page.piece);
function pageStart(pg){
  if(pg.digital)return pg.firstBar||1;
  const group=pages.filter(p=>p.piece===pg.piece);
  return (group[0].firstBar||1)+group.slice(0,group.indexOf(pg)).reduce((sum,p)=>
    sum+p.rows.reduce((t,r)=>t+Score.measures(p,r).length,0),0);
}
function toast(msg){
  $("toast").textContent=msg;$("toast").hidden=false;
  clearTimeout(timer);timer=setTimeout(()=>$("toast").hidden=true,3500);
}
function button(label,click,active=false){
  const el=document.createElement("button");
  el.textContent=label;el.onclick=click;el.classList.toggle("active",active);
  return el;
}
function options(id,items){
  for(const [v,label] of items)$(id).add(new Option(label,v));
}
options("key",Score.KEYS.map((k,i)=>[i-7,k+" 调"]));
options("meter",["2/4","3/4","4/4","5/4","6/4","3/8","6/8","9/8","12/8","2/2"].map(m=>[m,m]));
options("length",Score.lengths);

// The IndexedDB records stay in the browser. A lack of storage is visible to the player.
function loadDB(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("xianyin.sheets",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("pages",{keyPath:"id"});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      db=req.result;
      const all=db.transaction("pages").objectStore("pages").getAll();
      all.onsuccess=()=>resolve(all.result);
      all.onerror=()=>reject(all.error);
    };
  });
}
function storageWarning(){$("state").textContent="未保存，请及时导出"}
function save(p=page,remove=false){
  if(!db)return storageWarning();
  try{
    $("state").textContent="正在保存";
    const t=db.transaction("pages","readwrite"), store=t.objectStore("pages");
    if(remove)store.delete(p.id);
    else if(p.builtin)store.put({id:p.id,rows:p.rows,key:p.key,meter:p.meter});
    else store.put(p);
    t.oncomplete=()=>{$("state").textContent="已保存到本机"};
    t.onabort=storageWarning;
  }catch{storageWarning()}
}
function openPage(p,i=0){
  page=p;adding=false;zoom=1;index=0;rowIndex=i;historyStack.length=0;
  $("empty").hidden=!!p;$("editor").hidden=!p;
  $("remove").hidden=!p||p.builtin;
  $("library").replaceChildren();
  for(const name of new Set(pages.map(a=>a.piece))){
    const group=document.createElement("div"), title=document.createElement("strong"), buttons=document.createElement("div");
    group.className="group"+(name===p.piece?" selected":"");title.textContent=name;buttons.className="buttons";
    pages.filter(a=>a.piece===name).forEach((a,j)=>{
      const btn=button(j+1,()=>openPage(a),a===p);
      btn.title=a.name;buttons.append(btn);
    });
    title.onclick=()=>openPage(pages.find(a=>a.piece===name));group.append(title,buttons);$("library").append(group);
  }
  if(!p)return;
  $("image").src=p.src;
  $("title").textContent=p.piece+" · 第 "+(piecePages().indexOf(p)+1)+" 页";
  $("scoreScroll").scrollLeft=$("crop").scrollLeft=0;
  draw();
}
function sourceBox(p,r){
  const x=Math.max(0,r.l-r.g),right=Math.min(p.w,r.r+r.g);
  const y=Math.max(0,Math.min(...r.fit.map(a=>a[0]))-9.7*r.g);
  const bottom=Math.min(p.h,Math.max(...r.fit.map(a=>a[0]))+6.1*r.g);
  return {x,y,w:right-x,h:bottom-y};
}
function showSource(){
  $("crop").hidden=!!page.digital;
  $("source").parentElement.previousElementSibling.hidden=!!page.digital;
  $("addAfter").hidden=!page.digital;
  if(page.digital)return;
  const r=row(),b=sourceBox(page,r);
  Object.assign($("source").style,{aspectRatio:b.w+"/"+b.h,width:zoom*100+"%"});
  Object.assign($("image").style,{left:-b.x/b.w*100+"%",top:-b.y/b.h*100+"%",width:100*page.w/b.w+"%"});
  $("source").classList.toggle("add",adding);
  $("insert").classList.toggle("active",adding);
  $("hint").textContent=adding?"在原谱上点一下缺失的位置":"点击音符定位";
  $("zoom").textContent=zoom===1?"放大":"还原";
  $("spots").replaceChildren();
  for(const [i,n] of r.notes.entries()){
    const marker=document.createElement("span");
    marker.className="spot"+(i===index?" current":"");
    marker.style.left=(n.x-b.x)/b.w*100+"%";marker.style.top=(n.y-b.y)/b.h*100+"%";
    $("spots").append(marker);
  }
}
function engrave(target,r,click,pg=page){
  target.replaceChildren();
  if(!r.notes.length){target.textContent="本行没有识别到音符，可以在原谱上补音。";return}
  target.style.minWidth=Math.max(720,r.notes.length*27+155)+"px";
  ABCJS.renderAbc(target,Score.abc(pg,r),{
    responsive:"resize",add_classes:true,stretchlast:true,
    paddingtop:10,paddingbottom:10,paddingleft:4,paddingright:4,
    staffwidth:Math.max(740,r.notes.length*28+150),foregroundColor:"#182d49",
    format:{stretchlast:1},selectTypes:false
  });
  const glyphs=target.querySelectorAll("g.abcjs-note,g.abcjs-rest");
  glyphs.forEach((g,i)=>{
    if(!click)return;
    g.onclick=()=>click(i);
    if(i===index){
      g.classList.add("chosen");
      g.querySelectorAll("path").forEach(path=>path.setAttribute("fill","#2d5fc3"));
    }
  });
}
function draw(){
  const r=row(),n=current();
  $("rows").replaceChildren();
  page.rows.forEach((other,i)=>{
    const btn=button(i+1,()=>openPage(page,i),i===rowIndex);
    if(other.done&&i!==rowIndex)btn.classList.add("verified");
    btn.title="第 "+(i+1)+" 行";$("rows").append(btn);
  });
  $("meter").value=r.meter||page.meter;$("key").value=r.key??page.key;
  $("prev").disabled=!rowIndex;$("next").disabled=rowIndex===page.rows.length-1;
  $("undo").disabled=!historyStack.length;
  $("done").textContent=r.done?"已校对 ✓":"标为已校对";$("done").classList.toggle("verified",!!r.done);
  const ms=Score.measures(page,r),bad=ms.map((m,i)=>m.ok?0:i+1).filter(Boolean);
  $("check").textContent=bad.length?"第 "+bad.join("、")+" 小节拍数待核":r.done?"已校对":page.personal?"个人练习谱 · 请对照原谱校对":r.sample?"已核对音高与时值":"拍数吻合，音高待核";
  $("check").classList.toggle("good",!bad.length);
  showSource();
  engrave($("score"),r,select);
  for(const el of document.querySelectorAll(".controls button,.controls select"))el.disabled=!n;
  if(n){
    const {letter,oct}=Score.pitch(n.step),alt=ms.flatMap(m=>m.items)[index].alt;
    $("note").textContent=n.rest?"休止":letter+["♭","","♯"][alt+1]+oct;
    $("length").options[0].disabled=!n.rest||$("meter").value!=="5/4";
    $("length").value=n.len;$("acc").value=n.acc??"";$("tuple").value=n.tuple||0;
    for(const id of ["rest","bar","tie"])$(id).classList.toggle("active",!!n[id==="bar"?"cut":id]);
    for(const id of ["acc","up","down","tie"])$(id).disabled=!!n.rest;
    $("bar").disabled=index===0;
  }else $("note").textContent="—";
}
function select(i){
  if(!row().notes[i])return;
  index=i;adding=false;draw();
  for(const el of [document.querySelector("#spots .current"),document.querySelector("#score .chosen")]){
    if(!el)continue;
    const box=el.getBoundingClientRect(),parent=el.closest("#crop,#scoreScroll"),bounds=parent.getBoundingClientRect();
    if(box.left<bounds.left||box.right>bounds.right)parent.scrollLeft+=box.left-bounds.left-bounds.width/2;
  }
}
function edit(action,keep=false){
  historyStack.push({rows:structuredClone(page.rows),key:page.key,meter:page.meter,index});
  if(historyStack.length>50)historyStack.shift();
  if(!keep){row().done=false;row().sample=false}
  action(current(),row());
  save();draw();
}
function staffAt(x){
  const r=row(),t=(x-r.mid)/r.dx+6,i=Math.max(0,Math.min(11,Math.floor(t))),u=t-i;
  return r.fit[i].map((v,k)=>v*(1-u)+r.fit[i+1][k]*u);
}
$("source").onclick=e=>{
  const r=row(),b=sourceBox(page,r),rect=$("source").getBoundingClientRect();
  const x=b.x+(e.clientX-rect.left)*b.w/rect.width,y=b.y+(e.clientY-rect.top)*b.h/rect.height;
  if(!adding){
    let d=Infinity,idx=0;
    r.notes.forEach((n,i)=>{const dist=Math.hypot(n.x-x,n.y-y);if(dist<d){idx=i;d=dist}});
    select(idx);return;
  }
  const [cy,g]=staffAt(x),step=Math.max(-10,Math.min(24,Math.round(4-2*(y-cy)/g)));
  edit(()=>{
    const n={step,len:current()?.len===60?12:current()?.len||12,x,y};
    r.notes.push(n);r.notes.sort((a,b)=>a.x-b.x);
    index=r.notes.indexOf(n);adding=false;
  });
};
$("addAfter").onclick=()=>edit((n,r)=>{
  const copy=n?{...n,cut:false,tie:false}:{step:4,len:12};
  index=n?index+1:0;r.notes.splice(index,0,copy);
});
$("insert").onclick=()=>{adding=!adding;showSource()};
$("zoom").onclick=()=>{zoom=zoom===1?1.65:1;showSource();select(index)};
$("prev").onclick=()=>openPage(page,rowIndex-1);
$("next").onclick=()=>openPage(page,rowIndex+1);
$("up").onclick=()=>edit(n=>n.step=Math.min(24,n.step+1));
$("down").onclick=()=>edit(n=>n.step=Math.max(-10,n.step-1));
$("delete").onclick=()=>edit((n,r)=>{
  if(n.cut&&r.notes[index+1])r.notes[index+1].cut=true;
  r.notes.splice(index,1);if(r.notes.length)r.notes[0].cut=false;
  index=Math.max(0,Math.min(index,r.notes.length-1));
});
$("undo").onclick=()=>{
  const s=historyStack.pop();if(!s)return;
  Object.assign(page,{rows:s.rows,key:s.key,meter:s.meter});index=s.index;save();draw();
};
$("acc").onchange=e=>edit(n=>n.acc=e.target.value===""?null:+e.target.value);
$("length").onchange=e=>edit(n=>n.len=+e.target.value);
$("tuple").onchange=e=>edit(n=>n.tuple=+e.target.value);
$("rest").onclick=()=>edit(n=>{n.rest=!n.rest;n.tie=false;if(!n.rest&&n.len===60)n.len=12});
$("tie").onclick=()=>edit(n=>n.tie=!n.tie);
$("bar").onclick=()=>edit(n=>n.cut=!n.cut);
$("meter").onchange=e=>edit((_,r)=>r.meter=e.target.value);
$("key").onchange=e=>edit((_,r)=>r.key=+e.target.value);
$("applyPage").onclick=()=>edit(()=>{
  page.key=+$("key").value;page.meter=$("meter").value;
  for(const r of page.rows){delete r.key;delete r.meter;r.done=false;r.sample=false}
});
$("done").onclick=()=>edit((_,r)=>r.done=!r.done,true);
$("full").onclick=()=>{
  $("sheet").replaceChildren();
  page.rows.forEach((r,i)=>{
    const box=document.createElement("div"),src=document.createElement("div"),img=new Image(),music=document.createElement("div");
    const b=sourceBox(page,r);
    Object.assign(src.style,{aspectRatio:b.w+"/"+b.h,overflow:"hidden",position:"relative"});
    Object.assign(img.style,{position:"absolute",width:100*page.w/b.w+"%",left:-b.x/b.w*100+"%",top:-b.y/b.h*100+"%"});
    img.src=page.src;src.append(img);src.hidden=!!page.digital;box.append(src,music);$("sheet").append(box);
    engrave(music,r);music.style.minWidth="0";
    box.onclick=()=>{$("preview").close();openPage(page,i)};
  });
  $("preview").showModal();$("preview").scrollTop=0;
};
$("close").onclick=()=>$("preview").close();
$("export").onclick=()=>{
  const all=piecePages().flatMap(p=>p.rows);
  $("progress").textContent="整首共 "+all.length+" 行，已标记校对 "+all.filter(r=>r.done).length+" 行。";
  $("download").showModal();
};
$("cancel").onclick=()=>$("download").close();
function download(list,label){
  const xml=Score.musicXML(list),a=document.createElement("a");
  a.download=page.piece+"-"+label+(list.some(p=>p.rows.some(r=>!r.done))?"-草稿":"")+".musicxml";
  const native=window.webkit?.messageHandlers?.saveScore;
  if(native){
    native.postMessage({name:a.download,xml});
    $("download").close();
    return;
  }
  a.href=URL.createObjectURL(new Blob([xml],{type:"application/vnd.recordare.musicxml+xml"}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);$("download").close();
}
$("rowXML").onclick=()=>download([{...page,firstBar:pageStart(page)+page.rows.slice(0,rowIndex).reduce((t,r)=>t+Score.measures(page,r).length,0),rows:[row()]}],"第"+(rowIndex+1)+"行");
$("pageXML").onclick=()=>download([{...page,firstBar:pageStart(page)}],"第"+(piecePages().indexOf(page)+1)+"页");
$("pieceXML").onclick=()=>download(piecePages(),"全曲");
$("remove").onclick=()=>{
  if(page.builtin||!confirm("从乐谱夹移除这一页和它的校对记录？原图文件会保留。"))return;
  removeAudio(page);save(page,true);pages.splice(pages.indexOf(page),1);openPage(pages[0]);
};
document.addEventListener("keydown",e=>{
  if(!page||document.querySelector("dialog[open]")||e.target.matches("select,input"))return;
  const fn={ArrowLeft:()=>select(index-1),ArrowRight:()=>select(index+1),ArrowUp:()=>$("up").click(),ArrowDown:()=>$("down").click(),Delete:()=>$("delete").click(),Backspace:()=>$("delete").click()}[e.key];
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="z"){e.preventDefault();$("undo").click()}
  else if(fn&&!e.metaKey&&!e.ctrlKey){e.preventDefault();fn()}
});
function readURL(file){
  return new Promise((resolve,reject)=>{
    const f=new FileReader();f.onload=()=>resolve(f.result);f.onerror=()=>reject(f.error);f.readAsDataURL(file);
  });
}
async function importFiles(files){
  let first,fail=0;
  for(const file of Array.from(files).sort((a,b)=>a.name.localeCompare(b.name,"zh",{numeric:true}))){
    if(/\.(musicxml|xml)$/i.test(file.name)){
      try{
        if(file.size>2000000)throw Error("文件过大");
        const item=readMusicXML(await file.text(),file);
        const prior=pages.find(p=>p.id===item.id);
        if(!prior){pages.push(item);save(item)}
        first??=prior||item;
      }catch(e){console.error(e);fail++}
      continue;
    }
    if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>25*1024*1024){fail++;continue}
    try{
      const id=[file.name,file.size,file.lastModified].join("#");
      const prev=pages.find(p=>p.id===id);
      if(prev){first??=prev;continue}
      toast("正在识别 "+file.name);
      const src=await readURL(file),img=new Image();img.src=src;await img.decode();
      const factor=Math.min(1,2200/img.width,3200/img.height),canvas=document.createElement("canvas");
      const w=canvas.width=Math.round(img.width*factor),h=canvas.height=Math.round(img.height*factor);
      const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
      const name=file.name,base=name.replace(/\.[^.]+$/,""),piece=base.replace(/[-_ ]*\d+$/,"")||base;
      const prior=pages.find(p=>p.piece===piece);
      const key=prior?.key??0,meter=prior?.meter??"4/4";
      const rows=scanScore(ctx.getImageData(0,0,w,h).data,w,h,{key,first:!prior}).map(Score.initRow);
      if(!rows.length){fail++;continue}
      const p={id,name,piece,src,w,h,rows,key,meter};
      pages.push(p);save(p);first??=p;
    }catch(err){console.error(err);fail++}
  }
  if(first)openPage(first);
  toast(fail?fail+" 张未能导入，请检查图片格式、文件大小和谱线清晰度。":"识别完成，请核对调号、拍号和音符。");
}
$("choose").onclick=$("import").onclick=()=>$("files").click();
$("files").onchange=e=>{importFiles(Array.from(e.target.files));e.target.value=""};
document.addEventListener("dragover",e=>e.preventDefault());
document.addEventListener("drop",e=>{e.preventDefault();importFiles(e.dataTransfer.files)});
async function start(){
  let records=[];
  try{records=await loadDB()}catch{storageWarning()}
  for(const p of window.localLibrary||[]){
    const rec=records.find(a=>a.id===p.id);
    pages.push(Object.assign(p,rec||{},{builtin:true}));
  }
  pages.push(...records.filter(a=>a.src||a.digital).sort((a,b)=>a.name.localeCompare(b.name,"zh",{numeric:true})));
  openPage(pages[0]);
}
start();
