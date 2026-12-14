# Zoom / pan répliqué pendant un appel (étape D du pivot recueil)

Suite de `docs/architecture-diaporama-galeries.md` (plan d'origine, plus
ambitieux : IIIF, Google Photos piloté en direct, `VirtualDisplay`). Ce
plan-là a été mis de côté le 13/12 au profit d'une extension du mécanisme
des recueils, confirmée par l'utilisateur avec la maquette
`project/Appel.dc.html` (v4) — voir `docs/journal-echanges.md`. Ce document
couvre UNIQUEMENT ce qui reste de cette étape D : zoom/pan/loupe/fit
répliqués sur la photo d'un recueil en cours de présentation, plus la
navigation entre photos par vignettes numérotées.

**Hors scope ici** (pas abandonnés, juste pas dans ce lot) : galeries IIIF,
pilotage de Google Photos/Chrome installés sur la tablette, `VirtualDisplay`.

## 1. Ce qui existe déjà et qu'on réutilise

- **Transport établi** : le document Firestore de l'appel porte déjà
  `recueilId`/`recueilIndex` (voir `CallSignalingClient.CommandeRecueil`,
  `WebRtcCallEngine.montrerRecueil`/`listenForRecueilCommande` côté Android ;
  `webrtc-engine.js::montrerRecueil`/`_envoyerConsigne` côté PWA). La
  navigation entre photos (la rangée de vignettes numérotées de la maquette)
  **n'ajoute aucun transport neuf** : chaque vignette appelle
  `présenterRecueil(id, n)`, exactement comme les boutons ◀/▶ existants.
- **Garde contre le bruit** : `listenForFieldChange` (Android) ne notifie que
  si la valeur a changé — indispensable, le document change plusieurs fois
  par seconde pendant l'appel (sous-titres). Toute nouvelle donnée de
  zoom/pan doit passer par ce même filtre, pas par un nouvel écouteur naïf.
- **Affichage des photos** : `VisionneusePhotos.kt` (Android), déjà basé sur
  Telephoto (`me.saket.telephoto:zoomable-image-coil:0.14.0`). Vérifié ce
  jour : son `ZoomableState` expose bien un pilotage par programme, pas
  seulement par geste — point qui bloquait ce plan avant vérification :

  ```kotlin
  val zoomFraction: Float?                 // lecture, 0..1, normalisé
  val transformedContentBounds: Rect       // lecture, cadre actuellement visible
  val contentTransformation: ...           // lecture, échelle + translation actuelles

  suspend fun zoomTo(zoomFactor: Float, centroid: Offset = Unspecified, animationSpec = …)
  suspend fun zoomBy(zoomFactor: Float, centroid: Offset = Unspecified, animationSpec = …)
  suspend fun panBy(offset: Offset, animationSpec = …)   // relatif, en pixels
  suspend fun resetZoom(animationSpec = …)
  ```

  `zoomTo` est un réglage ABSOLU (pas seulement relatif comme `zoomBy`) :
  exactement ce qu'il faut pour appliquer une consigne venue du PWA sans
  connaître l'état précédent. `panBy` est relatif ; pour atteindre une
  position absolue, on part de `contentTransformation`/`transformedContentBounds`
  (déjà lisibles) pour calculer le déplacement à appliquer. Déjà utilisé une
  fois dans ce fichier (`resetZoom()` sur minuterie) : rien de nouveau à
  apprendre de la bibliothèque, juste à l'appeler depuis un endroit piloté
  par Firestore plutôt que par un geste.

  **Repli si Telephoto s'avère insuffisant en pratique** (demande explicite
  de l'utilisateur) : `jmvfamilly-hash/hiresrepository` contient déjà
  `iiif-viewer/library` (`com.iiifviewer`), un visualiseur deep-zoom Compose
  pur avec exactement le même genre de contrôle absolu
  (`IiifZoomController.animateToFocus(ViewFocus(x, y, zoom), durationMs)` +
  `currentFocusNormalized()`). Construit à l'origine pour les œuvres IIIF,
  mais rien n'empêche de l'utiliser sur une photo de recueil ordinaire si
  `ZoomableState` montre ses limites en usage réel (ex. problème de
  performance au décodage par tuiles sur de très grandes photos, ou API trop
  rigide pour le pilotage absolu dont on a besoin). Pas implémenté tant que
  Telephoto n'a pas montré de problème concret.

## 2. Nouveau transport : zoom/pan/loupe/fit

