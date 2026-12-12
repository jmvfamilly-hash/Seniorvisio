# Diaporama pendant un appel — refonte, galeries et pilotage à distance d'applications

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

Pendant un appel, permettre à Jean de voir, en plus des recueils déjà pris
en charge :

1. des **galeries IIIF** zoomables en très haute définition (œuvres d'art),
   construites dans le dépôt `hiresrepository` ;
2. ses **albums Google Photos** existants, et plus largement **n'importe
   quelle application déjà installée sur sa tablette** (Chrome pour Google
   Arts & Culture, par exemple) ;

— piloté depuis le PWA, avec zoom à distance, **sans** empiéter sur la zone
des sous-titres, qui doivent rester entièrement visibles. Et, cas
supplémentaire à prévoir : Jean doit pouvoir **interagir lui-même** avec ce
qui s'affiche (ex. jouer à un puzzle avec le proche), pas seulement
regarder passivement.

## 4. Architecture retenue : la tablette héberge et pilote elle-même les applications

Trois voies ont été examinées avant de choisir celle-ci.

### 4.1 Écartée — un WebView sur la tablette, piloté par des commandes

Le PWA enverrait des ordres haut niveau (naviguer, défiler, zoomer) à un
WebView local qui reproduirait l'affichage. Écarté : reproduire l'état
exact d'un site riche (Google Arts & Culture, Google Photos) sur deux
instances de navigateur indépendantes désynchronise facilement, et Google
bloque la connexion à un compte Google à l'intérieur d'un WebView embarqué
(mesure anti-hameçonnage) — tout ce qui exige d'être connecté casserait.

### 4.2 Écartée — réplication de l'écran du proche (façon TeamViewer)

Le proche partage son propre écran, affiché chez Jean comme un flux vidéo.
Écarté pour le parc d'appareils réel (Android en principal, iPad parfois,
iPhone rarement) :
- **iOS (Safari)** : aucune API web de partage d'écran pour une page/PWA.
- **Android (Chrome)** : le support web de `getDisplayMedia` reste
  inconsistant sur mobile, pas fiable pour un usage grand public.
- TeamViewer y arrive, mais en passant par une **vraie app native** par
  plateforme (`MediaProjection` sur Android, `ReplayKit` sur iOS) — et sur
  iOS, Apple impose un geste manuel du proche (Centre de contrôle) à chaque
  session, jamais déclenchable silencieusement. Faisable sur Android avec
  le même mode de distribution que la tablette de Jean, mais lourd et
  manuel sur iOS pour un usage qui y reste rare.

### 4.3 Retenue — piloter à distance des applications qui tournent déjà sur la tablette

Au lieu de répliquer l'écran de quelqu'un, on pilote depuis le PWA des
applications qui s'exécutent **réellement, localement, sur la tablette de
Jean** (Google Photos, Chrome, le futur visualiseur IIIF) :

- **Une seule source de vérité** : il n'y a qu'une instance de l'app (celle
  de la tablette) — rien à garder synchronisé entre deux rendus
  indépendants, contrairement à 4.1.
- **L'appareil du proche devient indifférent** : toute la complexité est du
  côté de la tablette de Jean, déjà entièrement maîtrisée (Device Owner,
  kiosque) — Android, iPad ou iPhone côté proche ne change plus rien.
  Plus aucun souci de distribution d'app côté proche, contrairement à 4.2.
- **Rendu natif** : Google Photos affiche et zoome ses propres photos avec
  son propre moteur, sans perte de compression vidéo.
- **Authentification sans souci** : l'app est déjà connectée normalement
  sur la tablette — pas de blocage anti-phishing comme dans un WebView.
- **Jean peut agir pour de vrai** : comme l'app tourne réellement en local,
  les touchers de Jean lui parviennent nativement, sans rien à construire
  pour cette direction (voir §7).
- **Simplifie Google Photos/Drive à l'extrême** : pas besoin d'intégrer une
  API Google (OAuth, jetons…) — on pilote l'app déjà installée et déjà
  connectée. Voir §9.

### 4.4 Étudiée après le premier essai réel (12/12) — un WebView local plutôt qu'une app externe

