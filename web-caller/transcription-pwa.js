/**
 * Transcription de la voix de l'aidant DANS CE NAVIGATEUR, sur un second
 * flux micro dédié et non dégradé par le traitement vocal de l'appel (écho/
 * bruit/gain), pour une qualité proche d'une dictée — voir
 * docs/architecture-transcription-pwa.md. Remplace, pour la voix de
 * l'aidant, l'ancienne transcription faite côté tablette depuis l'audio
 * WebRTC reçu (restée en place uniquement pour la pièce de Jean).
 *
 * Entièrement piloté par ce que la tablette publie sur le document d'appel
 * (voir TranscriptionPwaMint côté Android) : ce module ne décide jamais
 * lui-même de démarrer — il réagit au jeton/URL reçu via
 * engine.onTranscriptionPwaSession, symétrique à GladiaStreamingTranscriber.kt
 * / AssemblyAiRealtimeTranscriber.kt côté tablette, cette fois en JS.
 *
 * ═══ POURQUOI UN SECOND FLUX MICRO, PAS CELUI DE L'APPEL ═══
 *
 * Le flux de l'appel passe par l'écho-annulation/suppression de bruit/
 * contrôle de gain automatique du navigateur (pensés pour l'oreille, pas
 * pour un moteur de transcription) puis l'encodage Opus à bas débit — c'est
 * cette dégradation qui rendait la transcription d'appel moins bonne qu'une
 * dictée. Un second flux dédié, ces trois réglages désactivés, évite tout
 * ça. Confirmé possible en pratique AVANT d'écrire ce fichier (voir
 * docs/architecture-transcription-pwa.md, §0) : deux flux `getUserMedia`
 * simultanés pendant un vrai appel, sur les deux appareils réels de
 * l'utilisateur (iPad/Safari, Android/Chrome) — la piste de l'appel reste
 * intacte, et le second flux reçoit du son réel, y compris sur Android/
 * Chrome où l'ancienne tentative (API SpeechRecognition du navigateur,
 * jamais utilisée ici) s'était heurtée à un micro accaparé par l'appel.
 *
 * ═══ MOTEUR "navigateur" : EN DEHORS DE CE SCHÉMA, DÉLIBÉRÉMENT ═══
 *
 * Choix explicite de l'administrateur seulement (voir TranscriptionEngineChoice.
 * NAVIGATEUR), jamais via AUTO : la reconnaissance native du navigateur
 * (SpeechRecognition / webkitSpeechRecognition) gère SON PROPRE micro en
 * interne — impossible de lui donner le flux dédié ci-dessus — donc ce
 * moteur-ci n'ouvre ni second getUserMedia, ni AudioWorklet, ni WebSocket
 * (voir démarrerNavigateur). Gratuite. Confirmée fonctionnelle sur iPad/
 * Safari en situation réelle (contrairement à une première hypothèse écrite
 * ici qui la disait absente de Safari/iOS — fausse, corrigée après un test
 * réel). Un premier essai sur Android/Chrome, lui, n'a rien donné du tout —
 * cause identifiée : continuous=true, qui cesse d'émettre le moindre
 * évènement sur Android après le premier énoncé (voir
 * lancerReconnaissanceNavigateur) ; corrigé, pas encore revérifié sur
 * l'appareil qui a montré le problème. La seule tentative antérieure avec
 * l'API SpeechRecognition (voir paragraphe ci-dessus) datait d'avant
 * l'architecture à flux dédié et avait été abandonnée pour micro accaparé ;
 * cette fois le flux de l'appel ne passe plus du tout par getUserMedia côté
 * aidant (voir WebRtcCallEngine.gérerTranscriptionPwa côté tablette), donc
 * ce n'était probablement pas la cause ici — mais ça reste à surveiller si
 * le nouveau test échoue à nouveau.
 */
