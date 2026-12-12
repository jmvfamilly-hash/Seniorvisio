# Journal des échanges — résumé courant

*But de ce fichier : garder, d'une session à l'autre, ce qui compte de nos
échanges — décisions prises, chantiers en cours, idées mises de côté — sans
qu'il faille tout rejouer dans la conversation à chaque fois. Dans une même
session je garde déjà tout en mémoire ; ce fichier sert surtout quand une
session reprend après coup (nouveau conteneur, conversation compactée). Je le
tiens à jour après chaque échange notable plutôt que d'attendre qu'on me le
demande.*

## Repères du projet

- Deux tablettes/environnements, jamais de pont entre eux : production
  (`jean_tablet`, kiosque verrouillé) et validation (`test_tablet`, app
  ordinaire). Détail complet : `docs/chaine-de-validation.md` et la variante
  Gradle dans `app/build.gradle`.
- **Règle de travail constante** : rien en production sans être passé par la
  validation. Android → branche `claude/android-apk-debug-build-d3zwgj`
  (sûre, ne touche que `test_tablet`). PWA/web-caller → branche `validation`
  UNIQUEMENT (`claude/android-apk-debug-build-d3zwgj` déclenche le déploiement
  du PWA de PRODUCTION sur GitHub Pages — piège vérifié dans
  `deploy-web-caller.yml`).
- Nouvelle fonction = doc d'architecture dans `docs/` + maquette (Artifact,
  canvas `https://claude.ai/artifact/KB5o8rjmv1GRdsWEJxBWHJ`) **avant** le
  code, confirmés avec l'utilisateur, à l'image de ce qui a été fait pour le
  répondeur et le message public.

## Fonctions livrées ou en cours (côté Android/PWA Seniorvisio)

- **Répondeur** (message audio/vidéo laissé par un proche) et **message
  public** (court texte toujours visible) : conçus et codés, en validation.
  Repère visuel commun : voyant vert qui respire (en direct) vs enveloppe
  fixe (enregistré/différé), jamais les deux ensemble.
