'use strict';
// Chiffre la clé Claude avec le coffre du système (Windows : lisible seulement par ce compte, sur cet ordinateur).
const { safeStorage } = require('electron');

/** Sous Linux sans trousseau, Electron « chiffre » avec un mot de passe connu de tous : ça ne compte pas. */
const vrai = () => process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend());

module.exports = {
  disponible: async () => vrai() && safeStorage.isAsyncEncryptionAvailable(),
  chiffrer: (texte) => safeStorage.encryptStringAsync(texte),
  dechiffrer: async (donnees) => (await safeStorage.decryptStringAsync(donnees)).result,
};
