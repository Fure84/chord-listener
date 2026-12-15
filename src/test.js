const C=require('./core.js');
const sr=44100;
function midiF(m){return 440*Math.pow(2,(m-69)/12);}
function chordNotes(root,iv,oct=3){ // guitar-ish voicing: root at ~E2..., spread
  const base=36+root; // C2 + root
  const notes=[base]; iv.slice(1).forEach((i,k)=>notes.push(base+12+i+(k>1?12:0)));
  notes.push(base+12+iv[0]+12);return notes;
}
function render(prog,secEach,cents=0,noise=0.01){
  const n=Math.floor(sr*secEach*prog.length), x=new Float32Array(n);
  prog.forEach((ch,ci)=>{
    const [root,iv]=ch;const notes=chordNotes(root,iv);
    const i0=Math.floor(ci*secEach*sr),i1=Math.floor((ci+1)*secEach*sr);
    notes.forEach((m,ni)=>{
      const f=midiF(m+cents/100); const strum=ni*0.02*sr;
      for(let h=1;h<=6;h++){const a=0.18/h; const w=2*Math.PI*f*h/sr; const ph=Math.random()*6.28;
        for(let i=i0+strum;i<i1;i++){const t=(i-i0)/sr; x[i]+=a*Math.exp(-t*0.8)*Math.sin(w*(i-i0)+ph);} }
    });
  });
  for(let i=0;i<n;i++)x[i]+=noise*(Math.random()*2-1);
  return x;
}
function run(x,label){
  const an=C.makeAnalyzer(sr,16384), hop=Math.round(sr*0.125), frames=[];
  for(let o=0;o+16384<=x.length;o+=hop)frames.push(an(x,o));
  const t0=Date.now();
  const r=C.analyzeFrames(frames,0.125,{final:true});
  const segs=C.mergeSegments(r.segments);
  console.log(label,'key:',r.key?C.keyName(r.key):'-',r.keys.slice(0,3).map(k=>C.keyName(k)+' '+k.p.toFixed(2)).join(' | '),'tuning',r.tuningCents,'c', 'ms',Date.now()-t0);
  console.log('  ',segs.map(s=>C.chordName(s.state,r.key)+'@'+s.t0.toFixed(1)).join(' '));
}
const M=[0,4,7],m=[0,3,7],S7=[0,4,7,10];
run(render([[9,m],[5,M],[0,M],[7,M],[9,m],[5,M],[0,M],[7,M]],2),'Am F C G');
run(render([[7,M],[0,M],[2,M],[7,M],[7,M],[0,M],[2,M],[7,M]],2,-30),'G C D G (-30c)');
run(render([[4,m],[0,M],[7,M],[2,M],[4,m],[0,M],[7,M],[2,M]],1.5,20,0.03),'Em C G D noisy');
run(render([[0,M],[9,m],[5,M],[7,S7],[0,M],[9,m],[5,M],[7,S7]],2),'C Am F G7');
run(render([[10,M],[3,M],[5,M],[10,M],[3,M],[5,M],[10,M]],2),'Bb Eb F');
// voicings
for(const inst of ['guitar','ukulele']){
  for(const [nm,r,q] of [['C',0,0],['G',7,0],['D',2,0],['A',9,0],['E',4,0],['F',5,0],['Am',9,1],['Em',4,1],['Dm',2,1],['Bm',11,1],['G7',7,2],['Cmaj7',0,4],['Am7',9,3],['Bb',10,0],['F#m',6,1],['Dsus4',2,5]]){
    const v=C.voicings(inst,r,q);
    console.log(inst,nm,v.slice(0,3).map(x=>C.shortShape(x)+'('+x.cost.toFixed(1)+')').join('  '));
  }
}
