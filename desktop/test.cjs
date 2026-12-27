"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {Score}=require("./score.js");
const {scanScore}=require("./scan.js");

test("empty images do not acquire a staff",()=>{
  assert.deepEqual(scanScore(new Uint8Array(640*460*4).fill(255),640,460),[]);
});
test("finds a tilted staff with one stemmed note, ignoring saturated ink",()=>{
  const w=800,h=365,img=new Uint8Array(w*h*4).fill(255);
  function dot(x,y,c=0){const k=4*(Math.round(y)*w+x);img[k]=c;img[k+1]=img[k+2]=0}
  for(let x=50;x<750;x++){
    const offset=Math.round(.01*(x-400));
    for(let j=0;j<5;j++)for(let b=0;b<2;b++)dot(x,150+j*9+b+offset);
    for(let y=110;y<115;y++)dot(x,y,255);
  }
  for(let y=130;y<168;y++)for(const x of [405,406])dot(x,y);
  for(let x=-6;x<=6;x++)for(let y=-5;y<=5;y++){
    if(x*x/36+(y+.24*x)**2/18<=1)dot(x+400,y+168);
  }
  const rows=scanScore(img,w,h);
  assert.equal(rows.length,1);
  assert.equal(rows[0].notes.length,1);
  assert.equal(rows[0].notes[0].step,4);
});
test("measure-scoped accidentals, inherited key and XML escaping",()=>{
  const row=Score.initRow({notes:[{bar:0,step:4,len:12,acc:0},{bar:0,step:4,len:12},{bar:1,step:4,len:24}]});
  const page={piece:"A & <B>",key:-1,meter:"2/4",rows:[row]};
  const ms=Score.measures(page,row);
  assert.ok(ms.every(m=>m.ok));
  assert.deepEqual(ms.flatMap(m=>m.items.map(i=>i.alt)),[0,0,-1]);
  assert.match(Score.musicXML([page]),/A &amp; &lt;B&gt;/);
  assert.match(Score.abc(page,row),/K:F\n=B8 B8 \| B16/);
});
test("tuplets, dots, ties and missing beats survive validation and export",()=>{
  const row={notes:[{step:0,len:18,tie:true},...Array.from({length:3},()=>({step:0,len:3,tuple:3}))]};
  const page={piece:"Test",key:0,meter:"2/4",rows:[row]};
  assert.ok(Score.measures(page,row)[0].ok);
  const xml=Score.musicXML([page]);
  assert.match(xml,/<dot\/>/);
  assert.match(xml,/<tied type="stop"\/>/);
  assert.equal((xml.match(/<duration>20<\/duration>/g)||[]).length,3);
  row.notes.pop();
  assert.equal(Score.measures(page,row)[0].ok,false);
});
test("per-system meter changes and a complete five-beat rest",()=>{
  const p={piece:"Meter",meter:"4/4",key:0,rows:[{notes:[{step:2,len:48}]},{meter:"5/4",key:-2,notes:[{step:4,rest:true,len:60}]}]};
  const xml=Score.musicXML([p]);
  assert.match(xml,/<fifths>-2<\/fifths>/);
  assert.match(xml,/<rest measure="yes"\/><duration>600/);
  assert.match(Score.abc(p,p.rows[1]),/K:Bb\nZ/);
});
const {PitchDetector}=require("./vendor/pitchy.js");
const {Practice}=require("./analysis.js");
test("isolated tone, silence and one missing event",()=>{
  const sr=48000,d=PitchDetector.forFloat32Array(2048);
  const samples=Float32Array.from({length:sr},(_,i)=>.28*Math.sin(2*Math.PI*442*i/sr));
  const notes=Practice.events(samples,sr,442,d);
  assert.equal(notes.length,1);assert(Math.abs(notes[0].pitch-69)<.03);
  assert.equal(Practice.events(new Float32Array(sr),sr,442,d).length,0);
  const result=Practice.align([{key:62,beat:0},{key:69,beat:1}],notes);
  assert.equal(result.tuned.length,1);assert.equal(result.pairs[0].start,undefined);
});
test("rate and isolate a repeated intonation problem without marking missing notes flat",()=>{
  const notes=Array.from({length:8},(_,i)=>({beat:i,key:69}));
  const played=notes.map((n,i)=>({pitch:i>=3&&i<6?69.24:69,start:i,end:i+.8}));
  const r=Practice.align(notes,played);
  assert.equal(r.rhythm,100);assert.equal(r.score,63);
  assert.deepEqual(r.worst.map(n=>n.start),[3,5]);
  assert.equal(Practice.align(notes,[]).score,null);
});
