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

**Premier essai réel sur `test_tablet` (12/12), résultat mitigé** : Chrome
s'est bien lancé sur le `VirtualDisplay` — la zone grise d'Android n'est
donc PAS un blocage sur ce matériel/cette version, bonne nouvelle pour le
§4.3 de l'architecture. Mais en essayant de revenir côté tablette, la
fenêtre pilotée n'est pas restée confinée à la bande : Seniorvisio a
disparu, remplacé par le bureau Android puis par son propre écran
d'accueil (l'horloge), et le PWA est resté persuadé que l'appel continuait.

Diagnostic : rien à voir avec le `VirtualDisplay` lui-même — c'est le
bouton Accueil physique, jamais désactivé pendant un appel (angle mort
préexistant, jamais remarqué faute d'occasion : rien ne poussait à
appuyer sur Accueil pendant un appel avant que le bureau distant donne
cette envie bien naturelle). Accueil ramène Senior Visio sur
`MainActivity` (son propre lanceur), mais ne termine jamais
`IncomingCallActivity` qui reste vivant sans écran — jamais d'`onDestroy`,
jamais de `hangUp()`, d'où la désynchronisation côté PWA.

**Premier correctif (`val135`), insuffisant sur `test_tablet`** :
`KioskManager.startIfDeviceOwner` a gagné un paramètre `allowHome`, à faux
depuis `IncomingCallActivity`. Mais l'utilisateur a bien vu le piège avant
de tester : `BuildConfig.KIOSK_ENABLED` est **délibérément faux** sur la
variante `validation` (« sur un appareil d'essai on doit pouvoir sortir de
l'appli ») — `startIfDeviceOwner` retourne donc immédiatement sur
`test_tablet`, Device Owner ou pas. Ce correctif ne jouera que sur la
tablette de production, une fois provisionnée Device Owner.

**Deuxième correctif (`val137`), indépendant du statut kiosque** : filet
de sécurité dans `IncomingCallActivity.onStop()` — si cet écran est
complètement recouvert sans avoir été fermé proprement (pas de
changement de configuration), un délai de 10s (assez pour la boîte de
dialogue système MediaProjection) puis l'appel est raccroché pour de vrai
(`callEngine.hangUp()` + `terminer()`). Le PWA ne reste plus jamais
persuadé qu'un appel continue alors que la tablette est déjà repartie sur
son écran d'accueil — que le blocage Accueil ait joué ou pas. Build
validation `val137`, run `48977315103`, succès (le run intermédiaire
`48976985468` a échoué sur un 429 Maven Central, sans rapport, relancé) :
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-48977315103/seniorvisio-validation-val137.apk`

**Reste à vérifier sur `test_tablet`** : refaire le même essai (lancer le
bureau distant pendant un appel, revenir par Accueil) et confirmer que le
PWA voit bien l'appel raccroché dans les ~10s qui suivent, au lieu de
rester bloqué « en cours ». C'est ce point, pas la capacité de Chrome à
s'afficher (déjà acquise), qui conditionne la suite (liens profonds Google
Photos, gestes distants, interaction de Jean).

**Navigation web pilotée à distance — construite le 12/12, en attente de
confirmation CI puis d'essai réel.** Suite de la piste `WebView` étudiée le
même jour (§4.4 du doc) : un `WebView` dans `IncomingCallActivity`, à la
place de la figure de l'appelant, piloté depuis un bouton **visible sur
l'écran d'appel principal du PWA** (« 🌐 Naviguer avec Jean », pas une case
cachée comme `bureauDistantToggle`). Maquette confirmée par l'utilisateur
(canvas `https://claude.ai/artifact/PGR9nVLFWNqhntZMknWXaL`), avec deux
précisions obtenues en chemin : les sous-titres ne changent pas (même
taille, même mécanisme que les appels vidéo actuels), et côté PWA la vidéo
de Jean reste visible (vignette) — elle n'est pas remplacée par l'aperçu.

- **Pilotage** : l'aperçu affiché côté PWA EST la zone de pilotage — taper
  ou glisser directement sur l'image, pas de boutons séparés. Barre
  flottante pour précédent/suivant/adresse/zoom/clavier distant (texte
  injecté en JS dans le champ actif, voir `NavigationWebController`).
- **Transport, décision prise en écrivant le code (pas celle du doc) :
  Firestore, pas un data channel WebRTC.** Aucun data channel n'existe
  nulle part dans ce projet, et en créer un toucherait la négociation SDP
  des deux côtés — la partie la plus fragile de `WebRtcCallEngine`,
  couverte de corrections durement acquises. Firestore pilote déjà tout le
  reste de façon fiable (bureau distant, recueils, volume...) ; la seule
  règle apprise à ce sujet (« deux nombres, et aucun octet d'image »,
  leçon de la galerie) est respectée : l'aperçu JPEG renvoyé après chaque
  commande reste petit et n'est jamais un flux continu.
- **Conséquence acceptée** : glisser pour faire défiler n'est pas fluide
  comme un vrai doigt sur un écran — une image arrive après le geste, pas
  pendant. À revoir avec un vrai data channel si cette latence s'avère
  trop gênante en usage réel (l'architecture pour ça reste documentée au
  §8 du doc).
- Code : Android sur `claude/android-apk-debug-build-d3zwgj`
  (`NavigationWebController.kt` + câblage `IncomingCallActivity`/
  `WebRtcCallEngine`/`CallSignalingClient`) ; PWA sur `validation`
  (`webrtc-engine.js`, `app.js`, `index.html`, `style.css`).
- **Vérifié par CI, les deux au vert** : build validation `val142`, run
  `49001350359` —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49001350359/seniorvisio-validation-val142.apk`
  (quatre essais intermédiaires ont échoué : signature `PixelCopy.request`
  mal typée, puis surcharge introuvable pour une `View` nue à ce
  `compileSdk`, abandonnée au profit de `View.draw(Canvas)`, puis un
  import manquant). PWA déployé avec succès sur
  `seniorvisio-test.web.app` (commit `cb54c29`).
- **Reste à vérifier sur `test_tablet`** : l'aperçu `View.draw(Canvas)`
  peut rendre vide sur un WebView matériellement accéléré selon la
  version d'Android — à confirmer avant d'aller plus loin (PixelCopy en
  secours si besoin).
- **Bureau distant (`VirtualDisplay`+Chrome)** : laissé tel quel, inchangé,
  toujours accessible via `bureauDistantToggle`. Question de coexistence
  vs remplacement toujours **non tranchée** avec l'utilisateur.

**Deuxième passe (12/12) — vignette empilée, zoom/pan locaux, pan distant
basculable. Côté PWA uniquement, rien touché côté Android.** Demande de
l'utilisateur : poser la vignette caméra de Jean au-dessus de l'aperçu sans
le recouvrir ; permettre un zoom local par pincement et par double-tap (x4
au point visé) pour mieux viser avant de taper ; permettre un pan à deux
doigts ; et une bascule pour que ce pan à deux doigts agisse soit sur la vue
locale, soit comme un glissement piloté chez Jean.
- **Mise en page** : `remoteVideoNavPip` a quitté sa position flottante en
  coin pour occuper sa propre bande (`.nav-web-camera`, 30 % de hauteur,
  `object-fit: cover`) juste au-dessus de `#navWebViewport`, qui contient
  désormais l'aperçu — deux blocs empilés dans `#jeanNavigationWeb`, sans
  recouvrement.
- **Zoom/pan locaux** : `transform: translate() scale()` appliqué à
  `#navigationWebApercu`, calculé via une fonction unique
  (`zoomerAutourNavWeb`) qui garde le point visé fixe sous le doigt — sert
  à la fois au pincement (appelée en continu avec le milieu courant, ce qui
  compose naturellement pan et zoom image par image) et au double-tap
  (appelée une fois, bascule 1x/4x). Toujours calculé depuis le rectangle de
  `#navWebViewport`, jamais transformé, jamais celui de l'image elle-même.
  Un tap simple est retardé de 280 ms pour le distinguer d'un double-tap,
  sans quoi celui-ci enverrait aussi deux taps inutiles à la tablette.
- **Pan à deux doigts** : local par défaut (déplace la vue zoomée, sans rien
  envoyer à la tablette) ; un bouton de bascule (`navWebPanModeButton`)
  passe en mode « distant », où le même geste envoie un `swipeWeb` par
  petits pas — aucun nouveau protocole Android, le pincement reste toujours
  local quel que soit ce réglage.
- **Vérifié par CI** : build `deploy-test-pwa.yml`, run `49004474768`, vert
  sur commit `5ebb34e` (branche `validation`) — déployé sur
  `seniorvisio-test.web.app`. Aucun changement Android, CI validation APK
  non concernée par cette passe.
- **Reste à essayer en réel** : les gestes n'ont été vérifiés que par la
  syntaxe et le déploiement, pas encore essayés à la main sur un téléphone
  pendant un vrai appel (pincement, double-tap, bascule locale/distante).

**Premier essai réel (12/12) — bug trouvé et corrigé : la navigation web
s'affichait toute seule dès la connexion.** L'utilisateur a constaté, côté
PWA, que la zone de navigation web (blanche, vide) remplaçait directement la
vidéo de l'appelant dès la connexion, sans avoir pressé « 🌐 Naviguer avec
Jean » — confirmé par questions explicites (aucune adresse non plus n'avait
été tapée, ce qui explique à lui seul le blanc une fois le mode actif, mais
pas son activation automatique).
- **Cause** : `IncomingCallActivity` est en `launchMode singleTask` — elle
  peut être réutilisée d'un appel au suivant sans repasser par `onCreate()`.
  `listenForNavigationWebActif`/`listenForBureauDistant` ne réagissent qu'à
  un CHANGEMENT du champ Firestore ; un document d'appel tout neuf ne porte
  pas encore ce champ, donc ne dit rien sur l'état de départ. Si la
  navigation web était restée affichée à la fin de l'appel précédent (test
  qui ne s'est pas terminé par un raccroché propre), elle réapparaissait
  automatiquement sur l'appel suivant.
- **Correctif** : `connectVideoCall()` appelle désormais explicitement
  `afficherBureauDistant(false)` et `afficherNavigationWeb(false)` à chaque
  connexion, pour repartir d'un état connu quelle que soit l'activité (neuve
  ou réutilisée). Commit `ed8b9bd`, branche
  `claude/android-apk-debug-build-d3zwgj`.
- **Vérifié par CI** : `build-validation-apk.yml`, run `49007428651`, vert —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49007428651/seniorvisio-validation-val143.apk`
- **Reste à refaire en réel sur `test_tablet`** : deux appels consécutifs,
  en activant la navigation web sur le premier puis en raccrochant sans la
  refermer, pour confirmer qu'elle ne réapparaît plus sur le second ; et un
  essai avec une vraie adresse tapée (ex. google.com), pour vérifier que les
  gestes (tap/glisser/pincement/double-tap/pan) agissent bien sur une page
  réellement chargée.

**Bug sans rapport trouvé pendant ce même essai (12/12) — « même pièce » et
bascule de caméra.** En clarifiant l'écran noir avec l'utilisateur, il s'est
avéré sans lien avec la navigation web : la case « 📍 Nous sommes dans la
même pièce » était cochée (mémorisée d'un appel précédent), et l'image noire
chez Jean était donc **voulue**. Mais basculer sur la caméra arrière
réactivait l'envoi vidéo vers Jean, et ça persistait même de retour sur la
caméra avant — alors que « même pièce » restait cochée tout du long.
- **Cause** : `setSameRoomMode`/`startCall` désactivent la piste vidéo
  (`track.enabled = false`) pour ne rien envoyer à Jean, mais `switchCamera`
  installe une piste TOUTE NEUVE via `getUserMedia` (qui démarre toujours
  activée) sans réappliquer cet état.
- **Premier correctif (`d71cb67`)** : nouvel état retenu
  (`_vidéoCoupéeMêmePièce`), appliqué dans `_poserPisteVidéo` pour que la
  coupure vidéo survive aussi à un changement de caméra.

**Correction de l'utilisateur (12/12, même journée)** : « même pièce » ne
doit couper QUE l'audio, jamais la vidéo — Jean doit continuer à voir le
proche assis à côté de lui, seulement ne plus l'entendre deux fois (une par
la tablette, une en vrai). Le mécanisme de masquage vidéo n'aurait jamais dû
exister : le libellé de la case elle-même dit depuis toujours « coupe
complètement le son de la tablette », jamais la vidéo.
- **PWA** (`web-caller/webrtc-engine.js`, branche `validation`) :
  `setSameRoomMode`/`startCall` coupent maintenant la piste AUDIO du proche
  (`getAudioTracks()[0].enabled = false`) et plus la vidéo. Retire du même
  coup `_vidéoCoupéeMêmePièce`/le correctif `_poserPisteVidéo` ci-dessus,
  devenu inutile (switchCamera ne touche pas à l'audio). Commit `f4368d1`.
- **Android** (`IncomingCallActivity.kt`, branche
  `claude/android-apk-debug-build-d3zwgj`) : retire tout le mécanisme de
  masquage de `remoteRenderer` piloté par « même pièce »
  (`vidéoCachéeMêmePièce`, `appliquerMêmePièceVidéo`) — la vidéo reste
  visible, seul le mode « Sous-titres » (qui n'attache aucune surface vidéo)
  continue de la masquer. L'audio était déjà correctement géré en interne
  par `WebRtcCallEngine` (volume forcé à zéro, micro de la tablette coupé) à
  partir du même champ Firestore — rien à changer de ce côté, le point
  d'écoute est conservé (`callEngine.listenForSameRoomMode()`, sans rappel).
  Commit `d4239e9`.
- **Vérifié par CI, les deux au vert** : build validation `val144`, run
  `49011802145` —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49011802145/seniorvisio-validation-val144.apk` ;
  PWA déployé sur `seniorvisio-test.web.app` (commit `f4368d1`).
- **Reste à confirmer en réel** : cocher « même pièce », parler — s'assurer
  que le son de la tablette reste coupé — et vérifier que l'image du proche
  continue bien de s'afficher chez Jean, y compris après une bascule de
  caméra dans les deux sens.

**Mise en page de l'écran d'appel, trois retouches demandées après essai réel
(12/12, navigation web fonctionnelle avec une vraie page cette fois — photo
tablette montrant une page Google chargée via le pilotage à distance).**

1. *« La zone d'affichage de la page Web devrait être tout le haut, même la
   zone où il y avait la météo, comme la vidéo »* — `webViewNavigationWeb`
   était posée sous la bande d'information (`poserBande`/
   `bandeDeConsultation`, comme le recueil et le bureau distant), là où
   `remoteRenderer` va déjà jusqu'en haut (`fitVideoAboveCaptions`) : un
   bandeau vide restait visible à l'endroit de la météo. `ajusterBandeNavigationWeb`
   reprend maintenant la même logique que `fitVideoAboveCaptions` (jusqu'en
   haut, hauteur calée sur le haut des zones de texte visibles) — la page web
   remplace la vidéo à l'identique, y compris sa position.