Trois champs de plus sur le document d'appel, suivant exactement la
convention de `CommandeRecueil` (« deux nombres, aucun octet d'image ») :

| champ                | type    | sens                                                        |
|-----------------------|---------|--------------------------------------------------------------|
| `recueilZoom`         | nombre  | facteur de zoom absolu voulu (1 = ajusté/fit)                |
| `recueilPanX/Y`       | nombre  | centre du cadrage voulu, normalisé 0..1 dans la photo        |
| `recueilLoupe`        | booléen | mode loupe actif/inactif (voir §4, à préciser)               |

Comparés ensemble dans une seule `data class` (comme `CommandeRecueil`),
lus par un seul `listenForFieldChange`, pour ne déclencher qu'un seul geste
appliqué par changement réel — pas un par champ.

**Fréquence d'écriture** : le pan au doigt sur la vignette (glisser le
rectangle en pointillés) écrit en continu pendant le geste. Comme pour
`publishScreenState` (le même document porte les sous-titres, réécrits
plusieurs fois par seconde), on throttle l'écriture PWA→Firestore (ex. 10
écritures/s maximum pendant un glissement), jamais un envoi par pixel. Le
rendu côté tablette, lui, anime déjà en douceur (`AnimationSpec` de
Telephoto) — pas besoin d'interpoler nous-mêmes entre deux consignes.

**Pas de boucle de rétroaction** : contrairement au rang de recueil (où la
tablette publie `recueilRangAffiche` parce que Jean peut naviguer de son
côté), le zoom/pan n'a qu'un sens — le proche pilote, Jean ne touche pas
l'écran pendant que c'est affiché. Pas de champ retour à prévoir pour ce
lot ; à revoir seulement si Jean doit un jour pouvoir aussi zoomer de son
côté (pas demandé).

## 3. Commandes de la maquette → effet côté tablette

Repris de `project/Appel.dc.html` (v4), confirmé par l'utilisateur :

- **Zoom −/+** : incrémente/décrémente `recueilZoom` par paliers fixes,
  envoie l'absolu → `zoomTo(nouveauFacteur, centroid=centre_actuel)`.
