/**
 * Implémentation WebRTC du CallEngine côté PWA appelant. Signaling par
 * Firestore (même schéma que app/.../core/WebRtcCallEngine.kt côté Android) :
 * un document dans `calls` par appel, avec offerSdp/answerSdp et deux
 * sous-collections de candidats ICE (un camp par rôle).
 */
class RealCallEngine extends CallEngine {
  constructor(firebaseConfig) {
    super();
    this._blockedCb = null;
    this._connectedCb = null;
    this._endedCb = null;
    this._errorCb = null;
    this._pc = null;
    this._localStream = null;
    this._callDocRef = null;
    // Les consignes posées avant que le document d'appel n'existe. Déversées
    // dans ce document à sa création (voir _envoyerConsigne et startCall).
    this._consignesEnAttente = {};
    this._unsubscribeCallDoc = null;
    this._unsubscribeCalleeCandidates = null;
    // Vrai pendant qu'on attend l'accusé de réception de la tablette après
    // avoir écrit "ended" nous-mêmes (voir cancelCall) : empêche le
    // gestionnaire générique de status "ended" du listener principal de
    // fermer la connexion en écho de notre propre écriture, avant que
    // cancelCall n'ait fini d'attendre.
    this._raccrochéLocalement = false;
    // Résolu par le listener principal dès que la tablette écrit l'accusé
    // (voir cancelCall) ; null hors de cette attente.
    this._ackRaccrochéRésoudre = null;
    // Volontairement hors de _teardown() : cette écoute-là ne suit pas un
    // appel, elle vit tant que la page est ouverte.
    this._unsubscribeDeviceDoc = null;
    this._countdownCb = null;
    this._countdownInterval = null;
    this._screenStateCb = null;
    this._screenLayoutCb = null;
    this._lastScreenStateKey = null;
    this._lastScreenLayoutKey = null;
    this._captionDebugCb = null;
    // Le rang que Jean REGARDE, publié par la tablette à chaque changement
    // (voir CallSignalingClient.publierPositionRecueil). Retenu pour ne
    // rappeler l'écran que lorsqu'il bouge : ce listener se redéclenche à
    // chaque écriture sur le document d'appel, sous-titres compris.
    this._recueilAfficheCb = null;
    this._dernierRecueilAffiche = null;
    // Forme réelle de la bande de consultation chez Jean (voir
    // CallSignalingClient.publierProportionRecueil) : sert à poser le cadre
    // pointillé du PWA à la même proportion, pas une valeur fixe 4/3.
    this._recueilBandeRatioCb = null;
    this._dernierRecueilBandeRatio = null;
    // Le cadrage que la tablette vient réellement d'appliquer (voir
    // CallSignalingClient.publierCadrageAppliqué) — comparé côté PWA au
    // dernier cadrage envoyé pour savoir si la consigne a eu lieu.
    this._cadrageAppliqueCb = null;
    this._dernierCadrageApplique = null;
    this._lastCaptionDebugMessage = null;
    // Jeton/URL à utiliser pour transcrire ici, dans ce navigateur, la voix
    // de l'aidant (voir docs/architecture-transcription-pwa.md,
    // TranscriptionPwaMint côté tablette) — jamais la clé API elle-même.
    // Republié par la tablette à chaque renouvellement (AssemblyAI, toutes
    // les ~8 minutes) MÊME si une connexion reste ouverte : c'est au module
    // transcription-pwa.js de décider s'il doit agir ou seulement mémoriser
    // la valeur la plus fraîche pour une éventuelle reconnexion.
    this._transcriptionPwaSessionCb = null;
    this._lastTranscriptionPwaSessionKey = null;
    this._hasNotifiedConnected = false;
    this._hasReportedCalleeError = false;
    // Incrémenté à chaque nouvel appel et à chaque annulation (voir
    // cancelCall) : permet à startCall() de détecter, à chaque point
    // d'attente, qu'il a été annulé entre-temps et d'arrêter proprement
    // plutôt que de continuer en arrière-plan et écraser l'état déjà
    // remis à zéro par cancelCall (voir isStale() dans startCall).
    this._callGeneration = 0;
    this._consigneRefuséeCb = null;
    /** Dernier facingMode demandé, pour les navigateurs qui ne le rapportent pas (voir currentFacingMode). */
    this._facingModeDemandé = null;
    /** Aperçu du WebView de la tablette (voir sendNavigationWebCommand). */
    this._navWebApercuCb = null;
    this._lastNavWebApercu = null;
    // Compteur qui augmente à chaque commande envoyée (voir
    // CallSignalingClient.CommandeNavigationWeb côté tablette) : deux appuis
    // identiques au même endroit doivent tout de même déclencher deux
    // notifications côté tablette, ce qu'une simple comparaison de valeur
    // ne permettrait pas.
    this._navWebSeq = 0;

    try {
      firebase.initializeApp(firebaseConfig);
      this._db = firebase.firestore();
      this._available = true;
    } catch (e) {
      console.error("[RealCallEngine] Firebase non configuré :", e);
      this._available = false;
    }

    // Onglet fermé, navigateur quitté, page rechargée : on tente de clore
    // l'appel avant de disparaître, pour que Jean ne reste pas devant une
    // image figée le temps que la tablette s'en aperçoive toute seule.
    //
    // Une politesse, jamais une garantie : une page qu'on ferme n'a aucune
    // certitude de voir sa dernière écriture partir, et un navigateur qui
    // plante ou un téléphone qui s'éteint n'exécutent plus rien du tout. Ce
    // qui ferme vraiment l'appel dans tous les cas, c'est la tablette
    // elle-même, qui raccroche quand plus rien ne lui arrive (voir
    // WebRtcCallEngine.startMediaWatchdog côté Android). Sans ce filet-là,
    // ajouter ce gestionnaire donnerait surtout l'illusion d'avoir traité le
    // problème.
    //
    // pagehide plutôt que beforeunload : c'est le seul des deux qui se
    // déclenche de façon fiable sur mobile. Et seulement quand la page s'en va
    // pour de bon (persisted vaut false) — mise en cache pour un retour
    // arrière, elle peut revenir, et raccrocher là couperait un appel bien
    // vivant.
    window.addEventListener("pagehide", (event) => {
      if (event.persisted) return;
      if (!this._callDocRef) return;
      this._callDocRef.update({ status: "ended" }).catch(() => {});
    });
  }

  /**
   * Envoie une consigne à la tablette, et DIT quand elle n'est pas passée.
   *
   * ═══ DIX COMMANDES QUI ÉCHOUAIENT SANS UN MOT ═══
   *
   * Chacune des consignes du proche — volume, texte, photos, micro, même
   * pièce, connexion immédiate, raccroché — s'écrivait ainsi :
   *
   *     await this._callDocRef.update({ … }).catch(() => {});
   *
   * Un refus de Firestore (règle, quota, réseau coupé, document trop gros)
   * disparaissait donc entièrement. Le proche voyait sa case cochée, son
   * curseur déplacé, sa photo affichée de son côté — et rien ne se passait
   * chez Jean. Aucune trace nulle part, ni à l'écran, ni dans la console.
   *
   * C'est ce qui a fait chercher la panne du diaporama du côté de la
   * tablette pendant qu'elle était ici : une photo de 1280 px encodée pèse
   * plusieurs centaines de kilo-octets, le document d'appel porte déjà les
   * SDP et la photo d'identité, et au-delà d'un mébioctet Firestore refuse
   * l'écriture. Le refus était avalé, et la photo s'affichait quand même du
   * côté de celui qui l'envoyait.
   *
   * Une consigne qui n'arrive pas est une information, pas un incident à
   * masquer : c'est même la seule chose que le proche puisse agir dessus.
   */
  /**
   * @returns true si la consigne est arrivée, "attente" si elle est retenue
   *   pour la création du document, false si la tablette l'a refusée.
   *
   * ═══ TROIS RÉPONSES ET NON DEUX, PARCE QU'ELLES N'APPELLENT PAS LA MÊME
   *     CONDUITE ═══
   *
   * « Retenue » et « refusée » rendaient toutes deux false, et l'appelant ne
   * pouvait donc que confondre une consigne en route avec une consigne perdue.
   * C'est exactement ce qui a fait afficher « son coupé » sur une tablette qui
   * entendait tout.
   */
  async _envoyerConsigne(nom, champs) {
    if (!this._callDocRef) {
      // ═══ RETENUE, ET NON JETÉE ═══
      //
      // Cette ligne rendait false sans un mot. Les réglages mémorisés sont
      // appliqués juste AVANT startCall — le document d'appel n'existe pas
      // encore — donc « même pièce » et la coupure du micro disparaissaient
      // ici, silencieusement, à chaque appel. La case restait cochée et la
      // tablette diffusait le son à plein.
      //
      // Le commentaire au-dessus dit qu'une consigne qui n'arrive pas est une
      // information et non un incident à masquer. Il décrivait le chemin
      // d'erreur ; ce chemin-ci, celui du « trop tôt », faisait précisément ce
      // qu'il condamne.
      //
      // Les champs sont fusionnés dans le document à sa création (voir
      // startCall), donc en UNE écriture : la tablette ne lit jamais l'état
      // intermédiaire, là où une mise à jour d'après-coup lui aurait fait
      // rejouer le son une fraction de seconde.
      Object.assign(this._consignesEnAttente, champs);
      console.warn(`[Consigne] « ${nom} » retenue : l'appel n'est pas encore créé`);
      return "attente";
    }
    try {
      await this._callDocRef.update(champs);
      return true;
    } catch (e) {
      const cause = (e && (e.code || e.message)) || "cause inconnue";
      console.error(`[Consigne] « ${nom} » non transmise :`, e);
      this._consigneRefuséeCb && this._consigneRefuséeCb(nom, String(cause));
      return false;
    }
  }

