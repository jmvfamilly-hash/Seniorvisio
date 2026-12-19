# Transcription de la voix de l'aidant côté PWA (appels)

Fait suite à un constat de l'utilisateur : la qualité de la transcription
pendant un appel est nettement moins bonne que celle d'une dictée en micro
proche (ex. dicter un prompt). Diagnostic : pour un appel, la tablette
transcrit aujourd'hui une **piste audio WebRTC** — la voix de l'aidant après
capture micro du navigateur, annulation d'écho/suppression de bruit/contrôle
de gain automatique (pensés pour que l'appel soit agréable à l'oreille, pas
pour préserver ce dont un moteur de transcription a besoin), encodage Opus à
bas débit, transmission réseau, décodage. Rien de tout ça ne touche une
dictée en micro proche.

Ce document couvre : transcrire la voix de l'aidant **dans son navigateur**,
sur un flux micro dédié et non dégradé, et envoyer le texte (pas l'audio) à
la tablette — qui l'affiche exactement comme aujourd'hui.

**Pas de maquette visuelle** : rien ne change à l'écran de Jean ni dans le
bandeau de sous-titres (`RollingCaptionZone`) — uniquement l'origine du
texte qui l'alimente.

**Implémenté** (Android : `TranscriptionPwaMint`, `CallSignalingClient`,
`WebRtcCallEngine.gérerTranscriptionPwa` ; PWA : `web-caller/
transcription-pwa.js`, `webrtc-engine.js`) — voir §2.2 pour deux décisions
prises seulement à l'implémentation et absentes du plan initial ci-dessous :
l'asymétrie de renouvellement Gladia/AssemblyAI, et le champ
`transcriptionPwaConnectee`. Pas encore testé en appel réel (voir §2.6).

## 0. Ce n'est pas la première tentative — pourquoi celle-ci est différente

`AssemblyAiRealtimeTranscriber.kt` documente qu'une transcription côté
navigateur a déjà été essayée et abandonnée :

> « plutôt que de dépendre de la reconnaissance vocale du navigateur de
> l'appelant — devenue le point de fragilité du projet : absente sur
> Safari/iOS, présente mais privée de son sur Android/Chrome (micro accaparé
> par l'appel WebRTC lui-même). »

Cette tentative utilisait l'API `webkitSpeechRecognition` du navigateur
(confirmé aussi dans `docs/architecture-repondeur.md`, §5 : « l'API de
reconnaissance vocale du navigateur... sa qualité et sa disponibilité varient
selon le navigateur »), qui capte le son à sa façon interne, hors de
`getUserMedia`. Deux soucis distincts, chacun éliminatoire :
- **Safari/iOS** : `SpeechRecognition` n'est pas fiable dans un contexte
  installé en PWA/écran d'accueil — confirmé par un rapport WebKit :
  [bugs.webkit.org #225298](https://bugs.webkit.org/show_bug.cgi?id=225298).
- **Android/Chrome** : le micro était accaparé par l'appel WebRTC en cours.

**Ce plan n'utilise PAS `SpeechRecognition`** : la voix est captée via un
second flux `getUserMedia` dédié, dont on lit le PCM nous-mêmes pour le
streamer vers Gladia/AssemblyAI — les mêmes moteurs déjà utilisés et validés
côté tablette, pas une reconnaissance embarquée dans le navigateur.

### Vérifié en pratique avant d'écrire ce plan

Un prototype jetable (`mic-test.html`, puis `mic-test-en-appel.js` — tous
deux supprimés après test) a confirmé, sur les deux appareils réels de
l'utilisateur :

| Test | iPad (Safari) | Android (Chrome) |
|---|---|---|
| Deux flux `getUserMedia` ouverts en même temps | ✅ | ✅ |
| `echoCancellation` honoré sur le second flux (`false` obtenu) | ✅ | ✅ |
| `noiseSuppression`/`autoGainControl` honorés | non rapporté par Safari (`undefined`, propriété non exposée — pas un échec, voir note ci-dessous) | ✅ |
| Son brut lisible sur le second flux, **pendant un vrai appel WebRTC actif** | ✅ (niveau max 0.0128) | ✅ (niveau max 0.9187) |
| Piste audio de l'appel intacte après ouverture du second flux | ✅ (`readyState=live`, `muted=false` avant/après) | ✅ (idem) |

Le dernier test (piste d'appel + second flux, en situation réelle) est celui
qui règle directement le risque « micro accaparé » signalé dans
`AssemblyAiRealtimeTranscriber.kt` — vérifié sur Android, là où l'ancien
échec a été constaté, pas seulement par analogie avec un navigateur
« proche ».

*Note sur `noiseSuppression`/`autoGainControl` sous Safari* : ces deux
propriétés sont absentes du `MediaTrackSettings` retourné par WebKit — pas
rapportées à `false` par erreur, simplement jamais exposées
([MDN confirme ce comportement](https://developer.mozilla.org/docs/Web/API/MediaTrackSupportedConstraints/noiseSuppression) :
une contrainte non supportée n'apparaît pas dans la liste). Un fil de rapports
WebKit ([bugs.webkit.org #179411](https://bugs.webkit.org/show_bug.cgi?id=179411))
indique que passer les trois contraintes à `false` ensemble produit en
pratique un son brut même quand Safari ne le confirme pas — cohérent avec ce
qu'on observe (son détecté, niveau variable selon la voix captée). Aucune
action possible côté PWA pour lever cette incertitude résiduelle ; sans
conséquence pratique attendue.

## 1. Ce qui existe déjà et qu'on réutilise

- **Affichage, inchangé** : `HomeZonesController.submitTranscription(source,
  texte, estFinal)` est déjà le seul point d'entrée vers `RollingCaptionZone`
  — il ne sait pas d'où vient le texte. Le nouveau chemin l'appelle
  directement avec `TranscriptionSource.CALL`, sans toucher à l'affichage ni
  au défilement.
- **Transport Firestore établi** : le document d'appel porte déjà des champs
  un-sens par signal (`recueilBandeAspectRatio`, `recueilZoomAffiche`, etc.,
  voir `CallSignalingClient.kt`) et un diagnostic texte
  (`reportCaptionDebug`/`FIELD_CAPTION_DEBUG`). Le nouveau transport suit
  exactement cette convention.
- **Choix du moteur et clés, déjà en place** : `AdminConfig.callEngine`
  (`TranscriptionEngineChoice.AUTO` → Gladia puis secours AssemblyAI) et les
  clés `AdminConfig.assemblyAiApiKey`/`gladiaApiKey` — la tablette reste seule
  décisionnaire du moteur payant, comme aujourd'hui.
- **Activation économe** : `WebRtcCallEngine.captionsActive` (posé par
  `setCaptionsActive`) ne démarre la transcription que si les sous-titres
  sont effectivement cochés côté PWA. Le nouveau chemin doit suivre la même
  règle — sinon on paierait un service en continu même sous-titres décochés.
- **Protocoles déjà intégrés aux deux moteurs** (`GladiaStreamingTranscriber.kt`,
  `AssemblyAiRealtimeTranscriber.kt`) : PCM 16 bits brut, mono, **16 000 Hz**
  (`Pcm16.TARGET_SAMPLE_RATE_HZ`) — le flux micro du PWA (44 100 ou 48 000 Hz
  selon l'appareil, voir tests ci-dessus) devra être rééchantillonné côté PWA
  avant envoi.

## 2. Nouvelle architecture

### 2.1 La tablette mint un jeton/une session, jamais la clé elle-même

Les deux services ont un mécanisme pensé pour un client qui n'a pas la clé :

- **AssemblyAI** : `GET /v3/token` (avec la vraie clé API) renvoie un jeton
  court (durée configurable, ex. 60 s) ; le navigateur se connecte ensuite
  directement à `wss://streaming.assemblyai.com/v3/ws?token=...`
  ([doc officielle](https://www.assemblyai.com/docs/temporary-tokens)).
- **Gladia** : `POST /v2/live` (avec la vraie clé API, via le header
  `x-gladia-key`) renvoie une URL de session WebSocket unique, à usage
  présumé unique ([doc officielle](https://docs.gladia.io/api-reference/v2/live/init)).

Dans les deux cas, cet appel HTTP se fait **depuis la tablette**, qui détient
déjà la clé (`AdminConfig`) — exactement le même rôle qu'aujourd'hui, elle
reste seule à engager une dépense. Le PWA ne reçoit jamais la clé, seulement
un jeton/une URL à courte durée de vie.

### 2.2 Transport du jeton vers le PWA

Trois champs sur le document d'appel (`transcriptionPwaMoteur`,
`transcriptionPwaValeur`, `transcriptionPwaExpireAtMs`) — même convention
que les champs `recueil*` existants, voir `CallSignalingClient.
publierSessionTranscriptionPwa`/`TranscriptionPwaMint`.

**Renouvellement asymétrique, décidé à l'implémentation** (pas anticipé plus
haut) : Gladia n'est minté **qu'une seule fois** par activation — son URL de
session reste valable toute la durée documentée (~3h), et la reminter en
boucle ouvrirait une session facturée à chaque fois pour rien.
**AssemblyAI**, lui, est reminté périodiquement (toutes les ~8 minutes, marge
de sécurité de 2 minutes avant l'expiration du jeton, plafonné à 10 minutes
par la documentation officielle) — PAS parce que la connexion déjà ouverte
serait coupée à l'expiration du jeton (seule la FENÊTRE D'OUVERTURE est
bornée par lui, pas la session une fois établie), mais pour que le PWA ait
toujours un jeton frais sous la main s'il doit se reconnecter après une
coupure (voir §2.3/§3). `WebRtcCallEngine.gérerTranscriptionPwa` encode cette
asymétrie dans sa boucle : elle s'arrête après le premier mint pour Gladia,
boucle avec ce délai pour AssemblyAI.

**Un quatrième champ, `transcriptionPwaConnectee` (booléen), découvert
nécessaire seulement à l'implémentation** — absent du plan initial
ci-dessus. La tablette ne voit plus l'audio ni la session une fois le
jeton/l'URL remis au PWA : sans un signal de connexion RÉELLE, distinct de
la simple demande (`captionsActive`), `UsageStats` facturerait du temps même
si le PWA n'a en réalité jamais réussi à se connecter. Voir
`CallSignalingClient.listenForTranscriptionPwaConnectee` et §4 ci-dessous.

### 2.3 PWA : second flux micro + lecture PCM brute

- `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`,
  séparé du flux utilisé par la connexion d'appel (confirmé possible en
  pratique, §0).
- Capture via Web Audio API (`AudioWorkletNode`, pas `ScriptProcessorNode`,
  dépréciée — le prototype de test l'utilisait pour sa simplicité, pas pour
  la version finale), rééchantillonnage vers 16 000 Hz mono PCM16 — logique
  à écrire, pas d'équivalent JS existant dans ce dépôt (seul
  `app/.../Pcm16.kt` fait ce calcul côté Android, à porter en JS).
- Connexion WebSocket directe au service, avec le jeton/l'URL reçu(e) de la
  tablette ; envoi du PCM, réception des segments provisoire/final —
  symétrique à ce que fait déjà `AssemblyAiRealtimeTranscriber.kt`/
  `GladiaStreamingTranscriber.kt` côté Kotlin, cette fois en JS.

### 2.4 PWA → tablette : republier le texte

Nouveau champ sur le document d'appel (texte courant + indicateur final),
écrit par le PWA à chaque segment reçu, **throttlé** — même esprit que
`envoyerCadrageThrottlé` pour le cadrage de recueil — pour ne pas écrire à
chaque lettre.

### 2.5 Tablette : un nouvel écouteur, pas un nouveau moteur

`CallSignalingClient` écoute ce nouveau champ (via `listenForFieldChange`,
qui ne notifie que sur changement réel — indispensable, le document change
plusieurs fois par seconde) et appelle directement
`homeZonesController.submitTranscription(TranscriptionSource.CALL, texte, estFinal)`.
Zéro changement dans `RollingCaptionZone`/`HomeZonesController`.

### 2.6 Le chemin actuel, désactivé pour cette source

Fait dès cette implémentation, PAS après coup une fois validé en usage réel
comme envisagé plus haut : `WebRtcCallEngine.applyTranscriptionSource` ne
nourrit plus jamais `TranscriptionEngine` avec `TranscriptionSource.CALL`
(remplacé par `null` — la pièce, elle, continue avec la reconnaissance
Android native, inchangée). Décision assumée : les deux chemins n'ont jamais
tourné ensemble, le risque de double facturation qui motivait d'attendre
n'existait donc pas réellement — et attendre aurait seulement retardé le
seul test qui compte, un appel réel.

## 3. Secours si ça casse

- **Permission micro refusée pour le second flux** : message clair côté PWA
  (pas un silence côté tablette comme aujourd'hui en cas de panne) ; décider
  si on retombe sur l'ancien chemin (audio WebRTC → tablette) en secours, ou
  si on assume une transcription absente le temps de corriger.
- **Jeton expiré / WebSocket coupé en cours d'appel** : la tablette renouvelle
  le jeton avant expiration (§2.2) ; le PWA doit détecter une coupure et se
  reconnecter avec un jeton frais plutôt que rester silencieux.
- **Aucun repli nécessaire pour `noiseSuppression`/`autoGainControl` sous
  Safari** (§0) : comportement déjà au mieux de ce que la plateforme permet.

## 4. Panneau admin / suivi des coûts

- Le réglage actuel « moteur d'appel » (`callEngineSelect` → AssemblyAI/
  Gladia/Auto) garde son sens : il décide toujours quel service la tablette
  interroge pour minter le jeton/la session (§2.1).
- `UsageStats`/l'écran « Transcription (semaine) — Android X, AssemblyAI Y »
  (`app.js`, affichage des stats) : même service, même facturation à la durée
  de connexion, juste une autre source qui déclenche la connexion. Côté
  implémentation, c'est `transcriptionPwaConnectee` (§2.2) qui pilote
  `UsageStats.noteTranscriptionStart/Stop` — pas `captionsActive` — pour que
  la durée facturée corresponde à une connexion RÉELLEMENT établie, pas à la
  seule demande.

## 5. Hors scope ici

- La pièce (reconnaissance Android native) : non concernée, inchangée.
- Le répondeur (message enregistré, voir `docs/architecture-repondeur.md`
  §5) : transcription d'un fichier déjà enregistré, pas d'un flux en direct —
  décision séparée, pas tranchée par ce document.