2. *« Mettre le bouton raccrocher à droite de la zone de transcription en la
   rendant moins large »* — en portrait, `groupeRaccrocher` (bas-droite)
   recouvrait le coin de la zone 3 (transcription de l'appel). Nouvelle
   fonction `réserverLargeurPourRaccrocher` : en portrait, la zone 3 reçoit
   une marge droite égale à la largeur réellement mesurée de
   `groupeRaccrocher` (+ 24dp), pour que le bouton se pose à côté plutôt que
   dessus ; en paysage (bouton déjà ailleurs, en haut), la marge repart à
   zéro.
3. *« Pourquoi [elle] est si haute pour les 2 lignes, il y a moyen de gagner
   presque une ligne sur la zone au-dessus »* — `fitTextToVisibleLines`
   (`RollingCaptionZone`) plafonne la taille de police à `MAX_TEXT_SIZE_PX` ;
   au-delà d'une certaine hauteur de zone, 2 lignes à taille maximale ne
   remplissent plus tout le tiers d'écran réservé, et le reste n'est que du
   vide centré. Nouvelle fonction `réduireZoneCallPourAppel` : le poids de la
   zone 3 passe de `1f` à `0.65f` (estimation à affiner après essai),
   **seulement sur l'écran d'appel** (poids changé en code, pas dans le XML
   partagé avec l'écran d'accueil, pour ne pas réduire aussi le bandeau d'un
   message du répondeur/mot public hors appel) — l'espace libéré revient à la
   vidéo/page web juste au-dessus, puisque les deux se calent sur le haut des
   zones de texte visibles.
   - Question posée en même temps sur le petit point vert en haut à gauche de
     la zone : c'est `afficherIndicateurEnDirect` (« le voyant qui respire »),
     posé là délibérément — un repère de présence qui ne demande aucune
     lecture, affiché une fois à la connexion d'un appel réel (jamais pour un
     message enregistré, qui a sa propre icône enveloppe à la même place).
     Pas de bug identifié ; à revoir seulement si l'utilisateur confirme qu'il
     gêne en pratique.
- **Fichiers** : `IncomingCallActivity.kt` et `activity_incoming_call.xml`,
  branche `claude/android-apk-debug-build-d3zwgj`. Commit `e54aece`.
- **Vérifié par CI** : build validation `val145`, run `49020661161`, vert —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49020661161/seniorvisio-validation-val145.apk`
- **Reste à confirmer en réel** : la page web va bien jusqu'en haut comme la
  vidéo ; le bouton raccrocher ne recouvre plus la transcription en portrait ;
  la zone de transcription a visiblement rétréci et laisse plus de place à la
  vidéo/page web au-dessus — ajuster `ZONE_CALL_POIDS_EN_APPEL` si l'écart
  n'est pas celui attendu (« presque une ligne »).

**Retour après essai réel du val145 (12/12, même journée) — deux corrections,
une confirmation.**
- *« La taille de police des transcriptions est trop petite, revenir à 1 »* :
  `ZONE_CALL_POIDS_EN_APPEL` (0,65f) rendait le texte nettement trop petit —
  `fitTextToVisibleLines` recalcule la police sur la hauteur réelle de la
  zone, et une zone plus basse veut dire des caractères plus petits à nombre
  de lignes égal. Remis à `1f` (zone à sa taille d'origine, comme à
  l'accueil) ; la fonction reste en place pour rejouer ce réglage plus tard
  si besoin.
- *« Le bouton raccrocher est toujours en haut au lieu d'en bas à droite de la
  zone de transcription »* : la photo montrait la tablette en PAYSAGE, où
  `applyOrientationLayout` plaçait encore volontairement le bouton en haut à
  droite (ancien choix, pour ne pas recouvrir le texte qui occupait alors
  toute la largeur). Demandé en retour : toujours en bas à droite, y compris
  en paysage. `applyOrientationLayout` ne distingue plus les deux
  orientations ; `réserverLargeurPourRaccrocher` s'applique désormais aussi
  en paysage, pour que la zone 3 continue de lui laisser sa largeur sans se
  faire recouvrir.
- *« La vidéo et la page web doivent utiliser tout l'espace au-dessus, et
  s'étendre quand la transcription disparaît »* : déjà le cas — vérifié dans
  `RollingCaptionZone.hide()`/`isDisplayed`, qui notifie `onDisplayChanged`
  dès la décision de masquer (avant même la fin du fondu), et dans
  `HomeZonesController.topOfVisibleTextZones()`, qui ignore une zone non
  affichée. `fitVideoAboveCaptions`/`ajusterBandeNavigationWeb` s'étendent
  donc déjà jusqu'en bas de l'écran dès que la transcription s'efface,
  aucun changement nécessaire.
- **Fichiers** : `IncomingCallActivity.kt`, branche
  `claude/android-apk-debug-build-d3zwgj`. Commit `9e3086b`.
- **Vérifié par CI** : build validation `val146`, run `49022789163`, vert —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49022789163/seniorvisio-validation-val146.apk`
- **Reste à confirmer en réel** : taille de police des transcriptions revenue
  à la normale ; bouton raccrocher en bas à droite dans les deux
  orientations, sans recouvrir le texte ; vidéo/page web qui s'étend bien
  jusqu'en bas quand la transcription disparaît.

