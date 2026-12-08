import{bj as u,bk as i,bl as f,bm as p,bn as a,az as P}from"./index-B61Oe7cp.js";function E(t){return t?{properties:{[a]:"yes"}}:{removeProperties:[a]}}function T(t){const n=!(t.length>0&&t.every(i));return{on:n,changing:t.filter(r=>i(r)!==n)}}const h=24,l=160;function O(t,n){return Object.values(t.items).filter(e=>u(e)===n).sort((e,o)=>e.id.localeCompare(o.id))[0]??null}function b(t){return P(t).map(n=>({slide:n,note:O(t,n.id)}))}function _(t){return{x:t.x,y:t.y+t.height+h,width:t.width,height:l}}function m(t){return{...f,[p]:t}}function g(t,n){return b(t).map(({slide:e,note:o},c)=>{const s=o?n(o).trim():"";return`## ${c+1}. ${e.title}

${s===""?"_No notes._":s}
`}).join(`
`)}export{h as N,_ as a,m as b,E as c,l as d,g as e,b as f,O as n,T as s};
