import{bS as f,bT as a,bU as h,ap as p,bV as P,bW as i,bf as b}from"./index-BEyfLypG.js";function _(t){return t?{properties:{[i]:"yes"}}:{removeProperties:[i]}}function g(t){const n=!(t.length>0&&t.every(a));return{on:n,changing:t.filter(e=>a(e)!==n)}}const O=24,c=160;function T(t,n){return Object.values(t.items).filter(o=>f(o)===n).sort((o,s)=>o.id.localeCompare(s.id))[0]??null}function d(t){return b(t).map(n=>({slide:n,note:T(t,n.id)}))}function l(t,n){const e=n?Math.max(c,h(t.width,n,"body","sans")):c;return{x:t.x,y:t.y+t.height+O,width:t.width,height:e}}function m(t){return{...p,[P]:t}}function x(t,n){return d(t).map(({slide:o,note:s},u)=>{const r=s?n(s).trim():"";return`## ${u+1}. ${o.title}

${r===""?"_No notes._":r}
`}).join(`
`)}export{O as N,l as a,m as b,_ as c,c as d,x as e,d as f,T as n,g as s};
