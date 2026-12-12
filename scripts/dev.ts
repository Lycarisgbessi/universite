// Démarre le serveur en mode développement, avec les réglages confortables par défaut :
// mode démonstration (comptes d'essai, codes affichés, paiements simulés) sauf mention contraire.
process.env.APP_MODE ??= 'demo';

if (process.env.NODE_ENV === 'production') {
  console.error('Le script de développement ne doit pas être utilisé en production : lancez « npm start ».');
  process.exit(1);
}

await import('../server/main.ts');
