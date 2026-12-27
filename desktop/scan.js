/* Single-staff OMR, no network or DOM dependencies. Pixels -> source coordinates.
   y is a staff step relative to the bottom E4 line, positive upwards. */
(function(scope) {
"use strict";
const {abs, round, max, min, floor} = Math;
const clamp = (v,a,b) => max(a,min(b,v));

function inkMap(pixels,w,h) {
  // Suppress saturated handwriting and estimate the paper locally in shadows.
  const gray = new Uint8Array(w*h), integral = new Float64Array((w+1)*(h+1));
  const stride = w+1, r = max(10,round(w/70));
  for(let y=0;y<h;y++){
    let sum = 0;
    for(let x=0;x<w;x++){
      const i=y*w+x, k=i*4, a=pixels[k], b=pixels[k+1], c=pixels[k+2];
      const hi=max(a,b,c), lo=min(a,b,c);
      gray[i]=hi-lo>42 ? 255 : hi;
      sum+=gray[i]; integral[(y+1)*stride+x+1]=sum+integral[y*stride+x+1];
    }
  }
  const ink=new Float32Array(w*h);
  for(let y=0;y<h;y++){
    const t=max(0,y-r), d=min(h,y+r+1);
    for(let x=0;x<w;x++){
      const l=max(0,x-r), u=min(w,x+r+1);
      const mean=(integral[d*stride+u]-integral[t*stride+u]-integral[d*stride+l]+integral[t*stride+l])/((d-t)*(u-l));
      ink[y*w+x]=clamp((mean-gray[y*w+x]-7)/max(43,mean*.39),0,1);
    }
  }
  return ink;
}

// Locate regularly spaced lines in a vertical strip, rejecting dense text and beams.
function profile(ink,w,h,cx,r){
  const arr=new Float32Array(h+2);
  for(let y=0;y<h;y++){
    let sum=0;
    for(let x=cx-r;x<cx+r;x++)sum+=ink[y*w+x];
    arr[y]=sum/(r*2);
  }
  return arr;
}
function comb(proj,cy,g) {
  let lines=0, spaces=0, weak=1;
  for(let i=-2;i<=2;i++){
    const y=cy+i*g, k=floor(y), p=proj[k]+(proj[k+1]-proj[k])*(y-k);
    lines+=p; weak=min(weak,p);
    if(i<2)spaces+=proj[round(y+g/2)];
  }
  return (lines+weak)/6-spaces*.2;
}
function bestFit(p,y0,y1,g0,g1,dy,dg){
  let best={score:-1};
  for(let g=g0;g<=g1;g+=dg)for(let y=y0;y<=y1;y+=dy){
    const score=comb(p,y,g);
    if(score>best.score)best={y,g,score};
  }
  return best;
}
function findRows(ink,w,h){
  const dx=round(w/14), mid=round(w/2);
  const strips=Array.from({length:13},(_,i)=>profile(ink,w,h,mid+(i-6)*dx,round(.51*dx)));
  const options=[];
  for(let y=round(w*.04);y<h-w*.04;y++){
    for(let g=max(4,round(w/190));g<=w/69;g+=.25){
      let score=0;
      for(let j=5;j<=7;j++){
        let v=-1;
        for(let a=-2;a<=2;a++)v=max(v,comb(strips[j],y+a,g)-abs(a)*.017);
        score+=v/3;
      }
      if(score>.102)options.push({y,g,score});
    }
  }
  // Distinguish the staff from parallel beams aligned with some of its lines.
  for(const o of options){
    let best=0;
    for(const slope of [-.023,-.012,0,.012,.023]){
      let sum=0;
      for(let j=2;j<=10;j++){
        const y=o.y+(j-6)*dx*slope, p=strips[j];
        sum+=max(comb(p,y,o.g),comb(p,y-1,o.g)-.03,comb(p,y+1,o.g)-.03);
      }
      best=max(best,sum/9);
    }
    o.score=.23*o.score+.77*best;
  }
  const rows=[];
  for(const center of options.sort((a,b)=>b.score-a.score)){
    if(center.score<.092)continue;
    if(rows.some(r=>abs(r.y-center.y)<max(center.g,r.g)*6.1))continue;
    const {g,y}=center, fit=[];
    for(const dir of [1,-1]){
      let last=y,slope=0;
      for(let j=6;j>=0&&j<13;j+=dir){
        const expected=last+slope, radius=.43*g;
        let b=bestFit(strips[j],expected-radius,expected+radius,g*.91,g*1.09,.2,.12);
        if(b.score<.065)b={y:expected,g,score:0};
        fit[j]=b;
        slope=j===6?0:clamp((b.y-last)*.7+slope*.3,-.37*g,.37*g);
        last=b.y;
      }
    }
    if(fit.filter(f=>f.score>.092).length<6)continue;
    // Interpolate across the strips so that perspective does not displace high notes.
    function at(x){
      const i=(x-mid)/dx+6, k=clamp(floor(i),0,11), u=i-k;
      const a=fit[k], b=fit[k+1];
      return {cy:a.y+(b.y-a.y)*u, gap:a.g+(b.g-a.g)*u};
    }
    // A displaced comb can fit a sixteenth-note beam. Resolve octave-like
    // ambiguities by preferring five lines continuous across the whole sheet.
    const coverage=Array(5).fill(0);
    for(let x=dx;x<w-dx;x+=3){
      const {cy,gap}=at(x);
      const hits=[];
      for(let j=-4;j<=4;j++){
        const k=round(cy+j*gap)*w+x;
        hits.push(max(ink[k],ink[k-w],ink[k+w])>.13?1:0);
      }
      for(let j=0;j<5;j++){
        const count=hits[j]+hits[j+1]+hits[j+2]+hits[j+3]+hits[j+4];
        if(count>=4)coverage[j]+=count===5?3:1;
      }
    }
    const delta=coverage.indexOf(max(...coverage))-2;
    if(coverage[delta+2]>coverage[2]*1.08)for(const point of fit)point.y+=delta*point.g;
    let l=mid,r=mid;
    for(let x=1;x<w-1;x++){
      const {cy,gap}=at(x);
      let hit=0;
      for(let j=-2;j<=2;j++){
        const k=round(cy+j*gap)*w+x;
        if(max(ink[k],ink[k-w],ink[k+w])>.16)hit++;
      }
      if(hit>=4&&x-r<7*g)r=max(r,x);
    }
    for(let x=mid;x>l-7*g&&x>=1;x--){
      const {cy,gap}=at(x);
      let hit=0;
      for(let j=-2;j<=2;j++){
        const k=round(cy+j*gap)*w+x;
        if(max(ink[k],ink[k-w],ink[k+w])>.16)hit++;
      }
      if(hit>=4)l=x;
    }
    if(r-l>w*.43)rows.push({y:at(mid).cy,g,l,r,at,fit,mid,dx});
  }
  return rows.sort((a,b)=>a.y-b.y);
}

function scan(pixels,w,h,settings={}){
  const ink=inkMap(pixels,w,h);
  const rows=findRows(ink,w,h);
  return rows.map((row,index)=>{
    const {g,l,r,at}=row;
    const left=round(l+g*(4.55+abs(settings.key||0)*.95+(!index&&settings.first?2.78:0)));
    const get=(x,y)=>ink[round(y)*w+round(x)]||0;
    const bars=[],notes=[];
    for(let x=left;x<=r-g;x++){
      const {cy,gap:s}=at(x);
      let n=0,side=0,ext=0;
      for(let j=-10;j<=10;j++){
        const y=cy+s*j/5;
        if(max(get(x,y),get(x-1,y),get(x+1,y))>.3)n++;
        if(j%5!==0)side+=get(x-.44*s,y)+get(x+.44*s,y);
      }
      for(const d of [-1,1])for(let u=-1;u<=1;u++)ext+=get(x+u,cy+d*s*2.36);
      if(n>=20&&side<5&&ext<.7&&x>left+s){
        if(!bars.length||x-bars[bars.length-1]>s)bars.push(x);
      }
    }
    const all=[];
    for(let x=left;x<r-g*.55;x++){
      const {cy,gap:s}=at(x);
      if(bars.some(v=>abs(x-v)<s*.65))continue;
      for(let step=-6;step<=19;step++){
        const y=cy+(4-step)*s*.5;
        // Elliptical notehead. Probe away from staff lines and adjacent stems.
        const p=(a,b)=>get(x+a*s,y+(b-a*.23)*s);
        let core=0,edge=0;
        if(p(-.35,.18)+p(.35,-.18)+p(.43,.12)+p(-.43,-.12)<.33)continue;
        for(const a of [-.38,-.19,0,.19,.38]){
          for(const b of [-.235,-.12,.12,.235])core+=p(a,b);
          for(const b of [-.61,.61])edge+=p(a,b);
        }
        let ring=0, hole=0;
        for(const d of [-1,1]){
          for(const a of [-.22,0,.22])ring+=p(a,d*.378);
          for(const b of [-.13,0,.13])ring+=p(d*.475,b);
          for(const a of [-.2,0,.2])hole+=p(a,d*.12);
        }
        const hollow=hole<1.77&&ring>6.2;
        if(core<11.7&&!hollow)continue;
        for(const d of [-1,1]){
          for(const t of [-.27,-.14,.14,.27])edge+=get(x+d*.74*s,y+t*s);

        }
        let stem=0,dir=0,stemX=0;
        for(const d of [-1,1]){
          for(let z=round(x+d*.33*s);abs(z-x)<.83*s;z+=d){
            let score=0;
            for(let i=0;i<12;i++)score+=get(z,y-d*s*(.42+i*.171));
            if(score>stem){stem=score;dir=d;stemX=z;}
          }
        }
        // Reject a horizontal band extending on the side opposite the stem.
        let band=0;
        for(const b of [-.18,.18])for(const a of [.76,.92,1.05])band+=get(x-dir*a*s,y+b*s);
        const confidence=(hollow?ring/12+.14:core/20)-edge/22+stem/36-band*.056;
        if(confidence<(hollow ? .675 : .82)||stem<(hollow ? 5.7 : 6.4))continue;
        all.push({x,y:round(y),step,confidence,stemX,dir,s,hollow});
      }
    }
    for(const n of all.sort((a,b)=>b.confidence-a.confidence)){
      if(notes.some(other=>abs(other.x-n.x)<1.48*g))continue;
      if(n.hollow&&all.some(other=>!other.hollow&&abs(other.x-n.x)<g*.61&&other.confidence>n.confidence-.22))continue;
      notes.push(n);
    }
    notes.sort((a,b)=>a.x-b.x);
    // Discard bar candidates coincident with a note's stem or a sharp sign.
    for(let i=bars.length-1;i>=0;i--){
      if(notes.some(n=>abs(n.x-bars[i])<1.08*n.s))bars.splice(i,1);
    }
    for(const n of notes){
      const {s,dir,stemX:z,y}=n;
      // Measure cross sections of a beam next to each stem. Staff lines are thinner.
      let beams=0, end=2;
      for(let i=round(1.95*s);i<=6*s;i++){
        if(max(get(z,y-dir*i),get(z,y-dir*(i+1)))<.28)break;
        end=i/s;
      }
      for(const d of [-1,1]){
        let count=0,run=0;
        for(let j=round(s*max(1.26,end-1.8));j<=round(s*(end+.48));j++){
          let sum=0;
          for(let i=2;i<=6;i++)sum+=get(z+d*s*i*.14,y-dir*j);
          if(sum>=3){run++;continue;}
          if(run>=s*.32)count++;
          run=0;
        }
        beams=max(beams,count);
      }
      n.len=n.hollow?24:beams>=2?3:beams===1?6:12; // 12 ticks per quarter
      // A detached dot is small and sits in a space to the right of a head.
      const dotY=y-(n.step%2===0 ? .5*s : 0);
      for(let i=round(s*.84);i<=s*1.43;i++){
        const x=n.x+i;
        if(get(x,dotY)<.69||get(x,dotY-1)+get(x,dotY+1)<.68)continue;
        let surround=0;
        for(let t=0;t<8;t++)surround+=get(x+.33*s*Math.cos(t*Math.PI/4),dotY+.33*s*Math.sin(t*Math.PI/4));
        if(surround<.71){n.len*=1.5;break;}
      }
      n.bar=bars.filter(x=>x<n.x).length;
      n.confidence=+n.confidence.toFixed(2);
      delete n.hollow;delete n.stemX;delete n.dir;delete n.s;
    }
    return {l,r,y:round(row.y),g,dx:row.dx,mid:row.mid,
      fit:row.fit.map(v=>[+v.y.toFixed(2),+v.g.toFixed(2)]),bars,notes};
  });
}
scope.scanScore=scan;
})(typeof module==="object"?module.exports:window);
