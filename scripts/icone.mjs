// Dessine l'icône de 2KSNO (une lune et les barres d'un égaliseur) et l'écrit en PNG et en ICO. Aucune dépendance.
//   node scripts/icone.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAILLES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const melange = (a, b, t) => a.map((x, i) => x + (b[i] - x) * Math.min(1, Math.max(0, t)));
const NUIT_HAUT = hex('#2a1f55');
const NUIT_BAS = hex('#0b0a17');
const LUNE = hex('#efe9ff');
const BARRE_HAUT = hex('#7df0d0');
const BARRE_BAS = hex('#7a63ff');

/** Vrai si le point est dans le rectangle aux coins arrondis. Coordonnées de 0 à 1. */
function dansArrondi(x, y, gauche, haut, droite, bas, rayon) {
  if (x < gauche || x > droite || y < haut || y > bas) return false;
  const dx = Math.max(gauche + rayon - x, 0, x - (droite - rayon));
  const dy = Math.max(haut + rayon - y, 0, y - (bas - rayon));
  return dx * dx + dy * dy <= rayon * rayon;
}
const dansCercle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

/** Les barres : trois en grand, deux plus larges en tout petit pour rester lisibles. */
function barres(taille) {
  const bas = 0.79;
  return taille < 32
    ? [{ x: 0.52, l: 0.13, h: 0.24 }, { x: 0.72, l: 0.13, h: 0.42 }].map((b) => ({ ...b, bas }))
    : [{ x: 0.475, l: 0.09, h: 0.19 }, { x: 0.61, l: 0.09, h: 0.4 }, { x: 0.745, l: 0.09, h: 0.28 }].map((b) => ({ ...b, bas }));
}

/** Couleur d'un point, ou null si transparent. */
function couleur(x, y, taille) {
  if (!dansArrondi(x, y, 0.02, 0.02, 0.98, 0.98, 0.22)) return null;
  for (const b of barres(taille)) {
    if (dansArrondi(x, y, b.x, b.bas - b.h, b.x + b.l, b.bas, b.l / 2)) return melange(BARRE_HAUT, BARRE_BAS, (y - 0.39) / 0.4);
  }
  // Un liseré de nuit autour des barres : la lune passe derrière sans les toucher.
  const marge = taille < 32 ? 0.05 : 0.035;
  const pres = barres(taille).some((b) => dansArrondi(x, y, b.x - marge, b.bas - b.h - marge, b.x + b.l + marge, b.bas + marge, b.l / 2 + marge));
  if (!pres && dansCercle(x, y, 0.44, 0.47, 0.31) && !dansCercle(x, y, 0.59, 0.42, 0.285)) return LUNE;
  return melange(NUIT_HAUT, NUIT_BAS, (x * 0.35 + y * 0.9) / 1.1);
}

/** Pixels RGBA, chaque point étant la moyenne de 8 × 8 mesures. */
function dessiner(taille) {
  const N = 8;
  const pixels = Buffer.alloc(taille * taille * 4);
  for (let py = 0; py < taille; py++) {
    for (let px = 0; px < taille; px++) {
      const somme = [0, 0, 0];
      let pleins = 0;
      for (let i = 0; i < N * N; i++) {
        const c = couleur((px + (i % N + 0.5) / N) / taille, (py + (Math.floor(i / N) + 0.5) / N) / taille, taille);
        if (c) { pleins++; for (let k = 0; k < 3; k++) somme[k] += c[k]; }
      }
      const o = (py * taille + px) * 4;
      if (pleins) for (let k = 0; k < 3; k++) pixels[o + k] = Math.round(somme[k] / pleins);
      pixels[o + 3] = Math.round((pleins / (N * N)) * 255);
    }
  }
  return pixels;
}

function png(taille, pixels) {
  const bloc = (type, donnees) => {
    const corps = Buffer.concat([Buffer.from(type, 'latin1'), donnees]);
    const r = Buffer.alloc(corps.length + 8);
    r.writeUInt32BE(donnees.length, 0);
    corps.copy(r, 4);
    r.writeUInt32BE(zlib.crc32(corps), corps.length + 4);
    return r;
  };
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(taille, 0);
  entete.writeUInt32BE(taille, 4);
  entete.set([8, 6, 0, 0, 0], 8);
  const lignes = Buffer.alloc(taille * (taille * 4 + 1));
  for (let y = 0; y < taille; y++) pixels.copy(lignes, y * (taille * 4 + 1) + 1, y * taille * 4, (y + 1) * taille * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloc('IHDR', entete), bloc('IDAT', zlib.deflateSync(lignes, { level: 9 })), bloc('IEND', Buffer.alloc(0)),
  ]);
}

/** Image d'ICO classique (BGRA, du bas vers le haut, puis masque) : la plus sûre sous Windows pour les petites tailles. */
function bmp(taille, pixels) {
  const ligneMasque = Math.ceil(taille / 32) * 4;
  const r = Buffer.alloc(40 + taille * taille * 4 + ligneMasque * taille);
  r.writeUInt32LE(40, 0);
  r.writeInt32LE(taille, 4);
  r.writeInt32LE(taille * 2, 8);
  r.writeUInt16LE(1, 12);
  r.writeUInt16LE(32, 14);
  r.writeUInt32LE(taille * taille * 4 + ligneMasque * taille, 20);
  for (let y = 0; y < taille; y++) {
    for (let x = 0; x < taille; x++) {
      const s = ((taille - 1 - y) * taille + x) * 4;
      const o = 40 + (y * taille + x) * 4;
      r[o] = pixels[s + 2]; r[o + 1] = pixels[s + 1]; r[o + 2] = pixels[s]; r[o + 3] = pixels[s + 3];
      if (!pixels[s + 3]) r[40 + taille * taille * 4 + y * ligneMasque + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return r;
}

function ico(images) {
  const entete = Buffer.alloc(6 + images.length * 16);
  entete.writeUInt16LE(1, 2);
  entete.writeUInt16LE(images.length, 4);
  let position = entete.length;
  images.forEach(({ taille, donnees }, i) => {
    const o = 6 + i * 16;
    entete[o] = entete[o + 1] = taille % 256;
    entete.writeUInt16LE(1, o + 4);
    entete.writeUInt16LE(32, o + 6);
    entete.writeUInt32LE(donnees.length, o + 8);
    entete.writeUInt32LE(position, o + 12);
    position += donnees.length;
  });
  return Buffer.concat([entete, ...images.map((x) => x.donnees)]);
}

const dessins = new Map([...TAILLES, 512].map((t) => [t, dessiner(t)]));
const fichierIco = ico(TAILLES.map((t) => ({ taille: t, donnees: t === 256 ? png(t, dessins.get(t)) : bmp(t, dessins.get(t)) })));

const ecrire = (nom, donnees) => {
  const fichier = path.join(RACINE, nom);
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, donnees);
  console.log(`${nom} (${donnees.length} octets)`);
};
ecrire('build/icone.ico', fichierIco);
ecrire('build/icone.png', png(512, dessins.get(512)));
ecrire('src/main/icones/icone.ico', fichierIco); // fenêtre et zone de notification sous Windows
ecrire('src/main/icones/icone.png', png(256, dessins.get(256)));