Le premier essai réel du §4.3 (Chrome lancé sur un `VirtualDisplay`) a
confirmé que le lancement fonctionne, mais a aussi révélé deux pannes bien
réelles, corrigées depuis mais révélatrices : le bouton Accueil fait sortir
de l'écran d'appel sans le terminer (corrigé par un blocage kiosque — actif
seulement en production — et un filet de sécurité générique), et tout
repose sur une boîte de dialogue système (consentement `MediaProjection`) à
chaque session. Trois mécanismes système s'enchaînent (`MediaProjection`,
`VirtualDisplay`, lancement d'activité tierce sur un display qu'on a
soi-même créé) pour un besoin qui, dans beaucoup de cas, est juste « montrer
une page web et permettre d'y taper/cliquer à distance ».

**Proposition plus simple, étudiée à la demande de l'utilisateur** : au lieu
de piloter une app externe (Chrome) via `VirtualDisplay`, afficher un
`WebView` **directement dans la mise en page de `IncomingCallActivity`**,
dans la même bande « application » que prévue au §5 — exactement comme le
futur visualiseur IIIF (Compose), pas comme Chrome. Piloté depuis le PWA
avec des gestes synthétiques et un clavier distant.

**Précision de vocabulaire** : pas un vrai `<iframe>` HTML imbriqué dans une
page — beaucoup de sites refusent d'être encadrés ainsi
(`X-Frame-Options`/CSP `frame-ancestors`, Google compris). Le `WebView`
**navigue directement** vers l'URL demandée (comme un navigateur plein
écran, mais confiné à la bande réservée) : même résultat visuel, aucun site
ne peut s'y opposer.

**Ce que ça élimine, par rapport au §4.3** :
- Plus de boîte de dialogue système à chaque session (`MediaProjection`) —
  le `WebView` est un simple composant de notre propre fenêtre, aucune
  permission à redemander.
- Plus de `VirtualDisplay` ni de « zone grise » de lancement d'app tierce —
  rien de comparable à contourner.
- Plus de risque lié au bouton Accueil **spécifique à ce mécanisme** :
  comme pour l'IIIF, le `WebView` vit dans notre propre Activity, sur
  l'écran par défaut, jamais sur un display séparé. Le filet de sécurité
  générique ajouté le 12/12 (raccrocher si l'écran d'appel est abandonné)
  reste utile pour tout abandon d'appel, mais plus rien dans *ce*
  mécanisme-ci n'en crée l'occasion.
- Les gestes de Jean touchent directement le `WebView` (c'est une vue
  normale de notre fenêtre) — pas besoin de faire accepter des événements
  tactiles de deux origines à un `VirtualDisplay` séparé, comme au §7.

**Ce que ça coûte** :
- **Web uniquement** : plus question de piloter une vraie app installée
  (Google Photos, Chrome avec ses propres onglets/historique) — seulement
  des pages web. Perd la piste « Chrome/Google Arts & Culture comme
  n'importe quelle app installée » du §3 ; garde celle des galeries et
  pages publiques.