- **Diffusion programmée de vidéos** (reportages déclenchés à heure fixe,
  ponctuelle ou quotidienne, bouton Arrêter toujours visible, sous-titres
  synchronisés générés à l'upload) : **doc d'architecture et maquette faits,
  pas encore codé** — voir `docs/architecture-diffusion-programmee.md` et le
  canvas (pages 9-11). Hypothèses ouvertes listées en fin de doc (fenêtre de
  tolérance, délai de rattrapage, taille max upload, forme de l'écran de
  relecture des sous-titres).
- **Logo Seniorvisio** (exploration graphique, inspiré de Guercino/Van
  Gogh/Klimt) : maquette faite, artifact
  `https://claude.ai/artifact/Fmg9ghMrTuf3V7y42vg3Pa` — pas d'usage décidé
  encore (icône app ? en-tête PWA ?).

## Écarts production / validation (déjà documentés en détail si besoin de les redonner)

- 4 champs Gradle qui séparent tout : `DEVICE_ID`, `CALLS_COLLECTION`,
  `RAPPELS_COLLECTION`, `KIOSK_ENABLED` (+ `FLUX_ACTUALITES` par défaut
  différent). Même code, même version, deux flavors.
- Adaptation de qualité d'appel (`CallQualityAdaptation`, 4 paliers) :
  **active en production**, sans condition de flavor. Seule la SIMULATION de
  réseau dégradé (rejeu des deux appels réels du 16/11) est réservée à la
  validation et verrouillée en kiosque.
- Stats d'appels : `UsageStats`/`DeviceStatusReporter.publishUsage` publie
  un document Firestore par jour (`devices/{id}/usage/{date}`) avec heure +
  durée de chaque appel, éveil écran par quart d'heure — visible dans le
  panneau admin du PWA. Retenu 8 jours côté tablette ; les documents déjà
  publiés sur Firestore, eux, ne sont jamais purgés (pas de nettoyage côté
  Cloud Functions). Pas de suivi de la QUALITÉ réseau par appel au-delà du
  dernier (voir ci-dessous, idée mise de côté).

## Idée mise de côté pour plus tard (demandée le 12/12, pas encore commencée)

Deux indicateurs à construire autour de `CallQualityAdaptation` :
1. Un indicateur simple de l'**évolution dans le temps** de la qualité de
   flux pendant les appels, et de sa **variabilité** (est-ce stable ou
   ça varie beaucoup d'un appel à l'autre, ou au sein d'un même appel ?).
2. Un second qui évalue si cette fonction d'adaptation **est réellement
   utile** en continu, ou si elle n'a fait que traiter un problème
   temporaire (ex. le mauvais réseau du 16/11) qui ne se reproduit plus.

À reprendre quand demandé explicitement — rien d'engagé dessus pour
l'instant, ni code ni doc.

## Chantier en cours depuis le 12/12 : refonte du diaporama pendant un appel

**Demande d'origine** : le diaporama pendant un appel ne défile pas (seule la
première photo s'affiche) ; Jean a demandé à voir des « tableaux » (œuvres
d'art) mais l'écran est loin donc trop petit sans zoom ; envie d'ajouter des
galeries IIIF (haute définition, zoomables) et des photos/vidéos Google
Photos/Google Drive, montrables pendant un appel en même temps que les
sous-titres, avec un zoom piloté à distance depuis le PWA et répliqué sur la
tablette.

**Décisions déjà prises avec l'utilisateur** :
- Périmètre : **seulement la fonction pendant un appel** — la galerie
  d'accueil (`Recueil`/`OrdonnanceurPhotos`) n'est pas touchée, elle marche
  déjà (planification, réveil d'écran, zoom local au doigt via Telephoto).
- Mécanisme de départ : le diaporama **« recueil »** (le proche fait défiler
  un album déjà présent sur la tablette — fichiers locaux pleine définition,
  même visionneuse zoomable `VisionneusePhotos`/Telephoto que l'accueil, pas
  de limite de taille Firestore), **pas** le diaporama « brut » (envoi
  base64 direct depuis le téléphone du proche, probablement la voie cassée
  — voir diagnostic ci-dessous). Le « brut » n'est pas traité pour l'instant.
- Dépôt des galeries IIIF : `jmvfamilly-hash/hiresrepository` (ajouté à la
  session, cloné en `/home/user/hiresrepository`). Contient notamment
  `iiif-viewer/library` (visualiseur IIIF deep-zoom natif Android, Compose
  pur, paquet `com.iiifviewer`, réutilisable) et `vangogh-timeline` (appli
  qui l'embarque, avec un modèle `Artwork`/`IiifRef`/manifeste IIIF et des
  « parcours » — listes d'œuvres commentées, ex.
  `parcours/chefs-doeuvre-erotiques.liste.json`).

**Diagnostic du bug (pas encore confirmé par un test, deux pistes)** :
Deux mécanismes DIFFÉRENTS coexistent déjà dans le code pour montrer des
photos pendant un appel :
1. « Brut » — `slideshowPhotoBase64` dans le document d'appel Firestore,
   PWA → `_envoyerConsigne`/`setSlideshowPhoto`, tablette →
   `IncomingCallActivity.showSlideshowPhoto` (simple `ImageView`, décodage
   dans un `Thread` brut sans file ni annulation — piste de bug : course
   entre deux décodages si le proche avance vite, rien ne garantit l'ordre
   d'affichage). Fragile par construction : partage le même document
   Firestore (1 Mio max) que les deux SDP et la photo d'identité — déjà
   documenté comme source de refus d'écriture silencieux dans
   `webrtc-engine.js` (corrigé depuis : l'échec est maintenant signalé).
2. « Recueil » — `publierPositionRecueil(callId, rang, total)`, la tablette
   n'échange qu'un RANG dans un album déjà téléchargé en local, affiché par
   `VisionneusePhotos` (Telephoto, zoom au doigt, pas de limite de taille).
   C'est celui-ci qui sert de base à la suite.

**Compréhension technique pour la suite (zoom à distance)** :
`iiif-viewer/library` expose déjà `IiifZoomController.animateToFocus(ViewFocus(x, y, zoom), durationMs)`
— une poignée externe pour piloter programmatiquement le cadrage d'un
`IiifZoomViewer`, et `currentFocusNormalized()` pour le lire sous forme
normalisée (0..1, indépendante des pixels de l'image). C'est exactement le
point d'accroche pour « le PWA zoome, la tablette réplique » **pour les
images IIIF**. Pour les photos/vidéos Google Photos/Drive (pas de pyramide
IIIF), il faudra un mécanisme séparé — probablement piloter l'état zoomable
de Telephoto de la même façon côté photo, et un traitement encore différent
pour la vidéo (zoom numérique d'une surface vidéo, moins évident, à statuer).

**Pas encore fait** : pas de plan écrit formellement (doc d'architecture),
pas de code, pas de test du diagnostic de bug ci-dessus, pas encore regardé
comment brancher Google Photos/Drive (API, auth OAuth côté PWA, formats),
pas statué sur le protocole de transport du zoom à distance (Firestore,
trop lent pour un geste fluide, vs canal de données WebRTC déjà ouvert
pendant l'appel — probablement ce dernier, à confirmer).
