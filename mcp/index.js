'use strict';
/*
 * Serveur MCP de 2KSNO : un client mince du pont de l'application. Il ne touche jamais aux données.
 * La liste des outils et les consignes viennent de l'application : la mettre à jour suffit, sans réinstaller l'extension.
 * Application fermée au démarrage de Claude : la copie de secours sert, jusqu'à la première réponse de l'application.
 */
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const { version } = require('../package.json');
const secours = require('../src/core/outils');
const { creerClient } = require('./client');

// La sortie standard est réservée au protocole.
console.log = console.info = console.debug = console.error;

const appeler = creerClient();
let connu = { outils: secours.OUTILS, consignes: secours.INSTRUCTIONS, liste: null };

/** Redemande la liste à l'application. Rend vrai si elle a changé. */
async function relire() {
  const neuf = await appeler.accueil();
  if (!neuf || neuf.liste === connu.liste) return false;
  const change = JSON.stringify(neuf.outils) !== JSON.stringify(connu.outils);
  connu = neuf;
  return change;
}

async function demarrer() {
  await relire();
  const serveur = new Server({ name: '2ksno', version }, { capabilities: { tools: { listChanged: true } }, instructions: connu.consignes });

  serveur.setRequestHandler(ListToolsRequestSchema, async () => {
    await relire();
    return { tools: connu.outils };
  });
  serveur.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const reponse = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError && { isError }) });
    try {
      return reponse(await appeler(params.name, params.arguments ?? {}));
    } catch (e) {
      return reponse(e.message, true);
    } finally {
      // L'application a été ouverte ou mise à jour depuis : Claude relit la liste.
      if (appeler.liste && appeler.liste !== connu.liste) relire().then((change) => change && serveur.sendToolListChanged()).catch(() => {});
    }
  });

  process.stdin.on('end', () => process.exit(0)); // Claude s'est fermé
  await serveur.connect(new StdioServerTransport());
}

demarrer().catch((e) => {
  console.error(e);
  process.exit(1);
});
