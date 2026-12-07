import{fs as E,bt as v,R as u,bT as p,V as w,ay as S,gt as T,bV as W,W as b}from"./index-CiO_poPx.js";import{b as C}from"./canvas-group-arrange-g1smgn2P.js";import{f as F}from"./fit-Ds803uZ2.js";import"./tidy-CFldWQx4.js";const z=2400,f={width:1280,height:800},m=e=>Math.max(80,Math.min(z,Math.round(e)));async function H(e,r,i){if(i.startsWith("image/")&&i!=="image/svg+xml"){const t=new Image;t.src=E(e,r);try{return await t.decode(),{width:m(t.naturalWidth),height:m(t.naturalHeight)}}catch{return f}}if(i==="text/html"||i==="image/svg+xml"){const t=await v(e,r).catch(()=>null);if(t===null)return f;const n=await I(t,i);if(n)return n}return f}const x=`<script>
  // Measured at the widest the content would ever be asked for, so a
  // responsive page reports the layout it prefers rather than the one this
  // frame happens to force on it.
  const send = () => {
    const d = document.documentElement, b = document.body;
    parent.postMessage({ isocanMeasure: true,
      width: Math.max(d.scrollWidth, b ? b.scrollWidth : 0),
      height: Math.max(d.scrollHeight, b ? b.scrollHeight : 0) }, "*");
  };
  if (document.readyState === "complete") send();
  else addEventListener("load", send);
  setTimeout(send, 700);
<\/script>`;function I(e,r){return new Promise(i=>{const t=document.createElement("iframe");t.setAttribute("sandbox","allow-scripts"),t.style.cssText="position:fixed; left:-10000px; top:0; width:2400px; height:1400px; border:0; visibility:hidden;";const n=h=>{window.removeEventListener("message",a),clearTimeout(d),t.remove(),i(h)},a=h=>{if(h.source!==t.contentWindow)return;const c=h.data;!c?.isocanMeasure||!c.width||!c.height||n({width:m(c.width),height:m(c.height)})},d=setTimeout(()=>n(null),2500);window.addEventListener("message",a),t.srcdoc=r==="image/svg+xml"?`<body style="margin:0">${e}${x}`:e+x,document.body.appendChild(t)})}async function G(e,r,i){const t=u.getState();if(t.canvasId!==e)return;const n=t.canvas;if(!n)return;const a=[];for(const o of i){const s=n.items[o];if(!s||p()&&w(s))continue;const l=s.versions.find(y=>y.id===s.currentVersionId)??s.versions.at(-1);if(!l)continue;const g=S(s)?await v(e,l.blobHash).catch(()=>null):null,M=(g===null?null:T(s,g))??await H(e,l.blobHash,l.mimeType);a.push({itemId:o,...M})}if(u.getState().canvasId!==e)return;if(p()){const o=i.filter(s=>n.items[s]&&w(n.items[s])).map(s=>({itemId:s}));(o.length||a.length)&&await W(e,r,C({project:t.record,canvas:n},[...o,...a]));return}if(a.length===0)return;const d=u.getState().canvas;if(!d)return;const{resizes:h,moves:c}=F(d,a);for(const o of h)await b(e,r,{type:"item.resize",itemId:o.itemId,width:o.width,height:o.height});c.length>0&&await b(e,r,{type:"items.move",moves:c})}export{G as fitToContent};
