import{S as $,aJ as Y,fO as Z,a$ as ee,r as o,aK as j,aa as te,j as N,Q as ne,hu as q,aL as re,bv as se}from"./index-Cv5pJPuq.js";import{M as oe,s as ae,p as ie,m as ce}from"./morph-x-Vrz36H.js";const le=`(function(){
var MAX=${oe};
var els=[],stickies=[],ground=null,anims=[];
function vis(cs){return cs.display!=="none"&&cs.visibility!=="hidden"&&parseFloat(cs.opacity)>0}
function hasBg(cs){return (cs.backgroundColor&&cs.backgroundColor!=="transparent"&&!/rgba\\([^)]*,\\s*0\\)$/.test(cs.backgroundColor))||(cs.backgroundImage&&cs.backgroundImage!=="none")}
var MEDIA=/^(img|svg|video|canvas|picture|iframe|input|button|select|textarea|hr)$/;
function inl(cs,tag){return (cs.display==="inline"||cs.display==="contents")&&!MEDIA.test(tag)}
function decorated(cs){
  var bg=cs.backgroundColor;
  if(bg&&bg!=="transparent"&&!/rgba\\([^)]*,\\s*0\\)$/.test(bg))return true;
  if(cs.backgroundImage&&cs.backgroundImage!=="none")return true;
  if(cs.boxShadow&&cs.boxShadow!=="none")return true;
  return ["Top","Right","Bottom","Left"].some(function(s){return parseFloat(cs["border"+s+"Width"])>0&&cs["border"+s+"Style"]!=="none"});
}
function textBlock(el){
  if(!(el.textContent||"").trim())return false;
  for(var c=el.firstElementChild;c;c=c.nextElementSibling){
    var cs=getComputedStyle(c);
    if(cs.display!=="none"&&cs.display.indexOf("inline")!==0)return false;
  }
  return true;
}
function sig(el){var c=(el.getAttribute("class")||"").trim().split(/\\s+/).filter(Boolean).slice(0,4);return c.length?c.join(" "):undefined}
function isSticky(el){if(!el.hasAttribute("data-sticky"))return false;var sv=(el.getAttribute("data-sticky")||"").trim().toLowerCase();return sv!=="false"&&sv!=="off"&&sv!=="0"}
function scene(){
  els=[];stickies=[];var out=[],W=innerWidth,H=innerHeight;
  function walk(el,up){
    var tag=el.tagName.toLowerCase();
    if(/^(script|style|template|noscript|head|meta|link|title)$/.test(tag))return;
    var cs=getComputedStyle(el);if(!vis(cs))return;
    var r=el.getBoundingClientRect();
    var media=MEDIA.test(tag),text=!media&&!inl(cs,tag)&&textBlock(el);
    var sticky=isSticky(el);
    var on=r.width>=2&&r.height>=2&&r.bottom>0&&r.right>0&&r.top<H&&r.left<W;
    if(sticky&&on&&out.length<MAX){
      var si=out.length,sv=(el.getAttribute("data-sticky")||"").trim();els.push(el);stickies.push(true);
      out.push({i:si,parent:up,kind:media?"media":text?"text":"box",tag:tag,
        key:el.getAttribute("data-morph")||sv||el.id||undefined,
        sticky:true,
        text:text?(el.textContent||"").replace(/\\s+/g," ").trim().slice(0,160):undefined,
        src:media?(el.currentSrc||el.getAttribute("src")||undefined):undefined,
        cls:sig(el),x:r.left,y:r.top,w:r.width,h:r.height});
      return;
    }
    var leafBg=!media&&!text&&!inl(cs,tag)&&decorated(cs)&&!el.firstElementChild&&!(el.textContent||"").trim()&&r.width>=W*0.95&&r.height>=H*0.95;
    var box=!media&&!text&&!inl(cs,tag)&&decorated(cs)&&(r.width*r.height<W*H*0.9||leafBg);
    var at=up;
    if((media||text||box)&&on&&(cs.transform==="none"||cs.transform==="matrix(1, 0, 0, 1, 0, 0)")&&out.length<MAX){
      at=out.length;els.push(el);stickies.push(false);
      out.push({i:at,parent:up,kind:media?"media":text?"text":"box",tag:tag,
        key:el.getAttribute("data-morph")||el.id||undefined,
        text:text?(el.textContent||"").replace(/\\s+/g," ").trim().slice(0,160):undefined,
        src:media?(el.currentSrc||el.getAttribute("src")||undefined):undefined,
        cls:sig(el),x:r.left,y:r.top,w:r.width,h:r.height});
    }
    if(media||text||leafBg)return;
    for(var c=el.firstElementChild;c;c=c.nextElementSibling)walk(c,at);
  }
  /* Measured as shown: a twin resting invisible (its pose) has a body at
     opacity 0, and every piece in it would read as hidden. */
  var b=document.body,was=b?b.style.opacity:"";
  if(b){b.style.opacity="";walk(b,-1);b.style.opacity=was}
  prep();
  parent.postMessage({type:"isocan:morph:scene",w:W,h:H,pieces:out},"*");
}
/* **Every layer the morph will move exists, and has been painted, long
   before the morph.** Promoting a piece to its own layer at the moment it
   starts to move means painting it for the first time in front of the room:
   the first morphs opened on a blank stage, then a ground with no pieces on
   it, for three or four frames (measured 19 Oct). So the twin is laid out
   for the motion as soon as its pieces are known — the background lifted
   into its own layer, each piece promoted — and looks exactly the same. */
function prep(){
  if(!ground)lay();
  els.forEach(function(el,idx){
    if(stickies[idx]){el.style.willChange="opacity";return}
    el.style.transformOrigin="0 0";el.style.willChange="transform, opacity";
  });
}
function lay(){
  /* The slide's own background becomes a layer of its own, so it can fade
     while the pieces stand in front of it. Also lifts a full-viewport slide
     wrapper's background (e.g. <main class="slide">) so an arriving twin
     never blankets the departing slide's sticky chrome. */
  var de=document.documentElement,b=document.body,src=getComputedStyle(de);
  var bs=b?getComputedStyle(b):src;
  var pick=hasBg(src)?src:bs;
  var wrap=null,wcs=null;
  if(b){
    for(var c=b.firstElementChild;c;c=c.nextElementSibling){
      var t=c.tagName.toLowerCase();
      if(/^(script|style|template|noscript)$/.test(t))continue;
      var cr=c.getBoundingClientRect(),ccs=getComputedStyle(c);
      if(vis(ccs)&&parseFloat(ccs.opacity)>=0.99&&c.firstElementChild&&!isSticky(c)&&cr.width>=innerWidth*0.95&&cr.height>=innerHeight*0.95&&hasBg(ccs)){wrap=c;wcs=ccs;break}
    }
  }
  ground=document.createElement("div");
  var g=ground.style;g.position="fixed";g.inset="0";g.zIndex="-2147483647";g.pointerEvents="none";g.transformOrigin="0 0";g.willChange="transform, opacity";
  var bgCol=(wcs&&wcs.backgroundColor&&wcs.backgroundColor!=="transparent"&&!/rgba\\([^)]*,\\s*0\\)$/.test(wcs.backgroundColor))?wcs.backgroundColor:pick.backgroundColor;
  var bgSrc=(wcs&&wcs.backgroundImage&&wcs.backgroundImage!=="none")?wcs:pick;
  g.backgroundColor=bgCol;g.backgroundImage=bgSrc.backgroundImage;g.backgroundSize=bgSrc.backgroundSize;
  g.backgroundPosition=bgSrc.backgroundPosition;g.backgroundRepeat=bgSrc.backgroundRepeat;
  /* Nothing painted: the browser's own page colour, which is what the live frame shows. */
  if((!bgCol||bgCol==="rgba(0, 0, 0, 0)"||bgCol==="transparent")&&bgSrc.backgroundImage==="none")g.backgroundColor="Canvas";
  de.style.background="transparent";if(b)b.style.background="transparent";if(wrap)wrap.style.background="transparent";
  (b||de).appendChild(ground);
}
function reset(){
  anims.forEach(function(a){a.cancel()});anims=[];
}
/* **A pose: shown, or not at all.** A twin can take a frame or two to put
   a new picture on screen. So each twin rests in the pose its morph will
   START from — the slide on screen shown, its neighbours invisible — and
   arming changes nothing anybody could see in the meantime. */
function pose(shown){if(document.body)document.body.style.opacity=shown?"":"0"}
addEventListener("message",function(e){
  if(e.source!==parent||!e.data)return;var d=e.data;
  if(d.type==="isocan:morph:reset"){reset();return}
  if(d.type==="isocan:morph:pose"){if(!anims.length)pose(!!d.shown);return}
  if(d.type==="isocan:morph:play"){anims.forEach(function(a){a.play()});return}
  if(d.type!=="isocan:morph:arm"||!d.side)return;
  reset();prep();pose(true);var ms=+d.ms||1400;
  anims.push(ground.animate(d.side.ground,{duration:ms,fill:"both",easing:"linear"}));
  /* A track may carry its own timing: the flat content swaps run two
     keyframes per piece, staggered, on the compositor; the morph samples
     the whole beat linearly. */
  d.side.tracks.forEach(function(t){
    var el=els[t.i];if(!el)return;
    anims.push(el.animate(t.frames,{duration:+t.duration||ms,delay:+t.delay||0,fill:"both",easing:t.easing||"linear"}));
  });
  anims.forEach(function(a){a.pause();a.currentTime=0});
  requestAnimationFrame(function(){requestAnimationFrame(function(){parent.postMessage({type:"isocan:morph:armed"},"*")})});
});
function ready(){
  var fonts=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();
  fonts.then(function(){requestAnimationFrame(function(){requestAnimationFrame(scene)})});
}
if(document.readyState==="complete")ready();else addEventListener("load",ready);
/* The twin follows the live frame's size; pieces measured at the old size
   would land somewhere else. */
var again;addEventListener("resize",function(){if(anims.length)return;clearTimeout(again);again=setTimeout(scene,150)});
})();`;function ue(a){const i=`<script>${le}<\/script>`,l=a.search(/<\/body\s*>/i);return l===-1?a+i:a.slice(0,l)+i+a.slice(l)}function de(a){if(!a)return null;const i=a.versions.find(T=>T.id===a.currentVersionId)??a.versions[0];if(!i)return null;const l=ne(i,a.properties.face);return l.mimeType==="text/html"?l.blobHash:null}function pe({canvasId:a,itemId:i}){const l=$(e=>e.canvas),T=Y(),D=$(e=>Z(ee(e.record??{})))&&T,X=o.useMemo(()=>typeof window<"u"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches,[]),p=D&&!X,b=o.useMemo(()=>{if(!p||!l)return[];const e=l.items[i],t=new Set;return[e,j(l,i,1),j(l,i,-1)].map(n=>n?{itemId:n.id,hash:de(n)}:null).filter(n=>!n?.hash||t.has(n.hash)?!1:(t.add(n.hash),!0))},[p,l,i]),[k,_]=o.useState({}),[x,K]=o.useState({}),[w,U]=o.useState(null),[u,S]=o.useState(null),C=o.useRef(new Set),O=o.useRef(()=>{}),g=o.useRef(new Map),R=b.map(e=>e.hash).join(" ");o.useEffect(()=>{if(!R)return;let e=!0;for(const t of R.split(" "))k[t]===void 0&&te(a,t).then(n=>e&&_(r=>r[t]!==void 0?r:{...r,[t]:ue(n)})).catch(()=>{});return()=>{e=!1}},[R,a,k]),o.useEffect(()=>{if(!p)return;let e=null;const t=()=>{const c=document.querySelector(".fullscreen-stage .html-view-stack");if(c&&c!==e&&(n.disconnect(),n.observe(c),e=c),!c)return;const s=c.getBoundingClientRect();s.width<2||s.height<2||U(d=>d&&d.left===s.left&&d.top===s.top&&d.width===s.width&&d.height===s.height?d:{left:s.left,top:s.top,width:s.width,height:s.height})},n=new ResizeObserver(t);t();const r=window.setInterval(t,500);return window.addEventListener("resize",t),()=>{n.disconnect(),clearInterval(r),window.removeEventListener("resize",t)}},[p,i]),o.useEffect(()=>{if(!p)return;const e=t=>{for(const[n,r]of g.current){if(r.contentWindow!==t.source)continue;if(t.data?.type==="isocan:morph:armed")return O.current(n);const c=ae(t.data);c&&K(s=>({...s,[n]:c}));return}};return window.addEventListener("message",e),()=>window.removeEventListener("message",e)},[p]);const W=b.find(e=>e.itemId===i)?.hash,J=Object.keys(x).sort().join(" ");o.useEffect(()=>{if(!(!p||u))for(const[e,t]of g.current)t.contentWindow?.postMessage({type:"isocan:morph:pose",shown:e===W},"*")},[p,u,W,J]);const L=o.useRef({slides:b,scenes:x,playing:u,itemId:i});L.current={slides:b,scenes:x,playing:u,itemId:i},o.useEffect(()=>{if(!p)return;let e=[],t=0,n=0;const r=(c,s)=>g.current.get(c)?.contentWindow?.postMessage(s,"*");return q((c,s,d,H)=>{const y=L.current,m=y.slides.find(h=>h.itemId===y.itemId)?.hash,f=y.slides.find(h=>re(a,h.itemId)===c)?.hash;if(!m||!f||m===f||y.playing)return!1;const B=y.scenes[m],I=y.scenes[f],z=g.current.get(m),F=g.current.get(f);if(!B||!I||!z?.contentWindow||!F?.contentWindow)return!1;const v=se[d],A=d==="poof"||d==="drift"||d==="rise"?ie(d,B,I,s,v):ce(B,I,s);C.current=new Set;let M=!1;const G=()=>{M||(M=!0,clearTimeout(n),r(m,{type:"isocan:morph:play"}),r(f,{type:"isocan:morph:play"}),e=A.scene.length?[z,F].map(h=>h.animate(A.scene,{duration:v,fill:"both",easing:"linear"})):[],S({from:m,to:f,armed:!0}),document.documentElement.dataset.morph="playing",H(),clearTimeout(t),t=window.setTimeout(()=>{document.documentElement.dataset.morph="ready",S(null),requestAnimationFrame(()=>{e.forEach(h=>h.cancel()),e=[],r(m,{type:"isocan:morph:reset"}),r(f,{type:"isocan:morph:reset"}),r(m,{type:"isocan:morph:pose",shown:!1}),r(f,{type:"isocan:morph:pose",shown:!0})})},v))};return O.current=h=>{C.current.add(h),C.current.has(m)&&C.current.has(f)&&G()},n=window.setTimeout(()=>{M||(M=!0,r(m,{type:"isocan:morph:reset"}),r(f,{type:"isocan:morph:reset"}),S(null),H())},900),r(m,{type:"isocan:morph:arm",side:A.out,ms:v}),r(f,{type:"isocan:morph:arm",side:A.in,ms:v}),S({from:m,to:f,armed:!1}),!0}),document.documentElement.dataset.morph="ready",()=>{delete document.documentElement.dataset.morph,q(null),clearTimeout(t),clearTimeout(n),e.forEach(c=>c.cancel())}},[p,a]);const P=new Set([...b.map(e=>e.hash),...u?[u.from,u.to]:[]]),E=o.useRef([]);E.current=[...E.current.filter(e=>P.has(e)),...[...P].filter(e=>!E.current.includes(e))];const Q=E.current;if(!p||!w)return null;const V=u?u.from:b.find(e=>e.itemId===i)?.hash;return N.jsx("div",{className:"morph-stage","data-playing":u?.armed?"":void 0,"aria-hidden":!0,style:{left:w.left,top:w.top,width:w.width,height:w.height},children:Q.map(e=>k[e]===void 0?null:N.jsx("iframe",{ref:t=>{t?g.current.set(e,t):g.current.delete(e)},className:"morph-frame","data-role":u?.from===e?"out":u?.to===e?"in":void 0,"data-current":e===V?"":void 0,"data-ready":x[e]?"":void 0,sandbox:"allow-scripts",srcDoc:k[e],tabIndex:-1,title:""},e))})}export{pe as MorphStage};