**Retour après essai réel du val146, photo annotée de trois flèches (12/12,
même journée)** : *« La zone de transcription, le voyant de online et la
fenêtre blanche du web devraient s'étendre vers le bas »* — photo en paysage
montrant un bandeau sombre inutilisé entre la zone 3 (texte + voyant « en
direct ») et le vrai bas de l'écran, juste au-dessus de la barre système.
- **Cause trouvée** : `zoneStack` (la pile des trois zones, voir
  `view_home_zones.xml`) porte `android:padding="20dp"` sur ses quatre côtés
  — pensé pour l'écran d'accueil. Ce padding BAS réduisait d'autant la
  hauteur disponible pour le partage proportionnel des trois zones, et donc
  la position réelle du bas de la zone 3 — 20dp avant le vrai bord de
  l'écran, visible une fois le bouton Raccrocher juste au-dessus.
- **Correctif** : nouvelle fonction `supprimerPaddingBasZoneStack()`,
  appelée uniquement sur l'écran d'appel (le padding de l'écran d'accueil
  n'est pas touché) : remet le padding bas à 0. Agrandit la zone 3 (et le
  voyant qu'elle porte) vers le bas, ET avance d'autant le haut de la
  vidéo/page web (toutes deux calées sur `zones.topOfVisibleTextZones()`,
  donc sur la position réelle — désormais plus basse — du haut de la zone
  3). Fichier : `IncomingCallActivity.kt`, branche
  `claude/android-apk-debug-build-d3zwgj`, commit `eace208`.
- **Vérifié par CI** : build validation `val147`, run `49027504494`, vert —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49027504494/seniorvisio-validation-val147.apk`
- **Reste à confirmer en réel** : le bandeau sombre en bas de l'écran a
  disparu (zone 3, voyant et page web vont bien jusqu'au bord), aussi bien
  en portrait qu'en paysage.

**Question posée en retour (12/12, même journée)** : *« Pourquoi la fenêtre
de la visio n'est-elle pas simplement occupée par la vue internet en mode
navigation ? Elle hériterait de son comportement dynamique et de sa taille »*
— remarque juste : `fitVideoAboveCaptions` (vidéo) et
`ajusterBandeNavigationWeb` (page web) refaisaient chacune le même calcul de
position de leur côté, et ont fini par diverger plusieurs fois d'affilée
cette session (c'est exactement ce que les trois essais précédents viennent
de corriger un par un). Impossible de fusionner les deux VUES — l'une est un
`SurfaceViewRenderer` WebRTC, l'autre un `WebView`, deux types Android
différents, qui ne peuvent pas être la même instance — mais rien n'imposait
deux CALCULS séparés.
- **Fait** : extraction d'une seule fonction,
  `hauteurAuDessusDesSousTitres(root)`, que `fitVideoAboveCaptions` et
  `ajusterBandeNavigationWeb` appellent désormais toutes les deux — la page
  web hérite structurellement de la position de la vidéo qu'elle remplace à
  l'écran, au lieu de la reproduire à la main. Les deux ne peuvent plus
  diverger : un futur changement de ce calcul s'applique aux deux d'un coup.
  Fichier : `IncomingCallActivity.kt`, branche
  `claude/android-apk-debug-build-d3zwgj`, commit `8034a8c`.
- **Vérifié par CI** : build validation `val148`, run `49027989979`, vert —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49027989979/seniorvisio-validation-val148.apk`
- Refactor pur, aucun changement de comportement attendu par rapport à
  `val147`.

**Demande en retour (12/12, même journée)** : *« L'image de l'écran côté PWA
lors du mode navigation distante est illisible, d'une résolution trop
dégradée. Et la mécanique d'interaction ne fonctionne pas. En tant
qu'ergonome expert en UX, optimise l'expérience du côté PWA. »*

Investigation côté Android (`NavigationWebController.kt`) :
- **Résolution/qualité** : l'aperçu JPEG renvoyé après chaque geste était
  volontairement petit (420px de large, qualité 45) depuis la toute première
  version — raisonnable pour « quelques dizaines de kilooctets, pas un flux
  vidéo », mais bien trop sévère pour rester lisible une fois du texte de
  page web dedans.
- **Zoom natif cassé** : `webView.settings.setSupportZoom(true)` n'était
  jamais posé — `zoomIn()`/`zoomOut()` (commande "zoom" venue du PWA) ne
  faisaient donc RIEN, zoom natif Android ou pas. Trouvé en lisant le code,
  pas rapporté explicitement mais correspond à « la mécanique ne fonctionne
  pas ».
- **Latence perçue** : chaîne complète d'un geste — délai anti-double-tap
  PWA (280ms) → aller Firestore → WebView qui réagit → délai fixe de 350ms →
  capture + JPEG → retour Firestore — facilement 1 à 2 secondes, SANS aucun
  repère visuel entre-temps. Un geste qui met deux secondes à se voir et qui
  ne confirme rien avant se lit comme un geste resté sans effet, même quand
  il a bien été reçu.

**Fait** :
- Android (`NavigationWebController.kt`, branche
  `claude/android-apk-debug-build-d3zwgj`, commit `49c57d5`) :
  `APERCU_LARGEUR_MAX` 420→800, `APERCU_QUALITE_JPEG` 45→60 (reste de l'ordre
  de la centaine de Kio en base64, loin du mégaoctet Firestore) ;
  `setSupportZoom(true)` + `builtInZoomControls(true)` (+
  `displayZoomControls(false)`, aucun bouton natif visible chez Jean — seuls
  ceux du PWA pilotent ce zoom).
- PWA (`web-caller/app.js`, `style.css`, `index.html`, branche `validation`,
  commit `09b46db`) : retour visuel immédiat, posé sur les 8 points d'entrée
  qui pilotent la tablette (tap, glissement, pan distant, précédent/suivant,
  zoom +/-, adresse, clavier) —
  - `afficherRippleNavWeb` : un rond apparaît exactement où le doigt touche,
    sans attendre quoi que ce soit (seule confirmation vraiment instantanée,
    indépendante de tout aller-retour réseau).
  - `signalerAttenteNavWeb` : assombrit l'aperçu et montre un petit repère de
    chargement entre l'envoi d'un geste et l'aperçu suivant qui y répond,
    avec un filet de sécurité à 4s si l'aperçu n'arrive jamais (page qui ne
    réagit pas, geste perdu, réseau coupé).
- **Vérifié par CI, les deux au vert** : build validation `val149`, run
  `49040718715` —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49040718715/seniorvisio-validation-val149.apk` ;
  PWA déployé sur `seniorvisio-test.web.app` (run `49040713681`, commit
  `09b46db`).
- **Reste à confirmer en réel** : le texte de la page web pilotée se lit
  clairement (plus de flou) ; le zoom +/- fonctionne désormais ; chaque tap/
  glissement montre un repère immédiat (rond au point touché) puis un
  indicateur de chargement jusqu'au prochain aperçu. Latence intrinsèque
  (aller-retour Firestore + capture) inchangée — reste perceptible, mais
  n'est plus silencieuse.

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

## Retiré le 12/12 : l'écoute permanente du micro hors appel (bips à deux tons)

**Signalement** : bips de notification et bips à deux tons en validation,
apparus avant `val133` (donc pas liés au chantier bureau distant ci-dessus —
vérifié par `git diff` entre `val132` et la version signalée : un seul
commit touchait l'Android entre les deux, et c'était bien le bureau distant,
inerte sur un appel ordinaire). Diagnostic confirmé par une analyse fournie
par l'utilisateur (mesure audio + lecture de code sur la branche
`AssemblyAI`, jamais poussée) : le bip à deux tons est le son système
start/end-of-utterance du `SpeechRecognizer` Android, relancé en boucle par
`RoomPresenceService` (écoute permanente de la pièce, écran désormais
toujours allumé) ; `AlertVolume` (seule mitigation existante) ne baissait
que `STREAM_NOTIFICATION`, peut-être pas le bon flux.

Écran blanc signalé séparément (appel PWA → tablette décroche en écran
blanc) confirmé **sans rapport** avec le bureau distant : l'utilisateur
n'avait pas vu/coché la case de test (probablement partagé le lien PWA de
production au lieu de `seniorvisio-test.web.app`) — bug pré-existant, pas
creusé davantage, le sujet ayant été éclipsé par la décision suivante.

**Décision de l'utilisateur, tranchée** : *« Aucune des deux raisons n'est
plus utile. La tablette est soumise à la mise en veille standard du
système. Enlever complètement cette écoute. Juste ouvrir le micro pendant
les appels distants. »* Les deux raisons d'être de `RoomPresenceService`
(réveil de l'écran au bruit — plus de capteur de présence dédié qu'un micro
constamment ouvert ; sous-titres de la pièce hors appel) sont abandonnées
d'un coup.

**Fait** : suppression complète de `RoomPresenceService`,
`AndroidSpeechSession`, `AlertVolume` (plus de raison d'être),
`RoomVoiceGate` et `CommandesVocales` (déjà du code mort, jamais
instanciés/appelés) — et la dépendance Silero VAD (`build.gradle`,
`settings.gradle`) qui n'existait que pour `RoomVoiceGate`. Nettoyage en
cascade dans `MainActivity`, `IncomingCallActivity`, `BootReceiver`,
`AdminConfig`, `AdminSettingsActivity` (+ son layout), `DeviceStatusReporter`,
`AndroidManifest.xml`, et côté PWA (`web-caller/index.html`, `app.js`) :
réglages de réveil au bruit, seuil, portier de voix, diagnostic d'écoute de
la pièce, tous retirés. **Conservé** : `blockWakeAtNight`/`nightStartHour`/
`nightEndHour` — partagés avec le blocage nocturne du diaporama photo
(`CadenceurPhotos`/`OrdonnanceurPhotos`), sans rapport avec l'écoute de la
pièce ; le libellé PWA a été reformulé pour refléter ce seul usage restant.

**Vérifié par CI** :
- Android (`claude/android-apk-debug-build-d3zwgj`, commit `3dc8e5e`) :
  build validation `val134`, run `48972690813`, succès —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-48972690813/seniorvisio-validation-val134.apk`
- PWA (`validation`, commit `3cf030b`) : déploiement `seniorvisio-test`, run
  `48972871189`, succès — `https://seniorvisio-test.web.app`

Le micro n'est désormais ouvert que pendant un appel (`WebRtcCallEngine`),
jamais en tâche de fond.

## 13/12 : pilotage web mis de côté, pivot vers le recueil + maquette confirmée

**Décision de l'utilisateur, verbatim** : *« Mettre cette approche de côté
(le pilotage a distance du browser) trop long a mettre au point. Par contre
il y as un mécanisme qui fonctionne un peux c'est le partage de librairie de
photos. Il faudrait lui ajouter le retour de ce que voi jean et des
interactions répliques cote pwa pour zoomer et pan sur la photo en cours. Et
remettre la gestion d'une librairie qui a disparue. [...] Il faut supprimer
l'ancien mécanisme de partage instantané de photo. »*

Trois volets : (1) **navigation web pilotée à distance** (`NavigationWebController`,
tout le travail des §a/§b précédents, val145-val149) — mise en pause, code
conservé tel quel, plus de nouvel effort dessus sauf demande explicite ;
(2) **étoffer le recueil** — retour de ce que voit Jean + zoom/pan distant,
gestion de librairie, import Google Photos ; (3) **supprimer le diaporama
brut** (l'ancien mécanisme `slideshowPhotoBase64`, §2.1 de
`docs/architecture-diaporama-galeries.md`).

**Vérification du terrain avant de proposer un plan** : relecture du code
réel (pas seulement les docs) — `recueils.js` côté PWA n'a que `créer()`
(tout en un geste) et `supprimer()` (le recueil entier) : la « gestion
disparue » n'a en fait jamais existé au-delà de la composition initiale,
ce n'est pas une régression. Aucune trace de Google Photos dans le projet.
Le diaporama brut est bien isolé (`CallSignalingClient.listenForSlideshowPhoto`,
`IncomingCallActivity.showSlideshowPhoto`, PWA `setSlideshowPhoto`/
`slideshowPhotos`) — sûr à retirer intégralement.

**Plan proposé et confirmé par l'utilisateur** (4 étapes, chacune vérifiée
par CI avant la suivante) : A — suppression du diaporama brut ; B — gestion
de librairie côté PWA (ajouter/retirer une photo, renommer, sans tout
recréer) ; C — import Google Photos (Picker API) ; D — retour visuel +
zoom/pan répliqué pendant l'appel.

