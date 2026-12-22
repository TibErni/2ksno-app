// La barre de défilement : fine, posée sur le contenu, visible seulement là où se trouve la souris.
// Celles de Windows prennent de la place et décalent tout ; elles sont cachées dans base.css.
import { h } from './dom.js';

const barre = h('div', { class: 'barre', 'aria-hidden': 'true' });
let zone = null; // ce qui défile sous la souris
let tirage = null;

const defile = (e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY);
function zoneDe(el) {
  for (let e = el; e instanceof Element; e = e.parentElement) if (defile(e)) return e;
  return null;
}

function placer() {
  if (!zone?.isConnected || !defile(zone)) { zone = null; barre.remove(); return; }
  const r = zone.getBoundingClientRect();
  const haut = zone.clientHeight;
  const taille = Math.max(36, (haut * haut) / zone.scrollHeight);
  const y = r.top + zone.clientTop + ((haut - taille) * zone.scrollTop) / (zone.scrollHeight - haut);
  Object.assign(barre.style, { left: `${r.right - 16}px`, top: `${y}px`, height: `${taille}px` });
  const hote = zone.closest('dialog, [popover]') ?? document.body; // au-dessus d'une boîte ouverte aussi
  if (barre.parentElement !== hote) hote.append(barre);
}

document.addEventListener('pointerover', (e) => {
  if (tirage || e.target === barre || e.pointerType === 'touch') return;
  zone = zoneDe(e.target);
  placer();
});
document.addEventListener('scroll', (e) => { if (e.target === zone) placer(); }, { capture: true, passive: true });
document.documentElement.addEventListener('pointerleave', () => { if (!tirage) { zone = null; placer(); } });

barre.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  barre.setPointerCapture(e.pointerId);
  tirage = { y: e.clientY, depart: zone.scrollTop, pas: (zone.scrollHeight - zone.clientHeight) / (zone.clientHeight - barre.offsetHeight) };
});
barre.addEventListener('pointermove', (e) => { if (tirage && zone) zone.scrollTop = tirage.depart + (e.clientY - tirage.y) * tirage.pas; });
for (const fin of ['pointerup', 'pointercancel']) barre.addEventListener(fin, () => { tirage = null; });