- **Connexion Google toujours bloquée** (même raison qu'au §4.1) : un compte
  Google ne peut pas se connecter dans ce `WebView`. **Mais** un lien de
  **partage** Google Photos (album rendu public par son propriétaire) est
  une simple page web consultable SANS connexion — à vérifier, mais si
  c'est le cas, ce `WebView` couvrirait quand même l'usage « montrer
  l'album de vacances du proche », sans avoir besoin du compte Google de
  la tablette ni de Chrome.
- **Clavier distant** : le plus simple et le plus robuste est d'injecter le
  texte par JavaScript dans le champ actuellement actif
  (`document.activeElement.value = …` + événement `input`), plutôt que de
  simuler de vraies frappes clavier (`dispatchKeyEvent`) — fiable pour un
  champ de recherche ou un formulaire simple, pas pour un éditeur de texte
  riche piloté en JS (rare pour l'usage visé ici).
- **Gestes** : un tap et un défilement s'injectent nativement
  (`dispatchTouchEvent`) ; un pincement-zoom peut rester simple (boutons
  zoomer/dézoomer via les contrôles natifs du `WebView`) plutôt qu'un vrai
  pincement à deux points synthétique — suffisant pour la plupart des
  pages, à affiner si une page précise l'exige.
- **Aperçu PWA** : capturer le rendu d'un `WebView` matériel-accéléré par
  `View.draw(Canvas)` est connu pour être parfois incomplet sur Android ;
  `PixelCopy.request(webView, bitmap, …)` (API 24+, déjà le `minSdk` de ce
  projet) est la voie fiable recommandée — même principe qu'au §6
  (quelques images/seconde, pas de vidéo fluide).

**Ce que ça ne remplace pas forcément** : le visualiseur IIIF (§10) reste la
bonne voie pour les galeries haute définition zoomables — un `WebView` ne
rejouerait pas son zoom deep-tuile aussi bien qu'un composant natif déjà
construit pour ça. Les deux mécanismes (`WebView` pour le web « ordinaire »,
IIIF natif pour les galeries deep-zoom) pourraient coexister dans la même
bande « application », l'un ou l'autre monté selon le type de contenu
demandé.

**Pas encore tranché avec l'utilisateur** : si ce `WebView` remplace le
bureau distant (§4.3/§5 tel qu'implémenté et testé le 12/12), le complète
pour les cas où une vraie app native n'est pas nécessaire, ou les deux
coexistent selon le raccourci choisi côté PWA. Transport (canal de données
WebRTC, même choix qu'au §8), maquette PWA (zone de saisie clavier + bande
de gestes) et premier cas d'usage concret restent à valider avant tout code,
comme pour le reste de ce chantier.

## 5. Partage de l'écran, sans empiètement

La tablette de Jean est installée **en portrait**. L'écran doit être
partagé en deux zones distinctes et non superposées :

- une zone sous-titres, toujours entièrement visible, jamais recouverte ;
- une zone « application », qui reçoit tout le reste de l'écran.

Point important soulevé par l'utilisateur : l'application pilotée (Google
Photos, Chrome…) doit **percevoir elle-même une fenêtre de cette taille
réduite**, pas un plein écran recouvert ensuite par les sous-titres — pour
qu'elle adapte sa propre mise en page (comme le fait toute app Android en
mode multi-fenêtres). Deux cas très différents :

- **Le futur visualiseur IIIF** (code qu'on écrit nous-mêmes, Compose) : se
  place directement dans la mise en page de `IncomingCallActivity`, à côté
  des sous-titres, comme un composant normal. Rien de spécial à faire, il
  connaît déjà la taille qu'on lui donne.
- **Les applications externes** (Google Photos, Chrome) : on ne peut pas
  insérer leur interface dans notre propre arbre Compose. Il faut une
  **vraie fenêtre système de la taille voulue** — la technique adaptée est
  un `VirtualDisplay` (API Android) créé par Seniorvisio à la taille exacte
  de la zone « application », dans lequel on lance l'app externe
  (`ActivityOptions.setLaunchDisplayId`). L'app y voit un écran de cette
  taille et adapte vraiment sa mise en page ; Seniorvisio affiche ensuite
  le contenu de ce `VirtualDisplay` dans un `SurfaceView` positionné
  exactement dans la zone réservée, sous-titres à côté, jamais dessus.
  Faisable sur cette tablette parce qu'elle est en Device Owner (les
  permissions nécessaires peuvent être accordées sans rien demander à
  Jean).

## 6. Retour visuel côté PWA

Le proche doit voir, dans le PWA, ce que Jean voit réellement — pour viser
ses actions (toucher un bouton précis, par exemple) :

- **Capture** : pour une app externe, le plus simple est de capturer
  directement les images du `VirtualDisplay` (via `ImageReader`), sans
  dépendre d'une API d'accessibilité — quelques images par seconde
  suffisent, ce n'est pas de la vidéo fluide à transmettre.
- **Proportions correctes quelle que soit l'orientation du PWA** : l'aperçu
  doit toujours respecter le format réel de la zone « application » chez
  Jean (portrait), sans être déformé selon que le proche tient son
  téléphone en portrait ou paysage — l'image est ajustée (« letterboxée »)
  dans le cadre disponible du PWA, jamais étirée.
- **Zoom local dans le PWA, sur l'aperçu lui-même** : distinct du zoom
  envoyé à distance sur le contenu (§8). Il s'agit d'un agrandissement
  purement côté PWA (pincer/zoomer sur l'image reçue) pour viser
  précisément avant d'envoyer un geste — classique dans tout client
  d'assistance à distance (VNC, RDP…). Toute coordonnée visée dans la vue
  zoomée doit être retraduite en coordonnée réelle (non zoomée) avant
  d'être envoyée comme commande.

## 7. Interaction de Jean (ex. un puzzle)

Parce que l'application tourne réellement sur la tablette, Jean peut agir
directement dessus — ses touchers atteignent nativement l'app (ou le
`VirtualDisplay`), sans rien à construire pour cette direction-là. Ce qu'il
faut prévoir :

- Le `VirtualDisplay` doit pouvoir recevoir des événements tactiles de
  **deux origines** : les touchers physiques de Jean sur la zone
  « application » de son écran, et les gestes injectés à distance depuis
  le PWA (§8). Les deux s'appliquent à la même app, au même instant si
  besoin — ce qui convient naturellement à un usage partagé comme un
  puzzle fait à deux.
- Le flux d'aperçu renvoyé au proche (§6) montre aussi bien les
  conséquences des commandes du proche que les actions de Jean — le proche
  voit tout ce qui se passe, sans protocole supplémentaire.

## 8. Zoom et gestes à distance sur le contenu

Deux mécanismes selon la source, parce que le niveau de contrôle disponible
diffère :

- **IIIF (notre visualiseur)** : `IiifZoomController.animateToFocus(
  ViewFocus(x, y, zoom), durationMs)` anime déjà le cadrage depuis
  l'extérieur, et `currentFocusNormalized()` le relit dans le même format —
  rien à écrire côté bibliothèque, juste à brancher le transport (ci-dessous).
- **Applications externes (Google Photos, Chrome…)** : pas de poignée de ce
  genre disponible — il faut injecter de vrais événements tactiles dans le
  `VirtualDisplay` (un tap, un pincement synthétique à deux points qui
  s'écartent/se rapprochent, un défilement), traduits depuis les
  coordonnées normalisées envoyées par le PWA.

**Transport** : un canal de données WebRTC (déjà ouvert pendant l'appel
pour la vidéo/les sous-titres), pas un champ Firestore — la latence et le
débit d'un pincement continu (des dizaines d'états par seconde) ne
conviennent pas à un aller-retour serveur à chaque mise à jour. Recommandé,
à confirmer.

**Vidéo** : le zoom n'a pas le même sens sur une vidéo en mouvement ; à
statuer si « zoomer à distance » s'applique aussi à la vidéo ou seulement
aux photos/œuvres fixes.

## 9. Google Photos / Drive : atteindre le bon album sans API

Avec cette architecture, on n'a **plus besoin d'intégrer l'API Google
Photos/Drive** (OAuth, jetons…) — on pilote l'app déjà installée et déjà
connectée sur la tablette. Reste à résoudre :

- **Atteindre directement le bon album, sans deviner par des taps** :
  plutôt que de simuler une navigation à l'aveugle dans les menus de l'app
  (fragile — casse à chaque mise à jour de l'interface de Google Photos),
  utiliser un **lien profond** (intent Android ouvrant directement une URL
  d'album partagé) pour sauter droit à destination. Les gestes/zoom
  distants (§8) ne servent alors qu'à l'interaction fine une fois sur
  place (défiler, zoomer, taper sur une photo) — un problème beaucoup plus
  simple que « naviguer en aveugle ».
- **Quel compte Google Photos sur la tablette** : faut-il connecter le
  compte du proche directement sur la tablette de Jean, ou partager des
  albums vers un compte propre à la tablette ? Question d'organisation,
  indépendante du mécanisme de pilotage.
- **Chrome / Google Arts & Culture** : même logique — un lien profond vers
  la page voulue, puis pilotage fin par gestes injectés.

## 10. Galeries IIIF — ce qui existe déjà dans `hiresrepository`

Le dépôt `jmvfamilly-hash/hiresrepository` contient `iiif-viewer/library` —
un visualiseur IIIF Deep Zoom natif, Compose pur (pas de WebView), en
module Android autonome réutilisable (paquet `com.iiifviewer`).

- **Compatibilité de version excellente avec Seniorvisio** : `compileSdk
  34`, `minSdk 26`, Java 17, Compose BOM `2024.06.00`,
  `kotlinCompilerExtensionVersion 1.5.14` — exactement les mêmes réglages
  que `app/build.gradle` dans Seniorvisio. Contrairement aux conflits déjà
  rencontrés dans ce projet (Silero, Telephoto), l'intégration de ce
  module ne devrait déclencher aucun conflit de compilateur Kotlin/Compose.
- **Gère déjà le réseau, la mémoire et les gestes** : tuiles téléchargées à
  la demande avec préchargement prédictif, mémoire plafonnée à 96 Mo,
  pinch/pan/double-tap avec inertie. Rien de tout cela n'a besoin d'être
  réécrit.
- **Données de galerie déjà au bon format** : `vangogh-timeline` définit un
  modèle `Artwork`/`IiifRef` (manifeste IIIF, service d'image, vignette) et
  des « parcours » — des listes d'œuvres commentées en JSON (voir
  `parcours/chefs-doeuvre-erotiques.liste.json`). Bon candidat de format
  pour « une galerie prête à montrer à Jean ».

**Ce qui reste à faire** : rien ne relie aujourd'hui `iiif-viewer/library` à
un diaporama piloté par un rang/appel comme le fait `VisionneusePhotos`
pour les recueils. Il faut un nouveau mode de présentation côté
`IncomingCallActivity` qui monte `IiifZoomViewer` dans la zone
« application » (§5) à la place de `VisionneusePhotos` pour ce type-là.

## 11. Plan proposé, par étapes

1. **Confirmer le diagnostic du bug du diaporama « brut »** — pas
   nécessaire si on ne le corrige pas (voir §2), mais à vérifier que
   personne ne compte encore s'en servir en parallèle.
2. **Partage d'écran sous-titres / zone application** dans
   `IncomingCallActivity`, sans empiètement, en portrait — préalable à
   tout le reste.
3. **Galerie IIIF** : ajouter `iiif-viewer/library` comme module Gradle,
   un nouveau type d'élément de recueil « œuvre IIIF » affiché par
   `IiifZoomViewer` dans la zone « application », avec une première
   galerie de démonstration (un « parcours » existant du dépôt).
4. **Zoom à distance pour l'IIIF seul** — brancher `IiifZoomController` sur
   le canal de données WebRTC, avec un aperçu + zoom local côté PWA (§6).
5. **Pilotage d'applications externes** : `VirtualDisplay` + injection de
   gestes pour Google Photos (lien profond vers un album, puis
   interaction fine), en réutilisant le même transport et le même aperçu
   PWA que pour l'IIIF.
6. **Interaction de Jean** (§7) — vérifier qu'un geste local de Jean et un
   geste distant du proche coexistent proprement sur le même
   `VirtualDisplay`, avec un cas de test concret (ex. un puzzle simple).
7. **Chrome / Google Arts & Culture** — une fois le pilotage d'app externe
   validé avec Google Photos, l'étendre à Chrome via le même mécanisme.

## 12. Questions ouvertes avant de coder

1. **Priorité entre les sources** (galerie IIIF / Google Photos / Chrome) —
   laquelle d'abord ? L'IIIF a l'avantage d'être le plus simple à construire
   (pas de `VirtualDisplay` nécessaire, juste un composant Compose) ; Google
   Photos répond directement à la préférence exprimée (réutiliser les
   albums existants).
2. **Quel compte Google Photos** sur la tablette de Jean (§9).
3. **Zoom distant sur la vidéo** : nécessaire dès la première version, ou
   seulement sur les photos/œuvres fixes ?
4. **Premier cas d'interaction de Jean à construire** (§7) — un vrai
   puzzle, ou un cas plus simple pour valider le mécanisme d'abord ?