  /** callback(nom, cause) — une consigne n'a pas atteint la tablette. */
  onCommandRejected(callback) { this._consigneRefuséeCb = callback; }

  /**
   * La collection d'appels de cet environnement (voir environment.js).
   *
   * Repli explicite sur la production si environment.js manque : ce fichier
   * est ajouté au déploiement, et une copie de page mise en cache avant son
   * arrivée doit continuer d'appeler Jean plutôt que d'échouer sur un
   * `undefined` — ce serait une panne totale du PWA pour une nouveauté qui ne
   * concerne que le banc d'essai.
   */
  _callsCollection() {
    return (window.SENIORVISIO_ENV && window.SENIORVISIO_ENV.callsCollection) || "calls";
  }

  /**
   * Quelle caméra filme en ce moment : "user" (avant) ou "environment"
   * (arrière). Null tant qu'aucun appel n'est en cours.
   *
   * Lue sur la piste elle-même plutôt que mémorisée depuis le départ : la
   * demande initiale ne précise AUCUN facingMode — c'est le navigateur qui
   * choisit, et son choix ne se devine pas. Un état supposé « avant » serait
   * faux sur le premier appareil qui en décide autrement, et le premier
   * basculement partirait alors du mauvais pied.
   */
  currentFacingMode() {
    const piste = this._localStream && this._localStream.getVideoTracks()[0];
    if (!piste) return null;
    const réglages = (piste.getSettings && piste.getSettings()) || {};
    // getSettings().facingMode n'est pas renseigné partout (notamment sur
    // certains navigateurs de bureau, où la question ne se pose pas) : on
    // retombe sur ce qu'on a demandé en dernier, et à défaut sur l'avant.
    return réglages.facingMode || this._facingModeDemandé || "user";
  }

  /**
   * Passe de la caméra avant à l'arrière, et inversement.
   *
   * Rend le mode réellement obtenu, ou lève une erreur si aucune des deux
   * tentatives n'aboutit — l'appel garde alors l'image qu'il avait.
   *
   * ═══ TROIS PRÉCAUTIONS, CHACUNE POUR UNE RAISON PRÉCISE ═══
   *
   * **On ne redemande JAMAIS l'audio.** Le nouveau flux est vidéo seule
   * (`audio: false`). L'avertissement en tête de startCall tient toujours :
   * passer un objet de contraintes audio a déjà fait apparaître un écho sur
   * iPad. Ici la question ne se pose même pas — la piste micro d'origine
   * continue de vivre, intouchée.
   *
   * **replaceTrack, et non une nouvelle négociation.** Remplacer la piste
   * d'un émetteur existant ne change pas la description de session : rien à
   * renégocier, rien à réécrire dans Firestore, et surtout aucune coupure
   * chez Jean. Refaire une offre aurait suspendu l'image le temps d'un
   * aller-retour, pour un simple changement d'objectif.
   *
   * **On demande avant de libérer.** Plusieurs Android refusent d'ouvrir la
   * seconde caméra tant que la première tourne (NotReadableError). La
   * parade répandue — couper d'abord — perd l'image pour de bon si la
   * demande échoue ensuite. On tente donc dans le bon ordre, et on ne coupe
   * qu'en repli ; si la seconde tentative échoue elle aussi, on rouvre la
   * caméra d'origine plutôt que de laisser le proche sans image.
   */
  async switchCamera() {
    if (!this._localStream) throw new Error("aucun appel en cours");
    const actuel = this.currentFacingMode();
    const cible = actuel === "environment" ? "user" : "environment";
    const ancienne = this._localStream.getVideoTracks()[0] || null;

    let nouvellePiste;
    try {
      nouvellePiste = await this._ouvrirCaméra(cible);
    } catch (premièreErreur) {
      if (!ancienne) throw premièreErreur;
      // La caméra est probablement tenue par la piste en cours : on la
      // libère et on retente. À partir d'ici, l'appel n'a plus d'image
      // tant qu'on n'en a pas récupéré une.
      console.warn("[Caméra] Ouverture directe refusée, seconde tentative :", premièreErreur);
      ancienne.stop();
      try {
        nouvellePiste = await this._ouvrirCaméra(cible);
      } catch (secondeErreur) {
        console.error("[Caméra] Bascule impossible, retour à la caméra d'origine :", secondeErreur);
        // Dernier recours : rouvrir celle d'avant. Si même ça échoue, on
        // laisse remonter — l'appelant saura que l'image est perdue, ce qui
        // vaut mieux qu'un écran noir sans explication.
        // `ancienne` est passée bien qu'elle soit déjà arrêtée : elle est
        // toujours DANS le flux local, et l'y laisser y maintiendrait une
        // piste morte que l'aperçu et les statistiques compteraient encore.
        const repli = await this._ouvrirCaméra(actuel);
        await this._poserPisteVidéo(repli, ancienne);
        throw secondeErreur;
      }
    }

    await this._poserPisteVidéo(nouvellePiste, ancienne);
    this._facingModeDemandé = cible;
    return this.currentFacingMode();
  }

  /** Ouvre une caméra donnée, aux mêmes contraintes de résolution que l'appel. */
  async _ouvrirCaméra(facingMode) {
    const flux = await navigator.mediaDevices.getUserMedia({
      // `ideal` et non `exact`, pour la même raison qu'au démarrage : une
      // contrainte impérative que l'appareil ne sait pas satisfaire fait
      // échouer la demande entière. Sur un téléphone à une seule caméra, on
      // récupère simplement celle qu'il a.
      video: { facingMode: { ideal: facingMode }, ...this._définitionSouhaitée() },
      audio: false,
    });
    return flux.getVideoTracks()[0];
  }

  /**
   * Installe une piste vidéo : chez Jean, dans l'aperçu local, puis libère
   * l'ancienne.
   *
   * L'ancienne n'est arrêtée qu'en DERNIER, une fois la nouvelle en place :
   * l'arrêter avant laisserait passer une image noire chez Jean, courte mais
   * bien visible.
   */
  async _poserPisteVidéo(piste, ancienne) {
    const émetteur = this._pc && this._pc.getSenders().find((s) => s.track && s.track.kind === "video");
    if (émetteur) await émetteur.replaceTrack(piste);
    if (ancienne) this._localStream.removeTrack(ancienne);
    this._localStream.addTrack(piste);
    const aperçu = document.getElementById("localVideo");
    if (aperçu) aperçu.srcObject = this._localStream;
    if (ancienne) ancienne.stop();
  }

  /**
   * Définition souhaitée pour la caméra, dans le SENS où l'appareil est tenu.
   *
   * ═══ POURQUOI UNE IMAGE CARRÉE ARRIVAIT CHEZ JEAN ═══
   *
   * On réclamait 1280 de large pour 720 de haut, quelle que soit
   * l'orientation — c'est-à-dire une image PAYSAGE à un téléphone tenu
   * verticalement. Le navigateur fait alors au mieux avec un capteur orienté
   * portrait, et le compromis qu'il trouve est un carré recadré : le journal
   * de la tablette relève « ↓ 720×720 », puis 480×480, puis 320×320.
   *
   * On perdait donc les côtés ET le cadrage vertical, et aucun réglage
   * d'affichage côté tablette ne pouvait le rattraper — une image portrait
   * n'était jamais envoyée.
   *
   * Lu à chaque appel et non mémorisé : le proche peut tourner son téléphone
   * entre deux appels, et c'est au moment de la capture que la question se
   * pose.
   *
   * Toujours `ideal`, jamais `exact` : une contrainte impérative que
   * l'appareil ne sait pas satisfaire fait échouer getUserMedia EN ENTIER —
   * l'appel n'aurait alors plus ni image ni son.
   */
  _définitionSouhaitée() {
    const portrait =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(orientation: portrait)").matches
        : window.innerHeight >= window.innerWidth;
    return portrait
      ? { width: { ideal: 720 }, height: { ideal: 1280 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 } };
  }

