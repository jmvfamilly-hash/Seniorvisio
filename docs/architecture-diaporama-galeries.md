# Diaporama pendant un appel — refonte et galeries (IIIF, Google Photos/Drive)

*Document écrit avant tout code, même pratique que pour le répondeur, le
message public et la diffusion programmée.*

## 1. Le problème signalé

Pendant un appel, le proche fait défiler des photos chez Jean — mais en
pratique, seule la première s'affiche : le défilement ne se produit pas.
Par ailleurs, ce que Jean demande à voir en ce moment ce sont des œuvres
d'art (« tableaux »), et l'écran, vu de son fauteuil, est trop petit pour en
distinguer le détail sans zoomer — ce que personne ne peut faire à sa place
aujourd'hui.

## 2. Diagnostic : deux mécanismes existent déjà, un seul est concerné

Le code contient DEUX chemins différents pour montrer une photo pendant un
appel, et ils ne se ressemblent pas :

### 2.1 Le diaporama « brut » (probablement le chemin cassé)

Le proche choisit des photos sur son téléphone, non liées à un album déjà
présent sur la tablette. Chaque photo part en base64 dans le champ
`slideshowPhotoBase64` **du document d'appel Firestore lui-même**
(`CallSignalingClient.listenForSlideshowPhoto` / `webrtc-engine.js
setSlideshowPhoto`), document qui porte déjà les deux SDP et la photo
d'identité — donc une limite de 1 Mio partagée. Côté tablette
(`IncomingCallActivity.showSlideshowPhoto`), chaque photo reçue est décodée
dans un `Thread` tout neuf, sans file ni annulation : si une photo arrive
pendant que la précédente est encore en train de se décoder, rien ne
garantit que l'affichage respecte l'ordre d'envoi — un candidat plausible
pour « ça n'avance plus », selon la vitesse à laquelle le proche clique sur
Suivant. C'est aussi la voie dont un commentaire du code documente déjà un
historique de pannes silencieuses liées à la taille du document.

### 2.2 Le diaporama « recueil » (celui qu'on garde comme base)

Le proche fait défiler un **recueil** (album) déjà envoyé à la tablette à
l'avance et stocké en fichiers locaux pleine définition — seul un **rang**
(un entier) transite par appel (`CallSignalingClient.publierPositionRecueil`),
affiché par `VisionneusePhotos`, la même visionneuse zoomable (Telephoto)
que la galerie d'accueil. Pas de limite de taille Firestore, pas de
décodage réseau à chaque image, zoom au doigt déjà fonctionnel pour Jean
lui-même.

**Décision prise avec l'utilisateur** : construire la suite sur 2.2, pas sur
2.1. Le diaporama « brut » n'est pas traité par ce chantier (ni corrigé, ni
retiré) — seulement le diaporama « recueil » pendant un appel.

## 3. Ce qu'on veut construire

Étendre le diaporama « recueil » pour qu'il puisse présenter, pendant un
appel, en plus des albums déjà pris en charge :