**Maquette** (canvas `https://claude.ai/artifact/UiSutip1if4AktYuEFxzci`,
écrans « Gestion » et « Appel »), deux itérations après retour de
l'utilisateur :
- 1ʳᵉ version : bascule « zoom local (vous seul) » / « vous pilotez le zoom
  de Jean » — **rejetée** : *« Le zoom local et autres fonction est
  inutile. »* Tout doit être distant, rien de local.
- 2ᵉ version : uniquement des commandes distantes — zoom (−/+), loupe
  (cadrage précis), ajuster à l'écran, une vignette (vue d'ensemble avec
  rectangle de cadrage, pour déplacer le cadre chez Jean), et une liste de
  « points particuliers » (cadrages nommés à l'intérieur d'une photo, ex.
  « Le gâteau »). Ajusté une seconde fois : la demande de « liste de points
  pour naviguer » visait en fait la **navigation entre les photos du
  recueil**, pas seulement les cadrages internes — ajout d'une pellicule de
  vignettes numérotées (tap direct vers n'importe quelle photo), gardée en
  plus des points particuliers. **Confirmée par l'utilisateur** dans cette
  forme.

**Étape A faite** : suppression complète du diaporama brut.
- Android : `showSlideshowPhoto`, `imageSlideshow` (layout), `CallSignalingClient.
  listenForSlideshowPhoto`/`FIELD_SLIDESHOW_PHOTO`, `WebRtcCallEngine.
  listenForSlideshowPhoto`/`slideshowListener`. L'énumération partagée
  `HomeZonesController.Background.SLIDESHOW` reste : recueil, bureau distant
  et navigation web s'en servent toujours.
- PWA : fenêtre « Photos » entière (`paneSlideshow`), `slideshowInput`/
  `slideshowNav`/`slideshowStopButton`/réplique `jeanSlideshow`,
  `webrtc-engine.js::setSlideshowPhoto`. La classe CSS `.slideshow-counter`
  reste, réutilisée par le compteur du recueil (`recueilCompteur`).

**Vérifié par CI** :
- Android (`claude/android-apk-debug-build-d3zwgj`, commit `3f692b4`) :
  build validation `val150`, run `49122810487`, succès —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49122810487/seniorvisio-validation-val150.apk`
- PWA (`validation`, commit `b420d18`) : déploiement `seniorvisio-test`, run
  `49122805459`, succès — `https://seniorvisio-test.web.app`

**Étape B faite** : gestion de librairie côté PWA. `recueils.js` gagne
`ajouter()` (téléverse dans un recueil déjà créé, poursuit l'ordre existant
au lieu de le reprendre à zéro), `retirerÉlément()` (retire une seule photo,
relit puis réécrit le tableau plutôt qu'un `arrayRemove` — l'objet local
porte `etat`/`cause` injectés par l'écoute, jamais identiques à l'original
stocké) et `renommer()`. Extrait `_trierFichiers`/`_téléverserÉléments` de
`créer()` pour les partager avec `ajouter()`, plutôt que dupliquer la
validation et la boucle de téléversement. Panneau PWA : vignettes par
recueil (la photo elle-même, déjà en ligne sur Storage — pas de nouvel
aperçu à générer), × par photo, crayon pour renommer en place (champ
éditable, pas de `prompt()` natif), « + » pour ajouter à un recueil
existant. `échapper()` (déjà utilisé ailleurs dans le PWA) appliqué au
titre et aux causes de refus affichés, qui ne l'étaient pas avant.

**Vérifié par CI** : PWA (`validation`, commit `a53c8b7`) — déploiement
`seniorvisio-test`, run `49124878362`, succès —
`https://seniorvisio-test.web.app`. Rien côté Android pour cette étape (PWA
seul).

**Étape C faite** : import depuis Google Photos dans le panneau de création
de recueil. Nouveau module `google-photos.js` : autorisation via Google
Identity Services (scope `photospicker.mediaitems.readonly`, un seul jeton
par page), session de l'API Picker
(`POST photospicker.googleapis.com/v1/sessions`), ouverture de `pickerUri`
dans un nouvel onglet, sondage jusqu'à `mediaItemsSet`, puis téléchargement
de chaque photo (`baseUrl=d`, octets d'origine) et habillage en `File` —
exactement ce que `recueils.créer()` attend d'un fichier choisi sur le
téléphone. Bouton « 🖼️ Depuis Google Photos » à côté du sélecteur de
fichiers (comme dans la maquette confirmée) : les photos récupérées
rejoignent la sélection en attente de `#recueilFichiers` via un
`DataTransfer`, sans effacer ce qui y était déjà — le reste du circuit
(création du recueil, téléversement, suivi de progression) est inchangé.

Nécessite un réglage ponctuel dans la Google Cloud Console, que seul
l'utilisateur peut faire : créer/choisir un projet, activer l'API « Google
Photos Picker », configurer l'écran de consentement OAuth, créer un
identifiant client OAuth « Application Web » avec
`https://seniorvisio-test.web.app` (puis l'adresse de production) comme
origine JavaScript autorisée. L'identifiant se colle dans
`firebase-config.js`, nouvelle constante `GOOGLE_PHOTOS_CLIENT_ID` — vide
par défaut, avec le même commentaire « à remplir soi-même » que
`FIREBASE_CONFIG`. Tant qu'elle est vide, le bouton reste affiché mais
répond clairement que ce n'est pas encore réglé.

**Vérifié par CI** : PWA (`validation`, commit `4c61508`) — déploiement
`seniorvisio-test`, run `49128946887`, succès —
`https://seniorvisio-test.web.app`. Rien côté Android pour cette étape (PWA
seul) ; le fonctionnement réel du bouton reste à confirmer une fois
l'identifiant Google Cloud posé par l'utilisateur.

**Identifiant Google Photos posé le 13/12** par l'utilisateur (client OAuth
créé côté Google Cloud Console). Collé dans `firebase-config.js`
(`GOOGLE_PHOTOS_CLIENT_ID`), commit `34e50fe` sur `validation`. Vérifié par
CI — déploiement `seniorvisio-test`, run `49137649511`, succès. Reste à
confirmer en usage réel par l'utilisateur.

**Étape D faite** : zoom/pan/loupe répliqués à distance pendant un appel,
plus navigation directe entre photos et points particuliers. Point
technique vérifié d'abord (bloquant avant de coder, voir
`docs/architecture-zoom-pan-recueil.md`) : Telephoto (`ZoomableState`,
bibliothèque déjà utilisée par `VisionneusePhotos`) expose bien
`zoomTo`/`panBy` pilotables par programme, pas seulement par geste — pas
besoin du visualiseur IIIF de repli envisagé par l'utilisateur si ça
posait problème.

Deux points tranchés par l'utilisateur avant de coder (maquette déjà
confirmée, ces deux détails ne l'étaient pas encore) : la « loupe » est une
vraie loupe flottante (zone agrandie qui suit le point, pas un raccourci de
zoom), et les « points particuliers » sont capturés pendant l'appel
seulement, sans sauvegarde.

Transport : quatre champs de plus sur le document d'appel
(`recueilZoom`/`recueilPanX`/`recueilPanY`/`recueilLoupe`), même convention
que `recueilId`/`recueilIndex` (aucun octet d'image). Côté tablette,
`VisionneusePhotos` calcule le centrage absolu depuis
`transformedContentBounds` (zoomTo seul ne centre pas sur le point voulu —
son « centroid » ancre un point sous le doigt, pas un cadrage distant) puis
corrige par `panBy`. La loupe réutilise exactement ce même calcul sur un
second `ZoomableState`, à facteur fixe (×3), superposée sans remplacer la
vue d'ensemble. Le retour automatique à vingt secondes du zoom local de
Jean (geste accidentel) est suspendu tant qu'une consigne distante est
active, pour ne pas défaire la présentation du proche en plein appel.
Changer de photo repart d'un cadrage ajusté, des deux côtés.

Côté PWA : vignette avec glisser pour poser le centre (throttlé à 10
écritures/s), boutons zoom −/+/ajuster/loupe, filmstrip numéroté (saute
directement à une photo, réutilise le transport `recueilId`/`recueilIndex`
déjà existant — rien de neuf à transporter pour ça), chips de points
particuliers (capture le cadrage courant, non sauvegardé).

**Vérifié par CI** : Android (`claude/android-apk-debug-build-d3zwgj`,
commit `ddd76f7`) : build validation `val151`, run `49139276440`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49139276440/seniorvisio-validation-val151.apk`.
PWA (`validation`, commit `22b9575`) : déploiement `seniorvisio-test`, run
`49139329090`, succès — `https://seniorvisio-test.web.app`.

**Retour utilisateur du 14/12, photo tablette à l'appui** : deux bandes
noires visibles au-dessus et en dessous de la photo présentée en appel
(flèches vertes sur la capture), cadre pointillé PWA en proportion fixe
4/3 au lieu de la vraie forme de la bande chez Jean, et aucun retour PWA
pour savoir si le cadrage demandé avait eu lieu côté tablette.

Investigation : la notification système « Appel entrant » (hypothèse
initiale) est déjà annulée dans `onCreate`, avant toute connexion — pas la
cause. `bandeDeConsultation()`/`poserBande()` calculent déjà une bande
serrée, sans marge superflue repérée en lecture de code. Hypothèse retenue :
les bandes noires sont le lettrage normal de `ContentScale.Fit` (jamais de
recadrage, décision déjà actée) quand le cadrage envoyé supposait une
vignette 4/3 qui ne correspond pas à la vraie bande — donc à reconfirmer
une fois le correctif de proportion ci-dessous en usage réel, avant de
toucher au calcul de bande côté Android.

**Deux correctifs faits** (détail : `docs/architecture-zoom-pan-recueil.md`
§6) :
- Proportion réelle : nouveau champ `recueilBandeAspectRatio`, publié par
  la tablette (largeur/hauteur de `hoteRecueil`) à chaque changement de
  taille de bande ; le cadre pointillé du PWA (`.recueil-vignette-pan`)
  prend cette proportion au lieu du 4/3 fixe.
- Confirmation appliquée : nouveaux champs `recueilZoomAffiche`/
  `recueilPanXAffiché`/`recueilPanYAffiché`, écho du cadrage réellement posé
  (pas celui demandé) ; le cadre (`.recueil-viewport`) passe au vert une
  fois confirmé, repasse jaune dès le geste suivant.

**Vérifié par CI** : Android (`claude/android-apk-debug-build-d3zwgj`,
commit `5a0ae5a`) : build validation `val152`, run `49387144845`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-49387144845/seniorvisio-validation-val152.apk`.
PWA (`validation`, commit `974b1c3`) : déploiement `seniorvisio-test`, run
`49387076021`, succès — `https://seniorvisio-test.web.app`.

**Reste à faire** : reconfirmer en usage réel (nouvelle capture tablette
pendant un appel) si les bandes noires ont disparu ou réduit maintenant que
le cadre PWA a la bonne proportion ; sinon revenir sur le calcul de bande
Android (`bandeDeConsultation`) avec cette nouvelle information.

**Alerte du 14/12 (faux positif)** : l'utilisateur a signalé que le cadre
jaune ne faisait plus bouger l'image chez Jean après ce déploiement.
Relecture complète du correctif (listeners Firestore, noms de champs,
`appliquerBande`, `VisionneusePhotos`) sans trouver de cause qui
expliquerait un blocage total — une seule vraie faille trouvée au passage :
`appliquerCadrage` pouvait renvoyer sans avoir rien posé (vue pas encore
mesurée) et le cadre était quand même annoncé confirmé (vert) côté PWA.
Corrigée (`appliquerCadrage` renvoie maintenant un booléen, l'écho n'est
envoyé que s'il a réellement posé le cadrage) et vérifiée par CI : Android
(`claude/android-apk-debug-build-d3zwgj`, commit `f576432`) : build
validation `val153`, run `50321363438`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50321363438/seniorvisio-validation-val153.apk`.
L'utilisateur a ensuite confirmé que le souci initial venait de sa propre
manipulation (« j'ai compris la logique, ça fonctionne ») — pas une
régression du correctif de proportion/confirmation lui-même.

**Nouvelle capture du 18/12, bandeau blanc confirmé** : la capture montrait
toujours un bandeau blanc inutilisé en haut, et l'utilisateur a demandé en
plus le retrait des boutons Précédente/Suivante de Jean. Cause du bandeau
trouvée : `HomeZonesController.basDuContenuInfo()` comparait `.visibility`
(qui ne lit que la vue elle-même) plutôt que `isShown` (toute la chaîne de
parents) — `zoneInfo` passe en INVISIBLE pendant un appel mais
`textClockDate` n'a jamais sa propre visibilité touchée, donc la bande de
consultation réservait quand même la hauteur d'une ligne d'horloge qu'on ne
voit plus. Corrigé (`isShown`). Boutons Précédente/Suivante retirés
(`barreNavigationRecueil` supprimée du layout et du code) à la demande
explicite — le glissement au doigt sur la photo reste le seul moyen pour
Jean de naviguer lui-même ; `bandeDeConsultation()` n'a donc plus à
soustraire cette barre, ce qui récupère aussi l'espace qu'elle occupait en
bas. Vérifié par CI : Android (`claude/android-apk-debug-build-d3zwgj`,
commit `8571f1c`) : build validation `val154`, run `50323894727`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50323894727/seniorvisio-validation-val154.apk`.

**Reste ouvert** : une petite bande inutilisée « hauteur du voyant en
direct » dans le bandeau de transcription, signalée dans le même message.
Pas de cause aussi solide trouvée en lecture de code (le voyant est
normalement affiché, pas un reste fantôme comme le bandeau du dessus) —
demandé à l'utilisateur une capture du moment précis où du texte transcrit
s'affiche, pour éviter de deviner un correctif sur `view_home_zones.xml`,
partagé par tout l'écran d'accueil.

**Captures du 18/12 (6 photos appariées PWA/tablette), cadre jaune qui ne
correspond pas à la réalité** : l'utilisateur a montré, photo par photo,
que le rectangle pointillé de la vignette PWA ne correspond pas à ce que
Jean voit vraiment — qu'il y ait du texte transcrit affiché ou non, donc
indépendant du souci du voyant ci-dessus. Cause trouvée : `cadragePanX`/
`cadragePanY` et le rectangle affiché étaient calculés en fraction de la
**boîte vignette entière** (proportion de la bande chez Jean, posée via
`--recueil-bande-ratio`), alors que la tablette (`VisionneusePhotos.
appliquerCadrage`) les interprète en fraction de **la photo elle-même**,
hors bandes de l'`object-fit: contain`/`ContentScale.Fit`. Dès que la photo
n'a pas exactement la proportion de la bande — le cas courant — poser le
doigt dans une bande vide de la vignette visait un point hors de la photo,
et le cadre affiché ne représentait rien de réel. Corrigé côté PWA
seulement (`rectanglePhotoDansVignette()` calcule le rectangle réellement
occupé par la photo dans la boîte, sert de repère commun au tracé du cadre
et à la conversion geste → panX/panY ; rafraîchi aussi au chargement de
chaque nouvelle photo et au changement de proportion de bande). Vérifié par
CI : PWA (`validation`, commit `d58dffd`) : déploiement `seniorvisio-test`,
run `50328542773`.

**Correction du même jour : ce correctif réglait la proportion, pas le bon
principe** — l'utilisateur a précisé que le cadre devait représenter l'écran
de Jean lui-même (toujours la proportion de sa bande utile, qu'on soit
zoomé ou non) et montrer DEDANS exactement ce qu'il voit, plutôt que
montrer la photo entière avec un petit rectangle de zoom dessus. Repensé en
conséquence : la vignette (`.recueil-vignette-pan`) porte maintenant
elle-même la bordure pointillée jaune/verte (l'ancien `.recueil-viewport`,
supprimé) et garde toujours la proportion de la bande ; c'est la photo
dedans qui est mise à l'échelle et déplacée en JS (`renderCadrage`,
`tailleAjustéeDansVignette`) pour reproduire exactement l'ajustement
(`ContentScale.Fit`) puis le zoom/pan de
`VisionneusePhotos.appliquerCadrage` côté Android — le même calcul posé des
deux côtés. Le geste de pointage est corrigé en conséquence (on retrouve le
point visé dans la photo en inversant ce calcul, la boîte montrant
désormais la portion déjà zoomée et non la photo entière). Vérifié par CI :
PWA (`validation`, commit `5a02c9e`) : déploiement `seniorvisio-test`, run
`50331560077`, succès — `https://seniorvisio-test.web.app`.

**Encore corrigé le 18/12, croquis à l'appui : « Pas du tout ce qui vient
d'être fait »** — le correctif précédent forçait TOUTE la vignette PWA
(`.recueil-vignette-pan`) à prendre la proportion de la bande chez Jean.
L'utilisateur a envoyé un croquis à la main (photo prise de travers,
remise d'aplomb par rotation pour la lire) montrant une structure à DEUX
niveaux, pas une : un panneau externe de forme stable (portrait), et
DEDANS, un rectangle pointillé plus petit, lui à la proportion de la
bande chez Jean, avec de la marge au-dessus/en dessous. Cause du
malentendu : une tablette tenue en paysage donne une bande de consultation
très large (largeur d'écran, fraction seulement de la hauteur) — y caler
tout le panneau l'aurait réduit à une bande minuscule, inutilisable au
doigt, pas du tout le panneau confortable du croquis.

Corrigé en PWA seulement, ajout d'un niveau intermédiaire : `.recueil-
vignette-pan` redevient une forme FIXE (3/4, jamais liée à la bande chez
Jean) ; un nouvel élément, `#recueilCadre`, DEDANS, prend lui exactement
la proportion de la bande (fonction `ajusterCadre()`, même calcul de
« contain » que `tailleAjustéeDansVignette`, un niveau au-dessus),
centré et letterboxé si sa forme diffère de celle du panneau. C'est
`#recueilCadre` qui devient l'écran de Jean : bordure pointillée
jaune/verte, et la photo dedans mise à l'échelle/déplacée (inchangé par
rapport au correctif précédent, juste retargeté sur le cadre plutôt que
sur tout le panneau). Le geste de pointage (`brancherVignettePan`) est
retargeté de la même façon. Vérifié par CI : PWA (`validation`, commit
`33ad14e`) : déploiement `seniorvisio-test`, run `50336185552`, succès —
`https://seniorvisio-test.web.app`.

## 18-19/12 : pourquoi la transcription d'appel est moins bonne qu'une dictée — plan de transcription côté PWA

**Question de départ** : pourquoi la dictée (prompt vers Claude Code) n'a
jamais d'erreur alors que la transcription d'appel en a beaucoup ? Réponse
en deux temps — d'abord un malentendu (l'utilisateur parlait de la voix de
*l'aidant*, pas de la pièce chez Jean), puis le vrai diagnostic : côté
appel, la tablette transcrit une **piste audio WebRTC** — voix après
capture micro du navigateur, annulation d'écho/suppression de
bruit/contrôle de gain auto (pensés pour l'oreille, pas pour un moteur de
transcription), encodage Opus bas débit, transmission réseau — alors
qu'une dictée part d'un micro proche sans ce pipeline. Demande résultante :
transcrire côté PWA, sur un flux dédié non dégradé, et n'envoyer à la
tablette que le texte (même logique d'affichage, `RollingCaptionZone`
inchangé).

**Attention, piège déjà rencontré** : `AssemblyAiRealtimeTranscriber.kt`
documentait qu'une tentative de transcription côté navigateur avait déjà
été essayée et abandonnée — API `SpeechRecognition` absente sur Safari/iOS,
et micro accaparé par l'appel WebRTC lui-même sur Android/Chrome. Ce
nouveau plan n'utilise PAS cette API : un second flux `getUserMedia` dédié
(son brut lu nous-mêmes, streamé vers Gladia/AssemblyAI — les mêmes
moteurs déjà en place), pas une reconnaissance embarquée du navigateur.

**Vérifié en pratique avant d'écrire la doc** (deux prototypes jetables,
supprimés après test, voir commits `759fcbe`/`5a53b50`/`bf19ae8` sur
`validation`) : deux flux `getUserMedia` simultanés, contraintes
`echoCancellation`/`noiseSuppression`/`autoGainControl` honorées (sauf les
deux dernières sous Safari, simplement non exposées par `getSettings()` —
pas un échec, confirmé par la doc MDN), **et surtout** : testé PENDANT un
vrai appel WebRTC en cours, sur iPad ET sur Android — son réel détecté sur
le second flux dans les deux cas, piste audio de l'appel intacte avant/après.
Le risque historique (micro accaparé) ne se reproduit pas avec cette
approche, sur aucune des deux plateformes.

**Doc d'architecture écrite** : `docs/architecture-transcription-pwa.md` —
jeton/session minté côté tablette (clé jamais exposée au PWA, même rôle
décisionnaire qu'aujourd'hui pour le moteur payant), nouveaux champs
Firestore (jeton, puis texte provisoire/final), tablette qui relaie
directement vers `HomeZonesController.submitTranscription` sans toucher à
l'affichage, ancien chemin désactivé pour cette source une fois validé
(sinon double facturation). **Pas encore codé** — doc confirmée avant code,
comme prévu par la règle du projet.

## 19/12 (suite) : transcription côté PWA — code des deux côtés

Suite de l'entrée précédente : implémentation complète du plan, après feu
vert (« vas-y pour la prochaine étape »).

**Côté Android** (`claude/android-apk-debug-build-d3zwgj`, commit
`c1f5672`) : nouveau `TranscriptionPwaMint` (mint un jeton AssemblyAI ou une
URL de session Gladia, jamais la clé — reprend délibérément la même
résolution ANDROID→GLADIA→secours ASSEMBLYAI que `TranscriptionEngine.
createRecognizerFor`, dupliquée plutôt que partagée pour ne pas faire courir
de risque à du code déjà éprouvé ; seul `UsageStats.quotaExhausted` est
extrait et partagé, parce que c'est la seule pièce qui ne doit jamais
diverger). Nouveaux champs Firestore sur `CallSignalingClient`
(`transcriptionPwaMoteur/Valeur/ExpireAtMs/Texte/Final/Connectee`).
`WebRtcCallEngine.gérerTranscriptionPwa` pilote le mint (boucle de
renouvellement pour AssemblyAI, une seule fois pour Gladia — voir doc) et
relaie le texte reçu vers `submitTranscription`, inchangé. `TranscriptionEngine`
ne nourrit plus `TranscriptionSource.CALL` depuis l'audio WebRTC. Vérifié
par CI (`build-validation-apk.yml`, run `50500453004`, succès) — APK :
artefact `senior-visio-debug-apk` du run.

**Deux décisions prises seulement à l'implémentation, absentes de la doc
initiale** (doc amendée après coup pour les documenter, §2.2/§2.6) :
- `transcriptionPwaConnectee` (booléen) : sans lui, `UsageStats` facturerait
  sur la seule demande (`captionsActive`) plutôt que sur une connexion PWA
  réellement établie — la tablette ne voit plus rien une fois le jeton
  remis.
- Asymétrie de renouvellement : Gladia minté une seule fois (session valable
  ~3h, reminter ouvrirait une session facturée pour rien) ; AssemblyAI
  reminté toutes les ~8 min (jeton plafonné à 10 min par la doc officielle)
  — pas parce que la connexion ouverte serait coupée à expiration, mais pour
  qu'un jeton frais soit disponible si le PWA doit se reconnaître après une
  coupure.

**Côté PWA** (`validation`, commit `6c6614f`) : nouveau
`web-caller/transcription-pwa.js`, entièrement piloté par ce que la tablette
publie (`webrtc-engine.js` : `onTranscriptionPwaSession`,
`publierTranscriptionPwaTexte/Connectee`, mêmes noms de champs que côté
Android). Second flux `getUserMedia` dédié (mêmes trois contraintes
désactivées que testées en situation réelle), capture via `AudioWorkletNode`
(pas `ScriptProcessorNode`, réservée au prototype jetable), rééchantillonnage
vers 16 kHz mono PCM16 porté de `Pcm16.kt` (vérifié en test unitaire local :
mixage multi-canal, sous-échantillonnage 48k→16k, passage direct à 16k —
les trois corrects). Connexion WebSocket directe à Gladia/AssemblyAI, mêmes
trames et seuils que côté Kotlin. Filtre les hallucinations Gladia sur
silence (port de `SpeechHallucinations.kt`). Texte republié throttlé (200 ms,
même esprit qu'`envoyerCadrageThrottlé`). Vérifié par CI
(`deploy-test-pwa.yml`, run `50501495635`, succès) —
`https://seniorvisio-test.web.app`.

**Pas encore fait** : test en appel réel (seul le flux micro dédié avait été
testé jusqu'ici, pas la chaîne complète jeton→WebSocket→texte→affichage).
À faire avant d'annoncer la fonction prête pour un usage réel avec Jean.

## 19/12 : sous-titres — dernière ligne coupée, deux correctifs successifs

**Signalement initial, photo à l'appui** : *« Le texte sur la tablette
s'arrête à cheval sur 3 phrases alors qu'il est réglé sur 2 lignes, du coup
la dernière ligne n'est pas visible. Parfois les 2 lignes s'affichent
correctement. »*

**Premier correctif (`7513bdb`), hypothèse gravité/fillViewport** :
`RollingCaptionZone`/`view_home_zones.xml` utilisaient `gravity="center"`
sur un `ScrollView` en `fillViewport` — tant que le texte tenait dans
MOINS que la hauteur de la zone, la `TextView` était étirée à la hauteur
de la zone et le centrage repoussait le texte vers le bas, faisant
déborder la dernière ligne. Corrigé en forçant `Gravity.TOP` dans
`submit()` (sous-titres qui défilent) et en gardant `Gravity.CENTER`
seulement dans `afficherTexteFixe()` (mot public, affichage court
volontairement centré) — réaffirmé à chaque appel plutôt qu'une fois pour
toutes, vu que les deux modes partagent la même `TextView` (voir
`HomeZonesController.zoneFor`). Vérifié par CI : build validation `val156`,
run `50506752133`, succès.

**Retour utilisateur : en fait pire, et systématique** : *« Maintenant le
problème se reproduit systématiquement. À chaque silence le texte s'arrête
centré sur l'avant-dernière ligne et la dernière est à cheval. »* Détail
décisif absent du signalement initial : le lien avec un **silence**. Ce
correctif seul n'a pas réglé le fond du problème — l'hypothèse
gravité/fillViewport n'était pas la bonne cause, ou pas la seule.

**Deuxième correctif (`f84be5f`), nouvelle cause trouvée** : le calcul du
point d'arrêt du défilement (`textView.height - scrollView.height`, dans
`submit()` et dans `pendingSeconds()`) suppose des lignes de hauteur
UNIFORME — faux dès qu'une ligne diffère des autres. Or le repère de
silence (`noteSilenceBefore`/`SILENCE_MARKER`) s'affiche en police réduite
(`RelativeSizeSpan(0.55f)`) : quand il occupe une ligne à lui seul, cette
ligne est plus courte qu'une ligne de texte normal, et `textView.height`
n'est plus un multiple exact d'une hauteur de ligne « ordinaire » — d'où un
point d'arrêt tombant au milieu d'une ligne plutôt qu'à sa limite, de façon
reproductible à chaque silence. Remplacé par une nouvelle fonction
`targetScrollY()` basée sur `Layout.getLineTop(ligne)` — position EXACTE où
une ligne commence, quelle que soit sa hauteur réelle, donc toujours une
vraie limite de ligne (même principe déjà utilisé par
`trimTextAlreadyScrolledPast`, jamais par le calcul de défilement lui-même).
Même changement dans `pendingSeconds()`, pour que le temps de lecture
restant annoncé à l'appelant reste cohérent avec le nouveau point de
défilement.

**Vérifié par CI** : build validation `val157`, run `50509135648`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50509135648/seniorvisio-validation-val157.apk`.
Commit `f84be5f`, branche `claude/android-apk-debug-build-d3zwgj` (le
premier correctif, `7513bdb`, reste en place — gravité non remise en
cause, simplement pas la cause principale).

**Reste à confirmer en réel** : ce correctif est plus profond que le
premier (vraie cause mécanique, pas un ajustement de surface) — à retester
spécifiquement en PROVOQUANT des silences pendant un appel (c'est le
déclencheur fiable identifié par l'utilisateur), pas seulement un flux de
parole continu.

**Retour après essai du val157 : décalage toujours présent, mais
PROGRESSIF** — *« Toujours un décalage qui arrive progressivement lorsqu'il
y a des silences. Est-ce que mettre silence dans la même taille que le
reste aiderait. Mais ça a fonctionné longtemps c'est étrange. »* Le calcul
`Layout.getLineTop()` (val157) est, en principe, déjà robuste à des lignes
de hauteur inégale — mais la variation de taille elle-même (RelativeSizeSpan
0,55 sur le repère de silence) reste une source de risque pas totalement
exclue (nuances de métriques de police par ligne mixte, pas vérifiables
sans appareil dans cet environnement). Plutôt que de chercher plus loin une
faille sur la MESURE, retrait direct de la CAUSE suggérée par l'utilisateur :
le repère de silence n'est plus affiché en police réduite — seulement en
italique, qui suffit à le distinguer d'un mot prononcé. Commit `824fca0`,
branche `claude/android-apk-debug-build-d3zwgj`.

**Vérifié par CI** : build validation `val158`, run `50511769762`, succès —
`https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50511769762/seniorvisio-validation-val158.apk`

**Reste ouvert, à surveiller** : incertitude assumée — si le décalage
progressif persiste malgré ce retrait, la cause n'est pas (ou pas
seulement) la variation de taille du repère de silence, et il faudra une
observation plus précise (vidéo de l'écran pendant plusieurs silences
d'affilée, pour voir si le décalage grandit à CHAQUE silence ou seulement
après un certain nombre accumulé) pour la localiser.

## 19/12 (suite) : vidéo fournie, décalage expliqué + mots manquants (ASR)

**Vidéo de l'écran envoyée par l'utilisateur** (appel réel, sous-titres
visibles) : *« On a la deux problèmes le décalage léger et progressif de
la seconde ligne et surtout beaucoup de mot dits qui ne sont pas
transcrit. Remarque par ailleurs ca ce passe mieux quant on parle vite que
lentement pour la qualité de la traduction »*. Analyse faite en extrayant
des images de la vidéo (ffmpeg) plutôt qu'en devinant à l'aveugle.

**Décalage** : confirmé visuellement — un reste de ligne déjà censée être
sortie du haut (quelques pixels, les bas de lettres d'une ligne précédente)
restait visible en haut de la zone, de façon STABLE sur plusieurs secondes
(pas une image de transition normale du défilement). Présent uniquement
quand une ligne doit être cachée par défilement, absent quand tout le
texte tient déjà dans les 2 lignes visibles (comparaison de deux images de
la même vidéo, l'une avec le défaut, l'une sans, dans les deux mêmes
conditions de prise de vue). Hypothèse retenue : juste après un nouveau
texte qui agrandit le contenu (typiquement une nouvelle ligne forcée après
un silence long), le ScrollView peut encore s'appuyer sur l'ANCIENNE
hauteur de son contenu — la mesure/mise en page qui en tient compte est
asynchrone, pas instantanée — et refuser un défilement pourtant légitime.
`CaptionScrollAnimator` abandonnait dès la toute première image où le
défilement semblait bloqué, sans jamais réessayer une fois la vraie
hauteur disponible. Corrigé : tolère une dizaine d'images (~160 ms)
avant de conclure qu'il n'y a vraiment rien de plus à montrer. Commit
`9e56e05`, branche `claude/android-apk-debug-build-d3zwgj`.

**Mots manquants, pire en parlant lentement** : aucun des deux moteurs de
transcription n'était réglé pour tolérer les pauses d'une voix âgée ou
d'un proche qui parle lentement et délibérément.
- **Gladia** (moteur principal, voir `TranscriptionPwaMint`/
  `GladiaStreamingTranscriber`) clôt un énoncé après seulement **50 ms**
  de silence par défaut (`endpointing`, documentation Gladia) — pensé pour
  un callbot qui doit répondre vite, pas pour une conversation ; le modèle
  clôt alors l'énoncé avec ce qu'il avait reconnu jusque-là, souvent un
  mot encore incomplet. Gladia recommande elle-même 0,3-0,5 s pour une
  conversation normale ; retenu à **0,8 s** ici (population plus lente que
  la moyenne). Plafond dur (`maximum_duration_without_endpointing`, défaut
  5 s) remonté à **30 s** pour ne pas couper une explication un peu
  longue.
- **AssemblyAI** (moteur de secours) peut clore un tour par détection de
  confiance avant même d'atteindre un silence franc
  (`end_of_turn_confidence_threshold`) — désactivé (valeur 1, bascule sur
  silence seul) au profit d'un silence minimum/plafond explicite
  (`min_turn_silence`=1000 ms / `max_turn_silence`=2000 ms, ce dernier
  aligné sur `SHORT_SILENCE_MS` de `RollingCaptionZone`).

**Vérifié par CI, les deux au vert** :
- Android (`claude/android-apk-debug-build-d3zwgj`, commits `9e56e05` puis
  `aa6fb02`) : build validation `val159`, run `50515136034`, succès —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50515136034/seniorvisio-validation-val159.apk`
- PWA (`validation`, commit `af95b59`, même réglage AssemblyAI côté
  `transcription-pwa.js` — Gladia y est déjà couvert par le mint côté
  tablette) : déploiement `seniorvisio-test`, run `50515213509`, succès —
  `https://seniorvisio-test.web.app`

**Reste à confirmer en réel** : les deux symptômes demandent un nouvel
appel avec des silences et un débit lent délibéré (le déclencheur que
l'utilisateur a identifié). Incertitude assumée sur les valeurs
d'`endpointing`/`min_turn_silence`/`max_turn_silence` : la documentation
des deux fournisseurs est elle-même changeante selon les versions de
modèle — à ajuster si le symptôme persiste ou si le texte devient trop
lent à apparaître (compromis latence/complétude).

## 20/12 : moteur "navigateur" (Google natif, gratuit) ajouté en option

**Nouveau symptôme signalé** : *« La transcription est toujours très
imprécise, elle invente (par exemple 1 2 3 devient 1 2 3 4 5 6 7 8 9 10).
Peux t'on essayer la transcription native google a la place »*. L'exemple
donné est une hallucination classique des modèles Whisper (répétition qui
s'emballe) — cohérent avec Gladia, qui est un modèle Whisper (voir
`SpeechHallucinations.kt`). Deux façons concrètes d'essayer un moteur
Google à la place : l'API gratuite du navigateur (Chrome, affaire de
quelques lignes mais limitée) ou Google Cloud Speech-to-Text (nouveau
moteur payant, gros chantier). Question posée à l'utilisateur, qui a
choisi l'API gratuite du navigateur.

**Ajouté comme option explicite, jamais automatique** :
`TranscriptionEngineChoice.NAVIGATEUR` (`UsageStats`, `TranscriptionPwaMint`,
`WebRtcCallEngine.gérerTranscriptionPwa` adaptés en conséquence côté
tablette — ce moteur ne mint rien, aucun jeton/URL à produire, donc rien
à renouveler non plus). Côté PWA, `transcription-pwa.js` gagne une
branche entièrement différente : `SpeechRecognition`/
`webkitSpeechRecognition` gère SON PROPRE micro, donc impossible de lui
donner le flux dédié construit pour Gladia/AssemblyAI (getUserMedia +
AudioWorklet + WebSocket) — cette branche-là est intégralement court-
circuitée. Redémarre automatiquement après chaque énoncé et après
quelques secondes de silence (comportement documenté de l'API, même en
`continuous=true`, pas une coupure à traiter comme celle d'un WebSocket).
Nouvelle option dans le sélecteur de moteur d'appel du PWA admin
(`index.html`), avec un avertissement explicite.

**Deux réserves assumées, non levées** :
- Absente de Safari/iOS, sans repli automatique — choisie là-bas, l'appel
  reste sans sous-titres côté aidant.
- Jamais vérifiée en pratique pendant un appel WebRTC réel sur ce projet.
  Une tentative antérieure avec cette même API avait été abandonnée pour
  micro accaparé par l'appel — mais c'était avant l'architecture à flux
  dédié actuelle, où le flux de l'appel côté aidant ne passe plus du tout
  par `getUserMedia`. Le risque est probablement moindre qu'alors, sans
  être vérifié : à tester prudemment, pas à adopter par défaut.

**Vérifié par CI, les deux au vert** :
- Android (`claude/android-apk-debug-build-d3zwgj`, commit `e96027b`) :
  build validation `val160`, run `50650244251`, succès —
  `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50650244251/seniorvisio-validation-val160.apk`
- PWA (`validation`, commit `4211288`) : déploiement `seniorvisio-test`,
  run `50650239892`, succès — `https://seniorvisio-test.web.app`

**Testé le jour même, résultat inattendu** : *« La transcription locale
fonctionne bien sûr iPad et pas sur android »*. L'inverse de ce qui avait
été écrit par précaution (Safari/iOS supposé ne pas avoir l'API — faux,
elle l'a). Sur Android/Chrome : rien du tout, pas de message d'erreur
visible, dans un onglet Chrome ordinaire (pas une installation sur
l'écran d'accueil).

Recherche faite sur ce symptôme précis (plusieurs sources indépendantes,
forums, liste de diffusion W3C, bibliothèques tierces) : `continuous =
true` sur la reconnaissance du navigateur est un défaut documenté
d'Android Chrome — plus aucun évènement ne part après le tout premier
énoncé, sans erreur visible, alors que Safari n'a pas ce défaut (autre
implémentation). Corrigé : `continuous = false` dans
`transcription-pwa.js` — ne change rien au comportement normal (Chrome
referme de toute façon la reconnaissance après chaque phrase, même en
continuous=true) sauf ce blocage. Corrigé au passage le commentaire
« absente de Safari/iOS », qui était faux (`transcription-pwa.js`,
`TranscriptionEngineChoice.kt`, `index.html`).

**Vérifié par CI** : PWA (`validation`, commit `40b9364`) : déploiement
`seniorvisio-test`, run `50813155032`, succès —
`https://seniorvisio-test.web.app`. Côté Android, seul le commentaire
corrigé (`claude/android-apk-debug-build-d3zwgj`, commit `ba5dac6`,
aucun changement de comportement, pas de nouvel APK nécessaire).

**Pas encore revérifié sur l'appareil Android qui a montré le problème** —
à confirmer par un nouveau test avant de considérer ce moteur fiable sur
Android.

**Retesté, `continuous=false` insuffisant** : *« Toujours rien sur android.
Sur ipad la dynamique de la fenêtre pwa est différente d'avant. C'est à
dire que l'historique des paroles n'est plus retenu côté pwa. Côté
androïde la police est très grosse est écrase les mots déjà présent dans
la bande de transcription. Y a-t-il un autre moteur ou mécanisme côté
android »*.

Deux choses distinguées et traitées différemment :

1. **Régression iPad identifiée et corrigée** : en passant à
   `continuous=false`, chaque énoncé est désormais une toute nouvelle
   session `SpeechRecognition` — et il est apparu qu'un énoncé peut se
   terminer (`onend`) sans qu'aucun de ses résultats n'ait jamais porté
   `isFinal=true`, selon l'appareil. Sans filet, ce texte ne rejoignait
   jamais `committed` côté tablette (`RollingCaptionZone.submit`) : chaque
   nouvel énoncé effaçait le précédent au lieu de s'accumuler — exactement
   « l'historique n'est plus retenu ». Corrigé : `onend` force maintenant
   la finalisation du dernier texte vu si elle n'a pas déjà eu lieu
   (`transcription-pwa.js`).
2. **Panne Android toujours non comprise** — deux hypothèses déjà
   essayées (API absente supposée sur Safari : fausse ; blocage
   `continuous=true` documenté sur Android Chrome : corrigé mais
   insuffisant, puisque « toujours rien »). Sans accès à un appareil
   Android réel ni à sa console, deviner une troisième fois n'aurait pas
   de valeur. Ajouté à la place : un diagnostic visible — ce moteur
   n'avait aucun canal de debug vers la tablette (rien n'est minté pour
   lui, voir `TranscriptionPwaMint.mint`), donc ses pannes (API absente,
   échec de démarrage, erreur de reconnaissance hors `no-speech`/
   `aborted`) étaient invisibles en dehors de la console du navigateur.
   Écrites maintenant en `localStorage` et affichées dans le panneau admin
   du PWA (nouvelle ligne « 🧪 Reconnaissance du navigateur »,
   `app.js`/`transcription-pwa.js`) — à lire après un nouvel essai sur le
   même téléphone Android, pour savoir enfin ce qui s'y passe réellement.

La question posée (« un autre moteur ou mécanisme côté android ? ») reste
sans réponse différente de l'existant : pour Android, la seule
alternative qui fonctionne aujourd'hui reste Gladia/AssemblyAI (déjà
réglés pour tolérer les silences, voir plus haut) — aucun autre mécanisme
gratuit/local n'est construit dans ce projet.

Pas encore clarifié : le signalement « la police est très grosse et
écrase les mots... côté androïde » — ambigu entre l'écran de Jean (sa
tablette Android) et l'affichage miroir du PWA ouvert sur un téléphone
Android ; question posée à l'utilisateur avant d'y toucher, pour ne pas
corriger la mauvaise chose une troisième fois.

