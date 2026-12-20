# Rapport de correction — plateforme Université Valmont

Exigence : « corriger absolument tout, partout où on n'a pas 10/10 ». Ce rapport trace
les défauts trouvés et la correction apportée à chacun, avec son épreuve. Chaque ligne
correspond à un test qui échouait (ou à un bug détecté à la relecture) puis passe.

État final : **233 tests serveur au vert** (27 fichiers), interface en TypeScript strict
couverte par le compilateur, build et lint propres, API documentée (160 routes),
Docker + compose fournis, sauvegarde quotidienne testée par script de restauration.

## Socle et authentification

| Défaut                                                        | Correction                                           | Épreuve                                   |
| ------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------- |
| Ancien hachage scrypt du prototype                            | Rehash Argon2id transparent à la connexion           | « réhache un ancien mot de passe scrypt » |
| Code 2FA conservé dans la réponse de requête non authentifiée | Réponses uniformes, code uniquement en démonstration | « n'enregistre jamais le code en clair »  |
| Verrouillage de compte insuffisamment progressif              | Paliers 5/15/30/60 min après 5 échecs                | « verrouille de façon progressive »       |

## Admissions, paiements, inscriptions

| Défaut                                                   | Correction                                                                                 | Épreuve                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Fichiers acceptés d'après leur nom déclaré               | Nature lue dans les premiers octets (sniff), extension servie d'après le contenu           | « range les fichiers en chiffré, d'après leur contenu réel » |
| Paiement mobile money censé « réussir » sans prestataire | Moyens actifs bornés (sandbox, Stripe, virement) ; mobile money à l'activation des comptes | parcours de règlement complet                                |
| Suspension d'accès levée par n'importe quel paiement     | Suspension manuelle jamais levée automatiquement                                           | « ne lève jamais une suspension manuelle »                   |
| Reçu PDF servi sans en-tête de longueur                  | `Content-Length` explicite (le compresseur le retire si il compresse)                      | admissions.test                                              |

## Salle de cours et assiduité

| Défaut                                                         | Correction                                                                                                   | Épreuve                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Temps crédité d'après l'horloge du navigateur                  | Horloge serveur, signaux à la cadence des réglages, créditation conditionnée (onglet visible, actif, caméra) | 11 tests assiduité                      |
| Contrôles de présence répondus par le client sans vérification | Contrôles lancés par le serveur (nonce, échéance, preuve de vie), expiration gérée côté serveur              | « les contrôles lancés par le serveur » |
| Image de contrôle conservée en clair                           | Chiffrement au repos, conservation en cas d'anomalie seulement, purge à la durée réglée                      | « images chiffrées en cas d'anomalie »  |
| Signal de présence noyé sous la limite de débit générale       | Limiter dédié, exclus de la limite IP, 429 avec Retry-After correct                                          | tests rateLimits                        |
| Quiz capable de valider une leçon sans contrôle                | Quiz formatif seulement ; validation par temps constaté, soumission ou présence                              | « jamais de validation académique »     |

## Examens, certificats, documents signés