- **Ajuster (fit-to-screen)** : `recueilZoom = 1`, `recueilPanX/Y` au centre
  → `resetZoom()` (déjà la bonne sémantique, revient à la vue d'ensemble).
- **Vignette / rectangle de cadrage** : les 4 zones cliquables simulant un
  glisser-déposer envoient un nouveau `recueilPanX/Y` (zoom inchangé) →
  calcul du delta depuis `transformedContentBounds`, puis `panBy(delta)`.
- **Avant/après** : ◀ / ▶ déjà couvertes par `recueilIndex` existant — pas
  de changement.
- **Liste de points pour naviguer entre les photos** (filmstrip numéroté) :
  chaque vignette = un appel direct à `présenterRecueil(id, n)`, transport
  déjà existant.

## 4. Points tranchés par l'utilisateur le 13/12

1. **« Loupe » = vraie loupe flottante**, pas un raccourci de zoom. Une
   zone agrandie suit le point piloté, le reste de la photo reste à taille
   normale — le proche continue de voir l'ensemble pendant que Jean regarde
   un détail agrandi, plutôt que de perdre le cadrage général.

   Conception retenue : **réutiliser `ZoomableState`, pas en réinventer
   une**. Un second état Telephoto (même image, même `ZoomableAsyncImage`
   ou un `Image`/`AsyncImage` Coil simple), figé à un facteur de grossissement
   fixe (ex. ×3), son pan piloté par `recueilPanX/Y` exactement comme le pan
   normal, rendu dans un `Box` par-dessus la vue d'ensemble, à l'intérieur
   d'un `clip(CircleShape)` d'une taille fixe (ex. 35 % de la largeur
   d'écran), positionné lui aussi à `recueilPanX/Y` (en coordonnées écran,
   celles-là). Piloté uniquement à distance — Jean ne le déplace jamais du
   doigt — donc pas besoin des gestes de Telephoto pour cette seconde vue,
   seulement de sa capacité de zoom/pan par programme et de son décodage par
   tuiles (déjà ce qui permet au zoom principal de rester net).

   Activation : `recueilLoupe = true` fait apparaître ce cercle à la
   position courante ; `false` le fait disparaître. Le zoom/pan de la vue
   d'ensemble continue de fonctionner normalement pendant que la loupe est
   affichée (les deux peuvent être pilotés en même temps, comme sur la
   maquette).

2. **« Points particuliers » créés pendant l'appel, non sauvegardés** — la
   version la plus simple envisagée : un bouton « + point » qui capture le
   cadrage courant (`recueilZoom`/`recueilPanX/Y` du moment) et l'ajoute à
   une liste de chips affichées pour CET appel. Transport : pas de nouveau
   champ Firestore à synchroniser en continu — un point, une fois créé,
   n'est qu'une consigne zoom/pan ordinaire (§2/§3) rejouée quand on
   retouche sa chip ensuite. Seule la LISTE des chips (nom + valeurs
   capturées) vit côté PWA, en mémoire, perdue à la fin de l'appel — aucune
   écriture Firestore dédiée aux points eux-mêmes.

## 5. Découpage proposé

1. Zoom (−/+, absolu) + ajuster/fit + pan par vignette — cœur de la
   fonctionnalité, aucune question ouverte ne le bloque.
2. Filmstrip de navigation entre photos — transport déjà existant, juste
   une nouvelle rangée de vignettes dans l'UI d'appel.
3. Loupe et points particuliers — une fois les points ouverts (§4)
   tranchés.

## 6. Correctifs du 14/12 : proportion réelle et confirmation appliquée

Retour utilisateur après la mise en service de l'étape D (photo tablette à
l'appui) : le cadre pointillé du PWA (vignette 4/3 fixe) ne montrait pas la
vraie forme de la bande chez Jean, et rien ne disait au proche si sa consigne
avait eu lieu. Deux correctifs, plus une investigation encore ouverte.

**Proportion réelle (annule le choix du §2)** : contrairement à ce qui était
tranché plus haut (« le zoom/pan n'a qu'un sens »), un champ retour s'est
avéré nécessaire — pas pour la position (Jean ne zoome pas de son côté, ça
reste vrai), mais pour la FORME du cadre lui-même. Nouveau champ sur le
document d'appel :

| champ                     | sens                                                              | écrit par |
|---------------------------|--------------------------------------------------------------------|-----------|
| `recueilBandeAspectRatio` | largeur / hauteur en pixels de la bande de consultation chez Jean   | tablette  |

Publié dans `IncomingCallActivity.appliquerBande`, uniquement quand la vue
posée est `hoteRecueil` (pas la bande des titres/transcription, qui partage
la même fonction mais ne concerne pas le cadrage) et seulement quand la
bande a réellement changé de taille (même garde-fou que le `topMargin`/
`height` déjà en place). Côté PWA, `.recueil-vignette-pan` passe d'un
`aspect-ratio: 4/3` fixe à `var(--recueil-bande-ratio, 4/3)`, posé par JS dès
que `onRecueilBandeAspectRatio` reçoit la première valeur.

**Confirmation appliquée (cadre jaune → vert)** : trois champs de plus,
écho de ce qui a été RÉELLEMENT posé (et non de ce qui a été demandé), même
esprit que `recueilRangAffiche` :

| champ                | sens                                             |
|----------------------|---------------------------------------------------|
| `recueilZoomAffiche` | zoom effectivement appliqué par `appliquerCadrage` |
| `recueilPanXAffiche` | centre X effectivement appliqué                    |
| `recueilPanYAffiche` | centre Y effectivement appliqué                    |

Publiés par `VisionneusePhotos` via un nouveau callback
`onCadrageAppliqué: (Cadrage) -> Unit`, appelé juste après
`appliquerCadrage()` dans le même `LaunchedEffect` — jamais à l'accueil, où
ce callback reste à vide par défaut. Côté PWA, `.recueil-viewport` (le
rectangle en pointillés) compare le dernier cadrage ENVOYÉ au dernier
cadrage CONFIRMÉ (tolérance ~0.01 en zoom, ~0.005 en pan, pour absorber
l'arrondi Firestore) : bordure verte si les deux coïncident, jaune sinon —
et jaune de nouveau dès le geste suivant, avant même l'écriture Firestore,
puisque « envoyé » change immédiatement.

**Espace vide au-dessus/en dessous de la photo (encore ouvert)** : la
notification système « Appel entrant » est déjà annulée dans
`IncomingCallActivity.onCreate`, avant toute connexion — écartée comme
cause après vérification du code. `bandeDeConsultation()`/`poserBande()`
calculent déjà une bande serrée (bas du texte horloge/bouton sommeil → haut
de la barre de navigation/zone de texte), sans marge superflue trouvée à la
lecture. Hypothèse la plus probable : les bandes visibles sur la capture
étaient le lettrage inévitable de `ContentScale.Fit` (jamais de recadrage,
décision déjà actée) quand le cadrage envoyé par le PWA supposait une
vignette 4/3 qui ne correspondait pas à la vraie bande — donc en grande
partie résolu par le correctif de proportion ci-dessus. À reconfirmer avec
une nouvelle capture après déploiement avant de toucher au calcul de bande
côté Android.
