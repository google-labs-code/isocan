import{bg as u,bh as i,bi as a,bj as f,bk as h,at as p}from"./index-vsmrWF7P.js";function E(t){return t?{properties:{[a]:"yes"}}:{removeProperties:[a]}}function T(t){const n=!(t.length>0&&t.every(i));return{on:n,changing:t.filter(r=>i(r)!==n)}}const P=24,O=160;function b(t,n){return Object.values(t.items).filter(e=>u(e)===n).sort((e,o)=>e.id.localeCompare(o.id))[0]??null}function d(t){return p(t).map(n=>({slide:n,note:b(t,n.id)}))}function _(t){return{x:t.x,y:t.y+t.height+P,width:t.width,height:O}}function g(t){return{...f,[h]:t}}function m(t,n){return d(t).map(({slide:e,note:o},c)=>{const s=o?n(o).trim():"";return`## ${c+1}. ${e.title}

${s===""?"_No notes._":s}
`}).join(`
`)}export{P as N,_ as a,g as b,E as c,O as d,m as e,d as f,b as n,T as s};