  /** callback(reason) — "blocked" (Jean a refusé) ou "busy" (il est déjà en ligne). */
  onBlocked(callback) { this._blockedCb = callback; }
  onConnected(callback) { this._connectedCb = callback; }
  onEnded(callback) { this._endedCb = callback; }
  /** callback(message: string) — l'appel n'a pas pu démarrer (caméra/micro inaccessible, etc.). */
  onError(callback) { this._errorCb = callback; }
  /** callback(remainingSeconds, totalSeconds) — progression du décompte vu côté tablette. */
  onCountdown(callback) { this._countdownCb = callback; }
  /**
   * callback({ roomText, callText, lagSeconds }) — ce que Jean a réellement
   * sous les yeux à cet instant, et l'avance prise par le proche sur sa
   * lecture (0 = Jean est à jour).
   *
   * Ces textes sont publiés par la tablette (voir CallSignalingClient.
   * publishScreenState) et non reconstitués ici : l'affichage chez Jean est
   * volontairement en retard sur la parole, le temps qu'il puisse lire, et
   * ce décalage dépend de la longueur de chaque phrase et de la file
   * d'attente. Le rejouer de ce côté-ci ne donnerait qu'une approximation.
   */
  onScreenState(callback) { this._screenStateCb = callback; }

  /**
   * callback({ aspectRatio, zoneOrder, isDark, infoMoment, infoWeather,
   * infoDate }) — description de l'écran de Jean, pour en dessiner une
   * réplique fidèle (voir CallSignalingClient.publishScreenLayout). Change
   * rarement : à la connexion, à la rotation de la tablette, au passage
   * jour/nuit, et au rafraîchissement du quart d'heure.
   */
  onScreenLayout(callback) { this._screenLayoutCb = callback; }

  /**
   * callback(message) — diagnostic de la transcription publié par la tablette
   * (voir TranscriptionEngine.onDiagnostic côté Android) : arrivée effective
   * du son et à quelle fréquence, moteur retenu, repli, clé API manquante,
   * connexion perdue.
   *
   * Ce canal existait des deux côtés mais personne ne s'y abonnait ici : les
   * messages arrivaient dans le document d'appel et étaient jetés. Quand la
   * transcription restait muette, il n'y avait donc aucune explication nulle
   * part — ni à l'écran, ni pour le proche, ni pour qui viendrait regarder
   * après coup.
   */
  onCaptionDebug(callback) { this._captionDebugCb = callback; }

  /**
   * Le rang réellement affiché chez Jean, et le total.
   *
   * ═══ UN CANAL QUI EXISTAIT DÉJÀ, ET QUE PERSONNE N'ÉCOUTAIT ═══
   *
   * La tablette écrit recueilRangAffiche à chaque changement, depuis le jour
   * où Jean a eu ses propres boutons de navigation. Le commentaire qui
   * accompagne cette écriture dit : « sans ce retour, le proche commenterait
   * la photo précédente sans comprendre pourquoi Jean ne suit pas ».
   *
   * Le retour partait. Rien ne le lisait. Le compteur affiché ici montrait le
   * rang DEMANDÉ par le proche, et les deux divergeaient en silence dès que
   * Jean touchait ses boutons.
   */
  onRecueilAffiche(callback) { this._recueilAfficheCb = callback; }

  /**
   * La proportion (largeur / hauteur) de la bande où Jean voit les photos,
   * mesurée côté tablette (voir CallSignalingClient.publierProportionRecueil).
   * Sans elle, le cadre pointillé supposait une vignette 4/3 fixe, qui ne
   * correspond pas forcément à la vraie forme de sa dalle.
   */
  onRecueilBandeAspectRatio(callback) { this._recueilBandeRatioCb = callback; }

  /**
   * Le cadrage que la tablette vient réellement d'appliquer (zoom, panX,
   * panY) — pas celui que le proche a demandé, celui que Jean voit
   * maintenant. Voir CallSignalingClient.publierCadrageAppliqué.
   */
  onCadrageApplique(callback) { this._cadrageAppliqueCb = callback; }

  /**
   * callback({ moteur, valeur, expireAtMs }) — ce que la tablette vient de
   * publier pour que ce navigateur transcrive lui-même la voix de l'aidant
   * (voir docs/architecture-transcription-pwa.md). moteur vide : la
   * tablette vient de couper la fonction (sous-titres décochés, bascule
   * micro→pièce, ou fin d'appel, voir _teardown) — fermer toute connexion
   * en cours.
   */
  onTranscriptionPwaSession(callback) { this._transcriptionPwaSessionCb = callback; }

  /**
   * Le texte que ce navigateur vient de transcrire lui-même ici, provisoire
   * ou clos — relayé tel quel par la tablette vers le bandeau de
   * sous-titres de Jean (voir docs/architecture-transcription-pwa.md).
   */
  async publierTranscriptionPwaTexte(texte, estFinal) {
    return this._envoyerConsigne("transcription PWA (texte)", {
      transcriptionPwaTexte: texte,
      transcriptionPwaFinal: !!estFinal,
    });
  }

  /**
   * L'état RÉEL de la connexion de ce navigateur au service de
   * reconnaissance — pas si les sous-titres sont cochés. La tablette s'en
   * sert pour compter le temps facturé, parce qu'elle ne voit plus l'audio
   * ni la session elle-même une fois le jeton/l'URL remis ici (voir
   * UsageStats côté tablette) : compter sur la seule demande facturerait du
   * temps même si la connexion n'a en réalité jamais abouti.
   */
  async publierTranscriptionPwaConnectee(connectee) {
    return this._envoyerConsigne("transcription PWA (connexion)", {
      transcriptionPwaConnectee: !!connectee,
    });
  }

  async startCall(targetId, callerName, initialSettings = {}) {
    // Capturé au tout début : si cancelCall() est appelé pendant que cette
    // fonction attend encore (caméra, création de l'offre, écriture
    // Firestore...), la génération change et isStale() le détecte au
    // prochain point de contrôle ci-dessous — sans ça, l'exécution en cours
    // continuait en arrière-plan après un "Annuler" et finissait quand même
    // par faire sonner Jean (l'appel semblait alors "ignorer" l'annulation
    // tant que la connexion n'avait pas eu lieu).
    const myGeneration = ++this._callGeneration;
    const isStale = () => myGeneration !== this._callGeneration;

    if (!this._available) {
      console.error("[RealCallEngine] Firebase non configuré (voir firebase-config.js), appel impossible.");
      this._endedCb && this._endedCb();
      return;
    }

    const iceServers = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];
    const pc = new RTCPeerConnection({ iceServers });
    this._pc = pc;

