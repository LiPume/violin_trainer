/* Pitchy/MPM detects pitch independently of the score. Align note events only
 * after detection, so a wrong note isn't reported as a perfect target. */
(function(scope){
"use strict";
const median=xs=>xs.slice().sort((a,b)=>a-b)[xs.length>>1];
function plan(score,rows) {
  let beat=0,bar=score.firstBar||1,link=false,slot=0;
  const notes=[];
  for(const r of rows)for(const m of Score.measures(score,r)){
    for(const {n,alt} of m.items){
      const length=n.len/12*(n.tuple===3?2/3:n.tuple===5?4/5:1);
      if(!n.rest){
        const {letter,oct}=Score.pitch(n.step);
        const key=12*(oct+1)+[0,2,4,5,7,9,11]["CDEFGAB".indexOf(letter)]+alt;
        const last=notes.at(-1);
        if(link&&last?.key===key){last.length+=length;last.slots.push(slot)}
        else notes.push({key,beat,bar,length,slots:[slot],label:letter+["♭","","♯"][alt+1]+oct});
      }
      link=n.tie&&!n.rest;
      beat+=length;slot++;
    }
    bar++;
  }
  return notes;
}
function events(samples,sr,a4,detector){
  const hop=Math.round(sr*.02),win=2048;
  const out=[];
  let current=[];
  function flush(){
    if(current.length>=4){
      const k=Math.floor(current.length*.2),body=current.slice(k,current.length-k);
      out.push({start:current[0].t,end:current.at(-1).t+hop/sr,pitch:median(body.map(f=>f.pitch)),db:median(body.map(f=>f.db))});
    }
    current=[];
  }
  for(let i=0;i+win<=samples.length;i+=hop){
    const buf=samples.subarray(i,i+win);
    let energy=0;
    for(let j=0;j<win;j++)energy+=buf[j]**2;
    const rms=Math.sqrt(energy/win);
    if(rms<.002)continue;
    const [f,q]=detector.findPitch(buf,sr);
    if(f<155||f>2650||q<.82||!Number.isFinite(f))continue;
    const pitch=69+12*Math.log2(f/a4),t=(i+win/2)/sr,db=20*Math.log10(rms);
    if(current.length&&(t-current.at(-1).t>.081||Math.abs(pitch-median(current.slice(-5).map(p=>p.pitch)))>.72||
        (current.length>6&&db<current.at(-1).db-9)))flush();
    current.push({t,pitch,db});
  }
  flush();return out;
}
function align(notes,played) {
  if(notes.length>3200||played.length>3800)throw Error("请分段练习");
  const cost=Array.from({length:notes.length+1},(_,i)=>{
    const row=new Uint16Array(played.length+1);row[0]=i;return row;
  });
  const wrong=(i,j)=>Math.round(played[j-1].pitch)===notes[i-1].key?0:1;
  for(let j=1;j<=played.length;j++)cost[0][j]=j;
  for(let i=1;i<=notes.length;i++)for(let j=1;j<=played.length;j++)
    cost[i][j]=Math.min(cost[i-1][j-1]+wrong(i,j),cost[i-1][j]+1,cost[i][j-1]+1);
  const pairs=notes.map(n=>({...n}));
  let i=notes.length,j=played.length,extra=0;
  while(i||j){
    if(i&&j&&cost[i][j]===cost[i-1][j-1]+wrong(i,j)){
      const n=pairs[--i],p=played[--j];Object.assign(n,p,{cents:Math.round((p.pitch-n.key)*100)});
    }else if(j&&cost[i][j]===cost[i][j-1]+1){extra++;j--}
    else i--;
  }
  const good=pairs.filter(n=>Math.abs(n.cents)<=50);
  const tuned=good.filter(n=>Math.abs(n.cents)<=10);
  let worst=null,loss=0;
  for(let i=0;i<good.length;i++){
    let penalty=0,bad=0;
    for(let j=i;j<good.length&&good[j].start-good[i].start<=6;j++){
      if(j>i&&good[j].start-good[j-1].end>2)break;
      const d=Math.abs(good[j].cents);
      if(d>10){penalty+=Math.min(25,d-10);bad++}
      const rank=penalty/Math.sqrt(j-i+1);
      if(j-i>=2&&bad>=2&&rank>loss){loss=rank;worst=[good[i],good[j]]}
    }
  }
  const ratios=[];
  for(let i=1;i<good.length;i++){
    const x=good[i],y=good[i-1],beats=x.beat-y.beat;
    if(beats>0&&beats<=3)ratios.push((x.start-y.start)/beats);
  }
  const sec=median(ratios);
  const rhythm=ratios.length>=4?Math.round(100*ratios.filter(t=>Math.abs(t-sec)<=sec*.2).length/ratios.length):null;
  const reliable=good.length>0&&good.length>=.65*Math.max(notes.length,played.length);
  return {pairs,extra,good,tuned,worst:reliable?worst:null,rhythm:reliable?rhythm:null,score:reliable?Math.round(100*tuned.length/good.length):null};
}
scope.Practice={plan,events,align};
})(typeof window==="undefined"?module.exports:window);