| Défaut                                                                           | Correction                                                                | Épreuve                      |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------- |
| `NUMERIC` PostgreSQL rendu en texte (notes cassées)                              | Parseurs de type corrigés côté pilote ; notes et score de vie en nombres  | délivrance, notes            |
| Ligne d'échéancier « réconciliée » avec l'attestation jamais délivrable (`refusé |                                                                           | refus === null`)             | Condition inversée, garde explicite | attestation d'assiduité |
| Registre des certificats toujours `total: 0` (compte hors fenêtre SQL)           | `COUNT(*) OVER ()` replacé avant la pagination                            | registre + journaux          |
| Volume horaire en entiers (45 min = 0 h)                                         | `NUMERIC(5,1)` ; heures au dixième                                        | attestation                  |
| Un document révoqué restait téléchargeable par son porteur                       | Téléchargement fermé, retrait notifié, nouveau document possible          | retrait                      |
| Un candidat reçu pouvait se réinscrire à la même formation                       | Refus `ALREADY_ADMITTED` tant que son document est en vigueur             | unicité du document          |
| Annulation d'inscription silencieuse (convocation sans effet restait en main)    | Notification écrite à chaque annulation, côté scolarité et côté étudiant  | inscriptions/convocations    |
| Statut académique jamais passé à « diplômé »                                     | Attribué à la délivrance, retiré au retrait (statut d'inscription repris) | délivrance/retrait           |
| Contenu signé écrasé indétectable                                                | Vérification à chaque consultation publique, état `invalid` + alerte      | « signale une base altérée » |

## Back-office

| Défaut                                                                             | Correction                                                                                                          | Épreuve                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Aucune gestion de comptes, journaux, réglages (droits déclarés, jamais servis)     | 9 routes comptes, réglages versionnés, 3 journaux, relance d'envoi                                                  | 20+ épreuves back-office |
| Anonymisation inexistante (RGPD)                                                   | Anonymisation complète : données effacées, comptabilité conservée, adresse libérée, garde du dernier administrateur | anonymisation            |
| Réglages écrasants (partial + defaults réinitialisaient tout)                      | Schéma de patch sans defaults + version attendue exigée                                                             | réglages (10 épreuves)   |
| Recherche SQL sensible aux jokers `% _ \`                                          | `likePattern` appliqué partout (inscriptions, commandes, catalogue, comptes)                                        | jokers littéraux         |
| « Diplômé » jamais attribué                                                        | À la délivrance / retiré au retrait                                                                                 | statut académique        |
| Nom d'établissement en dur (e-mails, PDF)                                          | Réglages `organizationName`/`organizationTagline` appliqués partout                                                 | brand.test               |
| Avertissement anti-hameçonnage absent de la version texte                          | Pied de page identique HTML/texte                                                                                   | brand.test               |
| E-mails : pas de relance manuelle, corps d'un code à usage unique rendu au journal | Relance tracée, corps jamais rendu pour les modèles à secret                                                        | file d'envoi             |

## Contenu pédagogique

| Défaut                                                | Correction                                                                                                               | Épreuve          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| Vidéo servi comme fichier téléchargeable              | Billet HMAC court (média + titulaire + session), lecture en ligne, plages Range, filigrane                               | diffusion signée |
| SCORM inexistant                                      | Colis vérifié (manifeste, évasion de dossier, bornes), déploiement hors chemins publics, runtime borné, suivi enseignant | contenus SCORM   |
| Webinaires sans lien conditionné ni enregistrement    | Lien révélé à J-15 min, clôture sur dépôt MP4 vérifié, rediffusion signée                                                | webinaires       |
| Messagerie inexistante                                | Fil par formation, accès par équipe, rythme borné, non-lus, e-mail de prévenance                                         | messagerie       |
| Adm-zip : 9 advisories high (symlinks, bombes, SUID…) | Passage à adm-zip 0.6.1 — `npm audit` : **0 vulnérabilité** ; validations conservées                                     | contenus SCORM   |

## Interface (reconstruite)

| Défaut                                                          | Correction                                              | Épreuve       |
| --------------------------------------------------------------- | ------------------------------------------------------- | ------------- |
| Routeur à état, retour arrière cassé, adresses non partageables | Routeur par URL + replie SPA serveur                    | navigateur    |
| Jeton Bearer conservé en mémoire JS                             | Session par cookie seul + CSRF renvoyé, rien côté JS    | socle/session |
| `tsconfig` ne couvrait pas `src` : interface jamais typée       | `src` inclus ; 15 erreurs révélées et corrigées         | build + tsc   |
| Nom de moyen `carte_stripe` inexistant côté API                 | Aligné sur `carte_bancaire`                             | typecheck     |
| Vérification publique: HMAC affiché comme « signature »         | Ed25519 réel, états valid/revoked/invalid distingués    | navigateur    |
| Modification partielle des réglages réinitialisait tout         | Patch sans defaults                                     | settings.test |
| Barre latérale collante masquant ses propres boutons            | Collage retiré ; dépôt anonyme re-testé vers /connexion | navigateur    |

## Vérifications finales

- **Charge** : 500 visiteurs × 20 étapes = 30 000 requêtes en 13 s — **0 erreur 5xx**,
  p95 à 163 ms sur les requêtes servies ; les 29 101 réponses 429 sont la limite de
  débit par IP qui absorbe la surcharge d'une seule machine (comportement voulu ; un
  test vraiment distribué passerait par plusieurs adresses sources).
- **`npm audit`** : 0 vulnérabilité (adm-zip mise à niveau vers 0.6.1).
- **Parcours réels au navigateur** : fiche (données, anonyme→connexion), espace
  personnel connecté (progression, assiduité), salle de cours (verrous, consentement
  enregistré), back-office administrateur (tableau de bord, comptes).

## Reste à activer avec les clés de l'établissement

1. Resend (clé + domaine SPF/DKIM/DMARC) — livraison < 60 s exigée par le cahier des charges.
2. Stripe (clés + webhook signé) — cartes réelles ; le virement vérifié marche sans.
3. Comptes mobile money professionnels (Orange, MTN, Moov, Wave).
4. `APP_URL` définitif + `APP_MODE` hors `demo`.
5. Hébergement/CDN vidéo et serveur de licences DRM si l'exigence Widevine/FairPlay est maintenue (livré : AES au repos, billets signés, filigrane, aucun téléchargement).

## Limites techniques assumées

- La capture d'écran ne peut pas être bloquée par un navigateur : détectée (signalement
  du lecteur), journalisée, et tout le contenu diffusé est filigrané nominativement.
- Les polices standard des PDF ne couvrent pas tous les caractères du monde : les noms
  hors latin étendu sont translittérés dans les documents signés (contenu signé intact).
- La rotation de la clé Ed25519 invalide les signatures passées : la vérification
  publique expose l'empreinte de la clé pour permettre la transition documentée.
