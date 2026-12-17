import{cp as a,cq as c}from"./index-BRU0u-8O.js";import{S as m,a as i,s as p}from"./shortcuts-CQwe3lrb.js";function f(){return a().filter(o=>o.key).map(o=>({keys:[`⇧${o.key}`],does:`${o.emoji} ${o.on}, or ${o.off.toLowerCase()} — on the selection`,group:"Items",note:"A property on the item, so anybody can take it off"}))}function d(){const o=t=>t.keys.map(n=>c(n)).join(" / "),s=Math.max(...m.map(t=>o(t).length))+2;return i.map(t=>{const n=[...p(t),...f().filter(e=>e.group===t)].map(e=>{const r=`  ${o(e).padEnd(s)}${e.does}`;return e.note?`${r}
  ${"".padEnd(s)}${e.note}`:r});return`${t}
${n.join(`
`)}`}).join(`

`)}export{f as m,d as s};
