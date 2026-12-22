'use strict';
// Petites règles sans Electron : liens permis, commande pour Claude Code, taille de fenêtre.
const { ErreurMetier } = require('../core/base');
const { normaliserPseudo } = require('../core/calculs');

/** Lien à ouvrir : https seulement. `connu` = un profil Instagram, qu'on ouvre sans demander. */
function lireLien(texte) {
  let url;
  try { url = new URL(String(texte).trim()); } catch { throw new ErreurMetier('Ce lien est illisible.'); }
  if (url.protocol !== 'https:') throw new ErreurMetier('Seuls les liens https s\'ouvrent.');
  if (url.username || url.password) throw new ErreurMetier('Ce lien cache sa vraie adresse : il ne sera pas ouvert.');
  const profil = /^\/([a-z0-9._]{1,30})\/?$/i.exec(url.pathname);
  const connu = url.host === 'www.instagram.com' && !url.search && Boolean(profil && normaliserPseudo(url.href) === profil[1].toLowerCase());
  return { href: url.href, domaine: url.host, connu };
}

/** Entre guillemets simples pour PowerShell : rien n'y est interprété, une apostrophe se double (même courbe). */
const guillemets = (t) => `'${t.replace(/['‘’‚‛]/g, '$&$&')}'`;

/**
 * La commande à coller dans PowerShell pour Claude Code. L'application elle-même sert de Node.
 * '--' est entre guillemets, sinon PowerShell l'avale quand claude est un script .ps1.
 */
function commandeClaudeCode({ exe, script, donnees = null }) {
  const env = ['ELECTRON_RUN_AS_NODE=1', ...(donnees ? [`DEUXKSNO_DONNEES=${donnees}`] : [])].map(guillemets).join(' ');
  return `claude mcp add 2ksno --scope user --env ${env} '--' ${guillemets(exe)} ${guillemets(script)}`;
}

/** Garde la place mémorisée si elle est encore sur un écran, sinon laisse Windows choisir. */
function placeFenetre(memoire, ecrans) {
  const defaut = { width: 1240, height: 820 };
  const { x, y, width, height } = memoire ?? {};
  if (![x, y, width, height].every(Number.isFinite)) return defaut;
  const visible = ecrans.some(({ workArea: e }) => x + width > e.x + 100 && x < e.x + e.width - 100 && y >= e.y - 10 && y < e.y + e.height - 60);
  return visible ? { x, y, width: Math.max(width, 720), height: Math.max(height, 500) } : defaut;
}

module.exports = { lireLien, commandeClaudeCode, placeFenetre };
