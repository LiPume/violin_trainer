/* Pure score operations shared by the editor, MusicXML export and tests. */
(function(scope){
"use strict";
const KEYS=["Cb","Gb","Db","Ab","Eb","Bb","F","C","G","D","A","E","B","F#","C#"];
const lengths=[[60,"五拍休止"],[48,"全音符"],[36,"附点二分"],[24,"二分"],[18,"附点四分"],[12,"四分"],[9,"附点八分"],[6,"八分"],[4.5,"附点十六分"],[3,"十六分"],[1.5,"三十二分"]];
function pitch(step){
  const v=step+30;
  return {letter:"CDEFGAB"[v%7],oct:Math.floor(v/7)};
}
function alter(note,key,active) {
  const {letter}=pitch(note.step);
  if(note.acc!=null)active[note.step]=note.acc;
  return active[note.step]??((key<0?"BEADGCF":"FCGDAEB").slice(0,Math.abs(key)).includes(letter)?Math.sign(key):0);
}
const time=n=>n.len*(n.tuple===3?2/3:n.tuple===5?4/5:1);
function groups(row) {
  const a=[[]];
  for(const n of row.notes){
    if(n.cut&&a.at(-1).length)a.push([]);
    a.at(-1).push(n);
  }
  return a;
}
function measures(page,row){
  const meter=row.meter||page.meter, key=row.key??page.key;
  const [num,den]=meter.split("/").map(Number),ticks=num*48/den;
  return groups(row).map(notes=>{
    const active={};
    let diff=-ticks, left=0, bad=false, type;
    const items=notes.map(n=>{
      diff+=time(n);
      if(!n.tuple&&left){bad=true;left=0}
      const begin=n.tuple&&!left;
      if(begin){left=n.tuple;type=n.tuple}
      if(n.tuple&&type!==n.tuple)bad=true;
      const end=n.tuple&&!--left;
      return {n,begin,end,alt:n.rest?0:alter(n,key,active)};
    });
    return {items,num,den,key,diff,ok:Math.abs(diff)<.001&&!bad&&!left};
  });
}
function abc(page,row) {
  const ms=measures(page,row), bar=ms[0];
  let out="X:1\nM:"+bar.num+"/"+bar.den+"\nL:1/32\nK:"+KEYS[bar.key+7]+"\n";
  for(const {items} of ms){
    let beat=0;
    for(const {n,begin} of items){
      if(beat&&Math.abs(beat%(bar.den===8&&bar.num%3===0?18:12))<.001)out+=" ";
      if(begin)out+="("+n.tuple+":"+(n.tuple===3?2:4)+":"+n.tuple;
      const {letter,oct}=pitch(n.step);
      const sign=n.acc===-1?"_":n.acc===1?"^":n.acc===0?"=":"";
      if(n.len===60&&n.rest){out+="Z";continue}
      out+=n.rest?"z":sign+(oct>=5?letter.toLowerCase()+"'".repeat(oct-5):letter+",".repeat(4-oct));
      out+=n.len/1.5+(n.tie&&!n.rest?"-":"");
      beat+=time(n);
    }
    out+=" | ";
  }
  return out.trim();
}
const escape=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
function musicXML(pages) {
  let xml='<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>'+escape(pages[0].piece)+'</work-title></work>'+
    '<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">\n';
  let k=(pages[0].firstBar||1)-1,prevKey,prevMeter,prevTie=false;
  for(const page of pages)for(const row of page.rows){
    let first=true;
    for(const {num,den,key,items} of measures(page,row)){
      xml+='<measure number="'+(++k)+'">';
      if(first&&k>1)xml+='<print new-system="yes"/>';
      first=false;
      if(key!==prevKey||num+"/"+den!==prevMeter){
        xml+='<attributes><divisions>120</divisions><key><fifths>'+key+'</fifths></key><time><beats>'+num+'</beats><beat-type>'+den+'</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>';
        prevKey=key;prevMeter=num+"/"+den;
      }
      for(const {n,alt,begin,end} of items){
        if(n.rest&&n.len===60){
          xml+='<note><rest measure="yes"/><duration>600</duration></note>';prevTie=false;continue;
        }
        const {letter,oct}=pitch(n.step);
        const dotted=[4.5,9,18,36].includes(n.len);
        const type=({48:"whole",24:"half",12:"quarter",6:"eighth",3:"16th",1.5:"32nd"})[dotted?n.len/1.5:n.len];
        const ties=(prevTie&&!n.rest?'<tie type="stop"/>':'')+(n.tie&&!n.rest?'<tie type="start"/>':'');
        prevTie=n.tie&&!n.rest;
        xml+='<note>'+(n.rest?'<rest/>':'<pitch><step>'+letter+'</step><alter>'+alt+'</alter><octave>'+oct+'</octave></pitch>')+
          '<duration>'+Math.round(time(n)*10)+'</duration>'+ties+'<type>'+type+'</type>'+(dotted?'<dot/>':'');
        if(n.acc!=null&&!n.rest)xml+='<accidental>'+["flat","natural","sharp"][n.acc+1]+'</accidental>';
        if(n.tuple)xml+='<time-modification><actual-notes>'+n.tuple+'</actual-notes><normal-notes>'+(n.tuple===3?2:4)+'</normal-notes></time-modification>';
        const marks=ties.replaceAll("<tie ","<tied ")+(begin?'<tuplet type="start"/>':'')+(end?'<tuplet type="stop"/>':'');
        if(marks)xml+='<notations>'+marks+'</notations>';
        xml+='</note>';
      }
      xml+='</measure>\n';
    }
  }
  return xml+'</part></score-partwise>';
}
function initRow(row){
  let last;
  for(const n of row.notes){
    n.cut=last!=null&&last!==n.bar;
    last=n.bar;
  }
  return row;
}
scope.Score={KEYS,lengths,pitch,alter,abc,musicXML,measures,initRow};
})(typeof module==="object"?module.exports:window);
