import{bw as h,bx as a,by as f,bz as p,bA as O,bB as i,aO as P}from"./index-6OuiGuHb.js";function _(t){return t?{properties:{[i]:"yes"}}:{removeProperties:[i]}}function g(t){const n=!(t.length>0&&t.every(a));return{on:n,changing:t.filter(e=>a(e)!==n)}}const b=24,c=160;function d(t,n){return Object.values(t.items).filter(o=>h(o)===n).sort((o,s)=>o.id.localeCompare(s.id))[0]??null}function E(t){return P(t).map(n=>({slide:n,note:d(t,n.id)}))}function l(t,n){const e=n?Math.max(c,f(t.width,n,"body","sans")):c;return{x:t.x,y:t.y+t.height+b,width:t.width,height:e}}function m(t){return{...p,[O]:t}}function x(t,n){return E(t).map(({slide:o,note:s},u)=>{const r=s?n(s).trim():"";return`## ${u+1}. ${o.title}

${r===""?"_No notes._":r}
`}).join(`
`)}export{b as N,l as a,m as b,_ as c,c as d,x as e,E as f,d as n,g as s};
