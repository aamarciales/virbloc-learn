
const boxes=[...document.querySelectorAll('[data-track]')];
function progress(){document.querySelector('#progress').textContent=boxes.filter(b=>b.checked).length+' de '+boxes.length+' marcas en este navegador (vídeo, lectura y práctica)';}
boxes.forEach(b=>{const key='guia-general-agentes-v1-'+b.dataset.track;try{b.checked=localStorage.getItem(key)==='1'}catch{}b.onchange=()=>{try{localStorage.setItem(key,b.checked?'1':'0')}catch{}progress()}});progress();
document.querySelectorAll('.copy').forEach(b=>b.onclick=async()=>{const code=b.nextElementSibling;try{await navigator.clipboard.writeText(code.textContent);b.textContent='Copiado'}catch{const r=document.createRange();r.selectNodeContents(code);const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent='Texto seleccionado: usa Copiar'}});
let opened=[];addEventListener('beforeprint',()=>{opened=[...document.querySelectorAll('details')].map(d=>[d,d.open]);opened.forEach(([d])=>d.open=true)});addEventListener('afterprint',()=>opened.forEach(([d,o])=>d.open=o));document.querySelector('#print').onclick=()=>window.print();

function openSession() {
  const target = document.getElementById(location.hash.slice(1));
  if (target instanceof HTMLDetailsElement) target.open = true;
}
window.addEventListener('hashchange', openSession);
openSession();