    // Sans ça, une coupure réseau brutale (Wi-Fi perdu, tablette éteinte...)
    // ne mettait jamais fin à l'appel côté PWA : ni "ended" ni "blocked"
    // n'était jamais écrit dans Firestore, le proche restait bloqué sur
    // l'écran "connecté" indéfiniment. Un bref délai de grâce (l'ICE se
    // rétablit souvent seul après quelques secondes) avant de considérer la
    // connexion définitivement perdue.
    let iceFailureTimer = null;
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
        if (iceFailureTimer) return;
        iceFailureTimer = setTimeout(() => {
          iceFailureTimer = null;
          if (isStale()) return;
          this.cancelCall();
        }, 8000);
      } else if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        if (iceFailureTimer) {
          clearTimeout(iceFailureTimer);
          iceFailureTimer = null;
        }
      }
    };

    // Sans ce garde-fou, un refus/échec de la caméra ou du micro (permission
    // refusée pour ce site, caméra déjà utilisée par un autre onglet, pas de
    // caméra...) plantait silencieusement toute la suite : aucun message,
    // l'écran restait bloqué sur "Connexion à sa tablette…" indéfiniment,
    // sans que rien n'indique pourquoi. L'accès caméra/micro d'un site web
    // est une autorisation distincte de celle d'une appli native (WhatsApp,
    // etc.) : les deux peuvent diverger sur un même appareil.
    let localStream;
    try {
      // `audio: true` volontairement, PAS un objet de contraintes explicites :
      // demander explicitement echoCancellation/noiseSuppression a fait
      // APPARAÎTRE un écho sur iPad, qui n'en avait aucun jusque-là (constaté
      // en test réel, correctif retiré aussitôt). Sur iOS, passer un objet de
      // contraintes au lieu de `true` peut faire choisir au système une autre
      // unité de capture audio, sans le traitement de voix (donc sans son
      // annulation d'écho matérielle, excellente par défaut). Ne pas
      // "durcir" ces contraintes sans test réel sur iPad ET Android.
      //
      // LA VIDÉO, ELLE, EST CONTRAINTE — et l'avertissement ci-dessus ne s'y
      // applique pas : il porte sur la chaîne AUDIO d'iOS, dont le traitement
      // de voix se perd quand on passe un objet de contraintes. `audio: true`
      // reste donc intact, et ne doit pas être touché.
      //
      // Sans contrainte, le navigateur choisissait seul : sur téléphone, c'est
      // souvent 640×480, pour une image ensuite étirée sur toute la dalle de
      // Jean. Demander 1280×720 donne quatre fois plus de matière à l'encodeur,
      // sans rien coûter à la tablette — c'est le téléphone du proche qui
      // encode, et il est infiniment plus puissant qu'elle.
      //
      // `ideal` et NON `exact` ni `min` : une contrainte impérative que
      // l'appareil ne sait pas satisfaire fait ÉCHOUER getUserMedia en entier,
      // et l'appel n'aurait alors plus ni image ni son. Avec `ideal`, c'est un
      // souhait : le navigateur s'en approche et n'échoue jamais pour cette
      // raison. Sur un appareil qui ne sait pas faire 720p, on retombe
      // simplement sur ce qu'il sait faire.
      // ═══ EN MODE « SOUS-TITRES », LE MICRO SEUL ═══
      //
      // Le proche est assis à côté de Jean : son image n'est affichée nulle
      // part. La demander allumerait sa caméra, sa diode et sa batterie pour
      // un flux que personne ne regarde.
      //
      // Le tout dernier avertissement ci-dessus tient toujours : `audio: true`
      // reste intact, c'est seulement la vidéo qui disparaît.
      localStream = await navigator.mediaDevices.getUserMedia({
        video: initialSettings.sousTitresMode ? false : this._définitionSouhaitée(),
        audio: true,
      });
    } catch (e) {
      console.error("[RealCallEngine] Accès caméra/micro refusé ou impossible :", e);
      // e.name distingue des causes très différentes (NotAllowedError :
      // permission refusée : NotReadableError : caméra déjà tenue par autre
      // chose, parfois après un aller-retour vers l'appareil photo du
      // système via un <input type=file> ; NotFoundError : pas de caméra) —
      // affiché explicitement plutôt qu'un seul message générique, pour
      // pouvoir distinguer ces cas la prochaine fois sans avoir à
      // rouvrir la console du téléphone.
      this._errorCb && this._errorCb(
        `Impossible d'accéder à la caméra/au micro de ce navigateur (${e.name || e}). ` +
        "Vérifie l'autorisation accordée à ce site (icône 🔒 ou ⓘ à côté de l'adresse). " +
        "Si l'erreur persiste juste après avoir choisi une photo, recharge la page et réessaie : " +
        "certains téléphones gardent la caméra occupée après être passés par l'appareil photo du système."
      );
      pc.close();
      if (this._pc === pc) this._pc = null;
      return;
    }
    if (isStale()) {
      // Annulé pendant que la caméra se préparait.
      localStream.getTracks().forEach((track) => track.stop());
      pc.close();
      return;
    }
    this._localStream = localStream;
    document.getElementById("localVideo").srcObject = localStream;
    // « Même pièce » mémorisé d'un appel précédent : seule la voix du proche
    // est coupée dès le départ (voir setSameRoomMode, même mécanisme) — Jean
    // l'entend déjà directement, pas la peine qu'elle revienne aussi par la
    // tablette. La vidéo, elle, continue d'arriver normalement : rien
    // n'empêche Jean de voir le proche assis à côté de lui.
    if (initialSettings.sameRoomMode) {
      const audioTrack = localStream.getAudioTracks()[0];
      if (audioTrack) audioTrack.enabled = false;
    }
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

    const remoteStream = new MediaStream();
    document.getElementById("remoteVideo").srcObject = remoteStream;
    // Même flux, affiché en plus dans la vignette de la navigation web (voir
    // index.html, remoteVideoNavPip) : deux <video> peuvent partager le même
    // MediaStream sans conflit — seule la vignette est coupée (muted), la
    // vidéo principale reste la seule à rendre le son.
    const vignette = document.getElementById("remoteVideoNavPip");
    if (vignette) vignette.srcObject = remoteStream;
    pc.ontrack = (event) => {
      event.streams[0].getTracks().forEach((track) => remoteStream.addTrack(track));
    };

    const callDocRef = this._db.collection(this._callsCollection()).doc();
    const callerCandidates = callDocRef.collection("callerCandidates");
    const calleeCandidates = callDocRef.collection("calleeCandidates");

    pc.onicecandidate = (event) => {
      if (event.candidate) callerCandidates.add(event.candidate.toJSON());
    };

    // Photo choisie par le proche (voir app.js, panneau "Qui appelle ?") si
    // elle existe : nettement plus reconnaissable qu'une capture webcam prise
    // à la volée, souvent sombre et mal cadrée — et c'est elle que Jean voit
    // en plein écran pendant la sonnerie.
    const photoPromise = initialSettings.callerPhotoBase64
      ? Promise.resolve(initialSettings.callerPhotoBase64)
      : this._captureCallerPhoto();

    // Aucun de ces appels n'était protégé jusqu'ici : une offre WebRTC qui
    // échoue à se créer, ou surtout une écriture Firestore rejetée (constaté
    // en usage réel avec une photo d'appelant précise, cause encore incertaine
    // — champ trop volumineux ? valeur inattendue ?) laissait l'exception
    // partir dans le vide. Contrairement à l'échec caméra/micro juste
    // au-dessus, rien ne prévenait le proche : l'écran restait bloqué sur
    // "Appel en cours" indéfiniment, sans le moindre message. Ce filet
    // remonte enfin l'erreur réelle (e.message) au lieu de la laisser muette
    // — ce qui dira, la prochaine fois que ça se reproduit, ce qui a
    // effectivement échoué.
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const callerPhotoBase64 = await photoPromise;

      if (isStale()) {
        // Annulé pendant la préparation de l'offre : le document d'appel n'a
        // pas encore été écrit, Jean ne sonnera jamais.
        localStream.getTracks().forEach((track) => track.stop());
        pc.close();
        return;
      }

      this._callDocRef = callDocRef;
      await callDocRef.set({
        callerName: callerName || "Un proche",
        status: "ringing",
        offerSdp: offer.sdp,
        callerPhotoBase64: callerPhotoBase64 || null,
        // Réglages mémorisés d'un appel précédent (voir app.js, bouton
        // "Mémoriser ces réglages") appliqués dès la sonnerie plutôt que
        // seulement une fois connecté, pour que Jean retrouve directement le
        // confort habituel sans que le proche ait à retoucher chaque curseur.
        remoteVolume: initialSettings.remoteVolume ?? 1,
        captionModeEnabled: initialSettings.captionModeEnabled ?? false,
        selfPreviewEnabled: initialSettings.selfPreviewEnabled ?? false,
        // Remise à faux à chaque appel, comme le mode même pièce : une
        // transcription restée sur la pièce d'un appel précédent laisserait
        // l'appelant parler sans que rien ne s'écrive de ce qu'il dit.
        micToRoom: false,
        // ═══ « MÊME PIÈCE » VIENT DE L'APPELANT, ET NON D'UN FAUX EN DUR ═══
        //
        // Ces deux champs valaient false sans condition, avec en commentaire
        // « remis à faux à chaque appel ». C'était juste tant que le réglage
        // n'était pas mémorisé. Depuis qu'il l'est, cette ligne écrasait en
        // silence la case que le proche venait de voir cochée : l'écran disait
        // « son de la tablette entièrement coupé », le document disait faux, et
        // c'est le document que la tablette écoute.
        //
        // La valeur vient donc de l'appelant (voir app.js, bouton « Appeler »),
        // et la remise à zéro d'un appel à l'autre est faite là où le réglage
        // est connu, pas ici.
        sameRoomMode: initialSettings.sameRoomMode ?? false,
        tabletMicMuted: initialSettings.tabletMicMuted ?? false,
        // ═══ LE MODE « SOUS-TITRES », POSÉ ICI ET JAMAIS AILLEURS ═══
        //
        // Il décide si la tablette doit sonner. Cette décision se prend avant
        // le premier son, donc avant tout aller-retour Firestore — un réglage
        // envoyé après la création du document arriverait toujours trop tard
        // pour la sonnerie, qui ne se rattrape pas.
        //
        // C'est aussi pourquoi il n'a pas de setter : contrairement au volume
        // ou au micro, on ne change pas d'avis là-dessus en pleine
        // conversation.
        sousTitresMode: initialSettings.sousTitresMode ?? false,
        // Faux au départ, et remis à vrai en cours d'appel seulement : la
        // connexion immédiate par le bouton « Connexion immédiate » (voir
        // forceConnect). Écrit ici plutôt qu'omis : la tablette lit ce
        // document dès le premier instantané, et un champ absent l'obligerait
        // à distinguer « pas encore reçu » de « explicitement faux ».
        // Vrai d'emblée en mode « Sous-titres » : il n'y a personne à
        // prévenir, le proche est dans la pièce, et attendre trente secondes
        // avant la première phrase n'apporterait rien.
        forceConnectRequested: initialSettings.sousTitresMode ?? false,
        // ═══ EN DERNIER, DONC PRIORITAIRE ═══
        //
        // Toute consigne posée avant l'existence du document entre ici, dans
        // la même écriture. Placée après les valeurs par défaut pour les
        // remplacer : une consigne explicite du proche doit l'emporter sur un
        // défaut, jamais l'inverse. Et en une seule écriture, donc sans
        // instant où la tablette lirait l'état d'avant.
        ...this._consignesEnAttente,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
      // Déversées : les garder ferait ressurgir le réglage d'un appel abandonné
      // au début du suivant, longtemps après que le proche l'a oublié.
      this._consignesEnAttente = {};
    } catch (e) {
      console.error("[RealCallEngine] Échec pendant la préparation de l'appel :", e);
      this._errorCb && this._errorCb(
        `L'appel n'a pas pu démarrer (${e.code || e.name || "erreur"} : ${e.message || e}). ` +
        "Réessaie ; si ça persiste juste après avoir choisi une photo, essaie sans elle pour confirmer."
      );
      localStream.getTracks().forEach((track) => track.stop());
      pc.close();
      if (this._pc === pc) this._pc = null;
      if (this._callDocRef === callDocRef) this._callDocRef = null;
      return;
    }

    if (isStale()) {
      // Annulé pendant l'écriture Firestore : le document existe déjà côté
      // serveur, il faut le clôturer tout de suite pour ne pas laisser
      // sonner la tablette de Jean pour un appel déjà abandonné.
      await callDocRef.update({ status: "ended" }).catch(() => {});
      localStream.getTracks().forEach((track) => track.stop());
      pc.close();
      return;
    }

    this._unsubscribeCallDoc = callDocRef.onSnapshot((snapshot) => {
      const data = snapshot.data();
      if (!data) return;
      if (data.answerSdp && this._pc && !this._pc.currentRemoteDescription) {
        this._pc.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: data.answerSdp }));
      }
      if (data.alertStartedAt && data.alertDurationSeconds) {
        this._startCountdownDisplay(data.alertStartedAt.toMillis(), data.alertDurationSeconds);
      }
      // Ce listener se redéclenche à chaque écriture sur le document, quelle
      // qu'elle soit : sans ces comparaisons, la réplique de l'écran de Jean
      // serait entièrement reconstruite à chaque candidat ICE, chaque
      // changement de volume, chaque mouvement du curseur — plusieurs fois
      // par seconde pour rien.
      const screenStateKey = `${data.displayedRoomText || ""}|${data.displayedCallText || ""}|${data.captionCatchUpLagSeconds || 0}`;
      if (screenStateKey !== this._lastScreenStateKey) {
        this._lastScreenStateKey = screenStateKey;
        this._screenStateCb && this._screenStateCb({
          roomText: data.displayedRoomText || null,
          callText: data.displayedCallText || null,
          lagSeconds: typeof data.captionCatchUpLagSeconds === "number" ? data.captionCatchUpLagSeconds : 0,
        });
      }

      const screenLayoutKey = [
        data.screenAspectRatio, data.screenZoneOrder, data.screenIsDark,
        data.screenInfoMoment, data.screenInfoWeather, data.screenInfoDate,
      ].join("|");
      if (data.screenZoneOrder && screenLayoutKey !== this._lastScreenLayoutKey) {
        this._lastScreenLayoutKey = screenLayoutKey;
        this._screenLayoutCb && this._screenLayoutCb({
          aspectRatio: data.screenAspectRatio || null,
          zoneOrder: data.screenZoneOrder,
          isDark: data.screenIsDark !== false,
          infoMoment: data.screenInfoMoment || "",
          infoWeather: data.screenInfoWeather || "",
          infoDate: data.screenInfoDate || "",
        });
      }
      // Diagnostic de la transcription temps réel AssemblyAI côté tablette
      // (voir WebRtcCallEngine.attachTranscriptionSink) : confirme si le son
      // de l'appel atteint bien le transcripteur, et montre les échecs de
      // connexion — tant que ce circuit n'est pas confirmé fiable en usage
      // réel, seul moyen de savoir où ça bloque sans accès au journal
      // système de la tablette.
      if (data.captionDebugMessage && data.captionDebugMessage !== this._lastCaptionDebugMessage) {
        this._lastCaptionDebugMessage = data.captionDebugMessage;
        this._captionDebugCb && this._captionDebugCb(data.captionDebugMessage);
      }
      // Cause exacte d'un échec de préparation d'appel côté tablette (voir
      // WebRtcCallEngine.reportPreparationError, core/WebRtcCallEngine.kt) :
      // jusqu'ici, la tablette raccrochait aussitôt (status "ended") sans la
      // moindre explication — l'écran ici se contentait de repasser en
      // veille, comme un raccroché normal. Affiché une seule fois par appel.
      // Le rang que Jean a réellement sous les yeux. Comparé avant d'être
      // rendu : sans cela, chaque sous-titre publié redessinerait la réplique.
      if (typeof data.recueilRangAffiche === "number") {
        const clé = `${data.recueilRangAffiche}/${data.recueilTotalAffiche || 0}`;
        if (clé !== this._dernierRecueilAffiche) {
          this._dernierRecueilAffiche = clé;
          this._recueilAfficheCb && this._recueilAfficheCb(
            data.recueilRangAffiche,
            data.recueilTotalAffiche || 0
          );
        }
      }
      // Forme réelle de la bande de photos chez Jean (voir
      // CallSignalingClient.publierProportionRecueil ci-dessus).
      if (typeof data.recueilBandeAspectRatio === "number" && data.recueilBandeAspectRatio > 0) {
        if (data.recueilBandeAspectRatio !== this._dernierRecueilBandeRatio) {
          this._dernierRecueilBandeRatio = data.recueilBandeAspectRatio;
          this._recueilBandeRatioCb && this._recueilBandeRatioCb(data.recueilBandeAspectRatio);
        }
      }
      // Le cadrage effectivement posé chez Jean (voir
      // CallSignalingClient.publierCadrageAppliqué ci-dessus) : les trois
      // champs sont lus et comparés ensemble, comme recueilRangAffiche, pour
      // ne prévenir qu'une fois le trio réellement posé.
      if (typeof data.recueilZoomAffiche === "number") {
        const clé = `${data.recueilZoomAffiche}|${data.recueilPanXAffiche}|${data.recueilPanYAffiche}`;
        if (clé !== this._dernierCadrageApplique) {
          this._dernierCadrageApplique = clé;
          this._cadrageAppliqueCb && this._cadrageAppliqueCb(
            data.recueilZoomAffiche,
            data.recueilPanXAffiche,
            data.recueilPanYAffiche,
          );
        }
      }
      // Aperçu du WebView de la tablette, renvoyé après chaque commande (voir
      // NavigationWebController côté Android). Comparé avant d'être rendu,
      // comme le reste de ce listener : sans ça, chaque sous-titre publié
      // redessinerait l'image pour rien.
      if (data.navigationWebApercuBase64 && data.navigationWebApercuBase64 !== this._lastNavWebApercu) {
        this._lastNavWebApercu = data.navigationWebApercuBase64;
        this._navWebApercuCb && this._navWebApercuCb(data.navigationWebApercuBase64);
      }
      // Jeton/URL de transcription PWA (voir TranscriptionPwaMint côté
      // tablette, docs/architecture-transcription-pwa.md) : republié à
      // chaque renouvellement même si la connexion en cours reste ouverte
      // (AssemblyAI, ~8 min) — transcription-pwa.js décide seul s'il doit
      // agir ou seulement mémoriser la valeur la plus fraîche.
      const transcriptionPwaKey = `${data.transcriptionPwaMoteur || ""}|${data.transcriptionPwaValeur || ""}|${data.transcriptionPwaExpireAtMs || 0}`;
      if (transcriptionPwaKey !== this._lastTranscriptionPwaSessionKey) {
        this._lastTranscriptionPwaSessionKey = transcriptionPwaKey;
        this._transcriptionPwaSessionCb && this._transcriptionPwaSessionCb({
          moteur: data.transcriptionPwaMoteur || "",
          valeur: data.transcriptionPwaValeur || "",
          expireAtMs: data.transcriptionPwaExpireAtMs || 0,
        });
      }
      if (data.calleeErrorMessage && !this._hasReportedCalleeError) {
        this._hasReportedCalleeError = true;
        this._errorCb && this._errorCb(
          `La tablette n'a pas pu préparer l'appel : ${data.calleeErrorMessage}`
        );
      }
      // Ce listener se redéclenche à chaque écriture sur le document d'appel
      // (curseurs, sous-titres, retard de lecture…), pas seulement au
      // passage à "connected" — sans ce garde-fou, onConnected repartait à
      // chaque mise à jour et ramenait le proche sur l'onglet visio même
      // s'il venait de passer sur l'onglet réglages.
      if (data.status === "connected" && !this._hasNotifiedConnected) {
        this._hasNotifiedConnected = true;
        this._connectedCb && this._connectedCb();
      }
      // "blocked" : Jean a refusé l'appel. "busy" : il est déjà en
      // conversation avec quelqu'un d'autre et n'a même pas été dérangé (voir
      // IncomingCallService.isBusyWithAnotherCall). "blocked_care" : un
      // soignant a posé une pause de 30 minutes, Jean n'a pas non plus été
      // dérangé (voir IncomingCallService.isBlockedForCareBreak). Trois
      // situations très différentes pour l'appelant, d'où la raison transmise
      // au rappel — les confondre laisserait croire à un refus là où il n'y
      // en a pas.
      if (data.status === "blocked" || data.status === "busy" || data.status === "blocked_care") {
        this._blockedCb && this._blockedCb(data.status);
        this._teardown();
      }
      // !this._raccrochéLocalement : sans cette garde, l'écriture de
      // cancelCall() (qui pose elle-même status "ended") redéclenchait ce
      // bloc en écho de son PROPRE écrit — avant même que la tablette n'ait
      // eu la moindre chance de répondre — et fermait la connexion tout de
      // suite, exactement ce que cancelCall() attend maintenant d'éviter
      // (voir plus bas, et CallSignalingClient.accuserRéceptionRaccroché
      // côté tablette).
      if (data.status === "ended" && !this._raccrochéLocalement) {
        this._endedCb && this._endedCb();
        this._teardown();
      }
      if (data.calleeHangupAck && this._ackRaccrochéRésoudre) {
        this._ackRaccrochéRésoudre();
        this._ackRaccrochéRésoudre = null;
      }
    });

    this._unsubscribeCalleeCandidates = calleeCandidates.onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === "added" && this._pc) {
          this._pc.addIceCandidate(new RTCIceCandidate(change.doc.data()));
        }
      });
    });

  }

  /**
   * Capture une photo carrée (240x240, JPEG compressé) depuis le flux vidéo
   * local déjà actif, pour affichage immédiat côté tablette (reconnaissance
   * visuelle du proche à la réception de l'appel). Retourne null si la vidéo
   * n'a pas encore de frame disponible (ex. permission caméra refusée) —
   * non bloquant, Jean voit alors juste le nom.
   */
  async _captureCallerPhoto() {
    try {
      const video = document.getElementById("localVideo");
      if (!video.videoWidth) {
        await new Promise((resolve) => {
          const onLoaded = () => { video.removeEventListener("loadeddata", onLoaded); resolve(); };
          video.addEventListener("loadeddata", onLoaded);
          setTimeout(resolve, 1500);
        });
      }
      if (!video.videoWidth) return null;

      const size = 240;
      const side = Math.min(video.videoWidth, video.videoHeight);
      const sx = (video.videoWidth - side) / 2;
      const sy = (video.videoHeight - side) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      canvas.getContext("2d").drawImage(video, sx, sy, side, side, 0, 0, size, size);
      return canvas.toDataURL("image/jpeg", 0.6).split(",")[1];
    } catch (e) {
      console.warn("[RealCallEngine] Capture photo impossible :", e);
      return null;
    }
  }

  /**
   * Affiche la progression du décompte de 30s vu côté tablette (voir
   * core/WebRtcCallEngine.signalAlertStarted). Basé sur l'horodatage serveur
   * Firestore plutôt que le moment de réception ici, pour rester correct même
   * si le message a mis du temps à arriver.
   */
  _startCountdownDisplay(startMillis, durationSeconds) {
    if (this._countdownInterval) return;
    const tick = () => {
      const elapsed = (Date.now() - startMillis) / 1000;
      const remaining = Math.max(0, Math.ceil(durationSeconds - elapsed));
      this._countdownCb && this._countdownCb(remaining, durationSeconds);
      if (remaining <= 0) {
        clearInterval(this._countdownInterval);
        this._countdownInterval = null;
      }
    };
    tick();
    this._countdownInterval = setInterval(tick, 250);
  }

  /**
   * Active/désactive à distance le mode "sous-titres géants" côté tablette
   * (voir core/WebRtcCallEngine.kt : listenForCaptionMode). C'est le proche
   * qui décide depuis le PWA, pas un bouton sur la tablette.
   */
  async setCaptionMode(enabled) {
    await this._envoyerConsigne("afficher mes paroles chez Jean", { captionModeEnabled: enabled });
  }

  /**
   * Demande à la tablette de montrer un élément d'un recueil.
   *
   * ═══ DEUX NOMBRES, ET AUCUN OCTET D'IMAGE ═══
   *
   * C'est toute la différence avec le diaporama, et c'est la leçon de la
   * galerie qui ne s'affichait pas chez Jean : une photo encodée dans le
   * document d'appel le faisait dépasser le mébioctet, Firestore refusait
   * l'écriture, et le refus tombait dans un catch muet.
   *
   * Les photos d'un recueil sont déjà sur la tablette, téléchargées et
   * vérifiées avant l'appel. Ce qui circule ici pèse quelques octets : le
   * défilement est instantané, et il le reste sur un réseau médiocre.
   *
   * @param recueilId null pour refermer et rendre l'écran au visage.
   */
  async montrerRecueil(recueilId, index = 0) {
    return this._envoyerConsigne("présenter un recueil", {
      recueilId: recueilId || null,
      recueilIndex: Math.max(0, index | 0),
    });
  }

  /**
   * Le cadrage voulu sur la photo du recueil actuellement montrée : zoom
   * absolu, centre normalisé (0..1 dans la photo), loupe flottante
   * active ou non. Voir docs/architecture-zoom-pan-recueil.md.
   *
   * Comme montrerRecueil, trois nombres et un booléen — aucun octet
   * d'image, la photo étant déjà sur la tablette.
   */
  async envoyerCadrage({ zoom, panX, panY, loupe }) {
    return this._envoyerConsigne("cadrer un recueil", {
      recueilZoom: zoom,
      recueilPanX: panX,
      recueilPanY: panY,
      recueilLoupe: !!loupe,
    });
  }

  /**
   * Demande que la transcription écoute la pièce de Jean plutôt que la voix de
   * l'appelant (voir WebRtcCallEngine.setMicToRoom côté Android) — pour suivre
   * par écrit ce que dit quelqu'un présent auprès de lui.
   *
   * Seule la source de la transcription bascule : le son continue de circuler
   * dans les deux sens, l'appelant peut donc parler avec cette personne
   * pendant tout ce temps.
   */
  async setMicToRoom(enabled) {
    await this._envoyerConsigne("écrire ce qui se dit dans la pièce", { micToRoom: enabled });
  }

  /**
   * Coupe/rétablit à distance le micro de la tablette (voir
   * WebRtcCallEngine.listenForMicMute côté Android).
   *
   * Ajouté d'abord comme test décisif pour localiser un écho : s'il disparaît
   * quand ce micro est coupé, il vient de la tablette ; s'il persiste, il ne
   * peut venir que d'ici. Utile aussi pour couper un bruit de fond gênant
   * chez Jean sans rien lui demander.
   */
  async setTabletMicMuted(muted) {
    // RENDU, et non avalé : l'appelant désactive le curseur de volume sur la
    // foi de cette consigne. Sans le retour, il le faisait sur la foi de rien.
    return this._envoyerConsigne("couper le micro de la tablette", { tabletMicMuted: muted });
  }

  /**
   * Active/désactive à distance l'aperçu de sa propre caméra affiché à Jean
   * (petite vignette en haut de son écran, masquée par défaut) — voir
   * core/WebRtcCallEngine.kt : listenForSelfPreviewMode.
   */
  async setSelfPreviewMode(enabled) {
    await this._envoyerConsigne("montrer à Jean sa propre image", { selfPreviewEnabled: enabled });
  }

  /**
   * Bureau Android distant (voir docs/architecture-diaporama-galeries.md,
   * §5) : étape 2 seulement, un simple interrupteur pour vérifier le partage
   * d'écran côté tablette (Chrome fixe pour l'instant, pas de raccourcis).
   */
  async setBureauDistantMode(enabled) {
    await this._envoyerConsigne("bureau Android distant", { bureauDistantActif: enabled });
  }

  /**
   * Navigation web pilotée à distance (voir
   * docs/architecture-diaporama-galeries.md, §4.4) : même bande que le
   * bureau distant, mais un WebView ordinaire de l'app plutôt qu'une autre
   * application sur un VirtualDisplay. Au contraire de celui-ci, piloté
   * directement en touchant l'aperçu — voir app.js, brancherNavigationWeb.
   */
  async setNavigationWebMode(enabled) {
    await this._envoyerConsigne("navigation web", { navigationWebActif: enabled });
  }

  /**
   * Un geste ou une instruction envoyé depuis l'aperçu (voir
   * CallSignalingClient.CommandeNavigationWeb côté tablette, qui lit les
   * mêmes champs). `sequence` garantit que deux commandes identiques de
   * suite sont bien reçues deux fois.
   */
  async _sendNavigationWebCommand(champs) {
    this._navWebSeq += 1;
    await this._envoyerConsigne("navigation web, commande", {
      navigationWebCommandeType: champs.type,
      navigationWebCommandeX: champs.xNorm ?? null,
      navigationWebCommandeY: champs.yNorm ?? null,
      navigationWebCommandeXFin: champs.xFinNorm ?? null,
      navigationWebCommandeYFin: champs.yFinNorm ?? null,
      navigationWebCommandeZoom: champs.zoom ?? null,
      navigationWebCommandeTexte: champs.texte ?? null,
      navigationWebCommandeUrl: champs.url ?? null,
      navigationWebCommandeSeq: this._navWebSeq,
    });
  }

  async navigateWeb(url) {
    return this._sendNavigationWebCommand({ type: "navigate", url });
  }

  async tapWeb(xNorm, yNorm) {
    return this._sendNavigationWebCommand({ type: "tap", xNorm, yNorm });
  }

  async swipeWeb(xNorm, yNorm, xFinNorm, yFinNorm) {
    return this._sendNavigationWebCommand({ type: "swipe", xNorm, yNorm, xFinNorm, yFinNorm });
  }

  async zoomWeb(direction) {
    return this._sendNavigationWebCommand({ type: "zoom", zoom: direction });
  }

  async typeWeb(texte) {
    return this._sendNavigationWebCommand({ type: "text", texte });
  }

  async backWeb() {
    return this._sendNavigationWebCommand({ type: "back" });
  }

  async forwardWeb() {
    return this._sendNavigationWebCommand({ type: "forward" });
  }

  /** Aperçu JPEG (base64) renvoyé par la tablette après chaque commande. */
  onNavigationWebApercu(callback) { this._navWebApercuCb = callback; }

  /**
   * Signale à la tablette que le proche est dans la même pièce que Jean :
   * son de la tablette entièrement coupé côté Android (volume forcé à zéro,
   * voir WebRtcCallEngine.sameRoomMode) et micro de la tablette coupé aussi
   * — sans quoi la voix du proche lui revient en écho avec une seconde de
   * décalage. Le texte, lui, continue d'être affiché — c'est même souvent la
   * seule raison d'appeler depuis la pièce d'à côté ou depuis le fauteuil
   * voisin.
   *
   * SEULE la voix du proche est coupée ICI, à la source : `track.enabled =
   * false` sur la piste AUDIO uniquement. La vidéo n'est pas touchée — rien
   * n'empêche Jean de voir le proche assis à côté de lui, seulement de
   * l'entendre deux fois.
   *
   * `track.enabled = false` coupe l'ENVOI sans renégociation — exactement
   * le mécanisme déjà utilisé pour le micro côté tablette (voir
   * localAudioTrack.setEnabled). La piste existe toujours, elle cesse
   * seulement de transporter du son ; la réactiver au décochage suffit à
   * tout reprendre, sans reconstruire la connexion.
   */
  async setSameRoomMode(enabled) {
    const audioTrack = this._localStream && this._localStream.getAudioTracks()[0];
    if (audioTrack) audioTrack.enabled = !enabled;
    return this._envoyerConsigne("nous sommes dans la même pièce", { sameRoomMode: enabled });
  }

  /** Résumé lisible des métriques vidéo temps réel (résolution, fps, pertes). */
  async getStatsSummary() {
    if (!this._pc) return "";
    const stats = await this._pc.getStats();
    let videoLine = "";
    stats.forEach((report) => {
      if (report.type === "inbound-rtp" && report.kind === "video") {
        videoLine = `🎥 ${report.frameWidth ?? "?"}x${report.frameHeight ?? "?"}@${Math.round(report.framesPerSecond ?? 0)}fps pertes=${report.packetsLost ?? "?"}`;
      }
    });
    return videoLine;
  }

  /**
   * Règle à distance le volume avec lequel Jean entend le proche sur la
   * tablette (voir core/WebRtcCallEngine.kt : AudioTrack.setVolume côté
   * Android). 1 = volume normal, 0 = muet, >1 = amplifié.
   */
  async setRemoteVolume(volume) {
    if (!this._callDocRef) {
      // Dit plutôt qu'avalé. Un curseur qu'on bouge hors appel n'a rien à
      // régler, mais c'est aussi ce qu'on verrait si la référence d'appel
      // avait été perdue en cours de route — et c'était l'une des hypothèses
      // à éliminer quand le curseur ne faisait rien.
      console.warn("[engine] Volume ignoré : aucun appel en cours");
      return;
    }
    // L'échec était avalé par un catch vide, ici comme ailleurs. Une écriture
    // Firestore refusée ne laissait alors strictement aucune trace, ni à
    // l'écran ni dans la console : le curseur paraissait sans effet, et rien
    // ne permettait de distinguer « la consigne n'est pas partie » de « elle
    // est partie et la tablette n'en a rien fait ». Ce sont pourtant deux
    // pannes opposées.
    await this._callDocRef
      .update({ remoteVolume: volume })
      .catch((e) => console.warn("[engine] Volume non transmis :", e));
  }

  /**
   * Force la connexion immédiate côté tablette, sans attendre la fin du
   * décompte (bouton "Se connecter maintenant" côté PWA). La tablette
   * écoute ce champ (voir core/WebRtcCallEngine.listenForForceConnect) et
   * saute directement à la vidéo dès qu'il passe à true.
   */
  async forceConnect() {
    await this._envoyerConsigne("connexion immédiate", { forceConnectRequested: true });
  }

  /**
   * Les journées d'usage publiées par la tablette (voir
   * DeviceStatusReporter.publishUsage) — une par jour, la plus récente
   * d'abord. Lecture ponctuelle et non écoute permanente : ces documents ne
   * changent qu'au signe de vie, toutes les cinq minutes, et un abonnement
   * coûterait une lecture facturée à chaque écriture pour rien.
   */
  async readUsageDays(deviceId, days = 8) {
    if (!this._available) return [];
    // ═══ AUCUNE REQUÊTE : LES DOCUMENTS SONT DEMANDÉS PAR LEUR NOM ═══
    //
    // Cette lecture passait par orderBy(documentId(), "desc"), et Firestore
    // exigeait un index pour ça. Tant qu'il n'était pas construit, la section
    // ne montrait rien — et cette dépendance aurait dû être recréée à la main
    // dans tout nouveau projet, à commencer par l'environnement de validation
    // prévu sur la seconde tablette.
    //
    // Or la tablette nomme chaque document par sa date (voir
    // DeviceStatusReporter.publishUsage : document(today.toString())). Les noms
    // sont donc calculables ici, et on les demande directement. Pas de requête,
    // pas d'index, pas de tri côté serveur.
    //
    // C'est aussi ce qui rend inoffensive une sous-collection qui grossit d'un
    // document par jour sans jamais être élaguée : on n'en liste jamais le
    // contenu, on ne demande que les journées qu'on veut voir.
    const aujourdhui = new Date();
    const noms = Array.from({ length: days }, (_, décalage) => {
      const jour = new Date(aujourdhui);
      jour.setDate(jour.getDate() - décalage);
      // Format ISO local, et non toISOString() qui bascule en UTC : passé
      // minuit en heure d'été, il désignerait la veille et la journée en cours
      // manquerait à l'appel.
      return `${jour.getFullYear()}-${String(jour.getMonth() + 1).padStart(2, "0")}-${String(jour.getDate()).padStart(2, "0")}`;
    });

    const collection = this._db.collection("devices").doc(deviceId).collection("usage");
    const documents = await Promise.all(
      noms.map((nom) => collection.doc(nom).get().catch(() => null))
    );
    return documents
      .filter((doc) => doc && doc.exists)
      .map((doc) => ({ date: doc.id, ...doc.data() }));
  }

  /**
   * Demande à la tablette de se relancer ou de redémarrer.
   *
   * L'identifiant unique est ce qui empêche la boucle : un champ « redémarre »
   * resterait vrai après le redémarrage et relancerait l'appareil sans fin. La
   * tablette n'exécute que si l'identifiant diffère du dernier exécuté (voir
   * DeviceStatusReporter.applyRemoteCommand).
   */
  async sendDeviceCommand(deviceId, command) {
    if (!this._available) return;
    await this._db.collection("devices").doc(deviceId).set({
      command,
      commandId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    }, { merge: true });
  }

  /**
   * Réglages de transcription de la tablette, portés par le document
   * d'appareil et non par celui d'un appel : le moteur des appels doit
   * pouvoir changer alors que personne n'appelle, et la bascule doit survivre
   * au raccroché (voir DeviceStatusReporter.applyTranscriptionSettings côté
   * Android). La pièce n'en fait plus partie : elle n'a plus qu'un moteur
   * possible, la reconnaissance Android, fixée dans le code (voir
   * AdminConfig.roomEngine) plutôt que réglée ici.
   *
   * callback({ callTranscriptionEngine, ... }) — rappelé à chaque écriture
   * sur le document, donc aussi à chaque signe de vie de la tablette.
   */
  watchDeviceSettings(deviceId, callback) {
    if (!this._available) return () => {};
    if (this._unsubscribeDeviceDoc) this._unsubscribeDeviceDoc();
    this._unsubscribeDeviceDoc = this._db
      .collection("devices")
      .doc(deviceId)
      .onSnapshot(
        (snapshot) => callback(snapshot.data() || {}),
        (error) => console.warn("[RealCallEngine] Lecture des réglages tablette impossible :", error)
      );
    return this._unsubscribeDeviceDoc;
  }

  /**
   * Écrit un réglage de transcription. `merge` et non `update` : le document
   * d'appareil n'existe pas encore tant que la tablette n'a pas envoyé son
   * premier signe de vie, et un update échouerait alors silencieusement.
   */
  async setDeviceSetting(deviceId, field, value) {
    if (!this._available) return;
    await this._db
      .collection("devices")
      .doc(deviceId)
      .set({ [field]: value }, { merge: true });
  }

  /**
   * Plusieurs réglages en une seule écriture — pour des champs qui n'ont de
   * sens qu'ensemble (voir messagePublicPublier dans app.js : texte, auteur
   * et expiration du mot public). Écrits séparément via [setDeviceSetting],
   * la tablette aurait pu lire le nouveau texte avec l'ancienne expiration
   * pendant l'instant qui sépare les deux écritures.
   */
  async setDeviceSettings(deviceId, fields) {
    if (!this._available) return;
    await this._db
      .collection("devices")
      .doc(deviceId)
      .set(fields, { merge: true });
  }

  /**
   * Les morceaux de la trace de reconnaissance, dans l'ordre.
   *
   * Chiffrés : cette méthode ne fait que les rapporter, le déchiffrement est
   * l'affaire de l'interface, qui seule détient la clé.
   *
   * Le tri se fait sur l'entier et non sur l'identifiant de document : Firestore
   * ordonne les identifiants comme des chaînes, ce qui placerait le morceau 10
   * entre le 1 et le 2. Une trace remontée dans le désordre se déchiffre
   * pourtant sans erreur — chaque morceau est autonome — et le défaut ne se
   * verrait qu'à la lecture du texte, beaucoup plus tard.
   */
  async readTraceChunks(deviceId) {
    if (!this._available) return [];
    const traces = await this._db
      .collection("devices").doc(deviceId).collection("traces")
      .get();
    if (traces.empty) return [];
    // Une seule trace est conservée côté tablette ; on prend la plus récente
    // si jamais un effacement n'avait pas abouti.
    const latest = traces.docs.sort((a, b) => (a.id < b.id ? 1 : -1))[0];
    const chunks = await latest.ref.collection("chunks").get();
    const ordered = chunks.docs
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map((doc) => doc.data().data)
      .filter(Boolean);
    // On s'en tient au nombre annoncé par l'index, et on ne prend pas ce qui
    // traîne dans la sous-collection. La tablette republie la trace en cours
    // au même endroit à intervalle régulier : si une publication tardive
    // comptait moins de morceaux que la précédente, les surnuméraires
    // resteraient là, se déchiffreraient sans erreur — chaque morceau est
    // autonome — et rajouteraient silencieusement du texte périmé à la fin.
    const announced = latest.data().chunks;
    return typeof announced === "number" ? ordered.slice(0, announced) : ordered;
  }

  /**
   * Le journal technique de la visiophonie, en clair (voir CallTrace côté
   * Android). Rend null si la tablette n'en a encore jamais publié.
   *
   * Aucune clé ici, et rien à déchiffrer : ce journal ne contient pas de
   * parole, seulement des niveaux, des états et des compteurs.
   */
  async readCallLog(deviceId) {
    if (!this._available) return null;
    const diag = this._db.collection("devices").doc(deviceId).collection("diag");
    // Les deux d'un coup : le journal courant, et celui qu'un processus mort
    // pendant un appel a laissé derrière lui (voir CallTrace côté Android).
    // C'est ce second qui porte le plantage — le premier ne contient alors que
    // le redémarrage qui a suivi.
    const [courant, précédent] = await Promise.all([
      diag.doc("journal-appel").get(),
      diag.doc("journal-precedent").get().catch(() => null),
    ]);
    if (!courant.exists && !(précédent && précédent.exists)) return null;
    const lire = (d) =>
      d && d.exists ? { text: d.data().texte || "", at: d.data().at || null } : null;
    return { ...(lire(courant) || { text: "", at: null }), précédent: lire(précédent) };
  }

  async cancelCall() {
    // Invalide toute exécution de startCall() encore en cours (voir
    // isStale() dans startCall) : sans ça, Annuler pendant la préparation
    // de l'appel (caméra, offre, écriture Firestore) n'avait aucun effet
    // visible tant que la connexion n'avait pas déjà eu lieu — l'exécution
    // en cours continuait en arrière-plan et refaisait sonner Jean.
    this._callGeneration++;
    this._raccrochéLocalement = true;
    const écrit = await this._envoyerConsigne("raccrocher", { status: "ended" });

    // ═══ ATTENDRE QUE LA TABLETTE AIT REÇU, PAS SEULEMENT ÉCRIT ═══
    //
    // _teardown() ferme la connexion WebRTC (pc.close()) juste en dessous.
    // La fermer avant que la tablette n'ait reçu ce "ended" lui fait perdre
    // la course : sa propre détection de la coupure ICE peut arriver avant
    // que l'écouteur Firestore ne livre le statut, et elle met alors jusqu'à
    // vingt secondes à conclure elle-même à un abandon — observé en
    // production (journal du 28/10), image figée pendant tout ce temps côté
    // Jean, tablette déclarée occupée en cas de rappel immédiat. La tablette
    // garde un filet pour le cas où cet accusé n'arriverait jamais (voir
    // CallSignalingClient.lireStatutImmédiat côté Android) ; ici, l'attendre
    // évite même d'avoir à s'y fier.
    //
    // Seulement si l'écriture a réussi : si elle a échoué, la tablette n'a
    // de toute façon rien reçu, attendre un accusé qui ne viendra jamais
    // ferait juste perdre trois secondes pour rien.
    if (écrit === true) {
      await new Promise((résoudre) => {
        // Pas d'attente indéfinie : la tablette peut être éteinte, hors
        // ligne, ou une version trop ancienne pour accuser réception.
        const délai = setTimeout(résoudre, 3000);
        this._ackRaccrochéRésoudre = () => {
          clearTimeout(délai);
          résoudre();
        };
      });
    }
    this._teardown();
  }

  _teardown() {
    if (this._countdownInterval) {
      clearInterval(this._countdownInterval);
      this._countdownInterval = null;
    }
    this._hasNotifiedConnected = false;
    this._hasReportedCalleeError = false;
    this._raccrochéLocalement = false;
    this._ackRaccrochéRésoudre = null;
    if (this._unsubscribeCallDoc) this._unsubscribeCallDoc();
    this._unsubscribeCallDoc = null;
    if (this._unsubscribeCalleeCandidates) this._unsubscribeCalleeCandidates();
    this._unsubscribeCalleeCandidates = null;
    // Défensif : la tablette ne republie pas forcément un moteur vide à la
    // fin de l'appel (son propre cleanup() arrête le mint sans repasser par
    // gérerTranscriptionPwa, voir core/WebRtcCallEngine.kt) — sans ce signal
    // synthétique, transcription-pwa.js garderait son micro et sa connexion
    // ouverts après que l'appel s'est terminé ici.
    if (this._lastTranscriptionPwaSessionKey !== null) {
      this._lastTranscriptionPwaSessionKey = null;
      this._transcriptionPwaSessionCb && this._transcriptionPwaSessionCb({ moteur: "", valeur: "", expireAtMs: 0 });
    }
    if (this._localStream) this._localStream.getTracks().forEach((track) => track.stop());
    this._localStream = null;
    if (this._pc) this._pc.close();
    this._pc = null;
    this._callDocRef = null;
    // Une consigne posée pendant un appel qui se termine n'a plus de
    // destinataire. La garder la ferait s'appliquer au DÉBUT du prochain
    // appel, c'est-à-dire longtemps après le geste qui l'a produite — et pour
    // « même pièce », qui coupe tout le son de Jean, ce retard serait une
    // panne muette de plus.
    this._consignesEnAttente = {};
  }
}