**Vérifié par CI** : PWA (`validation`, commit `218b6d7`) : déploiement
`seniorvisio-test`, run `50815719936`, succès.

**Clarifié : c'est bien l'écran de Jean, photo à l'appui** (texte parlé
« ça fonctionne, ça fonctionne » affiché en énorme, illisible). Moteur
confirmé : « navigateur ». Fait important obtenu en clarifiant : *« Juste
avant la tablette a été en portrait puis repassé en paysage »*.

Vérifié dans le code que `fitTextToVisibleLines` (RollingCaptionZone.kt)
ne dépend QUE de la hauteur de la zone, jamais de la quantité de texte —
donc pas un effet du moteur « navigateur » ni du texte court en lui-même.
En revanche, `IncomingCallActivity` déclare
`configChanges="orientation|..."` dans le manifeste : l'activité d'appel
SURVIT à une rotation, donc la taille de police en cours (calculée pour
l'orientation précédente) est conservée telle quelle d'une orientation à
l'autre plutôt que d'être recalculée à neuf à chaque fois. Portrait puis
retour paysage : si l'un des deux évènements de mise en page n'a pas
recalé correctement, une police bien trop grande (calibrée pour la zone,
bien plus haute, de l'orientation portrait) peut rester affichée en
paysage.

Corrigé — probablement, pas vérifié sur appareil (rotation non
reproductible dans cet environnement) : `reveal()` réaffirme maintenant la
bonne taille de police dès que la bande réapparaît, plutôt que de
compter uniquement sur l'évènement de rotation pour la recaler. Commit
`f28337f`, branche `claude/android-apk-debug-build-d3zwgj`.

**Vérifié par CI** : build validation `val161`, run `50817897951`, succès
— `https://github.com/jmvfamilly-hash/Seniorvisio/releases/download/validation-apk-50817897951/seniorvisio-validation-val161.apk`

**Toujours sans réponse** : pourquoi la reconnaissance du navigateur ne
produit rigoureusement rien sur le téléphone Android de l'aidant (alors
qu'elle fonctionne sur iPad, et que le test photographié ci-dessus montre
qu'elle a bien fonctionné depuis un autre appareil). Le diagnostic ajouté
plus haut (panneau admin, ligne « 🧪 Reconnaissance du navigateur ») n'a
pas encore été consulté par l'utilisateur — seule piste restante sans
accès physique à l'appareil.
