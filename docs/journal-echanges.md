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
tablette. Doc d'architecture complet : `docs/architecture-diaporama-galeries.md`
(à jour au 12/12, plan détaillé ci-dessous résumé).

**Étape 2 codée et compilée (12/12)** : partage d'écran « bureau Android
distant » dans `IncomingCallActivity` — bande dimensionnée exactement comme
celle du recueil (`bandeDeConsultation`/`poserBande`, jamais sur les
sous-titres), `BureauDistantController` (nouveau, `core/`) qui crée un
`VirtualDisplay` à cette taille et y lance Chrome via
`ActivityOptions.setLaunchDisplayId`. Activé par un nouveau champ Firestore
`bureauDistantActif`, avec un interrupteur de test côté PWA (branche
`validation`, commit `386bfff` — pas encore de gestion de raccourcis, ça
viendra avec sa propre maquette). Build validation `val133` (run CI
`48963910721`, succès) :
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-48963910721/seniorvisio-validation-val133.apk`

**Point explicitement non vérifié, à tester sur `test_tablet`** : lancer une
app tierce (Chrome, pas la nôtre) sur un `VirtualDisplay` qu'on crée
nous-mêmes est une zone grise d'Android (accepté ou refusé selon version/
fabricant) — documenté en tête de `BureauDistantController.kt`. Si ça
échoue, la bande reste vide sans casser l'appel (voir `CallTrace`,
catégorie « APPEL bureau distant »). C'est le résultat de cet essai qui dira
si l'architecture retenue au §4.3 du doc tient réellement, avant d'aller
plus loin (liens profonds Google Photos, gestes distants, interaction de
Jean).

**Décisions déjà prises avec l'utilisateur** :
- Périmètre : **seulement la fonction pendant un appel** — la galerie
  d'accueil (`Recueil`/`OrdonnanceurPhotos`) n'est pas touchée, elle marche
  déjà (planification, réveil d'écran, zoom local au doigt via Telephoto).
- Mécanisme de départ pour les recueils existants : le diaporama
  **« recueil »** (rang échangé, fichiers locaux pleine définition), **pas**
  le diaporama « brut » (base64 direct, probablement la voie cassée — deux
  pistes identifiées mais pas confirmées par un test : course de `Thread`
  non ordonnée dans `showSlideshowPhoto`, et historique de fragilité liée à
  la taille du document Firestore partagé). Le « brut » n'est pas traité
  pour l'instant.
- Dépôt des galeries IIIF : `jmvfamilly-hash/hiresrepository` (ajouté à la
  session, cloné en `/home/user/hiresrepository`). Contient
  `iiif-viewer/library` (visualiseur IIIF deep-zoom natif Android, Compose
  pur, paquet `com.iiifviewer`, versions Gradle identiques à Seniorvisio —
  intégration à faible risque) et des « parcours » (listes d'œuvres
  commentées en JSON) comme format de galerie prête à montrer.
- **Architecture retenue pour Google Photos/Chrome/apps externes, après
  discussion (12/12)** : ni un WebView piloté par commandes (désynchronise
  trop facilement, et Google bloque la connexion de compte dans un WebView
  embarqué), ni une réplication de l'écran du proche façon TeamViewer
  (`getDisplayMedia` web peu fiable sur Android, absent sur iOS Safari ; une
  vraie app native type TeamViewer marcherait mais resterait manuelle côté
  iOS à chaque appel — usage réel = Android en principal, iPad parfois,
  iPhone rarement). **Retenu** : piloter à distance depuis le PWA des
  applications qui tournent réellement en local sur la tablette de Jean
  (Google Photos, Chrome, le futur visualiseur IIIF) — une seule source de
  vérité, l'appareil du proche devient indifférent, l'authentification
  Google fonctionne normalement (app déjà connectée), et plus besoin
  d'intégrer l'API Google Photos/Drive : on pilote l'app déjà installée.
  Mécanisme technique : `VirtualDisplay` Android pour les apps externes
  (l'app y voit une vraie fenêtre de la taille restante, adapte sa mise en
  page) + injection de gestes synthétiques, capture d'images du
  `VirtualDisplay` renvoyée en aperçu au PWA ; le visualiseur IIIF, lui,
  s'intègre directement en Compose (pas besoin de `VirtualDisplay`, c'est
  notre propre code).
- **Nouvelles exigences posées le 12/12, intégrées au plan** : partage
  d'écran sous-titres/application strictement sans empiètement (tablette en
  portrait) ; l'app pilotée doit percevoir une vraie fenêtre réduite, pas un
  plein écran recouvert après coup ; aperçu PWA toujours aux bonnes
  proportions quelle que soit l'orientation du téléphone du proche ; un
  zoom **local au PWA** sur l'aperçu (viser précisément avant d'agir),
  distinct du zoom envoyé à la tablette ; et surtout — **Jean doit pouvoir
  interagir lui-même** avec ce qui s'affiche (exemple donné : un puzzle
  joué à deux), pas seulement regarder. Ce dernier point est en fait
  largement réglé par le choix d'architecture : comme l'app tourne
  réellement en local, les touchers de Jean l'atteignent nativement, sans
  rien à construire pour cette direction — il faut seulement que le
  `VirtualDisplay` accepte des gestes des deux origines (Jean en local, le
  proche à distance) en même temps.
- Pour Google Photos/Drive : plus d'API/OAuth à intégrer. Reste à régler :
  un **lien profond** (intent Android) pour sauter directement au bon
  album/contenu plutôt que de naviguer à l'aveugle par gestes simulés (les
  gestes ne servent alors qu'à l'interaction fine une fois sur place), et
  quel compte Google Photos est connecté sur la tablette.

**Pas encore fait** : aucun code écrit. Pas de test du diagnostic de bug du
diaporama « brut ». Questions encore ouvertes (détaillées en fin du doc
d'architecture) : ordre de priorité entre les sources (IIIF plus simple à
construire techniquement vs Google Photos qui répond directement à la
préférence exprimée de réutiliser les albums existants), quel compte Google
Photos sur la tablette, si le zoom distant doit s'appliquer à la vidéo, et
quel premier cas d'interaction de Jean construire pour valider le mécanisme
(un vrai puzzle, ou plus simple d'abord).