1. des **galeries IIIF** zoomables en très haute définition (œuvres d'art),
   construites dans le dépôt `hiresrepository` ;
2. des **photos et vidéos** venant d'un album **Google Photos** ou d'un
   dossier **Google Drive** choisi par le proche ;

— tout en gardant les sous-titres de l'appel visibles, et en permettant au
proche de **zoomer depuis le PWA**, avec réplique immédiate du cadrage chez
Jean.

## 4. Les galeries IIIF : ce qui existe déjà dans `hiresrepository`

Le dépôt `jmvfamilly-hash/hiresrepository` contient `iiif-viewer/library` —
un visualiseur IIIF Deep Zoom natif, Compose pur (pas de WebView), en
module Android autonome réutilisable (paquet `com.iiifviewer`). Points
importants :

- **Compatibilité de version excellente avec Seniorvisio** : `compileSdk
  34`, `minSdk 26`, Java 17, Compose BOM `2024.06.00`,
  `kotlinCompilerExtensionVersion 1.5.14` — EXACTEMENT les mêmes réglages
  que `app/build.gradle` dans Seniorvisio. Contrairement aux conflits déjà
  rencontrés dans ce projet (Silero, Telephoto, qui ont exigé de rester sur
  des versions précises pour ne pas casser la compilation du module
  entier), l'intégration de ce module ne devrait déclencher aucun conflit
  de compilateur Kotlin/Compose.
- **Pilotable à distance, déjà prévu dans la bibliothèque** :
  `IiifZoomController.animateToFocus(ViewFocus(x, y, zoom), durationMs)`
  anime le cadrage (centre normalisé 0..1, niveau de zoom) depuis
  l'extérieur, et `currentFocusNormalized()` le lit dans le même format —
  exactement le point d'accroche qu'il faut pour « le PWA zoome, la
  tablette réplique », sans rien à écrire de ce côté-là dans la
  bibliothèque elle-même.
- **Gère déjà le réseau, la mémoire et les gestes** : tuiles téléchargées à
  la demande avec préchargement prédictif, mémoire plafonnée à 96 Mo,
  pinch/pan/double-tap avec inertie. Rien de tout cela n'a besoin d'être
  réécrit.
- **Données de galerie déjà au bon format** : `vangogh-timeline` définit un
  modèle `Artwork`/`IiifRef` (manifeste IIIF, service d'image, vignette) et
  des **« parcours »** — des listes d'œuvres commentées en JSON (voir
  `parcours/chefs-doeuvre-erotiques.liste.json` : artiste, année, musée,
  texte, pour chaque œuvre). C'est un bon candidat de format pour « une
  galerie prête à montrer à Jean ».

**Ce qui reste à faire, et qui n'existe pas encore** : rien ne relie
aujourd'hui `iiif-viewer/library` à un diaporama piloté par un rang/appel
comme le fait `VisionneusePhotos` pour les recueils. Il faut un nouveau
mode de présentation côté `IncomingCallActivity` qui, pour un élément de
type « œuvre IIIF », monte `IiifZoomViewer` au lieu de `VisionneusePhotos`,
et relie le zoom distant à `IiifZoomController`.

## 5. Google Photos / Google Drive : photo et vidéo

Pas encore exploré techniquement. Ce qu'on sait déjà devoir trancher :

- **Authentification** : OAuth Google côté PWA (compte du proche), jeton à
  transmettre ou à faire ressaisir côté tablette — à concevoir comme un
  nouveau type de source dans le même esprit que `RecueilStore`
  aujourd'hui (albums déjà téléchargés), ou en lecture directe depuis
  l'API au moment de l'appel (plus simple à construire, mais dépend d'une
  connexion internet fiable sur la tablette au moment précis de l'appel).
- **Zoom** : les photos Google Photos/Drive ne sont pas des pyramides IIIF
  — pas de vrai « deep zoom », juste un agrandissement numérique borné à la
  résolution du fichier. La mécanique de zoom à distance pour ces
  supports devra donc piloter **Telephoto** (la bibliothèque déjà utilisée
  par `VisionneusePhotos`) plutôt que `IiifZoomController` — à vérifier si
  Telephoto expose une poignée externe équivalente, ou s'il faut en écrire
  une (fourchette d'effort très différente selon la réponse).
- **Vidéo** : le zoom n'a pas le même sens sur une vidéo en mouvement ; à
  statuer si « zoomer à distance » s'applique aussi à la vidéo ou seulement
  aux photos/œuvres fixes.

## 6. Zoom à distance : le transport

Le PWA doit faire connaître son geste de zoom à la tablette **en quasi
temps réel** pour que la réplique paraisse fluide — très différent des
réglages habituels de ce projet (un champ Firestore mis à jour à chaque
clic, largement suffisant pour une case ou un curseur, pas pour un
pincement continu).

**Deux candidats** :
- **Champ Firestore** (comme le reste du signaling) : simple à écrire,
  mais chaque mise à jour repasse par le serveur Firestore — latence
  typiquement de quelques centaines de millisecondes, et un débit de
  mise à jour élevé (un pincement envoie des dizaines d'états par
  seconde) risque de heurter les quotas d'écriture.
- **Canal de données WebRTC** (déjà ouvert pendant l'appel pour la vidéo/les
  sous-titres) : latence bien plus basse, pensé pour ce débit d'événements,
  rien à payer en écritures Firestore. **Recommandé**, à confirmer.

Dans les deux cas, le `ViewFocus(x, y, zoom)` normalisé (indépendant de la
résolution de l'image) est exactement la donnée à transmettre — déjà le
format que `IiifZoomController` sait lire et écrire côté IIIF.

## 7. Plan proposé, par étapes

1. **Confirmer le diagnostic du bug du diaporama « brut »** — pas
   nécessaire si on ne le corrige pas (voir §2), mais à vérifier que
   personne ne compte encore s'en servir en parallèle.
2. **Ajouter `iiif-viewer/library` comme module Gradle de Seniorvisio**
   (`settings.gradle`, comme le fait déjà `vangogh-timeline`), et un
   nouveau type d'élément de recueil « œuvre IIIF » affiché par
   `IiifZoomViewer` dans `IncomingCallActivity`, à la place de
   `VisionneusePhotos` pour ce type-là.
3. **Construire une première galerie IIIF de démonstration** — reprendre
   un « parcours » existant du dépôt `hiresrepository` (ex. frise Van
   Gogh ou un autre parcours) comme contenu de test, avant de bâtir un
   outil de sélection côté PWA.
4. **Zoom à distance pour l'IIIF seul** — brancher `IiifZoomController` sur
   un canal de données WebRTC, PWA → tablette, avec un visualiseur IIIF
   simple côté PWA (le dépôt a déjà `iiif-viewer-web/`, pas encore
   hébergé) pour que le proche zoome sur la même image.
5. **Google Photos/Drive** — une fois l1IIIF validé de bout en bout,
   reprendre le même schéma de rang/présentation pour ces sources,
   d'abord en lecture directe (le plus simple), avec le zoom Telephoto à
   la place du zoom IIIF.

## 8. Questions ouvertes avant de coder

1. **Priorité entre les trois sources** (galeries IIIF / Google Photos /
   Google Drive) — laquelle d'abord ? Le plan ci-dessus suppose IIIF en
   premier (c'est la demande de Jean, « voir des tableaux », et la brique
   technique est déjà prête côté `hiresrepository`).
2. **Transport du zoom distant** : WebRTC data channel (recommandé, §6) ou
   Firestore malgré la latence ?
3. **Google Photos/Drive** : albums pré-téléchargés sur la tablette (comme
   un recueil aujourd'hui) ou lecture en direct depuis l'API au moment de
   l'appel ?
4. **Zoom distant sur la vidéo** : nécessaire dès la première version, ou
   seulement sur les photos/œuvres fixes ?
