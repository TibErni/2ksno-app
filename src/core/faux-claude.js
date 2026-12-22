'use strict';
/*
 * Un faux serveur Claude, sur cet ordinateur seulement : pour les tests et les tests intégrés. Rien ne part sur Internet.
 * Il suit la forme de la vraie API (flux d'événements, usage, erreurs), sans aucune intelligence.
 *
 *   const faux = await creerFauxClaude((corps, n) => ({ json, … }))   // n : 1 pour la première demande
 *   faux.adresse, faux.demandes [{ methode, url, entetes, corps }], faux.fermer()
 *
 * Une réponse : { json | texte, stop, usage, morceaux, blocs, pause (ms entre morceaux), attendre (promesse avant le texte),
 *                 coupe: n (la connexion casse après n morceaux), erreurFlux: { type }, statut + erreur: { type, details }, muet }
 */
const http = require('node:http');

const VERSIONS = {
  versions: { A: { vise: 'la suite', texte: 'content que ça te parle, tu poses quand ?' }, B: { vise: 'son projet', texte: 'lourd, tu bosses sur un projet ?' }, C: { vise: 'une autre prod', texte: "jte prépare une autre prod dans le même style" } },
  preferee: 'A', raison: 'il a aimé la prod', remarque: null,
};
const USAGE = { input_tokens: 400, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000 };

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function creerFauxClaude(repondre = () => ({})) {
  const demandes = [];
  let n = 0;
  const serveur = http.createServer(async (requete, reponse) => {
    let texte = '';
    try { for await (const m of requete.setEncoding('utf8')) texte += m; } catch { return; }
    const corps = texte ? JSON.parse(texte) : null;
    demandes.push({ methode: requete.method, url: requete.url, entetes: requete.headers, corps });
    const envoi = requete.method === 'POST';
    if (envoi) n++;
    const r = await repondre(corps, n, requete) ?? {};
    if (r.muet) return;
    const json = (statut, x) => { reponse.writeHead(statut, { 'content-type': 'application/json', 'request-id': 'req_essai', ...r.entetes }); reponse.end(JSON.stringify(x)); };
    if (r.erreur) { json(r.statut, { type: 'error', error: { message: 'essai', ...r.erreur }, request_id: 'req_essai' }); return; }
    if (!envoi) { json(200, { type: 'model', id: decodeURIComponent(requete.url.split('/').at(-1).split('?')[0]), display_name: 'essai', created_at: '2026-01-01T00:00:00Z' }); return; }

    const usage = { ...USAGE, ...r.usage };
    const dire = (type, x = {}) => reponse.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
    reponse.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'request-id': 'req_essai' });
    dire('message_start', { message: { id: 'msg_essai', type: 'message', role: 'assistant', model: r.modele ?? corps.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
    dire('ping');
    let i = 0;
    for (const bloc of r.blocs ?? [{ type: 'thinking', thinking: '', signature: '' }]) {
      dire('content_block_start', { index: i, content_block: bloc });
      if (bloc.type === 'thinking') dire('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'essai' } });
      dire('content_block_stop', { index: i++ });
    }
    await r.attendre;
    const sortie = r.texte ?? JSON.stringify(r.json ?? VERSIONS);
    const taille = Math.max(1, Math.ceil(sortie.length / (r.morceaux ?? 8)));
    if (sortie) dire('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
    for (let d = 0, m = 1; d < sortie.length; d += taille, m++) {
      if (reponse.destroyed) return;
      dire('content_block_delta', { index: i, delta: { type: 'text_delta', text: sortie.slice(d, d + taille) } });
      if (r.pause) await pause(r.pause);
      if (r.coupe === m) { await pause(20); reponse.destroy(); return; }
      if (r.erreurFlux && m === 2) { dire('error', { error: { message: 'essai', ...r.erreurFlux }, request_id: 'req_essai' }); reponse.end(); return; }
    }
    if (sortie) dire('content_block_stop', { index: i });
    dire('message_delta', { delta: { stop_reason: r.stop ?? 'end_turn', stop_sequence: null, stop_details: r.stop === 'refusal' ? { type: 'refusal', category: null } : null }, usage });
    dire('message_stop');
    reponse.end();
  });
  await new Promise((ok, ko) => { serveur.once('error', ko); serveur.listen(0, '127.0.0.1', ok); });
  return { adresse: `http://127.0.0.1:${serveur.address().port}`, demandes, fermer: () => { serveur.close(); serveur.closeAllConnections(); } };
}

module.exports = { creerFauxClaude, VERSIONS, USAGE };
