import{bm as u,bn as i,bo as f,bp as p,bq as a,aC as P}from"./index-Dp5ie7En.js";function E(t){return t?{properties:{[a]:"yes"}}:{removeProperties:[a]}}function T(t){const n=!(t.length>0&&t.every(i));return{on:n,changing:t.filter(r=>i(r)!==n)}}const h=24,O=160;function b(t,n){return Object.values(t.items).filter(e=>u(e)===n).sort((e,o)=>e.id.localeCompare(o.id))[0]??null}function d(t){return P(t).map(n=>({slide:n,note:b(t,n.id)}))}function _(t){return{x:t.x,y:t.y+t.height+h,width:t.width,height:O}}function m(t){return{...f,[p]:t}}function g(t,n){return d(t).map(({slide:e,note:o},c)=>{const s=o?n(o).trim():"";return`## ${c+1}. ${e.title}

${s===""?"_No notes._":s}
`}).join(`
`)}export{h as N,_ as a,m as b,E as c,O as d,g as e,d as f,b as n,T as s};