(function () {
  // ---- Constantes, mêmes valeurs que côté Android (Pcm16, les deux
  // transcripteurs Kotlin) pour rester au même protocole ----
  const FREQUENCE_CIBLE_HZ = 16000;
  // 100 ms à 16 kHz mono 16 bits : même seuil que GladiaStreamingTranscriber/
  // AssemblyAiRealtimeTranscriber côté tablette.
  const MIN_OCTETS_AVANT_ENVOI = 3200;
  // 2 secondes : de quoi couvrir la négociation de session Gladia sans
  // perdre le début d'une phrase (voir GladiaStreamingTranscriber.
  // PRE_CONNECT_MAX_BYTES), pas plus pour ne pas gonfler la mémoire si la
  // connexion n'aboutit jamais.
  const RESERVE_AVANT_CONNEXION_MAX_OCTETS = 64000;
  const DELAI_RECONNEXION_MS = 3000;
  // Même esprit qu'envoyerCadrageThrottlé (app.js) pour le cadrage de
  // recueil : écrire à chaque segment reçu, pas à chaque lettre.
  const TEXTE_THROTTLE_MS = 200;

  const AUDIO_WORKLET_SUPPORTE = !!(window.AudioContext || window.webkitAudioContext) && !!window.AudioWorkletNode;

  /**
   * Reconnaît les formules qu'un moteur Whisper (Gladia) invente sur du
   * silence — port direct de core/SpeechHallucinations.kt, mêmes formules,
   * même règle (un énoncé n'est écarté que si sa TOTALITÉ en est une,
   * jamais un mot isolé au milieu d'une vraie phrase). AssemblyAI n'est pas
   * concerné (v3 n'est pas un modèle Whisper) — voir ce fichier Kotlin pour
   * le détail du raisonnement.
   */
  const SpeechHallucinationsJs = (function () {
    const phrasesBrutes = [
      "Merci.",
      "Merci beaucoup.",
      "Merci à tous.",
      "Merci à tous et à bientôt.",
      "Merci de votre attention.",
      "Merci d'avoir regardé cette vidéo.",
      "Merci d'avoir regardé cette vidéo !",
      "Merci d'avoir regardé.",
      "Abonnez-vous !",
      "N'oubliez pas de vous abonner !",
      "Sous-titres réalisés par la communauté d'Amara.org",
      "Sous-titres réalisés para la communauté d'Amara.org",
      "Sous-titrage Société Radio-Canada",
      "Sous-titrage ST' 501",
      "❤️ par SousTitreur.com",
      "Générique",
      "Musique",
    ];

    function normaliser(texte) {
      const sansAccents = texte.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      let résultat = "";
      let espaceEnAttente = false;
      for (const caractère of sansAccents) {
        if (/[a-z0-9]/i.test(caractère)) {
          if (espaceEnAttente && résultat.length > 0) résultat += " ";
          espaceEnAttente = false;
          résultat += caractère.toLowerCase();
        } else {
          espaceEnAttente = true;
        }
      }
      return résultat;
    }

    const phrases = phrasesBrutes
      .map(normaliser)
      .filter((p) => p.length > 0)
      .sort((a, b) => b.length - a.length);

    function sedécomposeEnFormulesConnues(normalisé) {
      const atteignable = new Array(normalisé.length + 1).fill(false);
      atteignable[0] = true;
      for (let début = 0; début < normalisé.length; début++) {
        if (!atteignable[début]) continue;
        for (const phrase of phrases) {
          if (!normalisé.startsWith(phrase, début)) continue;
          const fin = début + phrase.length;
          if (fin === normalisé.length) atteignable[fin] = true;
          else if (normalisé[fin] === " ") atteignable[fin + 1] = true;
        }
      }
      return atteignable[normalisé.length];
    }

    return {
      isPureHallucination(texte) {
        const n = normaliser(texte);
        if (!n) return false;
        return sedécomposeEnFormulesConnues(n);
      },
    };
  })();

  /**
   * Tourne dans le thread audio (AudioWorkletGlobalScope), hors du thread
   * principal — voir docs/architecture-transcription-pwa.md §2.3 :
   * `AudioWorkletNode`, pas `ScriptProcessorNode` (dépréciée, utilisée
   * seulement dans le prototype de test jetable, jamais ici). Moyenne les
   * canaux puis rééchantillonne par fenêtres moyennées vers 16 kHz — même
   * algorithme que Pcm16.kt côté Android (voir ce fichier pour le
   * raisonnement : un filtre passe-bas grossier plutôt qu'un simple point
   * prélevé un sur N, qui laisserait le repliement spectral transformer
   * sifflantes et claquements en bruit au milieu des voyelles).
   *
   * Chargé depuis une URL blob (et non un fichier séparé) : son code vit
   * dans CE fichier, déjà suffixé ?v=<commit> par scripts/prepare_pwa.py —
   * un fichier à part n'aurait pas eu ce même anti-cache.
   */
  const CODE_SOURCE_WORKLET = `
class TranscriptionPwaProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._cible = ${FREQUENCE_CIBLE_HZ};
    this._tampon = [];
    this._tailleVoulue = Math.ceil((${MIN_OCTETS_AVANT_ENVOI} / 2) * sampleRate / this._cible);
  }
  process(entrées) {
    const entrée = entrées[0];
    if (!entrée || entrée.length === 0 || !entrée[0]) return true;
    const trames = entrée[0].length;
    for (let i = 0; i < trames; i++) {
      let somme = 0;
      for (let c = 0; c < entrée.length; c++) somme += entrée[c][i];
      this._tampon.push(somme / entrée.length);
    }
    if (this._tampon.length >= this._tailleVoulue) {
      const brut = this._tampon;
      this._tampon = [];
      const pcm = this._réechantillonner(brut);
      if (pcm.length > 0) this.port.postMessage(pcm.buffer, [pcm.buffer]);
    }
    return true;
  }
  _réechantillonner(brut) {
    const ratio = sampleRate / this._cible;
    if (ratio === 1) return this._versInt16(brut);
    const nbSorties = Math.floor(brut.length / ratio);
    if (nbSorties <= 0) return new Int16Array(0);
    const sortie = new Int16Array(nbSorties);
    for (let i = 0; i < sortie.length; i++) {
      const début = Math.floor(i * ratio);
      const fin = Math.min(Math.floor((i + 1) * ratio), brut.length);
      if (fin <= début) {
        sortie[i] = this._borner(brut[Math.min(début, brut.length - 1)]);
        continue;
      }
      let somme = 0;
      for (let s = début; s < fin; s++) somme += brut[s];
      sortie[i] = this._borner(somme / (fin - début));
    }
    return sortie;
  }
  _versInt16(brut) {
    const sortie = new Int16Array(brut.length);
    for (let i = 0; i < brut.length; i++) sortie[i] = this._borner(brut[i]);
    return sortie;
  }
  _borner(v) {
    const c = Math.max(-1, Math.min(1, v));
    return c < 0 ? c * 32768 : c * 32767;
  }
}
registerProcessor("transcription-pwa-processor", TranscriptionPwaProcessor);
`;

  let urlModuleWorklet = null;
  async function assurerWorkletChargé(contexteAudio) {
    if (!urlModuleWorklet) {
      const blob = new Blob([CODE_SOURCE_WORKLET], { type: "application/javascript" });
      urlModuleWorklet = URL.createObjectURL(blob);
    }
    await contexteAudio.audioWorklet.addModule(urlModuleWorklet);
  }

  // ---- État de la connexion en cours --------------------------------------
  let flux = null;
  let contexteAudio = null;
  let nœudWorklet = null;
  let socket = null;
  let reconnaissanceNavigateur = null; // instance SpeechRecognition en cours, moteur "navigateur" seulement
  let moteurActuel = "";
  let dernièreSession = null; // { moteur, valeur, expireAtMs } le plus récent connu, même pendant une connexion déjà ouverte
  let connexionEnCours = false; // une tentative/connexion nous appartient, du premier getUserMedia à l'arrêt complet
  let fermetureVoulue = false; // true pendant qu'ARRÊTER ferme nous-mêmes (pas une coupure à traiter/relancer)
  let connectéeSignalée = false;
  let tamponAvantConnexion = [];
  let octetsAvantConnexion = 0;

  // ---- Texte reçu → republié vers la tablette, throttlé (voir
  // envoyerCadrageThrottlé, app.js, même esprit) ---------------------------
  let minuterieTexte = null;
  let texteEnAttente = false;
  let dernierTexte = "";
  let dernierEstFinal = false;

  function republierTexte(texte, estFinal) {
    dernierTexte = texte;
    dernierEstFinal = estFinal;
    if (minuterieTexte) {
      texteEnAttente = true;
      return;
    }
    envoyerTexteMaintenant();
    minuterieTexte = setTimeout(() => {
      minuterieTexte = null;
      if (texteEnAttente) {
        texteEnAttente = false;
        envoyerTexteMaintenant();
      }
    }, TEXTE_THROTTLE_MS);
  }
  function envoyerTexteMaintenant() {
    engine.publierTranscriptionPwaTexte(dernierTexte, dernierEstFinal);
  }

  function signalerConnectée(valeur) {
    if (valeur === connectéeSignalée) return;
    connectéeSignalée = valeur;
    engine.publierTranscriptionPwaConnectee(valeur);
  }

  // Clé de stockage, lue par app.js (renderTranscriptionDiagnostic) pour
  // l'afficher dans le panneau admin — voir démarrerNavigateur,
  // lancerReconnaissanceNavigateur. N'existe que pour le moteur
  // "navigateur" : Gladia/AssemblyAI ont déjà leur propre canal de
  // diagnostic, posé côté tablette (signaling.reportCaptionDebug), que ce
  // moteur-ci n'a pas puisque rien n'est minté côté tablette pour lui (voir
  // TranscriptionPwaMint.mint) — ce navigateur est la seule source qui sait
  // ce qui lui arrive.
  const CLÉ_DIAGNOSTIC_NAVIGATEUR = "transcriptionPwaNavigateurDiagnostic";
  function signalerDiagnosticNavigateur(message) {
    console.warn("[TranscriptionPwa]", message);
    try {
      localStorage.setItem(CLÉ_DIAGNOSTIC_NAVIGATEUR, message + " (" + new Date().toLocaleTimeString("fr-FR") + ")");
    } catch (e) {}
  }

  function construireUrlWebSocket(session) {
    if (session.moteur === "gladia") {
      // Déjà une URL wss:// complète et authentifiée (voir
      // TranscriptionPwaMint.mintGladia côté tablette) — rien à y ajouter.
      return session.valeur;
    }
    if (session.moteur === "assemblyai") {
      // Un navigateur ne peut pas poser d'en-tête sur une poignée de main
      // WebSocket (contrairement à OkHttp côté tablette) : le jeton part en
      // paramètre d'URL, comme le prévoit la documentation AssemblyAI
      // (temporary-tokens).
      //
      // end_of_turn_confidence_threshold/min_turn_silence/max_turn_silence :
      // mêmes valeurs et même raisonnement que
      // AssemblyAiRealtimeTranscriber.kt côté tablette (une voix âgée ou un
      // proche qui parle lentement ne doit pas se faire couper un mot encore
      // en cours de reconnaissance sur une simple pause).
      return "wss://streaming.assemblyai.com/v3/ws?sample_rate=" + FREQUENCE_CIBLE_HZ +
        "&encoding=pcm_s16le&speech_model=universal-streaming-multilingual" +
        "&end_of_turn_confidence_threshold=1&min_turn_silence=1000&max_turn_silence=2000" +
        "&token=" + encodeURIComponent(session.valeur);
    }
    return null;
  }

  function messageTerminaison(moteur) {
    if (moteur === "assemblyai") return JSON.stringify({ type: "Terminate" });
    if (moteur === "gladia") return JSON.stringify({ type: "stop_recording" });
    return null;
  }

  /** Même lecture que GladiaStreamingTranscriber.onMessage / AssemblyAiRealtimeTranscriber.onMessage, en JS. */
  function traiterMessage(moteur, texteBrut) {
    let json;
    try {
      json = JSON.parse(texteBrut);
    } catch (e) {
      console.warn("[TranscriptionPwa] message illisible :", texteBrut);
      return;
    }
    if (moteur === "assemblyai") {
      // "Begin"/"Termination" ignorés, comme côté Android — seul "Turn"
      // porte du texte.
      if (json.type !== "Turn") return;
      const transcript = json.transcript;
      if (typeof transcript === "string" && transcript.trim()) {
        republierTexte(transcript, !!json.end_of_turn);
      }
      return;
    }
    if (moteur === "gladia") {
      const type = String(json.type || "");
      if (type.toLowerCase().includes("error") || json.error) {
        console.warn("[TranscriptionPwa] Gladia refuse :", texteBrut);
        return;
      }
      if (type !== "transcript") return;
      const données = json.data;
      const énoncé = données && données.utterance && données.utterance.text;
      if (typeof énoncé === "string" && énoncé.trim()) {
        // Filtré avant d'être compté comme une transcription — voir
        // SpeechHallucinationsJs, appliqué aux versions provisoires comme
        // aux définitives (sinon le mot apparaît puis disparaît, ce qui se
        // remarque encore plus).
        if (SpeechHallucinationsJs.isPureHallucination(énoncé)) return;
        republierTexte(énoncé, !!(données && données.is_final));
      }
    }
  }

  function envoyerPcm(buffer) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(buffer);
      return;
    }
    // Pas encore connecté : ne concerne en pratique que Gladia (AssemblyAI
    // ouvre la connexion dès réception du jeton, avant tout audio). Même
    // réserve plafonnée qu'en Kotlin (GladiaStreamingTranscriber.accept),
    // pour ne pas perdre le tout début de la phrase pendant la négociation
    // de session, sans gonfler la mémoire si la connexion n'aboutit jamais.
    tamponAvantConnexion.push(buffer);
    octetsAvantConnexion += buffer.byteLength;
    while (octetsAvantConnexion > RESERVE_AVANT_CONNEXION_MAX_OCTETS && tamponAvantConnexion.length > 1) {
      const retiré = tamponAvantConnexion.shift();
      octetsAvantConnexion -= retiré.byteLength;
    }
  }

  function ouvrirSocket(session) {
    const url = construireUrlWebSocket(session);
    if (!url) {
      console.error("[TranscriptionPwa] moteur inconnu reçu de la tablette :", session.moteur);
      arrêter();
      return;
    }
    moteurActuel = session.moteur;
    fermetureVoulue = false;
    socket = new WebSocket(url);
    socket.onopen = () => {
      signalerConnectée(true);
      const enRéserve = tamponAvantConnexion;
      tamponAvantConnexion = [];
      octetsAvantConnexion = 0;
      enRéserve.forEach((b) => socket.send(b));
    };
    socket.onmessage = (évt) => traiterMessage(moteurActuel, évt.data);
    socket.onerror = (évt) => console.warn("[TranscriptionPwa] erreur WebSocket :", évt);
    socket.onclose = () => gérerFermetureSocket();
  }

  function gérerFermetureSocket() {
    signalerConnectée(false);
    socket = null;
    if (fermetureVoulue) return; // arrêt voulu par nous : rien à relancer
    if (!dernièreSession || !dernièreSession.moteur) return; // la tablette a déjà coupé la fonction entre-temps
    // Coupure inattendue en cours d'appel : nouvelle tentative avec la
    // session la plus fraîche connue. Pour AssemblyAI, un jeton renouvelé
    // peut être arrivé entre-temps (voir WebRtcCallEngine.
    // gérerTranscriptionPwa côté Android, qui en remint un avant expiration
    // tant que la fonction reste active). Pour Gladia, c'est la MÊME URL
    // (mintée une seule fois, voir TranscriptionPwaMint) — si la session a
    // réellement expiré côté serveur, cette tentative échouera à son tour,
    // et rien ne la relancera avant une nouvelle action sur les sous-titres
    // (voir docs/architecture-transcription-pwa.md, §3 : secours assumé, pas
    // résolu plus loin ici).
    console.warn("[TranscriptionPwa] connexion coupée, nouvelle tentative dans " + (DELAI_RECONNEXION_MS / 1000) + "s");
    setTimeout(() => {
      if (fermetureVoulue || !dernièreSession || !dernièreSession.moteur) return;
      ouvrirSocket(dernièreSession);
    }, DELAI_RECONNEXION_MS);
  }

  function nettoyerMicro() {
    if (nœudWorklet) {
      try { nœudWorklet.disconnect(); } catch (e) {}
      nœudWorklet = null;
    }
    if (contexteAudio) {
      try { contexteAudio.close(); } catch (e) {}
      contexteAudio = null;
    }
    if (flux) {
      flux.getTracks().forEach((piste) => piste.stop());
      flux = null;
    }
  }

  /**
   * Démarre la reconnaissance native du navigateur — voir le commentaire de
   * tête, §"navigateur". Aucun getUserMedia/AudioWorklet/WebSocket ici :
   * l'API gère tout elle-même, y compris son propre micro.
   */
  function démarrerNavigateur() {
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
      signalerDiagnosticNavigateur("reconnaissance du navigateur indisponible dans ce navigateur (API absente) — transcription PWA inactive pour cet appel.");
      return;
    }
    connexionEnCours = true;
    fermetureVoulue = false;
    moteurActuel = "navigateur";
    signalerDiagnosticNavigateur("démarrage demandé");
    lancerReconnaissanceNavigateur();
  }

  /**
   * Un énoncé à la fois, continuous=false volontairement — PAS true.
   *
   * Constaté sur appareil réel : fonctionne sur iPad/Safari mais rien du
   * tout sur Android/Chrome avec continuous=true (aucun texte, aucune
   * erreur visible). Plusieurs sources indépendantes (forums, liste de
   * diffusion W3C, utilisateurs de bibliothèques tierces) rapportent le
   * même blocage sur Android Chrome : continuous=true cesse d'émettre le
   * moindre évènement après le tout premier énoncé, sans erreur. Safari
   * n'a pas ce défaut (implémentation différente). On recrée le même effet
   * « une phrase à la fois » nous-mêmes, à la main, via onend qui relance
   * — ce que Chrome fait de toute façon tout seul après chaque phrase même
   * en continuous=true (voir l'ancien commentaire ici), donc continuous=
   * false ne change rien pour l'usage normal, seulement pour ce blocage
   * Android. CONSTATÉ INSUFFISANT sur le même appareil Android (toujours
   * rien) — la cause réelle de ce côté-là reste inconnue (voir
   * signalerDiagnosticNavigateur : seul moyen de la voir sans brancher
   * l'appareil).
   */
  function lancerReconnaissanceNavigateur() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new Ctor();
    reconnaissanceNavigateur = r;
    r.lang = "fr-FR";
    r.continuous = false;
    r.interimResults = true;
    // Dernier texte vu pour CET énoncé (avant un nouveau new Ctor()) et si un
    // résultat déjà marqué final a déjà été republié pour lui — voir onend,
    // qui force la finalisation si ce n'est pas déjà fait.
    let dernierTexteÉnoncé = "";
    let déjàFinalisé = false;
    r.onstart = () => {
      signalerConnectée(true);
      signalerDiagnosticNavigateur("en écoute");
    };
    r.onresult = (évt) => {
      for (let i = évt.resultIndex; i < évt.results.length; i++) {
        const résultat = évt.results[i];
        const texte = résultat[0] && résultat[0].transcript;
        if (typeof texte !== "string" || !texte.trim()) continue;
        dernierTexteÉnoncé = texte;
        if (résultat.isFinal) déjàFinalisé = true;
        republierTexte(texte, !!résultat.isFinal);
      }
    };
    r.onerror = (évt) => {
      // "no-speech"/"aborted" : la fin normale d'un énoncé ou de notre
      // propre arrêt, pas une panne — seules les autres valent un
      // diagnostic (voir la liste du spec Web Speech API).
      if (évt.error !== "no-speech" && évt.error !== "aborted") {
        signalerDiagnosticNavigateur("erreur reconnaissance navigateur : " + évt.error);
      }
      if (évt.error === "not-allowed" || évt.error === "service-not-allowed") {
        // Micro refusé : s'acharner redemanderait la permission en boucle,
        // bien pire que de rester muet pour cet appel.
        fermetureVoulue = true;
      }
    };
    r.onend = () => {
      // Forcé plutôt que de se fier uniquement à isFinal : constaté en
      // pratique qu'un énoncé peut se terminer (onend) sans qu'aucun de ses
      // résultats n'ait jamais porté isFinal=true selon l'appareil/version —
      // sans ce filet, ce texte ne rejoint JAMAIS « committed » côté
      // tablette (voir RollingCaptionZone.submit), et la ligne précédente
      // est effacée par la suivante au lieu de s'accumuler. Chaque session
      // SpeechRecognition est de toute façon un énoncé fermé (continuous=
      // false) : à sa fin, il n'y a plus rien d'autre à attendre pour lui.
      if (!déjàFinalisé && dernierTexteÉnoncé.trim()) {
        republierTexte(dernierTexteÉnoncé, true);
      }
      signalerConnectée(false);
      if (fermetureVoulue || !connexionEnCours || moteurActuel !== "navigateur") return;
      setTimeout(() => {
        if (fermetureVoulue || !connexionEnCours || moteurActuel !== "navigateur") return;
        lancerReconnaissanceNavigateur();
      }, 200);
    };
    try {
      r.start();
    } catch (e) {
      signalerDiagnosticNavigateur("échec du démarrage : " + e);
    }
  }

  function arrêterNavigateur() {
    if (reconnaissanceNavigateur) {
      try { reconnaissanceNavigateur.stop(); } catch (e) {}
    }
    reconnaissanceNavigateur = null;
    signalerConnectée(false);
    moteurActuel = "";
    connexionEnCours = false;
  }

  async function démarrer(session) {
    if (session.moteur === "navigateur") {
      démarrerNavigateur();
      return;
    }
    if (!AUDIO_WORKLET_SUPPORTE) {
      console.error("[TranscriptionPwa] AudioWorklet indisponible dans ce navigateur — transcription PWA inactive pour cet appel.");
      return;
    }
    connexionEnCours = true;
    try {
      // Mêmes trois réglages, et EXACTEMENT ces trois-là : vérifiés en
      // pratique pendant un vrai appel sur les deux appareils réels de
      // l'utilisateur avant d'écrire ce fichier (voir
      // docs/architecture-transcription-pwa.md §0) — à ne pas « durcir »
      // sans un nouveau test réel sur iPad ET Android.
      flux = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      connexionEnCours = false;
      console.error("[TranscriptionPwa] Impossible d'ouvrir le second micro dédié (" + (e.name || e) + ") — transcription PWA inactive pour cet appel.", e);
      return;
    }
    try {
      contexteAudio = new (window.AudioContext || window.webkitAudioContext)();
      await assurerWorkletChargé(contexteAudio);
      const source = contexteAudio.createMediaStreamSource(flux);
      nœudWorklet = new AudioWorkletNode(contexteAudio, "transcription-pwa-processor");
      nœudWorklet.port.onmessage = (évt) => envoyerPcm(évt.data);
      // Un AudioWorkletNode a besoin d'être relié jusqu'à la destination
      // pour que process() continue d'être appelé dans toutes les versions
      // de navigateur — un gain à zéro garantit qu'aucun son n'est
      // audible, même si l'implémentation laissait passer l'entrée.
      const silence = contexteAudio.createGain();
      silence.gain.value = 0;
      source.connect(nœudWorklet);
      nœudWorklet.connect(silence);
      silence.connect(contexteAudio.destination);
    } catch (e) {
      console.error("[TranscriptionPwa] Capture audio (AudioWorklet) impossible — transcription PWA inactive pour cet appel.", e);
      nettoyerMicro();
      connexionEnCours = false;
      return;
    }
    ouvrirSocket(session);
  }

  function arrêter() {
    fermetureVoulue = true;
    if (moteurActuel === "navigateur") {
      arrêterNavigateur();
      return;
    }
    if (socket) {
      const message = messageTerminaison(moteurActuel);
      // Annonce la fin plutôt que de couper net : sans elle, le service
      // garde la session ouverte jusqu'à son propre délai d'expiration, et
      // la facture jusque-là (même raisonnement que GladiaStreamingTranscriber.stop/
      // AssemblyAiRealtimeTranscriber.stop côté tablette).
      try {
        if (message && socket.readyState === WebSocket.OPEN) socket.send(message);
      } catch (e) {}
      try { socket.close(1000); } catch (e) {}
      socket = null;
    }
    signalerConnectée(false);
    nettoyerMicro();
    moteurActuel = "";
    connexionEnCours = false;
    tamponAvantConnexion = [];
    octetsAvantConnexion = 0;
  }

  /**
   * Appelé à chaque publication de la tablette (voir
   * engine.onTranscriptionPwaSession) — y compris un simple renouvellement
   * de jeton AssemblyAI pendant qu'une connexion tourne déjà, auquel cas il
   * n'y a rien à faire d'autre que mémoriser la valeur la plus fraîche pour
   * une éventuelle reconnexion (voir gérerFermetureSocket).
   */
  function gérerNouvelleSession(session) {
    dernièreSession = session;
    if (!session.moteur) {
      if (connexionEnCours) arrêter();
      return;
    }
    if (!connexionEnCours) {
      démarrer(session);
      return;
    }
    // Déjà connecté(e)/en cours de connexion : seule une bascule de MOTEUR
    // force une reconnexion — ne devrait arriver qu'avant toute connexion
    // établie (TranscriptionPwaMint résout le secours Gladia→AssemblyAI côté
    // tablette avant de publier quoi que ce soit, donc le moteur publié ne
    // change jamais une fois la connexion ouverte en usage normal).
    if (session.moteur !== moteurActuel) {
      arrêter();
      démarrer(session);
    }
  }

  if (typeof engine !== "undefined" && engine.onTranscriptionPwaSession) {
    engine.onTranscriptionPwaSession(gérerNouvelleSession);
  } else {
    console.warn("[TranscriptionPwa] engine.onTranscriptionPwaSession indisponible — module inactif.");
  }
})();
