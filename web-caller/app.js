/**
 * Point d'entrée du PWA appelant. Câblage UI uniquement : le contrat
 * CallEngine est dans call-engine.js, l'implémentation WebRTC réelle dans
 * webrtc-engine.js (voir ces fichiers, chargés avant celui-ci dans index.html).
 */

// ═══════════════════════════════════════════════════════════════════════════
// TROIS GARDE-FOUS, POSÉS AVANT TOUT LE RESTE
//
// Ce fichier câble une soixantaine de commandes, les unes après les autres,
// au chargement de la page. En JavaScript, une seule exception dans ce
// câblage interrompt TOUT ce qui suit — silencieusement pour qui regarde
// l'écran : la page s'affiche normalement, les boutons sont là, et la moitié
// d'entre eux ne répond plus.
//
// Ce n'est pas une crainte théorique. Les commandes du panneau ⚙️ de la
// famille — « même pièce », « écrire ce qui se dit dans la pièce » — étaient
// câblées aux lignes 1592 et 1626, c'est-à-dire DERRIÈRE tout le panneau
// d'administration ajouté au fil de la semaine. Chaque outil de diagnostic
// que j'ajoutais à la fin du fichier se plaçait entre Jean et les commandes
// que sa famille utilise.
//
// Et une cause suffisait à déclencher ça sans qu'aucun code soit fautif : le
// navigateur du proche pouvait servir un index.html en cache avec un app.js
// à jour. Un identifiant absent, `document.getElementById` rend null, et la
// première commande qui s'y accroche fait tomber toutes les suivantes.
//
//   elementMalPresent — recense ce qui manque au lieu de rendre null en
//     silence ;
//   on()             — câble une commande, et si elle est absente le signale
//     et passe à la suivante au lieu d'interrompre la page ;
//   bloc()           — isole un morceau de câblage : ce qui échoue dedans
//     n'emporte plus ce qui vient après.
//
// Aucun des trois ne répare quoi que ce soit. Ils font que la panne se voie,
// et qu'elle reste locale. C'est la même règle que CallTrace.guard côté
// tablette, et elle vient de la même leçon, répétée quatre fois cette
// semaine : un échec muet coûte plus cher que la panne qu'il cache.
// ═══════════════════════════════════════════════════════════════════════════

const élémentsManquants = [];
const blocsEnPanne = [];

/** Comme getElementById, mais retient ce qui manque au lieu de l'oublier. */
function el(id) {
  const trouvé = document.getElementById(id);
  if (!trouvé) élémentsManquants.push(id);
  return trouvé;
}

/**
 * Câble une commande. Si l'élément n'existe pas, le dit et continue.
 *
 * La clé est celle de `els`, pas l'identifiant HTML : c'est `els` qui sait
 * déjà faire la correspondance, et la faire deux fois la ferait diverger.
 */
function on(clé, événement, gestionnaire) {
  const cible = els[clé];
  if (!cible) {
    blocsEnPanne.push(`commande « ${clé} » absente de la page`);
    console.error(`[Câblage] Élément introuvable : ${clé}`);
    return;
  }
  cible.addEventListener(événement, gestionnaire);
}

/** Isole un morceau de câblage : ce qui échoue dedans n'emporte pas la suite. */
function bloc(nom, action) {
  try {
    action();
  } catch (e) {
    blocsEnPanne.push(`${nom} : ${e.message}`);
    console.error(`[Câblage] ${nom} a échoué :`, e);
  }
}

/**
 * Dit à l'écran que la page est incomplète, et ce qu'il faut faire.
 *
 * Sans ça, une page à moitié câblée est indiscernable d'une page qui marche
 * jusqu'à ce qu'on touche la commande morte — au pire moment, c'est-à-dire
 * pendant l'appel.
 */
/**
 * Le bandeau qui coiffe la page, hors du flux.
 *
 * ═══ POURQUOI UN CONTENEUR EN POSITION FIXE ═══
 *
 * `body` est une boîte flexible qui centre `#app`. Un bandeau simplement
 * ajouté au début du corps devient donc un ÉLÉMENT FLEXIBLE de plus, posé
 * À CÔTÉ du contenu : il s'affichait sur la gauche et rétrécissait toute la
 * page. Une position fixe le retire complètement du flux — il ne peut plus
 * disputer sa place à quoi que ce soit.
 *
 * Un seul conteneur pour tous les bandeaux, et non un par message : il peut
 * y en avoir deux à la fois (banc d'essai + consigne refusée), et deux
 * éléments fixes indépendants se poseraient l'un sur l'autre.
 *
 * Le contenu est ensuite décalé de la hauteur réelle du conteneur, mesurée
 * et non devinée : elle dépend du nombre de bandeaux et de la largeur de
 * l'écran, où un même texte tient sur une ou trois lignes.
 */
function conteneurDesBandeaux() {
  let conteneur = document.getElementById("banners");
  if (!conteneur) {
    conteneur = document.createElement("div");
    conteneur.id = "banners";
    document.body.prepend(conteneur);
  }
  return conteneur;
}

function ajusterDecalageDesBandeaux() {
  const conteneur = document.getElementById("banners");
  const hauteur = conteneur ? conteneur.offsetHeight : 0;
  document.body.style.paddingTop = hauteur ? `${hauteur}px` : "";
}

// La hauteur change avec la largeur de l'écran (un texte qui passait sur une
// ligne en passe sur trois en portrait) et à la rotation du téléphone.
window.addEventListener("resize", ajusterDecalageDesBandeaux);

function signalerPageIncomplète() {
  if (!élémentsManquants.length && !blocsEnPanne.length) return;
  const bandeau = document.createElement("p");
  bandeau.className = "wiring-warning";
  bandeau.textContent =
    "⚠️ Cette page n'est pas complètement chargée : certaines commandes ne " +
    "répondront pas. Fermez l'onglet et rouvrez-le pour recharger.";
  conteneurDesBandeaux().append(bandeau);
  ajusterDecalageDesBandeaux();
  console.error("[Câblage] Éléments absents :", élémentsManquants);
  console.error("[Câblage] Blocs en panne :", blocsEnPanne);
}

bloc("version affichée", () => {
  el("pwaVersion").textContent = `v. ${window.PWA_VERSION || "?"}`;
});

/**
 * Dit, en permanence et en grand, qu'on est sur le banc d'essai.
 *
 * ═══ POURQUOI UN BANDEAU ET PAS UNE MENTION DISCRÈTE ═══
 *
 * Les deux PWA sont identiques au pixel près. La seule chose qui les
 * distingue est l'adresse, que personne ne relit après avoir mis un raccourci
 * sur son écran d'accueil. Or les deux confusions possibles coûtent cher :
 * régler la tablette de Jean en croyant essayer, ou chercher une demi-heure
 * pourquoi un appel n'aboutit pas sur une tablette qui n'écoute pas la même
 * boîte aux lettres.
 *
 * Rien n'est ajouté côté production : chez Jean, l'absence de bandeau EST
 * l'information. Un bandeau « production » finirait par ne plus se lire, et
 * son absence un jour de panne ne se remarquerait pas.
 */
/**
 * Porte d'entrée du PWA, quand l'administrateur en a posé une.
 *
 * ═══ CE QU'ELLE ARRÊTE, ET CE QU'ELLE N'ARRÊTE PAS ═══
 *
 * Un téléphone prêté, un enfant, un visiteur, une adresse retrouvée dans un
 * historique. C'est un besoin réel, et c'est ce qu'elle traite.
 *
 * Elle n'arrête PAS quelqu'un de déterminé. Ce PWA est un site statique : sa
 * configuration Firebase est lisible dans le code de la page, et les règles
 * Firestore de ce projet laissent lire et écrire quiconque connaît l'adresse.
 * On peut donc parler à la base sans jamais passer par cette page. La vraie
 * protection des données est dans les règles, pas ici — et il ne faut pas
 * faire dire à cette porte autre chose que ce qu'elle fait.
 *
 * ═══ POURQUOI ON MÉMORISE L'EMPREINTE VALIDÉE, ET PAS UN SIMPLE « OUVERT » ═══
 *
 * Retenir « ce téléphone a le droit » rendrait le mot de passe irrévocable :
 * l'administrateur pourrait le changer sans que rien ne se reverrouille.
 * On retient l'empreinte qui a été validée ; le jour où la tablette en publie
 * une autre, elles ne correspondent plus et la porte se referme d'elle-même.
 *
 * ═══ ET POURQUOI COUPER LE RÉSEAU NE L'OUVRE PAS ═══
 *
 * L'empreinte vient du signe de vie de la tablette, donc du réseau. Une porte
 * qui ne se fermerait qu'en présence de cette information s'ouvrirait en mode
 * avion. On retient donc localement qu'un mot de passe EXISTE, dès la
 * première fois qu'on l'apprend : à partir de là, la porte s'affiche même
 * sans réseau, et se valide contre l'empreinte mémorisée.
 */
const ACCÈS_MÉMOIRE = "seniorvisio_acces_valide";
const ACCÈS_CONNU = "seniorvisio_acces_exige";

let empreinteDAccès = null;

function empreinteValidéeLocalement() {
  try {
    return localStorage.getItem(ACCÈS_MÉMOIRE);
  } catch (e) {
    return null;
  }
}

function appliquerEmpreinteDAccès(empreinte) {
  empreinteDAccès = empreinte;
  try {
    if (empreinte) localStorage.setItem(ACCÈS_CONNU, empreinte);
    else localStorage.removeItem(ACCÈS_CONNU);
  } catch (e) {
    // Navigation privée, stockage refusé : la porte fonctionnera quand même,
    // elle redemandera simplement le mot de passe à chaque ouverture.
  }
  if (!empreinte) {
    fermerLaPorte();
    return;
  }
  if (empreinteValidéeLocalement() !== empreinte) ouvrirLaPorte();
}

function fermerLaPorte() {
  document.getElementById("accessGate")?.remove();
  document.body.classList.remove("verrouille");
}

function ouvrirLaPorte() {
  if (document.getElementById("accessGate")) return;
  const porte = document.createElement("div");
  porte.id = "accessGate";
  porte.innerHTML = `
    <div class="access-box">
      <h2>Appeler Jean</h2>
      <p class="hint">Cette application est protégée. Demandez le mot de passe à la personne qui s'occupe de la tablette.</p>
      <input type="password" id="accessInput" autocomplete="current-password" placeholder="Mot de passe">
      <button id="accessButton">Entrer</button>
      <p class="hint" id="accessStatus"></p>
    </div>`;
  document.body.appendChild(porte);
  document.body.classList.add("verrouille");

  const champ = porte.querySelector("#accessInput");
  const statut = porte.querySelector("#accessStatus");
  const tenter = async () => {
    const saisi = champ.value.trim();
    if (!saisi) return;
    const attendue = empreinteDAccès || (() => {
      try { return localStorage.getItem(ACCÈS_CONNU); } catch (e) { return null; }
    })();
    if (!attendue) {
      statut.textContent = "Impossible de vérifier pour l'instant. Réessayez dans un instant.";
      return;
    }
    try {
      if ((await sha256Hex(saisi)) !== attendue) {
        statut.textContent = "Mot de passe incorrect.";
        champ.value = "";
        return;
      }
    } catch (e) {
      statut.textContent = "Vérification impossible sur cette page (connexion non sécurisée ?).";
      return;
    }
    try { localStorage.setItem(ACCÈS_MÉMOIRE, attendue); } catch (e) { /* voir plus haut */ }
    fermerLaPorte();
  };
  porte.querySelector("#accessButton").addEventListener("click", tenter);
  champ.addEventListener("keydown", (e) => { if (e.key === "Enter") tenter(); });
  champ.focus();
}

// Au chargement, AVANT que la tablette ait donné signe de vie : si ce
// téléphone a déjà appris qu'un mot de passe existe, la porte se dresse tout
// de suite. Sans ça, le contenu serait visible une seconde — et resterait
// visible pour toujours en coupant le réseau.
bloc("porte d'entrée", () => {
  let connue = null;
  try { connue = localStorage.getItem(ACCÈS_CONNU); } catch (e) { connue = null; }
  if (connue && empreinteValidéeLocalement() !== connue) {
    empreinteDAccès = connue;
    ouvrirLaPorte();
  }
});

bloc("bandeau d'environnement", () => {
  const env = window.SENIORVISIO_ENV;
  if (!env || env.name === "production") return;
  const bandeau = document.createElement("p");
  bandeau.className = "env-banner";
  bandeau.textContent =
    `🧪 BANC D'ESSAI — cette page appelle la tablette de test (${env.deviceDocId}), ` +
    "pas celle de Jean.";
  conteneurDesBandeaux().append(bandeau);
  ajusterDecalageDesBandeaux();
  document.title = `[TEST] ${document.title}`;
});

// --- Paramètres, alignés avec AdminConfig côté Android ---
const CONFIG = {
  targetDeviceId: "jean-tablette-01", // non utilisé par le signaling Firestore (un seul foyer), gardé pour usage futur multi-tablette
  // Document d'état de la tablette dans Firestore : signe de vie, batterie,
  // version installée, et réglages de transcription pilotés d'ici. Doit rester
  // identique à DEVICE_DOC_PATH dans core/DeviceStatusReporter.kt.
  // Repli explicite sur la production si environment.js manque : ce fichier
  // est ajouté au déploiement, et une page mise en cache avant son arrivée
  // doit continuer de fonctionner (voir environment.js).
  deviceDocId: (window.SENIORVISIO_ENV && window.SENIORVISIO_ENV.deviceDocId) || "jean_tablet",
  callerName: "Un proche",
};

// --- Réglages mémorisés d'un appel à l'autre (volume, taille de texte...) ---
// Stockés dans ce navigateur uniquement (localStorage) : chaque proche qui
// appelle depuis son propre téléphone garde ses propres réglages préférés,
// plutôt qu'un réglage partagé côté tablette qui écraserait les préférences
// des autres appelants.
const SETTINGS_STORAGE_KEY = "seniorvisio_caller_settings";
// ═══ LA PAGE SIMPLIFIÉE DONNÉE AUX PROCHES ═══
//
// Un PARAMÈTRE D'ADRESSE, et non une seconde page. Une page dupliquée aurait
// divergé de l'originale au premier correctif : c'est exactement ce qui est
// arrivé entre l'écran d'accueil et l'écran d'appel de la tablette, deux fois,
// et qui a coûté une journée à remettre d'aplomb.
//
//     …/Seniorvisio/?mode=proches   la vue visio, sans réglages ni admin
//     …/Seniorvisio/?mode=aidant    encore plus nu : un bouton, l'appel, raccrocher
//     …/Seniorvisio/?mode=complet   rétablit tout
//
// MÉMORISÉ, et ce n'est pas du confort. Le manifeste déclare
// start_url "./index.html" : un proche qui installe le raccourci sur son écran
// d'accueil rouvrirait l'application SANS le paramètre, donc avec les réglages
// de retour. Le mode doit survivre à cette perte.
//
// D'où aussi « complet » : sans porte de sortie, le navigateur de
// l'administrateur resterait simplifié pour toujours, et il faudrait vider les
// données du site pour en ressortir — sur un téléphone, personne ne trouve.
const MODE_STORAGE_KEY = "seniorvisio_mode_affichage";
const MODES_VALIDES = ["proches", "aidant", "complet"];

function modeAffichage() {
  let demandé = null;
  try {
    demandé = new URLSearchParams(location.search).get("mode");
  } catch (e) {
    demandé = null;
  }
  try {
    if (MODES_VALIDES.includes(demandé)) {
      localStorage.setItem(MODE_STORAGE_KEY, demandé);
      return demandé;
    }
    return localStorage.getItem(MODE_STORAGE_KEY) || "complet";
  } catch (e) {
    // Navigation privée, stockage refusé : on rend ce que l'adresse demande, et
    // à défaut la page entière. Le repli ne doit jamais RETIRER une commande à
    // quelqu'un qui n'a rien demandé.
    return demandé || "complet";
  }
}

// Posé sur <body> plutôt qu'en masquant chaque bouton : une classe ne peut pas
// buter sur un élément absent, là où document.getElementById rend null et fait
// tomber tout le câblage qui suit (voir l'en-tête de ce fichier).
document.body.classList.toggle("mode-proches", modeAffichage() === "proches");
document.body.classList.toggle("mode-aidant", modeAffichage() === "aidant");

const DEFAULT_SETTINGS = {
  volume: 100,
  captionEnabled: false,
  selfPreview: false,
  // « Nous sommes dans la même pièce ». Faux par défaut, et ce défaut compte :
  // un réglage illisible ou absent doit rendre le son à Jean, jamais le lui
  // retirer. Voir appliquerMemePiece pour la mention affichée au rétablissement.
  sameRoom: false,
};

// --- Identité de l'appelant, mémorisée dans ce navigateur uniquement ---
// Volontairement séparée des réglages d'appel ci-dessus : elle se renseigne
// sur l'écran d'attente, avant tout appel, alors que les réglages se règlent
// pendant l'appel avec un autre bouton. Chaque proche a la sienne sur son
// propre téléphone — pas de compte à créer, pas d'annuaire partagé à tenir.
//
// La photo est redimensionnée avant d'être mémorisée : une photo brute de
// téléphone dépasserait à elle seule la limite de 1 Mio d'un document
// Firestore une fois encodée en base64.
const IDENTITY_STORAGE_KEY = "seniorvisio_caller_identity";
const IDENTITY_PHOTO_MAX_SIDE = 800;
const IDENTITY_PHOTO_QUALITY = 0.72;

function loadIdentity() {
  try {
    const raw = localStorage.getItem(IDENTITY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

/**
 * Redimensionne la photo choisie et renvoie du base64 brut (sans préfixe
 * "data:"), format attendu tel quel par la tablette
 * (IncomingCallActivity.showCallerPhoto décode directement en Base64).
 * Proportions conservées : le cadrage final est fait côté tablette, en plein
 * écran.
 *
 * Constaté en usage réel : l'appel suivant échouait après le choix de
 * certaines photos, systématiquement les plus lourdes (JPEG haute résolution
 * tout droit sortis de l'appareil photo, plusieurs mégaoctets). L'ancienne
 * version lisait le fichier en base64 (FileReader.readAsDataURL) AVANT de le
 * décoder en image : pour une photo de 8 Mo, ça veut dire ~11 Mo de texte en
 * mémoire en plus de l'image décodée, ce qui suffit à mettre certains
 * navigateurs mobiles sous pression mémoire au point de couper l'accès
 * caméra/micro du site. createObjectURL référence le fichier directement,
 * sans jamais construire ce texte intermédiaire.
 */
function resizeToBase64(file, maxSide = IDENTITY_PHOTO_MAX_SIDE, quality = IDENTITY_PHOTO_QUALITY) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    const cleanup = () => URL.revokeObjectURL(objectUrl);
    image.onerror = () => {
      cleanup();
      reject(new Error("Ce fichier n'est pas une image lisible"));
    };
    image.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality).split(",")[1]);
      } catch (e) {
        reject(e);
      } finally {
        cleanup();
      }
    };
    image.src = objectUrl;
  });
}

function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const saved = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    // ═══ UN VOLUME À ZÉRO NE SE MÉMORISE JAMAIS ═══
    //
    // Couper le son est un geste d'appel, pas une préférence. Personne ne
    // décide « à l'avenir, Jean n'entendra rien » — on baisse le curseur à
    // fond une fois, pour une raison du moment, et on raccroche.
    //
    // Mémorisé, ce zéro rouvrait l'appel suivant en silence : le document
    // d'appel était créé avec remoteVolume = 0, la tablette obéissait
    // parfaitement, et rien nulle part ne disait pourquoi Jean n'entendait
    // plus rien. Des jours de recherche du côté de la tablette, alors que la
    // consigne de silence partait d'ici.
    //
    // C'est exactement la faute déjà corrigée sur la coupure micro — quelques
    // lignes plus bas, avec le même commentaire — et sur pendingMicMuted côté
    // Android. Une consigne d'appel qui survit à l'appel, trois fois de suite,
    // au même endroit de la même chaîne.
    if (!(saved.volume > 0)) saved.volume = DEFAULT_SETTINGS.volume;
    return saved;
  } catch (e) {
    return null;
  }
}

function currentSettingsFromUi() {
  return {
    volume: Number(els.volumeSlider.value),
    captionEnabled: els.captionToggle.checked,
    selfPreview: els.selfPreviewToggle.checked,
    sameRoom: els.sameRoomToggle.checked,
  };
}

// ═══ MÉMORISÉ TOUT SEUL, SANS BOUTON À TROUVER ═══
//
// Les réglages n'étaient retenus que si le proche pensait à appuyer sur
// « Mémoriser ces réglages ». Personne n'y pense : on coche une case pendant
// l'appel, on raccroche, et au suivant tout est revenu à zéro. Un réglage
// qu'il faut penser à enregistrer est un réglage qui ne se souvient jamais.
//
// Enveloppé : localStorage lève en navigation privée sur certains navigateurs,
// et une exception ici tomberait au milieu d'un appel, sur un geste anodin.
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettingsFromUi()));
  } catch (e) {
    console.warn("[Réglages] Mémorisation impossible :", e);
  }
}

async function applySettingsToUi(settings) {
  els.volumeSlider.value = settings.volume;
  els.captionToggle.checked = settings.captionEnabled;
  els.selfPreviewToggle.checked = settings.selfPreview;
  // Les effets, et pas seulement la coche — voir appliquerMemePiece. Appelée
  // même quand le réglage est faux : c'est elle qui rend le curseur de volume
  // et réaffiche « écouter la pièce » après un appel où il était vrai.
  //
  // ATTENDUE : appliquerMemePiece décide de l'état du curseur d'après le
  // retour des consignes. Sans await, l'appel partirait avant que cet état
  // soit connu, et la mention affichée pourrait démentir la case une fraction
  // de seconde plus tard.
  await appliquerMemePiece(!!settings.sameRoom, { mémorisé: true });
}

// --- Câblage UI ---
const engine = new RealCallEngine(FIREBASE_CONFIG);

const els = {
  speechTraceToggle: el("speechTraceToggle"),
  speechTraceState: el("speechTraceState"),
  speechTraceKey: el("speechTraceKey"),
  speechTraceDownload: el("speechTraceDownload"),
  speechTraceResult: el("speechTraceResult"),
  callLogRefresh: el("callLogRefresh"),
  callLogText: el("callLogText"),
  callLogCopy: el("callLogCopy"),
  callLogDownload: el("callLogDownload"),
  callLogStatus: el("callLogStatus"),
  idle: el("stateIdle"),
  calling: el("stateCalling"),
  blocked: el("stateBlocked"),
  connected: el("stateConnected"),
  callButton: el("callButton"),
  sousTitresButton: el("sousTitresButton"),
  cancelButton: el("cancelButton"),
  countdownBar: el("countdownBar"),
  policeSelect: el("policeSelect"),
  handoffReturnSlider: el("handoffReturnSlider"),
  galeriePreferee: el("galeriePreferee"),
  galeriePrefereeStatut: el("galeriePrefereeStatut"),
  cadencePhotos: el("cadencePhotos"),
  cadencePhotosValeur: el("cadencePhotosValeur"),
  cadencePhotosStatut: el("cadencePhotosStatut"),
  retryButton: el("retryButton"),
  blockedMessage: el("blockedMessage"),
  hangupButton: el("hangupButton"),
  paneVideo: el("paneVideo"),
  paneSettings: el("paneSettings"),
  switchCameraButton: el("switchCameraButton"),
  openSettingsButton: el("openSettingsButton"),
  rememberSettingsButton: el("rememberSettingsButton"),
  callStats: el("callStats"),
  volumeSlider: el("volumeSlider"),
  volumeWarning: el("volumeWarning"),
  captionToggle: el("captionToggle"),
  captionStatus: el("captionStatus"),
  tabletMicMuteToggle: el("tabletMicMuteToggle"),
  sameRoomToggle: el("sameRoomToggle"),
  sameRoomStatus: el("sameRoomStatus"),
  sameRoomReminder: el("sameRoomReminder"),
  selfPreviewToggle: el("selfPreviewToggle"),
  bureauDistantToggle: el("bureauDistantToggle"),
  openNavigationWebButton: el("openNavigationWebButton"),
  jeanNavigationWeb: el("jeanNavigationWeb"),
  navigationWebApercu: el("navigationWebApercu"),
  remoteVideoNavPip: el("remoteVideoNavPip"),
  navWebViewport: el("navWebViewport"),
  navWebBackButton: el("navWebBackButton"),
  navWebForwardButton: el("navWebForwardButton"),
  navWebAddress: el("navWebAddress"),
  navWebZoomOutButton: el("navWebZoomOutButton"),
  navWebZoomInButton: el("navWebZoomInButton"),
  navWebPanModeButton: el("navWebPanModeButton"),
  navWebKeyboardButton: el("navWebKeyboardButton"),
  navWebKeyboardBar: el("navWebKeyboardBar"),
  navWebKeyboardInput: el("navWebKeyboardInput"),
  navWebKeyboardSendButton: el("navWebKeyboardSendButton"),
  scrollSpeedSlider: el("scrollSpeedSlider"),
  captionLinesSlider: el("captionLinesSlider"),
  captionClearDelaySlider: el("captionClearDelaySlider"),
  micToRoomControl: el("micToRoomControl"),
  micToRoomToggle: el("micToRoomToggle"),
  micToRoomStatus: el("micToRoomStatus"),
  openAdminIdleButton: el("openAdminIdleButton"),
  openAdminCallButton: el("openAdminCallButton"),
  adminOverlay: el("adminOverlay"),
  adminLock: el("adminLock"),
  adminPanel: el("adminPanel"),
  adminPinInput: el("adminPinInput"),
  adminUnlockButton: el("adminUnlockButton"),
  adminCancelButton: el("adminCancelButton"),
  adminCloseButton: el("adminCloseButton"),
  adminLockStatus: el("adminLockStatus"),
  micToRoomBanner: el("micToRoomBanner"),
  micToRoomBackButton: el("micToRoomBackButton"),
  callingHint: el("callingHint"),
  countdownFill: el("countdownFill"),
  countdownText: el("countdownText"),
  identityName: el("identityName"),
  identityPhotoInput: el("identityPhotoInput"),
  identityPhotoPreview: el("identityPhotoPreview"),
  identityRights: el("identityRights"),
  saveIdentityButton: el("saveIdentityButton"),
  identityStatus: el("identityStatus"),
  recueilBar: el("recueilBar"),
  recueilChoix: el("recueilChoix"),
  recueilOuvrir: el("recueilOuvrir"),
  recueilNav: el("recueilNav"),
  recueilPrec: el("recueilPrec"),
  recueilSuiv: el("recueilSuiv"),
  recueilCompteur: el("recueilCompteur"),
  recueilFermer: el("recueilFermer"),
  recueilCadrage: el("recueilCadrage"),
  recueilVignettePan: el("recueilVignettePan"),
  recueilCadre: el("recueilCadre"),
  recueilVignettePanImg: el("recueilVignettePanImg"),
  recueilZoomMoins: el("recueilZoomMoins"),
  recueilZoomPlus: el("recueilZoomPlus"),
  recueilAjuster: el("recueilAjuster"),
  recueilLoupe: el("recueilLoupe"),
  recueilPoints: el("recueilPoints"),
  recueilAjouterPoint: el("recueilAjouterPoint"),
  recueilFilmstrip: el("recueilFilmstrip"),
  recueilTitre: el("recueilTitre"),
  recueilFichiers: el("recueilFichiers"),
  recueilDepuisGooglePhotos: el("recueilDepuisGooglePhotos"),
  recueilEnvoyer: el("recueilEnvoyer"),
  recueilStatut: el("recueilStatut"),
  recueilListe: el("recueilListe"),
  messagePublicTexte: el("messagePublicTexte"),
  messagePublicDicter: el("messagePublicDicter"),
  messagePublicBudget: el("messagePublicBudget"),
  messagePublicDuree: el("messagePublicDuree"),
  messagePublicPublier: el("messagePublicPublier"),
  messagePublicStatut: el("messagePublicStatut"),
  messagePublicRetirer: el("messagePublicRetirer"),
  vignetteNom: el("vignetteNom"),
  vignetteFichier: el("vignetteFichier"),
  vignetteEnvoyer: el("vignetteEnvoyer"),
  vignetteStatut: el("vignetteStatut"),
  vignetteListe: el("vignetteListe"),
  callEngineSelect: el("callEngineSelect"),
  engineStatus: el("engineStatus"),
  interligneSlider: el("interligneSlider"),
  blockWakeAtNightToggle: el("blockWakeAtNightToggle"),
  horlogeNumeriqueToggle: el("horlogeNumeriqueToggle"),
  sleepHoursSlider: el("sleepHoursSlider"),
  deviceHealth: el("deviceHealth"),
  transcriptionDiagnostic: el("transcriptionDiagnostic"),
  paidUsage: el("paidUsage"),
  quotaAssemblyaiSlider: el("quotaAssemblyaiSlider"),
  quotaGladiaSlider: el("quotaGladiaSlider"),
  refreshUsageButton: el("refreshUsageButton"),
  usageSummary: el("usageSummary"),
  usageDays: el("usageDays"),
  restartAppButton: el("restartAppButton"),
  rebootDeviceButton: el("rebootDeviceButton"),
  commandStatus: el("commandStatus"),
  careBreakStatus: el("careBreakStatus"),
  careBreakCancelButton: el("careBreakCancelButton"),
  careBreakSince: el("careBreakSince"),
  captionOverflowIndicator: el("captionOverflowIndicator"),
  // Réplique de l'écran de Jean (voir applyScreenLayout / applyScreenState).
  jeanScreen: el("jeanScreen"),
  jeanRoomText: el("jeanRoomText"),
  jeanCallText: el("jeanCallText"),
  jeanRoomBox: el("jeanRoomBox"),
  jeanCallBox: el("jeanCallBox"),
};

let statsInterval = null;

/**
 * Deux fenêtres pendant l'appel, une seule visible à la fois : la vidéo (ce
 * que Jean voit) et les réglages. La vidéo est celle qui s'ouvre à la
 * connexion — pendant la conversation elle-même, les réglages n'ont pas à
 * occuper l'écran.
 *
 * Deux vues plein écran plutôt que deux fenêtres de navigateur : le proche
 * appelle depuis son téléphone, où une seconde fenêtre est au mieux un
 * onglet qu'on ne retrouve pas, au pire un popup bloqué — et surtout, quitter
 * la fenêtre qui porte la vidéo mettrait l'appel WebRTC en arrière-plan.
 */
const PANES = ["paneVideo", "paneSettings"];

function showPane(name) {
  PANES.forEach((pane) => els[pane].classList.toggle("hidden", pane !== name));
  document.body.classList.toggle("video-mode", name === "paneVideo");
}

// État de la présentation de recueil en cours. Déclaré ICI, loin de son
// câblage plus bas, et pas par goût du désordre : showState() y touche pour
// remettre à zéro en fin d'appel. Une déclaration `let` en fin de fichier est
// dans sa zone morte temporelle tant que le fichier n'a pas fini d'être
// évalué — un appel de showState() pendant ce temps lèverait une
// ReferenceError et emporterait tout ce qui suit. C'est exactement le défaut
// que el()/on()/bloc() existent pour empêcher, et il ne coûte rien d'éviter
// d'avoir à s'y fier.
let recueilsPrésentables = [];
let recueilOuvertId = null;
let recueilRang = 0;
/** Voir brancherNavigationWeb : vrai pendant qu'on pilote la page web de Jean. */
let navigationWebActif = false;
// Zoom/pan LOCAUX de l'aperçu (pincement, double-tap) — jamais envoyés à la
// tablette, voir brancherNavigationWeb. modeDistantPan bascule seulement ce
// que fait le PAN À DEUX DOIGTS : local (déplace la vue zoomée, par défaut)
// ou distant (glissement piloté chez Jean, via engine.swipeWeb).
let navWebZoomLocal = 1;
let navWebPanX = 0;
let navWebPanY = 0;
let navWebModeDistantPan = false;

function appliquerTransformNavWeb() {
  const img = els.navigationWebApercu;
  if (!img) return;
  img.style.transform = `translate(${navWebPanX}px, ${navWebPanY}px) scale(${navWebZoomLocal})`;
}

function réinitialiserZoomLocalNavWeb() {
  navWebZoomLocal = 1;
  navWebPanX = 0;
  navWebPanY = 0;
  appliquerTransformNavWeb();
}

function showState(name) {
  ["idle", "calling", "blocked", "connected"].forEach((s) => {
    els[s].classList.toggle("hidden", s !== name);
  });

  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
  if (name === "connected") {
    statsInterval = setInterval(async () => {
      els.callStats.textContent = await engine.getStatsSummary();
    }, 2000);
    showPane("paneVideo");
  } else {
    document.body.classList.remove("video-mode");
    // L'appel est fini : plus rien n'est présenté. Sans cette remise à zéro,
    // le prochain appel s'ouvrirait avec les flèches d'un recueil que la
    // tablette a déjà refermé — le document d'appel précédent est mort avec
    // lui, donc ces flèches n'atteindraient plus rien et échoueraient en
    // silence. On ne demande pas la fermeture à la tablette ici : il n'y a
    // plus de document où l'écrire, et elle a refermé de son côté en même
    // temps que l'écran d'appel.
    recueilOuvertId = null;
    recueilRang = 0;
    renderRecueilNav();
    // Même raison que juste au-dessus pour le recueil : l'appel suivant ne
    // doit pas s'ouvrir avec la navigation web encore affichée, ou pilotée
    // vers un document d'appel qui n'existe plus.
    navigationWebActif = false;
    els.jeanNavigationWeb && els.jeanNavigationWeb.classList.add("hidden");
    els.remoteVideoNavPip && els.remoteVideoNavPip.classList.add("hidden");
    els.navWebKeyboardBar && els.navWebKeyboardBar.classList.add("hidden");
    réinitialiserZoomLocalNavWeb();
  }

  // Le mode « Sous-titres » ne survit pas à la fin de l'appel. Retiré ici et
  // non dans le gestionnaire de « Raccrocher » : l'appel se termine aussi de
  // cinq autres façons — la tablette qui raccroche, un blocage, la perte de
  // la connexion, le silence de cinq minutes, le bouton « Sommeil » de Jean —
  // et toutes passent par ici. Une classe oubliée laisserait l'appel SUIVANT
  // sans vidéo, sans que rien n'explique pourquoi.
  if (name === "idle" || name === "blocked") {
    document.body.classList.remove("mode-sous-titres");
  }
}

/**
 * Met le libellé du bouton en accord avec ce que l'appui va faire.
 *
 * Nommer la caméra VERS laquelle on bascule, et non celle qui filme : un
 * bouton qui affiche l'état courant se lit comme un bouton qui affiche son
 * action, et on appuie en croyant faire l'inverse de ce qui se produit.
 */
function renderCameraButton() {
  if (!els.switchCameraButton) return;
  const versArrière = engine.currentFacingMode() !== "environment";
  els.switchCameraButton.textContent = versArrière ? "🔄 Caméra arrière" : "🔄 Caméra avant";
}

on("switchCameraButton", "click", async () => {
  // Désarmé le temps de la bascule : ouvrir une caméra prend un instant, et
  // deux appuis coup sur coup lanceraient deux demandes concurrentes sur le
  // même objectif — la seconde échouerait, et l'échec porterait sur une
  // bascule que personne n'a demandée.
  els.switchCameraButton.disabled = true;
  try {
    await engine.switchCamera();
  } catch (e) {
    // Cas le plus courant, et parfaitement normal : un appareil qui n'a
    // qu'une caméra. Le dire franchement plutôt que laisser un bouton sans
    // effet — c'est la règle de tout ce fichier depuis les dix catch muets.
    afficherConsigneRefusée("changement de caméra", (e && (e.name || e.message)) || "impossible");
  } finally {
    renderCameraButton();
    els.switchCameraButton.disabled = false;
  }
});

on("openSettingsButton", "click", () => showPane("paneSettings"));
document.querySelectorAll("[data-back-to-video]").forEach((button) => {
  button.addEventListener("click", () => showPane("paneVideo"));
});

/**
 * Dessine la réplique de l'écran de Jean d'après ce que la tablette en dit :
 * proportions réelles de sa dalle, ordre des zones tel que réglé par l'admin,
 * palette claire ou sombre en cours, contenu de la zone d'information.
 *
 * Tout vient de la tablette (voir CallSignalingClient.publishScreenLayout)
 * plutôt que d'être recalculé ici : le proche peut être dans une autre ville
 * (météo différente) et l'ordre des zones n'existe que côté tablette. Le
 * recalculer donnerait une réplique qui diverge, ce qui viderait de son sens
 * l'idée même de lui montrer ce que Jean voit.
 */
function applyScreenLayout(layout) {
  if (layout.aspectRatio) {
    els.jeanScreen.style.aspectRatio = String(layout.aspectRatio);
  }
  els.jeanScreen.classList.toggle("jean-dark", layout.isDark);
  els.jeanScreen.classList.toggle("jean-light", !layout.isDark);

  // La date, la météo et le moment de la journée ne sont plus répliqués :
  // l'écran de Jean cesse de les afficher dès qu'un appel se présente (voir
  // IncomingCallActivity), et une réplique qui montre ce qu'il n'a pas sous
  // les yeux ne réplique rien. La tablette continue de les publier — son
  // écran d'accueil les affiche toujours — simplement, cet écran-ci les
  // ignore.
  //
  // Le réordonnancement des zones disparaît avec elles : les deux pavés de
  // texte sont passés sous la vidéo et portent chacun son étiquette, il n'y
  // avait plus que la zone d'information à réordonner, seule dans son
  // conteneur.

  applyCaptionGeometry(layout);
}

/**
 * Donne aux deux pavés de texte la géométrie réelle mesurée chez Jean : autant
 * de caractères par ligne, autant de lignes.
 *
 * L'unité `ch` vaut la largeur du chiffre zéro de la fonte courante : en fonte
 * à chasse fixe — celle imposée à ces pavés — c'est exactement la largeur d'un
 * caractère quelconque, donc `Nch` tient N caractères, ni plus ni moins. C'est
 * ce qui fait couper les lignes aux mêmes endroits que sur la tablette.
 *
 * Sans valeur publiée (tablette d'une version antérieure), on ne force rien :
 * le pavé reprend la largeur disponible, ce qui reste lisible même si les
 * coupures ne correspondent plus.
 */
function applyCaptionGeometry(layout) {
  const chars = Number(layout.captionCharsPerLine);
  const lines = Number(layout.captionLines);
  [els.jeanRoomText, els.jeanCallText].forEach((element) => {
    element.style.width = Number.isFinite(chars) && chars > 0 ? `${chars}ch` : "";
    // Une hauteur fixée en lignes, et le débordement masqué comme chez Jean :
    // sa zone ne grandit pas non plus, elle fait défiler.
    element.style.height = Number.isFinite(lines) && lines > 0 ? `${lines * 1.35}em` : "";
  });
}


// Repère de silence inséré par la tablette dans le fil de la parole (voir
// SILENCE_MARKER dans RollingCaptionZone.kt). Doit rester identique des deux
// côtés : c'est la seule chose qui les relie.
const SILENCE_MARKER = "<silence>";

// Repères encadrant une parole attribuée à Jean (voir JEAN_OPEN/JEAN_CLOSE dans
// RollingCaptionZone.kt). Contrairement au repère de silence, ils ne
// s'affichent pas : ils commandent un style. La réplique doit montrer ce que
// Jean a sous les yeux, et le retrait de ses propres paroles en fait partie.
const JEAN_OPEN = "<jean>";
const JEAN_CLOSE = "</jean>";

/**
 * Pose le texte de Jean dans la réplique, les marques de silence dans le même
 * style que chez lui — plus petites et en italique. La réplique est censée
 * montrer ce qu'il voit, et le rythme de la parole en fait partie.
 *
 * Construit nœud par nœud plutôt qu'en innerHTML : ce texte sort d'un moteur
 * de reconnaissance vocale, personne ne garantit qu'il ne contiendra jamais
 * quelque chose ressemblant à une balise.
 */
function renderJeanText(element, text) {
  element.textContent = "";
  if (!text) return;

  // Le texte se lit d'un bout à l'autre, en tenant à jour la seule chose qui
  // change : si l'on est ou non à l'intérieur d'une parole de Jean. Un
  // découpage par repère ne suffirait pas — il y en a maintenant trois sortes,
  // dont deux qui s'apparient.
  // Une fermeture qui arrive avant toute ouverture signifie que la tablette a
  // coupé son tampon au milieu d'une parole de Jean (voir
  // trimTextAlreadyScrolledPast) : elle commençait avant ce qu'il en reste. Le
  // même raisonnement est tenu chez Jean, et les deux doivent aboutir au même
  // rendu — c'est toute la promesse de la réplique.
  const firstOpen = text.indexOf(JEAN_OPEN);
  const firstClose = text.indexOf(JEAN_CLOSE);
  let inJean = firstClose >= 0 && (firstOpen < 0 || firstClose < firstOpen);
  let buffer = "";

  const flush = () => {
    if (!buffer) return;
    if (inJean) {
      const dim = document.createElement("span");
      dim.className = "jean-own-speech";
      dim.textContent = buffer;
      element.appendChild(dim);
    } else {
      element.appendChild(document.createTextNode(buffer));
    }
    buffer = "";
  };

  let index = 0;
  while (index < text.length) {
    if (text.startsWith(JEAN_OPEN, index)) {
      flush();
      inJean = true;
      index += JEAN_OPEN.length;
    } else if (text.startsWith(JEAN_CLOSE, index)) {
      flush();
      inJean = false;
      index += JEAN_CLOSE.length;
    } else if (text.startsWith(SILENCE_MARKER, index)) {
      flush();
      const mark = document.createElement("em");
      mark.className = "silence-mark";
      mark.textContent = SILENCE_MARKER;
      element.appendChild(mark);
      index += SILENCE_MARKER.length;
    } else {
      buffer += text[index];
      index += 1;
    }
  }
  flush();
}

/**
 * Affiche dans la réplique exactement le texte que Jean a sous les yeux, au
 * moment où il l'a — pas ce que le proche vient de dire, qui a toujours de
 * l'avance (voir PacedCaptionZone côté tablette).
 */
function applyScreenState(state) {
  const setCaption = (box, textElement, text) => {
    renderJeanText(textElement, text);
    // La fin du texte, pas le début : la zone de Jean défile et lui montre ce
    // qu'il est en train de lire. Afficher le haut du tampon montrerait ce
    // qu'il a lu il y a une minute.
    textElement.scrollTop = textElement.scrollHeight;
    // Un pavé vide disparaît, exactement comme la zone chez Jean : garder un
    // cadre vide donnerait à croire que quelque chose est affiché là-bas.
    box.classList.toggle("hidden", !text);
  };
  setCaption(els.jeanRoomBox, els.jeanRoomText, state.roomText);
  setCaption(els.jeanCallBox, els.jeanCallText, state.callText);

  // Le premier texte d'appel publié par la tablette confirme que le moteur a
  // fini de démarrer (voir renderCaptionStatus).
  if (state.callText && !captionTextSeen) {
    captionTextSeen = true;
    renderCaptionStatus();
  }

  // En dessous d'une demi-seconde, l'écart ne se voit pas : le signaler
  // ferait clignoter un avertissement en permanence pendant une conversation
  // parfaitement normale.
  const lagging = state.lagSeconds > 0.5;
  if (lagging) {
    els.captionOverflowIndicator.textContent =
      `⏳ Jean a encore ${state.lagSeconds.toFixed(0)}s de lecture devant lui, laisse-lui le temps`;
  }
  els.captionOverflowIndicator.classList.toggle("hidden", !lagging);
}

/**
 * Le départ d'un appel, dans ses deux formes.
 *
 * ═══ UNE SEULE FONCTION POUR DEUX BOUTONS ═══
 *
 * « Sous-titres » n'est pas un autre appel : c'est le même, avec le son et
 * l'image éteints du côté de Jean. Tout ce qui suit — la remise à zéro des
 * consignes du dernier appel, la restauration des réglages mémorisés, la
 * réplique de son écran, la photo de l'appelant — vaut mot pour mot dans les
 * deux cas.
 *
 * En faire deux gestionnaires aurait figé la copie du jour où elle a été
 * prise. Ce fichier a déjà payé ce prix : les remises à zéro écrites à un
 * endroit et les réglages mémorisés à un autre se sont annulés pendant des
 * semaines, et personne ne pouvait le voir en lisant l'un des deux.
 *
 * @param sousTitres vrai quand le proche est dans la pièce et veut seulement
 *   que ses paroles s'écrivent sur la tablette.
 */
async function lancerAppel({ sousTitres = false } = {}) {
  const mémorisés = loadSavedSettings() || DEFAULT_SETTINGS;
  // « Même pièce » n'est pas une préférence ici, c'est la définition du mode :
  // le proche EST dans la pièce. Forcé pour cet appel sans toucher à ce qui
  // est mémorisé — il retrouvera ses réglages habituels au prochain appel
  // ordinaire.
  const settings = sousTitres ? { ...mémorisés, sameRoom: true } : mémorisés;
  // La classe commande tout l'habillage (voir style.css) : ni vidéo, ni
  // caméra, ni curseur de volume — il n'y a rien à régler quand rien ne sort
  // du haut-parleur.
  document.body.classList.toggle("mode-sous-titres", sousTitres);
  els.callingHint.textContent = sousTitres
    ? "Vos paroles vont s'écrire sur sa tablette…"
    : "Connexion à sa tablette…";
  els.countdownFill.style.width = "0%";
  els.countdownText.textContent = "";
  // Remis à zéro à chaque appel : un micro resté coupé d'un appel précédent
  // rendrait Jean muet sans que personne ne comprenne pourquoi.
  els.tabletMicMuteToggle.checked = false;
  // « Quelqu'un vient d'entrer dans la chambre » est un fait du moment et non
  // une préférence : celui-là repart à zéro, et n'est pas mémorisé.
  els.micToRoomToggle.checked = false;
  els.micToRoomBanner.classList.add("hidden");
  els.micToRoomStatus.textContent = "";

  // ═══ LES RÉGLAGES MÉMORISÉS SONT POSÉS APRÈS LA REMISE À ZÉRO ═══
  //
  // Et c'est tout le correctif. Ils étaient appliqués en PREMIÈRE ligne de ce
  // gestionnaire, puis quatre lignes plus bas remettaient « même pièce » à
  // faux, rendaient le curseur de volume et réaffichaient « écouter la
  // pièce ». Le réglage était donc restauré puis effacé dans le même geste :
  // même enregistré, il n'aurait jamais survécu d'un appel à l'autre.
  //
  // Ces quatre remises à zéro ne sont pas perdues pour autant — ce sont
  // exactement les effets de appliquerMemePiece(false), qu'applique
  // applySettingsToUi quand le réglage mémorisé est faux. Rien n'est supprimé,
  // tout passe par un seul chemin.
  await applySettingsToUi(settings);
  renderVolumeWarning();

  // L'attente de la transcription recommence à chaque appel : le moteur est
  // arrêté entre deux appels (voir renderCaptionStatus). Après la
  // restauration, pour que l'état affiché soit celui de la case rétablie.
  captionTextSeen = false;
  renderCaptionStatus();
  els.captionOverflowIndicator.classList.add("hidden");
  // La réplique de l'écran de Jean repart vide : les textes du dernier appel
  // ne doivent pas réapparaître le temps que la tablette publie les siens.
  applyScreenState({ roomText: null, callText: null, lagSeconds: 0 });
  showState("calling");
  // Identité renseignée sur l'écran d'attente, sinon repli sur l'ancien
  // comportement : nom générique et capture webcam prise à l'ouverture.
  const identity = loadIdentity() || {};
  await engine.startCall(CONFIG.targetDeviceId, identity.name || CONFIG.callerName, {
    remoteVolume: settings.volume / 100,
    captionModeEnabled: settings.captionEnabled,
    selfPreviewEnabled: settings.selfPreview,
    // ═══ LES DEUX QUI MANQUAIENT ═══
    //
    // Sans elles, le document d'appel naissait avec sameRoomMode=false, et
    // écrasait la case que le proche venait de cocher quatre lignes plus haut.
    // Le journal de la tablette le disait depuis le début :
    //
    //     APPEL consigne même pièce | activé=false microCoupé=false
    //
    // La coupure du micro suit le même réglage : « même pièce » signifie que
    // la tablette ne capte plus rien, sans quoi la voix du proche lui
    // reviendrait en écho depuis la pièce où il se trouve.
    sameRoomMode: !!settings.sameRoom,
    tabletMicMuted: !!settings.sameRoom,
    // ═══ LA TRANSCRIPTION N'EST PAS UNE OPTION DE CE MODE, C'EST LE MODE ═══
    //
    // Elle suit la case mémorisée pour un appel ordinaire. Ici, la laisser
    // suivre produirait exactement ce qu'un proche ne peut pas diagnostiquer :
    // un appel qui se connecte, aucun son, aucune image, et rien qui s'écrit.
    //
    // Même raison pour le mode aidant : pas de case à cocher sur cet écran nu,
    // donc rien qu'un réglage mémorisé puisse suivre — les paroles s'écrivent
    // systématiquement, ou la case qui manque serait un réglage qui ment.
    captionModeEnabled: sousTitres || modeAffichage() === "aidant" ? true : settings.captionEnabled,
    sousTitresMode: sousTitres,
    callerPhotoBase64: identity.photoBase64 || null,
  });
}

on("callButton", "click", () => lancerAppel());

// Le proche est auprès de Jean et veut simplement que ses paroles s'écrivent
// sur la tablette : ni sonnerie, ni vidéo, ni son — Jean l'entend, il est à
// côté. L'écran de Jean ne change pas, le texte se pose par-dessus ses photos.
on("sousTitresButton", "click", () => lancerAppel({ sousTitres: true }));

// Le bouton reste, alors que tout est désormais retenu à chaque changement.
// Le retirer priverait d'un accusé de réception : sans lui, rien ne dit que la
// mémorisation a bien eu lieu, et on ne l'apprend qu'au prochain appel — trop
// tard pour s'en apercevoir, et trop tôt pour faire le lien.
on("rememberSettingsButton", "click", () => {
  saveSettings();
  const original = els.rememberSettingsButton.textContent;
  els.rememberSettingsButton.textContent = "✅ Réglages mémorisés";
  setTimeout(() => {
    els.rememberSettingsButton.textContent = original;
  }, 2000);
});

engine.onCountdown((remaining, total) => {
  els.callingHint.textContent = "L'alerte s'affiche sur sa tablette…";
  els.countdownFill.style.width = `${Math.round((remaining / total) * 100)}%`;
  els.countdownText.textContent =
    remaining > 0 ? `${remaining}s avant connexion automatique` : "Connexion en cours…";
});

/**
 * Dit où en est la transcription, parce qu'elle met du temps à démarrer.
 *
 * ═══ POURQUOI CETTE LIGNE EXISTE ═══
 *
 * Cocher la case ne fait pas apparaître du texte : elle démarre un moteur de
 * reconnaissance vocale sur la tablette — chargement du modèle ou poignée de
 * main avec le service distant — ce qui prend plusieurs secondes.
 *
 * Pendant ce temps, rien ne changeait à l'écran. Le proche en concluait que
 * sa case n'avait rien fait et la décochait, ce qui ARRÊTE le moteur : le
 * geste censé corriger le symptôme le provoquait. « Le toggle ne semble pas
 * marcher » n'était pas une panne, c'était une attente que personne
 * n'annonçait.
 *
 * Et le « ✅ » n'est pas une supposition sur le temps écoulé : il attend que
 * du texte arrive VRAIMENT chez Jean — c'est la tablette qui publie ce
 * qu'elle affiche (voir applyScreenState). Une confirmation posée sur une
 * minuterie aurait menti le jour où le moteur échoue, c'est-à-dire le seul
 * jour où elle compte.
 */
function renderCaptionStatus() {
  if (!els.captionStatus) return;
  if (!els.captionToggle.checked) {
    els.captionStatus.textContent = "";
    return;
  }
  els.captionStatus.textContent = captionTextSeen
    ? "✅ Vos paroles s'affichent chez Jean."
    : "⏳ Démarrage de la transcription… le texte apparaîtra dans quelques secondes.";
}

/** Vrai dès que la tablette a publié du texte d'appel pour l'appel en cours. */
let captionTextSeen = false;

on("captionToggle", "change", () => {
  // Remis à zéro à chaque bascule : rallumer la transcription relance
  // l'attente, et afficher « ✅ » hérité de la fois précédente ferait croire
  // que le texte arrive déjà.
  captionTextSeen = false;
  renderCaptionStatus();
  engine.setCaptionMode(els.captionToggle.checked);
  saveSettings();
});

on("selfPreviewToggle", "change", () => {
  engine.setSelfPreviewMode(els.selfPreviewToggle.checked);
  saveSettings();
});

// Étape 2 seulement (voir docs/architecture-diaporama-galeries.md, §5) : pas
// mémorisé entre appels, contrairement aux autres réglages de cette liste —
// un test qu'on ne veut pas retrouver activé par défaut au prochain appel.
on("bureauDistantToggle", "change", () => {
  engine.setBureauDistantMode(els.bureauDistantToggle.checked);
});

// ═══ NAVIGATION WEB PILOTÉE À DISTANCE ═══
//
// Voir docs/architecture-diaporama-galeries.md (§4.4). Sur l'écran d'appel
// principal, pas dans les réglages (voir openNavigationWebButton dans
// index.html) : contrairement au bureau distant, qui reste un test caché, ce
// bouton-ci est la fonction elle-même.
//
// L'aperçu DEVIENT la zone de pilotage. Taper dessus pilote un tap chez Jean,
// glisser pilote un défilement — jamais de boutons séparés pour ça.
function brancherNavigationWeb() {
  on("openNavigationWebButton", "click", () => {
    navigationWebActif = !navigationWebActif;
    els.jeanNavigationWeb.classList.toggle("hidden", !navigationWebActif);
    els.remoteVideoNavPip.classList.toggle("hidden", !navigationWebActif);
    els.openNavigationWebButton.classList.toggle("active", navigationWebActif);
    if (!navigationWebActif) {
      els.navWebKeyboardBar.classList.add("hidden");
      réinitialiserZoomLocalNavWeb();
    }
    engine.setNavigationWebMode(navigationWebActif);
  });

  on("navWebPanModeButton", "click", () => {
    navWebModeDistantPan = !navWebModeDistantPan;
    els.navWebPanModeButton.textContent = navWebModeDistantPan ? "📡 Sur la tablette" : "🔍 Vue locale";
    els.navWebPanModeButton.classList.toggle("active", navWebModeDistantPan);
  });

  const img = els.navigationWebApercu;
  const viewport = els.navWebViewport;

  function contraindrePanNavWeb() {
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const minX = rect.width * (1 - navWebZoomLocal);
    const minY = rect.height * (1 - navWebZoomLocal);
    navWebPanX = Math.min(0, Math.max(minX, navWebPanX));
    navWebPanY = Math.min(0, Math.max(minY, navWebPanY));
  }

  /**
   * Position normalisée (0..1) d'un point ÉCRAN dans l'image RÉELLEMENT
   * AFFICHÉE chez Jean — en tenant compte à la fois des bandes vides de
   * l'object-fit: contain (décalageX/Y) et du zoom/pan LOCAL appliqué par
   * pincement ou double-tap (navWebPanX/Y/navWebZoomLocal). Toujours
   * calculée depuis le rectangle du CONTENEUR (navWebViewport, jamais
   * transformé), jamais depuis celui de l'image elle-même, qui lui bouge
   * avec le zoom local — sans quoi une coordonnée viserait à côté dès
   * qu'on a zoomé pour mieux voir avant de taper.
   */
  function coordsNormalisées(clientX, clientY) {
    if (!viewport || !img) return null;
    const rect = viewport.getBoundingClientRect();
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || !rect.width || !rect.height) return null;
    const échelle = Math.min(rect.width / nw, rect.height / nh);
    const largeurAffichée = nw * échelle;
    const hauteurAffichée = nh * échelle;
    const décalageX = (rect.width - largeurAffichée) / 2;
    const décalageY = (rect.height - hauteurAffichée) / 2;
    // Position dans la boîte NON transformée du conteneur, avant pan/zoom :
    const localX = (clientX - rect.left - navWebPanX) / navWebZoomLocal;
    const localY = (clientY - rect.top - navWebPanY) / navWebZoomLocal;
    const x = (localX - décalageX) / largeurAffichée;
    const y = (localY - décalageY) / hauteurAffichée;
    if (x < 0 || y < 0 || x > 1 || y > 1) return null;
    return { x, y };
  }

  /**
   * Zoome localement en gardant le point écran (clientX, clientY) fixe sous
   * le doigt. La même formule sert au pincement (appelée à chaque mouvement
   * avec le milieu courant des deux doigts — un milieu qui ne fait que
   * dériver, sans changement de distance, en ressort comme un pan pur) et
   * au double-tap (appelée une fois, avec le point visé). Le clampage qui
   * suit force naturellement pan=0 dès que zoomLocal revient à 1.
   */
  function zoomerAutourNavWeb(clientX, clientY, zNew) {
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const localX = (clientX - rect.left - navWebPanX) / navWebZoomLocal;
    const localY = (clientY - rect.top - navWebPanY) / navWebZoomLocal;
    zNew = Math.min(ZOOM_LOCAL_MAX, Math.max(1, zNew));
    navWebPanX = clientX - rect.left - zNew * localX;
    navWebPanY = clientY - rect.top - zNew * localY;
    navWebZoomLocal = zNew;
    contraindrePanNavWeb();
    appliquerTransformNavWeb();
  }

  const ZOOM_LOCAL_MAX = 6;
  const ZOOM_LOCAL_DOUBLE_TAP = 4;
  const SEUIL_TAP = 0.02;
  const DURÉE_TAP_MS = 500;
  const DÉLAI_DOUBLE_TAP_MS = 280;
  const SEUIL_DOUBLE_TAP_PX = 36;
  const SEUIL_PAN_DISTANT_PX = 14;
  const ATTENTE_NAV_WEB_MAX_MS = 4000;

  let navWebAttenteTimer = null;

  /**
   * Montre que la tablette n'a pas encore répondu au dernier geste envoyé —
   * à appeler juste avant chaque engine.*Web(). Jusqu'à l'aperçu suivant
   * (voir engine.onNavigationWebApercu plus bas dans ce fichier), l'image
   * affichée correspond encore à AVANT ce geste ; sans ce repère, l'attente
   * (WebView qui réagit + capture + JPEG + aller-retour Firestore, souvent
   * une seconde ou deux) se lit comme un geste resté sans effet.
   *
   * Filet de sécurité à ATTENTE_NAV_WEB_MAX_MS : si l'aperçu suivant n'arrive
   * jamais (page qui ne réagit pas, geste perdu, réseau coupé), l'indicateur
   * ne doit pas rester bloqué indéfiniment.
   */
  function signalerAttenteNavWeb() {
    if (!viewport) return;
    viewport.classList.add("waiting");
    clearTimeout(navWebAttenteTimer);
    navWebAttenteTimer = setTimeout(() => viewport.classList.remove("waiting"), ATTENTE_NAV_WEB_MAX_MS);
  }

  /**
   * Le seul repère qui arrive SANS attendre l'aller-retour tablette : un
   * rond qui apparaît exactement où le doigt a touché, et s'efface tout
   * seul. Appelé dès qu'un tap est reconnu, avant même de savoir s'il partira
   * vers la tablette ou s'il n'était que le premier des deux d'un double-tap
   * (voir traiterTapNavWeb) — ce qui compte ici, c'est de confirmer le
   * contact, pas le résultat.
   */
  function afficherRippleNavWeb(clientX, clientY) {
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const point = document.createElement("div");
    point.className = "nav-web-ripple";
    point.style.left = `${clientX - rect.left}px`;
    point.style.top = `${clientY - rect.top}px`;
    point.addEventListener("animationend", () => point.remove());
    viewport.appendChild(point);
  }

  function distanceEntre(p1, p2) { return Math.hypot(p1.x - p2.x, p1.y - p2.y); }
  function milieuEntre(p1, p2) { return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }; }

  if (img && viewport) {
    const pointeurs = new Map(); // pointerId -> {x, y} en coordonnées écran
    let départ1Doigt = null; // tap/glissement À UN DOIGT, toujours piloté chez Jean
    let pincement = null; // { distance, zoomDépart, milieu } au début d'un geste à deux doigts
    let dernierMilieuPanDistant = null; // dernier point envoyé, pour le pan distant par petits pas
    let dernierTap = null; // { x, y, clientX, clientY, t } pour détecter le double-tap
    let simpleTapEnAttente = null; // id du minuteur du tap simple retardé (voir traiterTapNavWeb)

    function traiterTapNavWeb(point) {
      // Confirmation immédiate du contact, avant même de savoir ce que ce
      // tap deviendra (voir afficherRippleNavWeb) : qu'il parte vers la
      // tablette ou qu'il ne soit que le premier des deux d'un double-tap,
      // le doigt a bien touché quelque chose.
      afficherRippleNavWeb(point.clientX, point.clientY);
      // Un tap à un doigt peut être le premier des deux d'un double-tap
      // (zoom local x4) : on retarde son envoi à la tablette pour voir s'il
      // en arrive un second tout près — sans ce délai, un double-tap
      // enverrait AUSSI deux taps inutiles chez Jean, en plus de zoomer ici.
      if (
        dernierTap &&
        Date.now() - dernierTap.t < DÉLAI_DOUBLE_TAP_MS &&
        Math.hypot(point.clientX - dernierTap.clientX, point.clientY - dernierTap.clientY) < SEUIL_DOUBLE_TAP_PX
      ) {
        if (simpleTapEnAttente) { clearTimeout(simpleTapEnAttente); simpleTapEnAttente = null; }
        dernierTap = null;
        const cible = navWebZoomLocal > 1.5 ? 1 : ZOOM_LOCAL_DOUBLE_TAP;
        zoomerAutourNavWeb(point.clientX, point.clientY, cible);
        return;
      }
      dernierTap = point;
      simpleTapEnAttente = setTimeout(() => {
        simpleTapEnAttente = null;
        dernierTap = null;
        signalerAttenteNavWeb();
        engine.tapWeb(point.x, point.y);
      }, DÉLAI_DOUBLE_TAP_MS);
    }

    img.addEventListener("pointerdown", (e) => {
      img.setPointerCapture(e.pointerId);
      pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointeurs.size === 1) {
        const point = coordsNormalisées(e.clientX, e.clientY);
        départ1Doigt = point ? { ...point, clientX: e.clientX, clientY: e.clientY, t: Date.now() } : null;
      } else if (pointeurs.size === 2) {
        // Un deuxième doigt arrive : ce n'est plus un geste à un doigt, même
        // s'il avait déjà commencé (tap en attente compris).
        départ1Doigt = null;
        if (simpleTapEnAttente) { clearTimeout(simpleTapEnAttente); simpleTapEnAttente = null; }
        const [p1, p2] = [...pointeurs.values()];
        pincement = { distance: distanceEntre(p1, p2), zoomDépart: navWebZoomLocal, milieu: milieuEntre(p1, p2) };
        dernierMilieuPanDistant = pincement.milieu;
      }
    });

    img.addEventListener("pointermove", (e) => {
      if (!pointeurs.has(e.pointerId)) return;
      pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointeurs.size !== 2 || !pincement) return;

      const [p1, p2] = [...pointeurs.values()];
      const milieuActuel = milieuEntre(p1, p2);

      if (navWebModeDistantPan) {
        // Pan à deux doigts PILOTÉ : un glissement sur la tablette de Jean,
        // par petits pas, plutôt qu'un zoom local (voir le bouton de
        // bascule navWebPanModeButton). On réutilise swipeWeb — pas de
        // nouveau protocole à ajouter côté Android pour ça.
        const déplacement = distanceEntre(milieuActuel, dernierMilieuPanDistant);
        if (déplacement > SEUIL_PAN_DISTANT_PX) {
          const départNorm = coordsNormalisées(dernierMilieuPanDistant.x, dernierMilieuPanDistant.y);
          const finNorm = coordsNormalisées(milieuActuel.x, milieuActuel.y);
          if (départNorm && finNorm) {
            signalerAttenteNavWeb();
            engine.swipeWeb(départNorm.x, départNorm.y, finNorm.x, finNorm.y);
          }
          dernierMilieuPanDistant = milieuActuel;
        }
      } else {
        // Pincement = zoom local ; déplacement du milieu sans pincer = pan
        // local — la même fonction gère les deux à la fois, voir
        // zoomerAutourNavWeb.
        const distanceActuelle = distanceEntre(p1, p2);
        const ratio = pincement.distance > 1 ? distanceActuelle / pincement.distance : 1;
        zoomerAutourNavWeb(milieuActuel.x, milieuActuel.y, pincement.zoomDépart * ratio);
      }
    });

    function finGesteNavWeb(e) {
      pointeurs.delete(e.pointerId);
      if (pointeurs.size < 2) pincement = null;

      if (pointeurs.size === 0 && départ1Doigt) {
        const point = coordsNormalisées(e.clientX, e.clientY) || départ1Doigt;
        const déplacement = Math.hypot(point.x - départ1Doigt.x, point.y - départ1Doigt.y);
        const durée = Date.now() - départ1Doigt.t;
        // Un bref appui presque immobile est un tap ; tout le reste est un
        // glissement — le seuil de distance est en fraction de l'image
        // (0.02 ≈ deux pourcents de sa largeur), pas en pixels, pour rester
        // pertinent quel que soit l'écran du proche.
        if (déplacement < SEUIL_TAP && durée < DURÉE_TAP_MS) {
          traiterTapNavWeb(départ1Doigt);
        } else {
          signalerAttenteNavWeb();
          engine.swipeWeb(départ1Doigt.x, départ1Doigt.y, point.x, point.y);
        }
        départ1Doigt = null;
      }
    }
    img.addEventListener("pointerup", finGesteNavWeb);
    img.addEventListener("pointercancel", (e) => {
      pointeurs.delete(e.pointerId);
      if (pointeurs.size < 2) pincement = null;
      départ1Doigt = null;
    });
  }

  on("navWebBackButton", "click", () => { signalerAttenteNavWeb(); engine.backWeb(); });
  on("navWebForwardButton", "click", () => { signalerAttenteNavWeb(); engine.forwardWeb(); });
  on("navWebZoomInButton", "click", () => { signalerAttenteNavWeb(); engine.zoomWeb("in"); });
  on("navWebZoomOutButton", "click", () => { signalerAttenteNavWeb(); engine.zoomWeb("out"); });

  on("navWebAddress", "keydown", (e) => {
    if (e.key !== "Enter") return;
    const valeur = els.navWebAddress.value.trim();
    if (valeur) { signalerAttenteNavWeb(); engine.navigateWeb(valeur); }
  });

  on("navWebKeyboardButton", "click", () => {
    els.navWebKeyboardBar.classList.toggle("hidden");
    if (!els.navWebKeyboardBar.classList.contains("hidden")) els.navWebKeyboardInput.focus();
  });

  function envoyerTexteClavier() {
    const texte = els.navWebKeyboardInput.value;
    if (texte) { signalerAttenteNavWeb(); engine.typeWeb(texte); }
  }
  on("navWebKeyboardSendButton", "click", envoyerTexteClavier);
  on("navWebKeyboardInput", "keydown", (e) => {
    if (e.key === "Enter") envoyerTexteClavier();
  });
}
brancherNavigationWeb();

// Coupe le micro de la tablette (voir WebRtcCallEngine.listenForMicMute côté
// Android). Sert de test décisif pour localiser un écho : s'il disparaît en
// cochant cette case, il vient de la tablette ; s'il persiste, il vient de ce
// téléphone-ci. Volontairement non mémorisé d'un appel à l'autre : Jean se
// retrouverait muet sans que personne ne comprenne pourquoi.
on("tabletMicMuteToggle", "change", () => {
  engine.setTabletMicMuted(els.tabletMicMuteToggle.checked);
});

// Sans cet abonnement, les messages de diagnostic publiés par la tablette
// étaient reçus dans le document d'appel puis jetés : une transcription muette
// n'avait donc aucune explication nulle part. C'est ici qu'on apprend si le son
// arrive, quel moteur a été retenu, et pourquoi il n'écrit rien.
// Diagnostic de l'appel en cours : conservé ici, affiché dans le panneau
// d'administration et non sur l'écran vidéo. Il arrive souvent alors que le
// panneau est fermé — d'où la mémorisation, sans quoi l'information la plus
// utile serait précisément celle qu'on aurait manquée en ne regardant pas au
// bon moment.
let lastCallDiagnostic = "";

engine.onCaptionDebug((message) => {
  lastCallDiagnostic = message;
  renderTranscriptionDiagnostic();
});

engine.onScreenState(applyScreenState);
engine.onScreenLayout(applyScreenLayout);

/**
 * Dit au proche qu'une de ses consignes n'est pas arrivée chez Jean.
 *
 * Le bandeau est construit ici plutôt que déclaré dans index.html, et c'est
 * délibéré : il sert précisément dans les situations où la page peut être
 * incomplète. Un bandeau d'alerte qui dépend de la présence d'un élément
 * dans le HTML est un bandeau qui manque le jour où il servirait.
 */
function afficherConsigneRefusée(nom, cause) {
  let bandeau = document.getElementById("commandWarning");
  if (!bandeau) {
    bandeau = document.createElement("p");
    bandeau.id = "commandWarning";
    bandeau.className = "wiring-warning";
    conteneurDesBandeaux().append(bandeau);
  }
  bandeau.textContent =
    `⚠️ « ${nom} » n'est pas arrivé chez Jean (${cause}). Réessayez ; si cela ` +
    `se reproduit, raccrochez et rappelez.`;
  bandeau.hidden = false;
  ajusterDecalageDesBandeaux();
  clearTimeout(afficherConsigneRefusée.minuterie);
  afficherConsigneRefusée.minuterie = setTimeout(() => {
    bandeau.hidden = true;
    // Le décalage se reprend en même temps que le bandeau s'efface : sans ça,
    // une bande vide resterait réservée en haut de la page pour le reste de
    // l'appel.
    ajusterDecalageDesBandeaux();
  }, 8000);
}

engine.onCommandRejected(afficherConsigneRefusée);

// Ergonomie de lecture : réglages d'ADMINISTRATEUR et non d'appel. Ils
// décrivent la façon dont Jean lit, qui ne change pas selon qui l'appelle, et
// ils doivent valoir aussi pour ce qui se dit dans la pièce — c'est-à-dire
// l'essentiel des journées de la tablette, où personne n'est au bout du fil.
// Ils passent donc par le document d'appareil et s'appliquent tout de suite
// (voir DeviceStatusReporter, et applyCaptionErgonomics côté tablette).
//
// Les avoir laissés à chaque appelant faisait varier l'écran de Jean d'un
// appel à l'autre sans que personne ne sache pourquoi.
const ADMIN_SLIDER_FIELDS = [
  ["captionLinesSlider", "captionVisibleLines"],
  ["scrollSpeedSlider", "captionScrollSpeedDp"],
  ["interligneSlider", "captionInterligne"],
  ["captionClearDelaySlider", "captionClearDelaySeconds"],
  // Plafonds mensuels des services payants. Le champ porte le nom du moteur
  // pour que l'ajout d'un troisième service n'oblige pas à inventer une
  // nouvelle convention (voir DeviceStatusReporter, FIELD_QUOTA_PREFIX).
  ["quotaAssemblyaiSlider", "quotaHours_assemblyai"],
  ["quotaGladiaSlider", "quotaHours_gladia"],
  // Zéro est légitime ici — « pas de retour minuté » — comme pour les
  // plafonds mensuels.
  ["handoffReturnSlider", "roomHandoffReturnMinutes"],
  // Zéro est exclu par le curseur lui-même (min=1), et la tablette le borne
  // une seconde fois à la lecture : un sommeil de zéro heure ferait un bouton
  // qui ne fait rien, ce qui est précisément le défaut qu'il corrige.
  ["sleepHoursSlider", "sleepHours"],
];

// Mêmes réglages d'appareil, mais en tout ou rien.
const ADMIN_TOGGLE_FIELDS = [
  ["blockWakeAtNightToggle", "blockWakeAtNight"],
  ["horlogeNumeriqueToggle", "horlogeNumerique"],
  ["speechTraceToggle", "speechTraceEnabled"],
];

for (const [elementKey, field] of ADMIN_TOGGLE_FIELDS) {
  on(elementKey, "change", () => {
    if (!deviceSettingsLoaded) return;
    engine
      .setDeviceSetting(CONFIG.deviceDocId, field, els[elementKey].checked)
      .catch((e) => console.warn("[app] Réglage tablette non transmis :", e));
  });
}

// --- Valeur numérique à côté de chaque curseur ----------------------------
// Un curseur seul ne dit pas où il est. « Efface après ce temps sans parole »
// à mi-course, c'est 30 secondes ou 12 ? Impossible à savoir, donc impossible
// de reproduire un réglage, de le dire à quelqu'un au téléphone, ou de
// constater qu'on vient de le changer par mégarde.
//
// Fait pour tous les curseurs de la page d'un coup, plutôt que curseur par
// curseur : celui qu'on ajoutera demain sera affiché sans qu'on y pense.
// L'unité vient de l'attribut data-unit posé dans le HTML.
function renderSliderValue(input) {
  const output = input.nextElementSibling;
  if (!output || !output.classList.contains("slider-value")) return;
  output.textContent = `${input.value}${input.dataset.unit || ""}`;
}

function refreshAllSliderValues() {
  document.querySelectorAll('input[type="range"]').forEach(renderSliderValue);
}

document.querySelectorAll('input[type="range"]').forEach((input) => {
  const output = document.createElement("span");
  output.className = "slider-value";
  input.insertAdjacentElement("afterend", output);
  input.addEventListener("input", () => renderSliderValue(input));
  renderSliderValue(input);
});

const adminSliderDebounce = {};
for (const [elementKey, field] of ADMIN_SLIDER_FIELDS) {
  on(elementKey, "input", () => {
    if (!deviceSettingsLoaded) return;
    clearTimeout(adminSliderDebounce[field]);
    // Le curseur produit une écriture par pixel parcouru : sans ce délai, un
    // seul geste coûterait des dizaines d'écritures Firestore et autant de
    // relectures sur la tablette.
    adminSliderDebounce[field] = setTimeout(() => {
      engine
        .setDeviceSetting(CONFIG.deviceDocId, field, Number(els[elementKey].value))
        .catch((e) => console.warn("[app] Réglage tablette non transmis :", e));
    }, 250);
  });
}

let volumeDebounce = null;
on("volumeSlider", "input", () => {
  renderVolumeWarning();
  clearTimeout(volumeDebounce);
  volumeDebounce = setTimeout(() => {
    engine.setRemoteVolume(Number(els.volumeSlider.value) / 100);
    // Mémorisé avec le même retard, et non à chaque pixel du curseur : un
    // glissement du doigt produit des dizaines d'événements, et écrire dans
    // localStorage à chacun ferait ramer la page pendant l'appel.
    //
    // Un volume à zéro sera refusé à la RELECTURE (voir loadSavedSettings) et
    // non ici : on garde ce que le proche a fait, et c'est au moment de s'en
    // resservir qu'on décide de ne pas rouvrir un appel en silence.
    saveSettings();
  }, 150);
});

/**
 * Dit franchement que le son est coupé chez Jean, quand il l'est.
 *
 * Un curseur à zéro se voit quand on le regarde, et personne ne le regarde :
 * il vit dans le panneau des réglages, qu'on ouvre rarement en pleine
 * conversation. On entend Jean, on croit qu'il nous entend, et rien à l'écran
 * ne dit le contraire.
 *
 * Un volume à zéro mémorisé d'un appel précédent a rendu Jean muet pendant
 * des jours, et la cause a été cherchée partout ailleurs — dans la pile
 * WebRTC, le routage audio, les fils temps réel. Une phrase à l'écran aurait
 * suffi.
 */
function renderVolumeWarning() {
  const muted = Number(els.volumeSlider.value) === 0;
  els.volumeWarning.textContent = muted
    ? "🔇 Le son est coupé chez Jean : il ne vous entend pas. Remontez le curseur."
    : "";
  els.volumeWarning.classList.toggle("hidden", !muted);
}

/**
 * La galerie présentée sur l'accueil de Jean, telle que la TABLETTE la connaît.
 *
 * Tenue à part de la valeur du menu déroulant : celui-ci est reconstruit à
 * chaque instantané de la liste des recueils, et sans cette mémoire la
 * sélection retomberait sur la première entrée — c'est-à-dire qu'on afficherait
 * une galerie que personne n'a choisie.
 */
let galerieChoisie = "";

/**
 * La cadence telle que la tablette la rapporte, en minutes.
 *
 * Quinze par défaut, c'est-à-dire la valeur qu'applique la tablette tant que
 * rien n'a été réglé (voir AdminConfig.cadencePhotosMinutes). Deux valeurs par
 * défaut différentes des deux côtés donneraient un curseur qui ment jusqu'au
 * premier réglage.
 */
let cadenceChoisie = 15;

/** Repose le curseur et son libellé sur l'état de la tablette. */
function rendreCadencePhotos() {
  if (!els.cadencePhotos) return;
  els.cadencePhotos.value = String(cadenceChoisie);
  if (els.cadencePhotosValeur) {
    els.cadencePhotosValeur.textContent = String(cadenceChoisie);
  }
}

/**
 * Remplit le menu des galeries, en gardant le choix de la tablette.
 *
 * ═══ UNE GALERIE DISPARUE RESTE AFFICHÉE ═══
 *
 * Si le recueil choisi n'est plus dans la liste — supprimé depuis un autre
 * téléphone, ou plus aucune photo décodable — on l'ajoute quand même, marqué
 * comme indisponible. Le faire disparaître du menu ferait retomber la
 * sélection sur « Aucune », et l'administrateur lirait « le fil d'information
 * est actif » alors que la tablette, elle, cherche toujours cette galerie.
 *
 * Un menu ne doit jamais AFFIRMER un état que l'appareil n'a pas.
 */
function rendreGaleriePreferee() {
  if (!els.galeriePreferee) return;
  const options = [
    '<option value="">— Aucune : garder le fil d\'information —</option>',
  ];
  let trouvée = false;
  for (const r of recueilsPrésentables) {
    if (r.id === galerieChoisie) trouvée = true;
    options.push(
      `<option value="${r.id}">${échapper(r.titre)} (${r.prêtes} photo${r.prêtes > 1 ? "s" : ""})</option>`
    );
  }
  if (galerieChoisie && !trouvée) {
    options.push(
      `<option value="${galerieChoisie}">⚠️ galerie indisponible (${échapper(galerieChoisie)})</option>`
    );
  }
  els.galeriePreferee.innerHTML = options.join("");
  els.galeriePreferee.value = galerieChoisie;
  if (els.galeriePrefereeStatut && galerieChoisie && !trouvée) {
    els.galeriePrefereeStatut.textContent =
      "⚠️ Cette galerie n'est plus installée sur la tablette : l'accueil est probablement revenu au fil d'information.";
  }
}

/**
 * Un titre de recueil est saisi par un proche : il peut contenir n'importe
 * quoi, y compris quelque chose qui ressemble à une balise. Construire ces
 * options en innerHTML sans échapper serait une injection dans le panneau
 * d'administration.
 */
function échapper(texte) {
  const d = document.createElement("div");
  d.textContent = String(texte ?? "");
  return d.innerHTML;
}

on("galeriePreferee", "change", async () => {
  const id = els.galeriePreferee.value;
  els.galeriePrefereeStatut.textContent = "Envoi…";
  try {
    await engine.setDeviceSetting(CONFIG.deviceDocId, "recueilPhotos", id);
    galerieChoisie = id;
    els.galeriePrefereeStatut.textContent = id
      ? "✅ Galerie installée sur l'accueil — la première photo apparaîtra dans l'instant."
      : "✅ Galerie retirée — l'accueil revient au fond uni.";
  } catch (e) {
    // Remis à l'état de la tablette : laisser le menu sur un choix qui n'est
    // pas parti affirmerait un réglage qui n'existe pas.
    els.galeriePreferee.value = galerieChoisie;
    els.galeriePrefereeStatut.textContent = `Réglage non transmis : ${e.message}`;
  }
});

/**
 * La cadence de la galerie d'accueil, en minutes.
 *
 * ═══ DEUX ÉVÉNEMENTS, ET CE N'EST PAS UN DOUBLON ═══
 *
 * « input » ne fait que suivre le doigt : le nombre affiché à côté du curseur
 * change pendant qu'on le déplace, sans rien envoyer. « change » part une
 * seule fois, quand le doigt est relâché. Sans cette séparation, glisser de 15
 * à 40 écrirait vingt-cinq fois dans Firestore — et la tablette
 * reprogrammerait son alarme à chaque écriture.
 */
on("cadencePhotos", "input", () => {
  if (els.cadencePhotosValeur) {
    els.cadencePhotosValeur.textContent = els.cadencePhotos.value;
  }
});

on("cadencePhotos", "change", async () => {
  const minutes = Number(els.cadencePhotos.value);
  els.cadencePhotosStatut.textContent = "Envoi…";
  try {
    await engine.setDeviceSetting(CONFIG.deviceDocId, "cadencePhotosMinutes", minutes);
    cadenceChoisie = minutes;
    els.cadencePhotosStatut.textContent =
      `✅ Une photo toutes les ${minutes} min — appliqué au prochain changement.`;
  } catch (e) {
    // Remis à l'état de la tablette, comme le menu des galeries : un curseur
    // laissé sur une valeur qui n'est pas partie affirme un réglage qui
    // n'existe pas.
    rendreCadencePhotos();
    els.cadencePhotosStatut.textContent = `Réglage non transmis : ${e.message}`;
  }
});

// ═══ APPUI SECRET DE 5 S : CONNEXION IMMÉDIATE ═══
//
// Remplace l'ancien bouton « Se connecter maintenant », retiré : visible, il
// était utilisé par des aidants qui n'avaient pas à le voir. Posé sur la
// barre de progression du décompte déjà affichée, sans aucun retour à
// l'écran pendant l'appui — seul l'administrateur sait qu'elle réagit.
let appuiSecretMinuterie = null;

function annulerAppuiSecret() {
  clearTimeout(appuiSecretMinuterie);
  appuiSecretMinuterie = null;
}

on("countdownBar", "pointerdown", () => {
  annulerAppuiSecret();
  appuiSecretMinuterie = setTimeout(() => {
    appuiSecretMinuterie = null;
    engine.forceConnect();
  }, 5000);
});
on("countdownBar", "pointerup", annulerAppuiSecret);
on("countdownBar", "pointercancel", annulerAppuiSecret);
on("countdownBar", "pointerleave", annulerAppuiSecret);

on("cancelButton", "click", async () => {
  await engine.cancelCall();
  showState("idle");
});

on("retryButton", "click", () => showState("idle"));


// --- Administration ------------------------------------------------------
// Deux catégories d'utilisateur, une seule application.
//
// L'utilisateur standard appelle Jean, voit ce qu'il a sous les yeux, décide
// si ses paroles s'écrivent, peut faire écouter la pièce, règle le volume, dit
// qu'il est dans la même pièce, et gère ses photos. Rien de tout cela ne peut
// abîmer durablement la tablette : ces réglages vivent dans le document
// d'appel et meurent en raccrochant.
//
// L'administrateur voit exactement le même écran — c'est lui aussi quelqu'un
// qui appelle — et bascule vers les réglages de la tablette par un code. Ces
// réglages-là passent par le document d'appareil et s'appliquent tout de
// suite, appel ou pas, pour tout le monde.
//
// Le code est celui de l'écran admin de la tablette : elle en publie
// l'empreinte avec son signe de vie (voir DeviceStatusReporter.
// adminPinFingerprint). Un seul code à retenir, changé au même endroit.
//
// Ce n'est pas une barrière de sécurité et il ne faut pas lui faire dire
// autre chose : les règles Firestore de ce projet laissent écrire quiconque
// connaît l'adresse, et quatre chiffres se retrouvent instantanément à partir
// de leur empreinte. C'est un garde-fou contre la fausse manœuvre d'un proche
// qui explore l'application, rien de plus.
const ADMIN_UNLOCKED_KEY = "seniorvisio_admin_unlocked";

// Empreinte publiée par la tablette. Null tant qu'elle n'a pas donné signe de
// vie, ou si elle tourne encore une version qui ne la publie pas.
let adminPinFingerprint = null;

/** Déverrouillage retenu le temps de l'onglet seulement, jamais au-delà. */
function isAdminUnlocked() {
  try {
    return sessionStorage.getItem(ADMIN_UNLOCKED_KEY) === "1";
  } catch (e) {
    return false;
  }
}

function rememberAdminUnlocked() {
  try {
    sessionStorage.setItem(ADMIN_UNLOCKED_KEY, "1");
  } catch (e) {
    // Navigation privée, stockage refusé : sans effet, le code sera
    // simplement redemandé à la prochaine ouverture du panneau.
  }
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Les deux sources de diagnostic dans un seul bloc, côté administration.
 *
 * L'une vient du signe de vie de la tablette — toutes les cinq minutes, valable
 * hors appel — l'autre du document de l'appel en cours, immédiate mais
 * limitée à sa durée. Les afficher au même endroit évite d'avoir à savoir
 * laquelle regarder ; les distinguer évite de croire qu'un message d'il y a
 * cinq minutes décrit l'appel en cours.
 */
let lastDeviceDiagnostic = "";

function renderTranscriptionDiagnostic() {
  const lines = [];
  if (lastCallDiagnostic) lines.push(`🛠️ Appel en cours : ${lastCallDiagnostic}`);
  if (lastDeviceDiagnostic) lines.push(`🛠️ Tablette : ${lastDeviceDiagnostic}`);
  // Moteur "navigateur" seulement : rien ne passe par la tablette pour lui
  // (voir TranscriptionPwaMint.mint), donc pas de diagnostic côté
  // lastCallDiagnostic/lastDeviceDiagnostic ci-dessus pour ses propres
  // pannes — transcription-pwa.js écrit directement ici (voir
  // signalerDiagnosticNavigateur). En localStorage, pas en mémoire : lu
  // même si l'appel est déjà terminé au moment d'ouvrir ce panneau.
  let diagNavigateur = "";
  try {
    diagNavigateur = localStorage.getItem("transcriptionPwaNavigateurDiagnostic") || "";
  } catch (e) {}
  if (diagNavigateur) lines.push(`🧪 Reconnaissance du navigateur : ${diagNavigateur}`);
  els.transcriptionDiagnostic.textContent = lines.join("\n");
}

function openAdmin() {
  els.adminOverlay.classList.remove("hidden");
  const unlocked = isAdminUnlocked();
  els.adminLock.classList.toggle("hidden", unlocked);
  els.adminPanel.classList.toggle("hidden", !unlocked);
  els.adminLockStatus.textContent = "";
  els.adminPinInput.value = "";
  if (unlocked) {
    loadUsage();
    démarrerÉcouteVignettes();
    // Relit le diagnostic du moteur "navigateur" (localStorage) à chaque
    // ouverture : pas seulement mis à jour en mémoire pendant un appel en
    // cours (voir renderTranscriptionDiagnostic), on peut ouvrir ce
    // panneau bien après la fin de l'appel qui a échoué.
    renderTranscriptionDiagnostic();
  } else {
    els.adminPinInput.focus();
  }
}

function closeAdmin() {
  els.adminOverlay.classList.add("hidden");
}

async function tryUnlockAdmin() {
  const typed = els.adminPinInput.value.trim();
  if (!typed) return;

  if (!adminPinFingerprint) {
    // Sans empreinte publiée, impossible de vérifier quoi que ce soit. Refuser
    // plutôt que d'ouvrir : mieux vaut un panneau inaccessible le temps que la
    // tablette se manifeste qu'un panneau qui s'ouvre sans contrôle.
    els.adminLockStatus.textContent =
      "La tablette n'a pas encore donné signe de vie : code invérifiable pour l'instant.";
    return;
  }

  els.adminUnlockButton.disabled = true;
  try {
    if ((await sha256Hex(typed)) !== adminPinFingerprint) {
      els.adminLockStatus.textContent = "Code incorrect.";
      els.adminPinInput.value = "";
      return;
    }
    rememberAdminUnlocked();
    els.adminLock.classList.add("hidden");
    els.adminPanel.classList.remove("hidden");
    loadUsage();
    démarrerÉcouteVignettes();
  } catch (e) {
    // crypto.subtle n'existe qu'en contexte sécurisé (HTTPS ou localhost). Le
    // PWA est servi en HTTPS, mais le dire explicitement évite de chercher
    // longtemps si quelqu'un l'ouvre un jour autrement.
    console.warn("[app] Vérification du code impossible :", e);
    els.adminLockStatus.textContent =
      "Vérification impossible sur cette page (connexion non sécurisée ?).";
  } finally {
    els.adminUnlockButton.disabled = false;
  }
}

on("openAdminIdleButton", "click", openAdmin);
on("openAdminCallButton", "click", openAdmin);
on("adminUnlockButton", "click", tryUnlockAdmin);
on("adminCancelButton", "click", closeAdmin);
on("adminCloseButton", "click", closeAdmin);
on("adminPinInput", "keydown", (event) => {
  if (event.key === "Enter") tryUnlockAdmin();
});


// --- Utilisation et commandes ---------------------------------------------
// Ce que la tablette a réellement fait de ses journées, publié par elle
// (voir UsageStats et DeviceStatusReporter.publishUsage). Chargé à la
// demande plutôt qu'écouté en permanence : ces documents ne changent qu'au
// signe de vie, toutes les cinq minutes.

const SLOTS_PER_DAY = 96;

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, "0")}`;
  if (minutes > 0) return `${minutes} min`;
  return `${total} s`;
}

/**
 * Une journée en 96 tranches d'un quart d'heure. L'opacité de chaque tranche
 * dit la proportion de ce quart d'heure passée écran allumé — un total
 * quotidien ne dirait ni à quelles heures il y a de l'activité, ni si elle est
 * groupée ou éparpillée, qui est justement ce qu'on cherche à voir.
 *
 * Les tranches où un soignant a bloqué les appels (voir
 * UsageStats.noteCareBreak) remplacent la couleur d'éveil par l'orange déjà
 * utilisé pour cette pause ailleurs dans le PWA (voir .blocked-care) : c'est
 * une information plus importante pour cette tranche que l'éveil de l'écran.
 */
function renderDayBar(day) {
  const slots = Array.isArray(day.awakeSlots) ? day.awakeSlots : [];
  const pauseSlots = Array.isArray(day.careBreakSlots) ? day.careBreakSlots : [];
  const bar = document.createElement("div");
  bar.className = "usage-bar";
  for (let i = 0; i < SLOTS_PER_DAY; i++) {
    const cell = document.createElement("div");
    cell.className = "usage-slot";
    // 900 secondes = un quart d'heure entier.
    const pauseShare = Math.min(1, (Number(pauseSlots[i]) || 0) / 900);
    if (pauseShare > 0) {
      cell.style.background = "#E67E22";
      cell.style.opacity = 0.35 + pauseShare * 0.65;
    } else {
      const share = Math.min(1, (Number(slots[i]) || 0) / 900);
      cell.style.opacity = share === 0 ? 0.08 : 0.25 + share * 0.75;
    }
    bar.appendChild(cell);
  }
  return bar;
}

function renderUsageDays(days) {
  els.usageDays.textContent = "";
  days.forEach((day) => {
    const block = document.createElement("div");
    block.className = "usage-day";

    const label = document.createElement("div");
    label.className = "usage-day-label";
    const left = document.createElement("span");
    left.textContent = day.date;
    const right = document.createElement("span");
    const callCount = Array.isArray(day.calls) ? day.calls.length : 0;
    right.textContent = `éveil ${formatDuration(day.awakeSeconds)} · ${callCount} appel${callCount > 1 ? "s" : ""}`;
    label.append(left, right);

    const hours = document.createElement("div");
    hours.className = "usage-hours";
    ["0 h", "6 h", "12 h", "18 h", "24 h"].forEach((h) => {
      const span = document.createElement("span");
      span.textContent = h;
      hours.appendChild(span);
    });

    block.append(label, renderDayBar(day), hours);

    // Le détail des appels : l'heure et la durée, ce qui permet de rapprocher
    // une plage d'éveil d'un appel plutôt que d'une visite.
    if (callCount > 0) {
      const list = document.createElement("div");
      list.className = "usage-day-label";
      const detail = document.createElement("span");
      detail.textContent = day.calls
        .map((c) => `${String(c.h).padStart(2, "0")}:${String(c.m).padStart(2, "0")} (${formatDuration(c.d)})`)
        .join(" · ");
      list.appendChild(detail);
      block.appendChild(list);
    }

    // ═══ CE QUE JEAN A TOUCHÉ CE JOUR-LÀ ═══
    //
    // Les boutons de navigation et le bouton de sommeil ont été ajoutés sans
    // qu'on sache s'ils serviraient — « Jean n'a jamais rien à faire » reste la
    // règle, et tout ce qu'on lui propose de faire est une hypothèse. Une
    // hypothèse qu'on ne mesure pas s'installe pour toujours, faute de preuve
    // du contraire.
    //
    // Le glissement figure à part du bouton alors qu'il fait la même chose :
    // il a été ajouté « juste au cas où », et c'est la seule façon de savoir
    // s'il sert. Une ligne vide est donc une réponse, pas une absence de
    // réponse.
    const gestes = day.gestes || {};
    const totalGestes = Object.values(gestes).reduce((t, n) => t + (Number(n) || 0), 0);
    if (totalGestes > 0) {
      const ligne = document.createElement("div");
      ligne.className = "usage-day-label";
      const detail = document.createElement("span");
      detail.textContent = LIBELLÉS_GESTES
        .filter(([clef]) => Number(gestes[clef]) > 0)
        .map(([clef, libellé]) => `${libellé} ${gestes[clef]}`)
        .join(" · ");
      ligne.appendChild(detail);
      block.appendChild(ligne);
    }

    els.usageDays.appendChild(block);
  });
}

// L'ordre d'affichage est celui-ci et non celui du document : les deux moyens
// d'un même déplacement se lisent côte à côte, ce qui est la comparaison qu'on
// vient chercher. Les noms sont ceux de UsageStats.GESTE_* — les changer d'un
// seul côté ferait disparaître une colonne sans rien signaler.
const LIBELLÉS_GESTES = [
  ["photoPrecedenteGlissement", "◀ galerie (glissement)"],
  ["photoSuivanteGlissement", "▶ galerie (glissement)"],
  ["recueilPrecedentBouton", "◀ photo (bouton)"],
  ["recueilPrecedentGlissement", "◀ photo (glissement)"],
  ["recueilSuivantBouton", "▶ photo (bouton)"],
  ["recueilSuivantGlissement", "▶ photo (glissement)"],
  ["transcriptionBouton", "🗒 sous-titres (bouton)"],
  ["sommeil", "sommeil"],
];

function renderUsageSummary(days) {
  els.usageSummary.textContent = "";
  if (days.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Aucune journée publiée pour l'instant.";
    els.usageSummary.appendChild(empty);
    return;
  }

  const today = days[0];
  const week = days.slice(0, 7);
  const sum = (field) => week.reduce((total, d) => total + (Number(d[field]) || 0), 0);
  const engineSum = (name) =>
    week.reduce((total, d) => total + (Number((d.engineSeconds || {})[name]) || 0), 0);

  const billableEquivalent = sum("billableEquivalentSeconds");
  const actuallyPaid = engineSum("assemblyai");

  const box = document.createElement("div");
  box.className = "usage-figures";
  const lines = [
    `<strong>Aujourd'hui</strong> — éveil ${formatDuration(today.awakeSeconds)}, sommeil ${formatDuration(today.asleepSeconds)}`,
    `<strong>Moyenne par jour sur ${week.length} jour${week.length > 1 ? "s" : ""}</strong> — éveil ${formatDuration(sum("awakeSeconds") / week.length)}`,
    `<strong>Transcription (${week.length} j)</strong> — Android ${formatDuration(engineSum("android"))}, AssemblyAI ${formatDuration(actuallyPaid)}`,
    `<strong>Facturé par AssemblyAI</strong> — ${formatDuration(actuallyPaid)}`,
    `<strong>Ce qu'il aurait facturé pour tout</strong> — ${formatDuration(billableEquivalent)}`,
    `<span class="usage-saving">Économisé — ${formatDuration(billableEquivalent - actuallyPaid)}</span>`,
  ];
  // Construit ligne par ligne avec un balisage fixe : seules les durées, que
  // nous calculons nous-mêmes, varient — aucun texte venu de la tablette n'est
  // interprété ici.
  lines.forEach((html) => {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.innerHTML = html;
    els.usageSummary.appendChild(p);
  });
  els.usageSummary.appendChild(box);
}

async function loadUsage() {
  els.refreshUsageButton.disabled = true;
  // Lecture et affichage séparés, et la cause exacte reportée à l'écran.
  //
  // « Lecture de l'usage impossible » ne disait rien : ni si la lecture avait
  // échoué ou l'affichage, ni pourquoi. Or les causes sont opposées — un refus
  // Firestore se corrige dans les règles, une erreur d'affichage dans le code,
  // et une absence de données ne se corrige pas du tout. C'est le même catch
  // muet qui a coûté une semaine sur le volume.
  let days;
  try {
    days = await engine.readUsageDays(CONFIG.deviceDocId, 8);
  } catch (e) {
    console.warn("[app] Lecture de l'usage refusée :", e);
    els.usageSummary.textContent =
      `Lecture refusée par Firestore (${e.code || e.name || "?"}) : ${e.message || e}`;
    els.refreshUsageButton.disabled = false;
    return;
  }
  try {
    renderUsageSummary(days);
    renderUsageDays(days);
  } catch (e) {
    console.warn("[app] Affichage de l'usage impossible :", e);
    els.usageSummary.textContent =
      `${days.length} journée(s) lue(s), mais affichage impossible : ${e.message || e}`;
  } finally {
    els.refreshUsageButton.disabled = false;
  }
}

on("refreshUsageButton", "click", loadUsage);

async function sendCommand(command, confirmation) {
  if (!window.confirm(confirmation)) return;
  els.commandStatus.textContent = "Commande envoyée, en attente de la tablette…";
  try {
    await engine.sendDeviceCommand(CONFIG.deviceDocId, command);
    // La tablette écoute son document en permanence : elle exécute dès qu'elle
    // reçoit, sans attendre le prochain signe de vie.
    els.commandStatus.textContent =
      "Commande transmise. La tablette met quelques secondes à repartir.";
  } catch (e) {
    console.warn("[app] Commande non transmise :", e);
    els.commandStatus.textContent = "Commande non transmise (réseau ?).";
  }
}

on("restartAppButton", "click", () =>
  sendCommand("restart-app", "Relancer l'application sur la tablette de Jean ?")
);
on("rebootDeviceButton", "click", () =>
  sendCommand("reboot", "Redémarrer complètement la tablette de Jean ? Elle sera indisponible une minute ou deux.")
);

on("careBreakCancelButton", "click", async () => {
  if (!window.confirm("Permettre de nouveau les appels tout de suite ?")) return;
  els.careBreakCancelButton.disabled = true;
  try {
    await engine.sendDeviceCommand(CONFIG.deviceDocId, "cancel-care-break");
  } catch (e) {
    console.warn("[app] Déblocage non transmis :", e);
  } finally {
    els.careBreakCancelButton.disabled = false;
  }
});

/** Affiché avec le reste de l'état de la tablette, voir renderDeviceHealth. */
function renderCareBreak(data) {
  if (els.careBreakStatus) els.careBreakStatus.textContent = data.careBreakStatus || "—";
  if (els.careBreakCancelButton) els.careBreakCancelButton.hidden = !data.careBreakActive;
  if (els.careBreakSince) {
    els.careBreakSince.hidden = !data.careBreakActive || !data.careBreakStartedAtMs;
    if (data.careBreakActive && data.careBreakStartedAtMs) {
      const depuis = new Date(data.careBreakStartedAtMs).toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
      });
      els.careBreakSince.textContent = `Bloquée depuis ${depuis}`;
    }
  }

  // Le proche resté sur l'écran orange (voir engine.onBlocked, raison
  // "blocked_care") n'a aucun moyen de savoir que la pause vient de se lever :
  // rien ne le lui dit tant qu'il ne retente pas l'appel de lui-même. On le
  // ramène donc à l'écran d'attente dès que la tablette confirme que les
  // appels sont repassés possibles — il n'a plus qu'à appuyer sur « Appeler ».
  if (!data.careBreakActive && els.blocked.classList.contains("blocked-care") && !els.blocked.classList.contains("hidden")) {
    showState("idle");
  }
}

// --- Moteur de transcription de la tablette, réglé à distance ---
// Sur l'écran d'accueil et non dans les réglages d'appel : le moteur de la
// pièce écoute toute la journée, il doit pouvoir être changé sans avoir à
// déranger Jean par un appel. La tablette relit ce réglage à chaque bloc de
// son (voir TranscriptionEngine.feed), la bascule prend donc effet en pleine
// phrase — ce qui est exactement ce qu'il faut pour comparer deux moteurs sur
// la même voix.

// Ce que la tablette a réellement enregistré, pour ne pas écraser un réglage
// venu d'ailleurs par le simple fait d'afficher la page (les <select>
// démarrent sur leur première option, qui n'est pas forcément la vraie).
let deviceSettingsLoaded = false;

const ENGINE_SELECT_FIELDS = [
  // La police des écrans de Jean voyage par le même chemin que les moteurs de
  // transcription : un <select>, un champ du document d'appareil, et la
  // tablette qui l'applique (voir DeviceStatusReporter.applyTranscriptionSettings).
  // Un second mécanisme pour un seul réglage n'aurait rien apporté, sinon une
  // deuxième façon de tomber en panne.
  ["policeSelect", "policeSenior"],
  ["callEngineSelect", "callTranscriptionEngine"],
];

let lastDeviceData = null;
let dernierNombreDeRéarmements = 0;

function applyDeviceSettings(data) {
  deviceSettingsLoaded = true;
  // Retenu pour que la fraîcheur du signe de vie puisse vieillir toute seule
  // entre deux publications de la tablette (voir renderDeviceHealth).
  lastDeviceData = data;

  // L'état de la trace, tel que la tablette le rapporte. Affiché plutôt que
  // déduit de la case cochée : la trace s'arrête toute seule au bout de dix
  // minutes, et ce qu'on croit avoir demandé n'est pas ce qui se passe.
  els.speechTraceState.textContent =
    data.speechTraceState || "aucune trace jamais lancée sur cette tablette";

  // Empreinte du code d'accès, publiée par la tablette avec son signe de vie
  // (voir DeviceStatusReporter.adminPinFingerprint). Elle arrive par le même
  // canal que les réglages : un seul abonnement au document d'appareil.
  adminPinFingerprint = data.adminPinFingerprint || null;

  // Nombre de réarmements de l'écoute des appels (voir CallListenerService).
  // Zéro est la valeur saine ; un nombre qui grimpe dit que la tablette se
  // rétablit toute seule mais que quelque chose la coupe régulièrement.
  dernierNombreDeRéarmements = Number(data.listenerRestarts) || 0;

  // La police telle que la tablette la rapporte, et non telle qu'on l'a
  // demandée : un <select> qui montre un choix jamais reçu ferait croire la
  // bascule faite, et on jugerait la lisibilité d'une police qui n'est pas à
  // l'écran.
  // La cadence vient elle aussi de la TABLETTE. Jamais réécrite pendant que
  // l'administrateur a le doigt sur le curseur : un rafraîchissement du signe
  // de vie, qui arrive chaque minute, le ferait sauter sous son doigt.
  if (typeof data.cadencePhotosMinutes === "number" &&
      document.activeElement !== els.cadencePhotos) {
    cadenceChoisie = data.cadencePhotosMinutes;
    rendreCadencePhotos();
  }

  // La galerie choisie vient de la TABLETTE, pas de ce téléphone : plusieurs
  // administrateurs peuvent régler, et c'est l'état réel qui doit s'afficher.
  if (typeof data.recueilPhotos === "string") {
    galerieChoisie = data.recueilPhotos;
    rendreGaleriePreferee();
  }

  if (data.policeSenior) {
    els.policeSelect.value = data.policeSenior;
    els.policeSelect.dataset.appliedValue = data.policeSenior;
  }

  // Empreinte du mot de passe d'accès au PWA (voir
  // DeviceStatusReporter.accessFingerprint). Chaîne vide = aucune protection
  // demandée par l'administrateur.
  appliquerEmpreinteDAccès(data.accessFingerprint || "");

  // Les curseurs reflètent ce que la tablette applique réellement, et pas la
  // dernière position touchée sur CE téléphone : plusieurs personnes peuvent
  // administrer, et l'affichage doit dire l'état de la tablette.
  for (const [elementKey, field] of ADMIN_SLIDER_FIELDS) {
    const value = Number(data[field]);
    // Zéro accepté, contrairement aux autres curseurs : sur un plafond, il
    // veut dire « sans limite » et non « jamais réglé ». Le refuser ferait
    // revenir le curseur à dix heures à chaque signe de vie, en écrasant
    // silencieusement le choix de l'administrateur.
    const floor =
      field.startsWith("quotaHours_") || field === "roomHandoffReturnMinutes" ? 0 : 1;
    if (Number.isFinite(value) && value >= floor) els[elementKey].value = value;
  }
  // Affecter .value par programme ne déclenche aucun événement « input » :
  // sans ce rappel, le curseur bougerait en affichant l'ancien nombre, ce qui
  // est pire que de n'en afficher aucun.
  refreshAllSliderValues();
  for (const [elementKey, field] of ADMIN_TOGGLE_FIELDS) {
    // Ces deux-là sont vrais par défaut côté tablette (voir AdminConfig) :
    // un champ absent veut donc dire « jamais réglé d'ici », pas « désactivé ».
    if (typeof data[field] === "boolean") els[elementKey].checked = data[field];
  }
  els.paidUsage.textContent = data.paidUsage ? `💳 Ce mois-ci : ${data.paidUsage}` : "";
  lastDeviceDiagnostic = data.transcriptionDiagnostic || "";
  renderTranscriptionDiagnostic();

  for (const [elementKey, field] of ENGINE_SELECT_FIELDS) {
    const select = els[elementKey];
    const value = data[field];
    // Une valeur inconnue (réglage écrit à la main, ancienne version) est
    // ignorée plutôt qu'imposée au <select>, qui retomberait sinon sur une
    // sélection vide donnant l'impression que rien n'est configuré.
    if (value && [...select.options].some((option) => option.value === value)) {
      select.value = value;
      select.dataset.appliedValue = value;
    }
  }
  // EN DERNIER, ET PROTÉGÉ. Ce bloc était appelé en tête et sans garde : la
  // moindre erreur dedans — un élément absent parce que le navigateur a gardé
  // l'ancien index.html en cache tout en chargeant le nouveau app.js — coupait
  // l'affichage de TOUS les réglages en dessous. Une nouveauté ne doit pas
  // pouvoir emporter du code qui marchait.
  try {
    renderDeviceHealth(data);
    renderCareBreak(data);
    rendreMessagePublic(data);
  } catch (e) {
    console.warn("[app] État de la tablette non affichable :", e);
  }
}

// ═══ LE MOT PUBLIC ═══ (voir docs/architecture-message-public.md)
//
// Approximation délibérée, et non calculée : la tablette sait exactement
// combien de caractères tiennent sur une ligne (voir
// HomeZonesController.captionCharsPerLine côté Android), mais ne le publie
// aujourd'hui que pendant un appel (voir CallSignalingClient), pas sur le
// document d'appareil. Vraie tant qu'on reste prudent : la tablette, elle,
// coupe simplement ce qui dépasse plutôt que de planter.
// N'a plus à être devinée : la tablette mesure réellement ce qui tient sur
// une ligne de sa zone de sous-titres (police, largeur d'écran, tout y
// compte déjà) et le republie à chaque signe de vie (voir
// AdminConfig.captionCharsPerLineComputed côté Android). Cette moyenne ne
// sert plus qu'avant la toute première mesure d'une tablette neuve, ou si le
// champ manque encore sur une tablette pas à jour.
const MESSAGE_PUBLIC_CARACTÈRES_PAR_LIGNE_APPROX = 40;

function messagePublicCaractèresParLigne() {
  const mesuré = lastDeviceData && Number(lastDeviceData.captionCharsPerLineComputed);
  return mesuré > 0 ? mesuré : MESSAGE_PUBLIC_CARACTÈRES_PAR_LIGNE_APPROX;
}

function messagePublicBudgetCaractères() {
  const lignes = (lastDeviceData && Number(lastDeviceData.captionVisibleLines)) || 2;
  return lignes * messagePublicCaractèresParLigne();
}

function rendreBudgetMessagePublic() {
  if (!els.messagePublicTexte) return;
  const max = messagePublicBudgetCaractères();
  els.messagePublicTexte.maxLength = max;
  const lignes = (lastDeviceData && Number(lastDeviceData.captionVisibleLines)) || 2;
  const mesuré = lastDeviceData && Number(lastDeviceData.captionCharsPerLineComputed) > 0;
  els.messagePublicBudget.textContent =
    `${els.messagePublicTexte.value.length} / ${max} caractères — ${lignes} ligne(s), réglage actuel de Jean` +
    (mesuré ? "" : " (estimation en attendant la première mesure de sa tablette)");
}

on("messagePublicTexte", "input", rendreBudgetMessagePublic);
rendreBudgetMessagePublic();

/** Combien de temps reste-t-il, en mots plutôt qu'en nombre brut de millisecondes. */
function messagePublicDuréeRestante(ms) {
  const heures = Math.round(ms / 3_600_000);
  if (heures < 1) return "moins d'une heure";
  if (heures === 1) return "1 heure";
  if (heures < 48) return `${heures} heures`;
  return `${Math.round(heures / 24)} jours`;
}

/**
 * Reflète ce que la tablette affiche RÉELLEMENT, pas ce qu'on vient de lui
 * envoyer — même principe que renderCareBreak et le reste de ce fichier :
 * plusieurs proches peuvent avoir cette page ouverte, et c'est l'état réel
 * qui doit se voir ici, pas une suite de clics locaux.
 */
function rendreMessagePublic(data) {
  if (!els.messagePublicRetirer) return;
  const texte = (data.messagePublicTexte || "").trim();
  const expireLe = Number(data.messagePublicExpireLe) || 0;
  const actif = Boolean(texte) && (!expireLe || expireLe > Date.now());
  els.messagePublicRetirer.classList.toggle("hidden", !actif);
  if (!actif) {
    if (!els.messagePublicStatut.dataset.vientDePublier) {
      els.messagePublicStatut.textContent = "";
    }
    return;
  }
  delete els.messagePublicStatut.dataset.vientDePublier;
  const de = data.messagePublicDe || "quelqu'un";
  const reste = expireLe ? messagePublicDuréeRestante(expireLe - Date.now()) : null;
  els.messagePublicStatut.textContent =
    `Actuellement affiché sur l'écran de Jean (de ${de})` +
    (reste ? ` — disparaît dans ${reste}.` : ".");
}

on("messagePublicPublier", "click", async () => {
  const texte = els.messagePublicTexte.value.trim();
  if (!texte) {
    els.messagePublicStatut.textContent = "Écrivez d'abord un texte.";
    return;
  }
  const dureeHeures = Number(els.messagePublicDuree.value) || 24;
  const identité = loadIdentity() || {};
  els.messagePublicPublier.disabled = true;
  try {
    await engine.setDeviceSettings(CONFIG.deviceDocId, {
      messagePublicTexte: texte,
      messagePublicDe: identité.name || "un proche",
      messagePublicExpireLe: Date.now() + dureeHeures * 3_600_000,
    });
    // Affiché tout de suite, sans attendre l'écho du document d'appareil
    // (voir watchDeviceSettings) : le proche doit savoir que ça a marché
    // avant même que la tablette ait eu le temps de republier son signe de
    // vie. rendreMessagePublic reprendra la main au prochain écho, et le
    // confirmera ou le corrigera si l'écriture a en fait échoué ailleurs.
    els.messagePublicStatut.textContent = "Publié — Jean le voit maintenant sur son écran.";
    els.messagePublicStatut.dataset.vientDePublier = "1";
  } catch (e) {
    els.messagePublicStatut.textContent = `Publication impossible. ${e.message}`;
  } finally {
    els.messagePublicPublier.disabled = false;
  }
});

on("messagePublicRetirer", "click", async () => {
  els.messagePublicRetirer.disabled = true;
  try {
    await engine.setDeviceSettings(CONFIG.deviceDocId, {
      messagePublicTexte: "",
      messagePublicDe: "",
      messagePublicExpireLe: 0,
    });
    els.messagePublicStatut.textContent = "Retiré — l'écran de Jean ne l'affiche plus.";
  } catch (e) {
    els.messagePublicStatut.textContent = `Retrait impossible. ${e.message}`;
  } finally {
    els.messagePublicRetirer.disabled = false;
  }
});

/**
 * Dictée vocale, simple confort — le texte reste un champ normal,
 * entièrement modifiable à la main avant publication (voir le panneau dans
 * index.html). Bouton masqué si le navigateur ne sait pas dicter plutôt que
 * désactivé : un bouton inerte inviterait à cliquer pour rien.
 */
function brancherDicteeMessagePublic() {
  const Moteur = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Moteur || !els.messagePublicDicter) return;
  els.messagePublicDicter.classList.remove("hidden");
  const reconnaissance = new Moteur();
  reconnaissance.lang = "fr-FR";
  reconnaissance.interimResults = false;
  let enCours = false;

  reconnaissance.onresult = (événement) => {
    const dit = Array.from(événement.results)
      .map((résultat) => résultat[0].transcript)
      .join(" ")
      .trim();
    if (!dit) return;
    const séparateur = els.messagePublicTexte.value.trim() ? " " : "";
    els.messagePublicTexte.value = (els.messagePublicTexte.value.trim() + séparateur + dit).slice(
      0,
      messagePublicBudgetCaractères()
    );
    rendreBudgetMessagePublic();
  };
  reconnaissance.onend = () => {
    enCours = false;
    els.messagePublicDicter.textContent = "🎙️ Dicter";
  };
  reconnaissance.onerror = () => {
    enCours = false;
    els.messagePublicDicter.textContent = "🎙️ Dicter";
  };

  on("messagePublicDicter", "click", () => {
    if (enCours) {
      reconnaissance.stop();
      return;
    }
    enCours = true;
    els.messagePublicDicter.textContent = "⏹️ Arrêter";
    reconnaissance.start();
  });
}
brancherDicteeMessagePublic();

/**
 * L'état de la tablette, à lire avant tout réglage.
 *
 * ═══ Pourquoi le signe de vie passe en premier ═══
 *
 * Tous ces chiffres étaient déjà publiés par la tablette toutes les cinq
 * minutes. Aucun n'était affiché : `lastHeartbeatAt` servait uniquement à
 * savoir s'il existait, jamais à dire QUAND. On pouvait donc régler pendant
 * des minutes une tablette éteinte, débranchée ou plantée, sans que rien ne
 * l'indique — et conclure que les réglages ne marchent pas.
 *
 * La fraîcheur du signe de vie est donc la première ligne, et la seule qui
 * change de couleur. Le reste ne veut rien dire si elle est rouge : une
 * révision, une batterie ou un état d'écoute vieux d'une heure décrivent une
 * tablette qui n'existe plus.
 *
 * Les seuils découlent de la cadence réelle (cinq minutes, voir
 * CallListenerService.HEARTBEAT_INTERVAL_MS) : sous douze minutes, un signe a
 * pu être manqué sans que rien n'aille mal ; au-delà de trente, deux se sont
 * perdus de suite et ce n'est plus un hasard.
 */
function renderDeviceHealth(data) {
  if (!els.deviceHealth) {
    // Le cas se produit quand le navigateur a gardé l'ancien index.html en
    // cache tout en chargeant le nouveau app.js — les deux fichiers n'ont
    // aucune raison d'expirer ensemble. Dit clairement, parce qu'un bloc
    // absent ressemble sinon à une fonctionnalité qui n'a pas été livrée.
    console.warn(
      "[app] Bloc « État de la tablette » absent de la page : index.html est " +
      "probablement une version en cache. Rechargez en forçant (Ctrl+Maj+R, " +
      "ou vider les données du site sur téléphone)."
    );
    return;
  }
  const vu = data.lastHeartbeatAt?.toDate ? data.lastHeartbeatAt.toDate() : null;
  const minutes = vu ? Math.round((Date.now() - vu.getTime()) / 60000) : null;

  let classe = "health-dead";
  let vie = "aucun signe de vie reçu";
  if (minutes !== null) {
    vie = minutes < 1 ? "à l'instant" : `il y a ${minutes} min`;
    if (minutes < 12) classe = "health-ok";
    else if (minutes < 30) classe = "health-warn";
    else {
      classe = "health-dead";
      vie = `il y a ${minutes} min — la tablette ne répond plus`;
    }
  }

  const compagnes = data.companionApps
    ? Object.entries(data.companionApps).map(([nom, version]) =>
        `${nom.split(".").pop()} ${version}`).join(", ")
    : "—";

  const lignes = [
    ["Signe de vie", `<span class="${classe}">${vie}</span>`],
    ["Version installée", data.appVersion || "—"],
    ["Batterie", typeof data.batteryPercent === "number" && data.batteryPercent >= 0
      ? `${data.batteryPercent} %` : "—"],
    ["Applications tierces", compagnes],
    // Zéro est la valeur saine. Un nombre qui grimpe dit que la tablette se
    // rétablit toute seule, mais que quelque chose coupe son écoute des
    // appels régulièrement — l'information qui manquait exactement le jour où
    // la tablette d'essai est devenue injoignable (voir CallListenerService).
    ["Écoute des appels", dernierNombreDeRéarmements === 0
      ? "<span class=\"health-ok\">jamais interrompue</span>"
      : `<span class="health-warn">rétablie ${dernierNombreDeRéarmements} fois depuis le démarrage</span>`],
  ];
  els.deviceHealth.innerHTML =
    "<dl>" + lignes.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + "</dl>";
}

// Le « il y a X min » vieillit tout seul : sans ce rafraîchissement, il
// resterait figé à sa valeur d'affichage tant que la tablette ne republie
// rien — c'est-à-dire précisément quand elle est en panne, le seul moment où
// cette ligne compte.
setInterval(() => {
  bloc("rafraîchissement du signe de vie", () => {
    if (lastDeviceData && !els.adminOverlay.classList.contains("hidden")) {
      renderDeviceHealth(lastDeviceData);
    }
  });
}, 30000);

async function writeDeviceSetting(field, value, select) {
  const previous = select.dataset.appliedValue;
  select.disabled = true;
  try {
    await engine.setDeviceSetting(CONFIG.deviceDocId, field, value);
    select.dataset.appliedValue = value;
  } catch (e) {
    console.warn("[app] Réglage non transmis :", e);
    // Remis dans son état précédent : laisser le <select> afficher un choix
    // que la tablette n'a jamais reçu ferait croire la bascule faite.
    if (previous) select.value = previous;
    els.engineStatus.textContent =
      "Réglage non transmis (réseau ?). La tablette garde son réglage actuel.";
  } finally {
    select.disabled = false;
  }
}

for (const [elementKey, field] of ENGINE_SELECT_FIELDS) {
  on(elementKey, "change", () => {
    if (!deviceSettingsLoaded) return;
    writeDeviceSetting(field, els[elementKey].value, els[elementKey]);
  });
}

// --- Journal technique de l'appel, en clair -------------------------------
//
// ═══ UN JOURNAL PEUT ÊTRE PLUS VIEUX QUE L'APPLICATION QUI TOURNE ═══
//
// Il n'est republié que lorsqu'il change, et il ne change que pendant un
// appel. Un appel qui tue l'application ne laisse donc rien partir : le
// document reste celui d'avant, en-tête et numéro de version compris. On a
// cherché pendant un moment pourquoi une tablette à jour « portait une
// ancienne version » — elle ne la portait pas, son journal si.
//
// La tablette écrit maintenant une ligne à chaque démarrage, ce qui referme
// le trou à la source. Ceci en est la ceinture : le numéro lu dans l'en-tête
// est confronté à celui du signe de vie, qui, lui, est réécrit chaque minute
// et ne peut pas mentir. Un écart est dit, au lieu d'être laissé à deviner.

/** Le numéro de version annoncé par l'en-tête du journal, s'il y en a un. */
function versionDuJournal(texte) {
  return texte.match(/journal technique de la visiophonie \(([^)]+)\)/)?.[1] || null;
}

/** Ce que la tablette a publié avec son dernier signe de vie : « val24 · VALIDATION ». */
function versionInstallée() {
  return (lastDeviceData?.appVersion || "").split(" ")[0] || null;
}

function dater(at) {
  return at?.toDate ? at.toDate().toLocaleString("fr-FR") : "date inconnue";
}

function composerJournal(log) {
  const morceaux = [];

  // Le journal du processus précédent d'abord : il est plus ancien, et après
  // un plantage c'est lui qui porte le récit. Celui d'après ne contient que
  // le redémarrage.
  if (log.précédent?.text) {
    morceaux.push(
      "════════ JOURNAL DU PROCESSUS PRÉCÉDENT ════════\n" +
      `Récupéré au redémarrage, publié le ${dater(log.précédent.at)}.\n` +
      "L'application s'est arrêtée sans pouvoir publier ce journal elle-même :\n" +
      "s'il y a eu plantage, il est décrit ci-dessous (chercher « PLANTAGE »).\n\n" +
      log.précédent.text
    );
  }

  if (log.text) {
    const journal = versionDuJournal(log.text);
    const installée = versionInstallée();
    let entête = `Publié le ${dater(log.at)}`;
    if (journal && installée && journal !== installée) {
      entête +=
        `\n⚠ Ce journal a été écrit par la version ${journal}, ` +
        `alors que la tablette exécute ${installée}.\n` +
        "Il décrit donc un état antérieur, pas celui d'aujourd'hui.";
    }
    morceaux.push(`${entête}\n\n${log.text}`);
  }

  return morceaux.join("\n\n\n") || "Journal vide.";
}

// Sans clé et sans interrupteur, parce qu'il n'y a rien à protéger dedans
// (voir CallTrace côté Android). Affiché à l'écran plutôt que téléchargé : on
// le consulte juste après un appel qui s'est mal passé, souvent debout, et
// ouvrir un fichier texte sur un téléphone pour lire trente lignes est une
// épreuve de plus.
on("callLogRefresh", "click", async () => {
  els.callLogText.hidden = false;
  els.callLogText.textContent = "Lecture…";
  els.callLogStatus.textContent = "";
  try {
    const log = await engine.readCallLog(CONFIG.deviceDocId);
    if (!log) {
      els.callLogText.textContent =
        "La tablette n'a encore rien publié ici. Ce journal part au plus tard " +
        "vingt secondes après le premier événement d'appel — si cette ligne " +
        "persiste après un appel, c'est la tablette elle-même qui n'écrit pas.";
      els.callLogCopy.hidden = true;
      els.callLogDownload.hidden = true;
      return;
    }
    els.callLogText.textContent = composerJournal(log);
    // Les deux gestes de sortie n'apparaissent qu'une fois qu'il y a quelque
    // chose à sortir : un bouton qui ne peut rien faire est un bouton qu'on
    // touche quand même, puis qu'on croit cassé.
    els.callLogCopy.hidden = false;
    els.callLogDownload.hidden = false;
  } catch (e) {
    console.warn("[app] Journal technique illisible :", e);
    els.callLogText.textContent = "Lecture impossible : " + e.message;
    els.callLogCopy.hidden = true;
    els.callLogDownload.hidden = true;
  }
});

on("callLogCopy", "click", async () => {
  try {
    await navigator.clipboard.writeText(els.callLogText.textContent);
    els.callLogStatus.textContent = "Journal copié — collez-le où vous voulez.";
  } catch (e) {
    // Le presse-papiers est refusé hors contexte sécurisé, et sur certains
    // navigateurs mobiles quand le geste n'est pas reconnu comme direct. On
    // sélectionne alors le texte pour que la copie manuelle demande un seul
    // geste au lieu de trois.
    const range = document.createRange();
    range.selectNodeContents(els.callLogText);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    els.callLogStatus.textContent =
      "Copie automatique refusée par le navigateur : le texte est sélectionné, " +
      "il ne reste qu'à le copier.";
  }
});

on("callLogDownload", "click", () => {
  const blob = new Blob([els.callLogText.textContent], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  // Horodaté : on en compare souvent deux, celui d'un appel qui marche et
  // celui d'un appel qui ne marche pas, et deux fichiers du même nom se
  // recouvrent sans prévenir.
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  link.download = `seniorvisio-journal-appel-${stamp}.txt`;
  link.click();
  URL.revokeObjectURL(url);
  els.callLogStatus.textContent = "Journal enregistré.";
});

// --- Trace de reconnaissance : clé de lecture et récupération --------------
//
// La clé reste dans CE navigateur. Elle n'est ni envoyée à Firestore — où les
// règles laissent lire quiconque connaît l'adresse d'un document — ni livrée
// avec le site, où elle se lirait dans le JavaScript publié.

const TRACE_KEY_STORAGE = "seniorvisio.speechTraceKey";

bloc("clé de trace chiffrée", () => {
  els.speechTraceKey.value = localStorage.getItem(TRACE_KEY_STORAGE) || "";
});
on("speechTraceKey", "change", () => {
  localStorage.setItem(TRACE_KEY_STORAGE, els.speechTraceKey.value.trim());
});

/**
 * Déchiffre un morceau « vecteur:contenu », les deux en Base64.
 *
 * La clé est la même chaîne que le secret de compilation, réduite par SHA-256
 * exactement comme du côté Android : c'est ce qui permet aux deux bouts de
 * s'entendre sans échanger autre chose que le mot de passe.
 */
async function decryptTraceChunk(chunk, keyText) {
  const [ivPart, dataPart] = chunk.split(":");
  const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(keyText));
  const key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivPart), tagLength: 128 },
    key,
    fromBase64(dataPart)
  );
  return new TextDecoder().decode(plain);
}

on("speechTraceDownload", "click", async () => {
  const keyText = els.speechTraceKey.value.trim();
  if (!keyText) {
    els.speechTraceResult.textContent = "Collez d'abord la clé de lecture.";
    return;
  }
  els.speechTraceResult.textContent = "Lecture…";
  try {
    const chunks = await engine.readTraceChunks(CONFIG.deviceDocId);
    if (!chunks.length) {
      // On renvoie à l'état publié juste au-dessus plutôt que de laisser
      // conclure. « Rien à télécharger » a des causes opposées — la tablette
      // n'a jamais reçu la commande, elle enregistre encore, ou elle a refusé
      // de publier faute de clé — et c'est l'état, lui, qui les distingue.
      els.speechTraceResult.textContent =
        "Rien à télécharger pour l'instant. Voyez l'état affiché au-dessus : " +
        "il dit si la tablette enregistre, a publié, ou n'a rien reçu.";
      return;
    }
    const parts = [];
    for (const chunk of chunks) parts.push(await decryptTraceChunk(chunk, keyText));
    const text = parts.join("");

    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "seniorvisio-trace.txt";
    link.click();
    URL.revokeObjectURL(url);
    els.speechTraceResult.textContent = `Trace récupérée : ${text.length} caractères.`;
  } catch (e) {
    // Une clé fausse ne produit pas un texte faux : le mode GCM vérifie
    // l'authenticité et refuse. Le message le dit, plutôt que de laisser
    // croire à une trace corrompue.
    console.warn("[app] Déchiffrement de la trace impossible :", e);
    els.speechTraceResult.textContent =
      "Déchiffrement impossible — clé incorrecte, ou trace écrite par une autre version.";
  }
});

// Sous garde : c'est la dernière instruction de haut niveau avant le câblage
// de l'identité et du diaporama. Une erreur ici les emportait tous les deux.
bloc("écoute des réglages de la tablette", () => {
  engine.watchDeviceSettings(CONFIG.deviceDocId, applyDeviceSettings);
});

// --- Identité de l'appelant ---
// Photo retenue en mémoire tant qu'elle n'est pas enregistrée : le
// redimensionnement est asynchrone, on ne peut pas le refaire au moment du clic.
let pendingIdentityPhoto = null;

const IDENTITY_JUST_SAVED_KEY = "seniorvisio_identity_just_saved";

bloc("identité de l'appelant", function restoreIdentity() {
  const identity = loadIdentity();
  if (identity) {
    els.identityName.value = identity.name || "";
    els.identityRights.checked = Boolean(identity.rightsAcceptedAt);
    if (identity.photoBase64) {
      els.identityPhotoPreview.src = `data:image/jpeg;base64,${identity.photoBase64}`;
      els.identityPhotoPreview.classList.remove("hidden");
    }
  }

  // Confirmation après le rechargement automatique qui suit l'enregistrement
  // d'une photo (voir plus bas) : sans ce message, la page se contente de se
  // rouvrir sur l'écran d'attente, ce qui peut sembler être un bug plutôt
  // qu'un comportement volontaire.
  if (sessionStorage.getItem(IDENTITY_JUST_SAVED_KEY)) {
    sessionStorage.removeItem(IDENTITY_JUST_SAVED_KEY);
    document.getElementById("identityPanel").open = true;
    els.identityStatus.textContent = "✅ Enregistré. Vous pouvez maintenant appeler Jean.";
  }
});

on("identityPhotoInput", "change", async () => {
  const file = els.identityPhotoInput.files && els.identityPhotoInput.files[0];
  if (!file) return;
  els.identityStatus.textContent = "Préparation de la photo…";
  try {
    pendingIdentityPhoto = await resizeToBase64(file);
    els.identityPhotoPreview.src = `data:image/jpeg;base64,${pendingIdentityPhoto}`;
    els.identityPhotoPreview.classList.remove("hidden");
    els.identityStatus.textContent = "Photo prête. Cochez l'attestation puis enregistrez.";
  } catch (e) {
    pendingIdentityPhoto = null;
    els.identityStatus.textContent = e.message;
  }
});

on("saveIdentityButton", "click", () => {
  const previous = loadIdentity() || {};
  const photoJustCaptured = Boolean(pendingIdentityPhoto);
  const photoBase64 = pendingIdentityPhoto || previous.photoBase64 || null;

  // L'attestation n'est exigée que s'il y a effectivement une image : un proche
  // qui ne renseigne que son prénom n'a rien à certifier.
  if (photoBase64 && !els.identityRights.checked) {
    els.identityStatus.textContent =
      "Merci de cocher l'attestation de droit à l'image avant d'enregistrer.";
    return;
  }

  localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify({
    name: els.identityName.value.trim(),
    photoBase64,
    rightsAcceptedAt: photoBase64 ? (previous.rightsAcceptedAt || new Date().toISOString()) : null,
  }));
  pendingIdentityPhoto = null;

  if (!photoJustCaptured) {
    els.identityStatus.textContent = "✅ Enregistré. Jean vous verra ainsi au prochain appel.";
    return;
  }

  // Recharge automatiquement après le choix d'une NOUVELLE photo (pas après
  // un simple changement de prénom) : sur iOS Safari comme sur beaucoup de
  // navigateurs Android, choisir une image via <input type=file> fait
  // passer la page en arrière-plan un instant, et le système invalide
  // ensuite l'accès caméra/micro du site — l'appel suivant échoue
  // immédiatement (getUserMedia refusé) tant que la page n'a pas été
  // rechargée. Constaté en usage réel sur deux appareils différents
  // (Android puis iPad) avant ce correctif. L'identité vient d'être
  // enregistrée dans localStorage, donc rien n'est perdu au rechargement —
  // voir restoreIdentity() pour le message de confirmation qui suit.
  els.identityStatus.textContent = "✅ Enregistré. Réouverture de la page pour que l'appel fonctionne…";
  sessionStorage.setItem(IDENTITY_JUST_SAVED_KEY, "1");
  setTimeout(() => location.reload(), 1200);
});

// Mode "même pièce" : le proche est à côté de Jean et lui parle de vive voix.
// La tablette ne doit alors ni capter sa voix (elle reviendrait en écho dans
// le téléphone) ni la rejouer avec une seconde de décalage. Le texte, lui,
// continue de s'afficher — c'est même toute la raison d'appeler depuis le
// fauteuil d'à côté.
//
// La tablette applique elle-même la coupure (voir
// WebRtcCallEngine.listenForSameRoomMode) plutôt que de la déduire d'un
// volume à zéro : un curseur remonté par inadvertance ramènerait sinon
// l'écho, sans que rien n'indique pourquoi.
// ═══ UNE SEULE FONCTION, POUR QUE LA RESTAURATION AIT LE MÊME EFFET ═══
//
// Ces effets vivaient dans le gestionnaire « change ». Rétablir le réglage
// mémorisé en cochant la case n'aurait alors RIEN appliqué : ni la coupure du
// micro de la tablette, ni le curseur de volume désactivé, ni la commande
// « écouter la pièce » masquée. Une coche affichée et aucun effet — la pire
// des deux situations, puisqu'elle affirme quelque chose de faux.
//
// @param mémorisé vrai quand le réglage vient du dernier appel et non d'un
//   geste qu'on vient de faire. La mention change, et c'est tout l'objet de
//   la distinction : « même pièce » coupe entièrement le son de Jean, et ce
//   projet a déjà perdu des jours sur une consigne de silence qui avait
//   survécu à l'appel. Le proche doit le lire AVANT de se connecter.
// ═══ LE CURSEUR N'EST REPRIS QU'UNE FOIS LA COUPURE ACQUISE ═══
//
// Il était désactivé dès que la case était cochée, sans attendre que la
// consigne parte. Or elle ne partait pas : appelée avant startCall, elle
// tombait dans un document d'appel qui n'existait pas encore. Le proche se
// retrouvait donc avec le son de Jean à plein ET le seul moyen de le baisser
// verrouillé, au motif qu'il serait coupé.
//
// C'est la règle déjà écrite dans ce fichier pour la page des proches : un
// réglage qu'on retire d'un écran doit être suivi jusqu'à celui où il reste
// joignable. Ici, on ne retire la commande que si la chose qu'elle commande a
// réellement disparu.
async function appliquerMemePiece(sameRoom, { mémorisé = false } = {}) {
  els.sameRoomToggle.checked = sameRoom;
  els.tabletMicMuteToggle.checked = sameRoom;
  // Rendu AVANT toute tentative : si la suite échoue, on sort de cette
  // fonction avec un curseur utilisable, jamais l'inverse.
  els.volumeSlider.disabled = false;
  // « attente » compte comme un succès : la consigne est retenue et partira
  // dans la création du document d'appel, en une seule écriture (voir
  // webrtc-engine, _envoyerConsigne). La distinguer de false est tout l'objet
  // des trois réponses : sans elle, le cas NORMAL — régler avant d'appeler —
  // serait signalé comme une panne.
  const [consigne, micro] = await Promise.all([
    engine.setSameRoomMode(sameRoom),
    engine.setTabletMicMuted(sameRoom),
  ]);
  const acquis = (r) => r === true || r === "attente";
  const transmis = acquis(consigne) && acquis(micro);
  els.volumeSlider.disabled = sameRoom && transmis;
  els.sameRoomStatus.textContent = !sameRoom
    ? ""
    : !transmis
      // Ce que le proche doit savoir tout de suite, et qui vaut mieux qu'une
      // case cochée : Jean entend encore, et le curseur reste à sa main.
      ? "⚠️ La coupure n'a pas atteint la tablette — Jean vous entend toujours. Le volume reste réglable ci-dessus."
      : mémorisé
        ? "Réglage mémorisé : décochez si vous n'êtes pas auprès de Jean. Son ET vidéo de cet appel entièrement coupés."
        : "Son et vidéo entièrement coupés. Vos paroles continuent de s'écrire chez Jean.";
  // Sans objet quand on est déjà dans la pièce : la personne qui parle à Jean,
  // c'est soi, et son micro est justement coupé.
  els.micToRoomControl.classList.toggle("hidden", sameRoom);
  if (sameRoom && els.micToRoomToggle.checked) setMicToRoom(false);
  mettreÀJourRappelMêmePièce();
}

/**
 * Le rappel affiché sur l'écran d'attente, AVANT même d'appuyer sur
 * « Démarrer l'appel ».
 *
 * ═══ POURQUOI IL FALLAIT UN SECOND ENDROIT ═══
 *
 * Le message ci-dessus (sameRoomStatus) dit déjà tout, mais seulement dans
 * le panneau vidéo, une fois DÉJÀ connecté — donc une fois que le proche a
 * déjà attendu la connexion sans image et sans son, et se demande si
 * quelque chose est cassé. « Même pièce » se mémorise tout seul d'un appel à
 * l'autre (voir saveSettings) : rien n'oblige à l'avoir cochée soi-même
 * aujourd'hui pour en hériter.
 *
 * Ici, avant même de composer, le proche sait à quoi s'attendre — et sait
 * quoi faire s'il ne s'y attendait pas : rouvrir « Sous-titres » ou les
 * réglages n'est pas nécessaire, il suffit de ne pas s'inquiéter en voyant
 * l'écran rester noir.
 */
function mettreÀJourRappelMêmePièce() {
  if (!els.sameRoomReminder) return;
  const actif = !!(loadSavedSettings() || DEFAULT_SETTINGS).sameRoom;
  els.sameRoomReminder.classList.toggle("hidden", !actif);
  if (actif) {
    els.sameRoomReminder.textContent =
      "📍 Réglé sur « même pièce » depuis un appel précédent : le prochain appel démarrera sans image ni son (vos paroles s'écriront quand même chez Jean). Décochez « Nous sommes dans la même pièce » une fois connecté si vous n'êtes plus auprès de lui.";
  }
}

on("sameRoomToggle", "change", async () => {
  // Mémorisé AVANT d'attendre la consigne : c'est le geste du proche qu'on
  // retient, et il ne doit pas dépendre de l'état du réseau à cet instant.
  saveSettings();
  await appliquerMemePiece(els.sameRoomToggle.checked);
});

// Quelqu'un est entré dans la chambre de Jean et lui parle : la transcription
// écoute la pièce plutôt que la voix de l'appelant, pour que Jean puisse
// suivre cette conversation-là par écrit. Le son continue de circuler dans les
// deux sens — l'appelant peut donc parler avec la personne présente pendant ce
// temps, c'est même tout l'intérêt.
//
// Côté Jean, la zone d'appel n'est pas masquée : elle perd sa source et
// s'efface d'elle-même après le délai habituel, exactement comme après un
// silence. Les deux zones gardent leur place, il retrouve donc toujours
// chaque chose au même endroit.
function setMicToRoom(enabled) {
  els.micToRoomToggle.checked = enabled;
  engine.setMicToRoom(enabled);
  els.micToRoomBanner.classList.toggle("hidden", !enabled);
  els.micToRoomStatus.textContent = enabled
    ? "Jean lit ce qui se dit autour de lui. Vous restez audible et pouvez lui parler, mais vos paroles ne s'écrivent plus."
    : "";
}

on("micToRoomToggle", "change", () => setMicToRoom(els.micToRoomToggle.checked));
on("micToRoomBackButton", "click", () => setMicToRoom(false));

on("hangupButton", "click", async () => {
  await engine.cancelCall();
  showState("idle");
});

// Trois façons de ne pas aboutir, qui n'ont rien à voir l'une avec l'autre :
// Jean a refusé, il était déjà en ligne avec quelqu'un d'autre, ou un soignant
// a posé une pause de 30 minutes. Dans les deux derniers cas il n'a même pas
// été dérangé — le dire évite de faire croire à un refus, et évite surtout de
// rappeler dans la seconde en pensant à une fausse manœuvre.
engine.onBlocked((reason) => {
  els.blockedMessage.textContent = reason === "busy"
    ? "Jean est déjà en communication avec quelqu'un. Réessayez dans quelques minutes."
    : reason === "blocked_care"
    ? "Appel bloqué pendant l'intervention des soignants"
    : "Jean a bloqué l'appel.";
  els.blocked.classList.toggle("blocked-care", reason === "blocked_care");
  showState("blocked");
});
engine.onConnected(() => {
  showState("connected");
  // Seulement maintenant : la demande initiale ne précise aucun facingMode,
  // c'est le navigateur qui a choisi, et on ne sait ce qu'il a pris qu'une
  // fois la piste ouverte (voir currentFacingMode).
  renderCameraButton();
});
engine.onEnded(() => showState("idle"));
engine.onError((message) => {
  alert(message);
  showState("idle");
});

// Dernière instruction du fichier, et c'est voulu : à ce point, tout le
// câblage a été tenté. Ce qui a manqué ou échoué en chemin a été retenu au
// lieu d'interrompre la page, et c'est ici qu'on le dit — une fois, en clair,
// au proche qui est devant l'écran.
// --- Recueils : préparer des photos qui vivront sur la tablette -----------
// Voir docs/architecture-recueils.md et web-caller/recueils.js. Ce câblage
// ignore tout de la composition elle-même : il affiche et déclenche.
// SOUS GARDE, et `let` plutôt que `const` : firebase.app() lève si le SDK
// n'a pas été chargé — page mise en cache avant l'ajout du script Storage,
// CDN injoignable. Une instruction de haut niveau qui lève emporte TOUT ce
// qui suit, y compris le bandeau qui devait signaler la panne. C'est
// précisément ce que bloc() existe pour empêcher, et je ne m'en étais pas
// servi ici.
let recueils = null;
bloc("module des recueils", () => {
  recueils = new Recueils(firebase.app(), CONFIG.deviceDocId);
});

let googlePhotosPicker = null;
bloc("module Google Photos", () => {
  googlePhotosPicker = new GooglePhotosPicker(GOOGLE_PHOTOS_CLIENT_ID);
});

/**
 * Récupère des photos depuis le compte Google Photos du proche et les ajoute
 * à la sélection en attente de #recueilFichiers, sans effacer ce qui y était
 * déjà — comme si elles avaient été choisies au même moment dans l'explorateur
 * de fichiers. Rien d'autre ne change : « Installer sur la tablette » envoie
 * la sélection entière, quelle que soit son origine.
 */
on("recueilDepuisGooglePhotos", "click", async () => {
  if (!googlePhotosPicker) return;
  els.recueilDepuisGooglePhotos.disabled = true;
  effacerRecueilEnÉchec();
  try {
    const nouveaux = await googlePhotosPicker.choisir((texte) => {
      els.recueilStatut.textContent = texte;
    });
    const transfert = new DataTransfer();
    Array.from(els.recueilFichiers.files || []).forEach((f) => transfert.items.add(f));
    nouveaux.forEach((f) => transfert.items.add(f));
    els.recueilFichiers.files = transfert.files;
    els.recueilStatut.textContent =
      `${nouveaux.length} photo(s) ajoutée(s) depuis Google Photos. ` +
      `Cliquez sur « Installer sur la tablette » pour les envoyer.`;
  } catch (e) {
    els.recueilStatut.textContent = `Import Google Photos impossible : ${e.message}`;
  } finally {
    els.recueilDepuisGooglePhotos.disabled = false;
  }
});

/** Une vignette : la photo elle-même (déjà en ligne sur Storage, pas besoin
 * de la retéléverser pour l'aperçu), ou une icône pour une vidéo — et dans
 * les deux cas, le × qui la retire du recueil. */
function vignetteÉlément(recueilId, e) {
  const contenu = e.type === "vidéo"
    ? `<div class="recueil-vignette-video">🎬</div>`
    : `<img src="${échapper(e.source)}" alt="" loading="lazy">`;
  return `<div class="recueil-vignette">
    ${contenu}
    <button class="recueil-retirer-élément" data-recueil="${échapper(recueilId)}" data-element="${échapper(e.id)}" title="Retirer cette photo" aria-label="Retirer cette photo">×</button>
  </div>`;
}

/**
 * Montre où en est chaque recueil, du point de vue de LA TABLETTE.
 *
 * C'est toute la valeur de l'étape : le proche sait avant d'appeler quelles
 * photos ne passeront pas et pourquoi — au lieu de le découvrir devant Jean.
 * L'état vient de la tablette, qui les a réellement décodées ; il n'est pas
 * déduit du type de fichier, ce qui serait une supposition.
 *
 * Vignettes, renommage et ajout après coup : la composition initiale restait
 * le seul geste possible une fois le recueil créé — on ne pouvait plus le
 * completer, seulement le retirer en entier et recommencer.
 */
function renderRecueils(liste) {
  if (!els.recueilListe) return;
  if (!liste.length) {
    els.recueilListe.innerHTML = "";
    return;
  }
  els.recueilListe.innerHTML = liste
    .map((r) => {
      const refusés = r.elements.filter((e) => e.etat === "refusé");
      const prêts = r.elements.filter((e) => e.etat === "prêt").length;
      const détail = refusés.length
        ? `<ul class="recueil-refus">${refusés
            .map((e) => `<li>${échapper(e.cause || "refusée par la tablette")}</li>`)
            .join("")}</ul>`
        : "";
      return `<div class="recueil" data-recueil="${échapper(r.id)}">
        <div class="recueil-entete">
          <strong class="recueil-titre-texte">${échapper(r.titre)}</strong>
          <button class="recueil-renommer" data-recueil="${échapper(r.id)}" title="Renommer" aria-label="Renommer">✏️</button>
        </div>
        <span class="hint">${prêts}/${r.elements.length} prêtes · ${échapper(r.etatGlobal)}</span>
        ${détail}
        <div class="recueil-vignettes">
          ${r.elements.map((e) => vignetteÉlément(r.id, e)).join("")}
          <label class="recueil-vignette-ajouter" title="Ajouter des photos" aria-label="Ajouter des photos">
            +
            <input type="file" accept="image/*" multiple class="recueil-ajouter-input" data-recueil="${échapper(r.id)}">
          </label>
        </div>
        <div class="recueil-actions">
          <button class="secondary recueil-ajouter-bouton" data-recueil="${échapper(r.id)}">+ Ajouter des photos</button>
          <button class="secondary recueil-supprimer" data-recueil="${échapper(r.id)}">🗑️ Supprimer le recueil</button>
        </div>
      </div>`;
    })
    .join("");

  els.recueilListe.querySelectorAll(".recueil-supprimer").forEach((bouton) => {
    bouton.addEventListener("click", async () => {
      bouton.disabled = true;
      try {
        await recueils.supprimer(bouton.dataset.recueil);
      } catch (e) {
        els.recueilStatut.textContent = `Retrait impossible : ${e.message}`;
        bouton.disabled = false;
      }
    });
  });

  els.recueilListe.querySelectorAll(".recueil-retirer-élément").forEach((bouton) => {
    bouton.addEventListener("click", async () => {
      bouton.disabled = true;
      try {
        await recueils.retirerÉlément(bouton.dataset.recueil, bouton.dataset.element);
      } catch (e) {
        els.recueilStatut.textContent = `Photo non retirée : ${e.message}`;
        bouton.disabled = false;
      }
    });
  });

  els.recueilListe.querySelectorAll(".recueil-renommer").forEach((bouton) => {
    bouton.addEventListener("click", () => démarrerRenommage(bouton));
  });

  els.recueilListe.querySelectorAll(".recueil-ajouter-bouton").forEach((bouton) => {
    bouton.addEventListener("click", () => {
      const input = els.recueilListe.querySelector(
        `.recueil-ajouter-input[data-recueil="${CSS.escape(bouton.dataset.recueil)}"]`
      );
      if (input) input.click();
    });
  });

  els.recueilListe.querySelectorAll(".recueil-ajouter-input").forEach((input) => {
    input.addEventListener("change", () => ajouterAuRecueil(input));
  });
}

/**
 * Remplace le titre affiché par un champ éditable, validé par Entrée ou en
 * quittant le champ — Échap annule sans rien envoyer. Pas de `prompt()` :
 * une boîte système sortirait le proche du contexte de la carte qu'il est en
 * train de modifier.
 */
function démarrerRenommage(bouton) {
  const carte = bouton.closest(".recueil");
  const titreActuel = carte.querySelector(".recueil-titre-texte");
  if (!carte || !titreActuel || carte.querySelector(".recueil-renommer-input")) return;
  const recueilId = bouton.dataset.recueil;
  const valeurDépart = titreActuel.textContent;

  const input = document.createElement("input");
  input.type = "text";
  input.className = "recueil-renommer-input";
  input.value = valeurDépart;
  titreActuel.replaceWith(input);
  bouton.disabled = true;
  input.focus();
  input.select();

  let réglé = false;
  const valider = async () => {
    if (réglé) return;
    réglé = true;
    const nouveauTitre = input.value.trim();
    if (nouveauTitre && nouveauTitre !== valeurDépart) {
      try {
        await recueils.renommer(recueilId, nouveauTitre);
      } catch (e) {
        els.recueilStatut.textContent = `Renommage impossible : ${e.message}`;
      }
    }
    // Le prochain instantané Firestore redessinera la carte de toute façon ;
    // ce repli couvre le cas où rien n'a changé et où il n'y en aura pas.
    input.replaceWith(titreActuel);
    bouton.disabled = false;
  };
  input.addEventListener("blur", valider);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
    if (e.key === "Escape") {
      réglé = true;
      input.replaceWith(titreActuel);
      bouton.disabled = false;
    }
  });
}

/** Ajoute les fichiers choisis dans la vignette « + » au recueil correspondant. */
async function ajouterAuRecueil(input) {
  const recueilId = input.dataset.recueil;
  const fichiers = Array.from(input.files || []);
  input.value = "";
  if (!fichiers.length || !recueils) return;

  effacerRecueilEnÉchec();
  els.recueilStatut.textContent = `Préparation de ${fichiers.length} fichier(s)…`;
  const suivi = suiviProgression();
  try {
    const { refusés } = await recueils.ajouter(recueilId, fichiers, suivi);
    els.recueilStatut.textContent =
      `Envoyées. La tablette les installe et vérifie qu'elle sait les afficher.` +
      (refusés.length
        ? ` ${refusés.length} écartée(s) ici : ${refusés.map((r) => `${r.nom} (${r.raison})`).join(", ")}.`
        : "");
  } catch (e) {
    const détail = (e.refusés || []).map((r) => `${r.nom} (${r.raison})`).join(", ");
    const texte = détail ? `Aucune photo envoyée. ${détail}` : `Envoi impossible. ${e.message}`;
    els.recueilStatut.textContent = texte;
    afficherRecueilEnÉchec(texte);
  } finally {
    suivi.arrêter();
  }
}

/**
 * Un bandeau en haut de page pour ce qui ne doit pas pouvoir être manqué.
 *
 * Le panneau des recueils vit en bas de l'écran d'attente : sur un téléphone,
 * son texte de statut est souvent hors champ au moment où il compte. Un envoi
 * qui échoue pendant qu'on regarde ailleurs passait donc inaperçu — ce qui
 * revient exactement au silence qu'on cherche à supprimer.
 *
 * Construit à la volée, comme afficherConsigneRefusée et pour la même raison :
 * un bandeau d'alerte déclaré dans index.html est un bandeau qui manque le
 * jour où la page est incomplète.
 *
 * Pas de minuterie ici, contrairement aux consignes d'appel : une consigne
 * refusée se réessaie dans la seconde, un envoi refusé demande une action de
 * l'administrateur. Le bandeau reste jusqu'à ce qu'un envoi réussisse.
 */
/**
 * Au bout de combien de silence on dit que l'envoi n'avance plus.
 *
 * Assez long pour ne pas alarmer sur une photo lourde envoyée depuis un
 * téléphone en bord de réseau, assez court pour qu'on ne reste pas à fixer un
 * « 0 % » sans savoir s'il faut attendre ou recommencer.
 */
const DÉLAI_CONSTAT_DARRÊT_MS = 8000;

/**
 * Fabrique un `onProgression` pour `recueils.créer`/`recueils.ajouter` :
 * affiche l'avancement dans `els.recueilStatut`, et le même constat d'arrêt
 * que ci-dessus. Partagé entre la création et l'ajout à un recueil existant,
 * qui se téléversent exactement de la même façon.
 */
function suiviProgression() {
  let minuterieDArrêt = null;
  const onProgression = ({ index, total, octets, octetsTotal }) => {
    const pourcent = octetsTotal ? Math.min(100, Math.round((octets / octetsTotal) * 100)) : 0;
    els.recueilStatut.textContent = `Envoi ${index}/${total} — ${pourcent} %`;
    // Un chiffre figé se lit comme une panne, et un chiffre figé À ZÉRO
    // se lit comme rien du tout. Tant que les octets montent, on repousse
    // le constat d'arrêt ; dès qu'ils cessent, il s'affiche de lui-même.
    clearTimeout(minuterieDArrêt);
    minuterieDArrêt = setTimeout(() => {
      els.recueilStatut.textContent =
        `Envoi ${index}/${total} — ${pourcent} % · rien ne progresse depuis ` +
        `quelques secondes. Vérifiez votre connexion ; l'envoi s'arrêtera ` +
        `de lui-même s'il n'aboutit pas.`;
    }, DÉLAI_CONSTAT_DARRÊT_MS);
  };
  onProgression.arrêter = () => clearTimeout(minuterieDArrêt);
  return onProgression;
}

function afficherRecueilEnÉchec(texte) {
  let bandeau = document.getElementById("recueilWarning");
  if (!bandeau) {
    bandeau = document.createElement("p");
    bandeau.id = "recueilWarning";
    bandeau.className = "wiring-warning";
    conteneurDesBandeaux().append(bandeau);
  }
  bandeau.textContent = `⚠️ ${texte}`;
  bandeau.hidden = false;
  ajusterDecalageDesBandeaux();
}

function effacerRecueilEnÉchec() {
  const bandeau = document.getElementById("recueilWarning");
  if (!bandeau || bandeau.hidden) return;
  bandeau.hidden = true;
  ajusterDecalageDesBandeaux();
}

bloc("écoute des recueils", () => {
  if (!recueils || !recueils.disponible) {
    if (els.recueilStatut) {
      els.recueilStatut.textContent =
        "Préparation de photos indisponible sur cette page — rouvrez l'onglet.";
    }
    return;
  }
  recueils.écouter((liste) => {
    // Une seule écoute pour les deux usages : le panneau de composition sur
    // l'écran d'attente, et la barre de présentation pendant l'appel. En
    // ouvrir une seconde doublerait les lectures Firestore et, surtout,
    // laisserait les deux vues diverger le jour où l'une des deux tombe.
    renderRecueils(liste);
    majListeRecueils(liste);
    renderRecueilNav();
  }, () => {
    afficherRecueilEnÉchec(
      "La liste des recueils ne se met plus à jour. Rechargez la page pour " +
        "revoir leur état réel."
    );
  });
});

on("recueilEnvoyer", "click", async () => {
  if (!recueils) {
    els.recueilStatut.textContent =
      "Préparation de photos indisponible sur cette page — rouvrez l'onglet.";
    return;
  }
  const fichiers = Array.from(els.recueilFichiers.files || []);
  if (!fichiers.length) {
    els.recueilStatut.textContent = "Choisissez d'abord des photos.";
    return;
  }
  els.recueilEnvoyer.disabled = true;
  effacerRecueilEnÉchec();
  // AVANT le premier octet, et c'est tout l'objet du correctif : la version
  // d'avant n'écrivait ici qu'une fois la première photo terminée. Entre le
  // clic et cet instant — plusieurs secondes sur un téléphone, l'éternité si
  // le dépôt ne répond pas — l'écran gardait le texte de l'envoi PRÉCÉDENT, ou
  // restait vide. « Aucun retour, ni bon ni mauvais » : c'était exactement ça.
  els.recueilStatut.textContent = `Préparation de ${fichiers.length} fichier(s)…`;
  const identité = loadIdentity() || {};
  const suivi = suiviProgression();
  try {
    const { refusés } = await recueils.créer(
      {
        titre: els.recueilTitre.value.trim(),
        crééPar: identité.name || "un proche",
        fichiers,
      },
      suivi
    );
    // « Envoyées » et non « prêtes » : la tablette ne les a pas encore
    // vérifiées. Annoncer « prêtes » ici serait promettre à la place de
    // quelqu'un d'autre, et se tromper une fois sur dix.
    els.recueilStatut.textContent =
      `Envoyées. La tablette les installe et vérifie qu'elle sait les afficher.` +
      (refusés.length
        ? ` ${refusés.length} écartée(s) ici : ${refusés.map((r) => `${r.nom} (${r.raison})`).join(", ")}.`
        : "");
    els.recueilFichiers.value = "";
    els.recueilTitre.value = "";
  } catch (e) {
    const détail = (e.refusés || []).map((r) => `${r.nom} (${r.raison})`).join(", ");
    const texte = détail
      ? `Aucune photo envoyée. ${détail}`
      : `Envoi impossible. ${e.message}`;
    els.recueilStatut.textContent = texte;
    // Et pas seulement dans le panneau : sur un téléphone il est souvent hors
    // champ au moment où l'envoi échoue.
    afficherRecueilEnÉchec(texte);
  } finally {
    suivi.arrêter();
    els.recueilEnvoyer.disabled = false;
  }
});

// --- Vignettes animées : déposer les clips fond vert -----------------------
// Voir web-caller/vignettes.js et scripts/traiter_vignette.sh. Un dépôt
// seulement : à la différence des recueils, rien n'est à vérifier côté
// tablette — le traitement (détourage) et la mise en service se font à part,
// hors PWA, avant le prochain envoi de l'application.

let vignettesBrutes = null;
bloc("module des vignettes", () => {
  vignettesBrutes = new VignettesBrutes(firebase.app());
});

/** Écoute démarrée une seule fois, au premier déverrouillage du panneau admin
 * (voir tryUnlockAdmin/openAdmin) : ce dépôt n'intéresse que l'administrateur,
 * pas la peine d'en payer la lecture Firestore avant que le panneau s'ouvre. */
let vignettesÉcouteDémarrée = false;

function démarrerÉcouteVignettes() {
  if (vignettesÉcouteDémarrée) return;
  vignettesÉcouteDémarrée = true;
  bloc("écoute des vignettes", () => {
    if (!vignettesBrutes || !vignettesBrutes.disponible) {
      if (els.vignetteStatut) {
        els.vignetteStatut.textContent =
          "Dépôt de vignettes indisponible sur cette page — rouvrez l'onglet.";
      }
      return;
    }
    vignettesBrutes.écouter(
      (liste) => renderVignettes(liste),
      () => {
        if (els.vignetteStatut) {
          els.vignetteStatut.textContent =
            "La liste des clips ne se met plus à jour. Rechargez la page.";
        }
      }
    );
  });
}

function renderVignettes(liste) {
  if (!els.vignetteListe) return;
  if (!liste.length) {
    els.vignetteListe.innerHTML = "";
    return;
  }
  els.vignetteListe.innerHTML = liste
    .map(
      (v) => `<div class="recueil">
        <strong>${v.nom || v.id}</strong>
        <span class="hint">${Math.round((v.taille || 0) / 1024 / 1024)} Mo · ${v.état || "à traiter"}</span>
        <button class="secondary vignette-supprimer" data-vignette="${v.id}">🗑️ Retirer</button>
      </div>`
    )
    .join("");
  els.vignetteListe.querySelectorAll(".vignette-supprimer").forEach((bouton) => {
    bouton.addEventListener("click", async () => {
      bouton.disabled = true;
      try {
        await vignettesBrutes.supprimer(bouton.dataset.vignette);
      } catch (e) {
        els.vignetteStatut.textContent = `Retrait impossible : ${e.message}`;
        bouton.disabled = false;
      }
    });
  });
}

on("vignetteEnvoyer", "click", async () => {
  if (!vignettesBrutes) {
    els.vignetteStatut.textContent =
      "Dépôt de vignettes indisponible sur cette page — rouvrez l'onglet.";
    return;
  }
  const fichier = (els.vignetteFichier.files || [])[0];
  if (!fichier) {
    els.vignetteStatut.textContent = "Choisissez d'abord un clip.";
    return;
  }
  els.vignetteEnvoyer.disabled = true;
  els.vignetteStatut.textContent = "Préparation de l'envoi…";
  try {
    await vignettesBrutes.déposer(
      { nom: els.vignetteNom.value.trim(), fichier },
      (octets) => {
        const pourcent = fichier.size ? Math.min(100, Math.round((octets / fichier.size) * 100)) : 0;
        els.vignetteStatut.textContent = `Envoi… ${pourcent} %`;
      }
    );
    els.vignetteStatut.textContent =
      "Clip déposé. Le détourage et la mise en service se font ensuite, hors PWA.";
    els.vignetteFichier.value = "";
    els.vignetteNom.value = "";
  } catch (e) {
    els.vignetteStatut.textContent = `Envoi impossible. ${e.message}`;
  } finally {
    els.vignetteEnvoyer.disabled = false;
  }
});

// --- Présenter un recueil pendant l'appel -------------------------------
// Voir LecteurRecueil et CallSignalingClient.listenForRecueilCommande côté
// tablette. Cet écran ne fait qu'envoyer un identifiant et un rang : les
// photos sont déjà là-bas depuis longtemps.

/**
 * Les recueils réellement présentables, et le nombre de photos de chacun.
 *
 * Seuls comptent les éléments que LA TABLETTE a marqués prêts. Un recueil dont
 * l'installation traîne, ou dont rien n'a pu être décodé, n'apparaît pas :
 * proposer de présenter des photos qui ne s'afficheront pas, c'est préparer
 * une déception devant Jean.
 */
function majListeRecueils(liste) {
  recueilsPrésentables = (liste || [])
    .map((r) => ({
      id: r.id,
      titre: r.titre,
      // LES ÉLÉMENTS PRÊTS SONT CONSERVÉS, pas seulement comptés.
      //
      // Ils arrivaient déjà en entier — texte, provenance, crédit, adresse de
      // la vignette — et cette fonction n'en gardait que le nombre. Tout était
      // là, jeté à la porte, et la réplique de l'écran de Jean ne pouvait donc
      // rien montrer de ce qu'il lisait.
      //
      // Aucun champ Firestore en plus : c'est le même document, lu jusqu'au
      // bout cette fois.
      prêts: (r.elements || []).filter((e) => e.etat === "prêt"),
      prêtes: (r.elements || []).filter((e) => e.etat === "prêt").length,
    }))
    .filter((r) => r.prêtes > 0);

  // Le menu des galeries suit la même liste : une galerie qu'on ne peut pas
  // présenter pendant un appel ne peut pas davantage tenir l'écran d'accueil.
  rendreGaleriePreferee();

  if (!els.recueilChoix || !els.recueilBar) return;

  // Le recueil déjà choisi doit le rester : reconstruire la liste à chaque
  // notification de la tablette remettrait la sélection au premier, y compris
  // en pleine présentation.
  const choisi = els.recueilChoix.value;
  els.recueilChoix.innerHTML = recueilsPrésentables
    .map((r) => `<option value="${r.id}">${r.titre} (${r.prêtes})</option>`)
    .join("");
  if (recueilsPrésentables.some((r) => r.id === choisi)) els.recueilChoix.value = choisi;

  // Rien d'installé : pas de barre. Elle prendrait la place de la vidéo pour
  // ne rien dire d'utile, or c'est le visage de Jean qu'on est venu voir.
  els.recueilBar.classList.toggle("hidden", recueilsPrésentables.length === 0);

  // ═══ REFERMER SEULEMENT SI LE RECUEIL A VRAIMENT DISPARU ═══
  //
  // Le garde-fou visait « le recueil vient d'être retiré depuis un autre
  // téléphone » : des flèches qui ne mènent nulle part valent moins qu'une
  // fermeture.
  //
  // Il cherchait dans recueilsPrésentables, qui est filtré sur « prêtes > 0 »,
  // et « prêtes » compte les éléments que LA TABLETTE a marqués prêts dans son
  // tableau de vérification. Il suffisait donc qu'un instantané Firestore
  // arrive avec une vérification incomplète — document réécrit, vérification en
  // cours, décodage qui échoue faute de mémoire — pour que le compte tombe à
  // zéro et que la fenêtre se referme au nez de Jean, EN PLEINE CONSULTATION.
  //
  // Le journal de la tablette le montrait : « APPEL recueil 2/28 » puis, huit
  // dixièmes de seconde plus tard, « APPEL recueil refermé ». Personne n'avait
  // rien touché.
  //
  // La question posée est donc désormais la bonne : le recueil existe-t-il
  // encore dans la collection ? Momentanément illisible n'est pas supprimé.
  const existeEncore = (liste || []).some((r) => r.id === recueilOuvertId);
  if (recueilOuvertId && !existeEncore) {
    fermerRecueilPrésenté();
  }
}

function recueilCourant() {
  return recueilsPrésentables.find((r) => r.id === recueilOuvertId) || null;
}

function renderRecueilNav() {
  const courant = recueilCourant();
  if (els.recueilNav) els.recueilNav.classList.toggle("hidden", !courant);
  if (els.recueilBar) {
    els.recueilBar.classList.toggle(
      "hidden",
      recueilsPrésentables.length === 0 || !!courant
    );
  }
  if (!courant) return;
  if (els.recueilCompteur) {
    // Le rang de la TABLETTE quand elle l'a publié. Celui de ce téléphone
    // n'est qu'une demande : Jean peut avoir navigué depuis avec ses boutons,
    // et le compteur affichait alors sereinement un rang que personne ne
    // regardait.
    const rang = rangAffiché >= 0 ? rangAffiché : recueilRang;
    const total = rangAffiché >= 0 && totalAffiché > 0 ? totalAffiché : courant.prêtes;
    els.recueilCompteur.textContent = `${rang + 1} / ${total}`;
  }
  // Pas de bouclage, ici comme côté tablette : un proche qui commente ses
  // photos une par une doit voir qu'il est arrivé au bout. Un diaporama qui
  // repart en boucle le lui cacherait, et Jean reverrait les mêmes photos sans
  // comprendre pourquoi.
  if (els.recueilPrec) els.recueilPrec.disabled = recueilRang <= 0;
  if (els.recueilSuiv) els.recueilSuiv.disabled = recueilRang >= courant.prêtes - 1;
  renderCadrage();
}

// ═══ CE QUE JEAN A SOUS LES YEUX, ET NON CE QU'ON LUI A DEMANDÉ ═══
//
// rangAffiché vient de la tablette (recueilRangAffiche). recueilRang, lui, est
// ce que CE téléphone a demandé. Les deux coïncident tant que le proche seul
// navigue, et divergent dès que Jean touche ses propres flèches — c'est
// précisément le cas pour lequel le canal avait été construit, et jamais lu.
//
// -1 tant que la tablette n'a rien publié : distinct de 0, qui est un rang
// valide. Confondre les deux aurait fait afficher le premier titre avant que
// Jean n'en voie aucun.
let rangAffiché = -1;
let totalAffiché = 0;

engine.onRecueilAffiche((rang, total) => {
  rangAffiché = rang;
  totalAffiché = total;
  renderRecueilNav();
});

// Aperçu du WebView de la tablette (voir NavigationWebController côté
// Android et brancherNavigationWeb plus bas) : renvoyé après chaque commande,
// jamais en continu.
engine.onNavigationWebApercu((base64) => {
  if (els.navigationWebApercu) els.navigationWebApercu.src = `data:image/jpeg;base64,${base64}`;
  // Cet aperçu répond forcément au dernier geste envoyé (voir
  // signalerAttenteNavWeb) : l'attente est terminée.
  if (els.navWebViewport) els.navWebViewport.classList.remove("waiting");
});

async function présenterRecueil(id, rang) {
  const envoyé = await engine.montrerRecueil(id, rang);
  // On n'avance l'affichage de CET écran qu'une fois la consigne acceptée.
  // L'inverse — afficher d'abord, envoyer ensuite — est précisément ce qui
  // avait fait chercher la panne du mauvais côté pour le diaporama : le proche
  // voyait « 3 / 12 » alors que Jean était resté sur la première.
  if (!envoyé) return;
  // Changement de recueil : ce que la tablette avait publié ne se rapporte
  // plus à rien. On repart à « inconnu » plutôt que de garder un rang qui
  // désignerait un élément d'un autre recueil.
  if (id !== recueilOuvertId) {
    rangAffiché = -1;
    totalAffiché = 0;
  }
  // Changer de photo repart d'un cadrage ajusté, des deux côtés : la
  // tablette fait le même choix de son côté (voir IncomingCallActivity.
  // afficherRecueil) dès que le rang change, quelle qu'en soit la cause — pas
  // la peine de lui renvoyer une consigne, juste de garder cet écran-ci
  // d'accord avec ce qu'elle affiche déjà.
  if (id !== recueilOuvertId || rang !== recueilRang) reinitialiserCadrage();
  recueilOuvertId = id;
  recueilRang = rang;
  renderRecueilNav();
}

async function fermerRecueilPrésenté() {
  recueilOuvertId = null;
  recueilRang = 0;
  rangAffiché = -1;
  totalAffiché = 0;
  reinitialiserCadrage();
  renderRecueilNav();
  await engine.montrerRecueil(null, 0);
}

// ═══ CADRAGE À DISTANCE : ZOOM, PAN, LOUPE, AJUSTER, POINTS, FILMSTRIP ═══
//
// Voir docs/architecture-zoom-pan-recueil.md. Rien ici n'agit sur l'aperçu
// de CET écran — il n'y en a pas, les photos sont déjà sur la tablette — ces
// trois nombres et ce booléen ne font que décrire le cadrage voulu, répliqué
// chez Jean en pleine qualité par VisionneusePhotos (Telephoto).

const CADRAGE_ZOOM_MIN = 1;
const CADRAGE_ZOOM_MAX = 4;
const CADRAGE_ZOOM_PAS = 0.5;
// Pendant le glissement sur la vignette, pas plus de 10 écritures par
// seconde — même raison que publishScreenState (voir listenForFieldChange,
// Android) : une par pixel glissé remplirait le journal pour rien.
const CADRAGE_THROTTLE_MS = 100;

let cadrageZoom = CADRAGE_ZOOM_MIN;
let cadragePanX = 0.5;
let cadragePanY = 0.5;
let cadrageLoupe = false;
// Capturés pendant CET appel seulement (voir docs/architecture-zoom-pan-
// recueil.md, §4) : aucune écriture Firestore dédiée, perdus à la fin.
let pointsParticuliers = [];

// ═══ CONFIRMATION QUE LE CADRAGE A EU LIEU CÔTÉ TABLETTE ═══
//
// dernierCadrageEnvoyé : ce qu'on vient de demander. dernierCadrageAppliqué :
// ce que la tablette vient de confirmer avoir posé (voir onCadrageApplique
// plus bas). Le cadre reste jaune tant que les deux ne coïncident pas —
// c'est-à-dire tant qu'aucune confirmation n'est encore arrivée pour LA
// dernière consigne envoyée — et repasse jaune dès le prochain geste, qui
// change dernierCadrageEnvoyé avant même l'écriture Firestore.
let dernierCadrageEnvoyé = null;
let dernierCadrageAppliqué = null;

function cadrageProche(a, b) {
  if (!a || !b) return false;
  return Math.abs(a.zoom - b.zoom) < 0.01 &&
    Math.abs(a.panX - b.panX) < 0.005 &&
    Math.abs(a.panY - b.panY) < 0.005;
}

function majIndicateurCadrageAppliqué() {
  if (!els.recueilCadre) return;
  els.recueilCadre.classList.toggle(
    "appliqué",
    cadrageProche(dernierCadrageEnvoyé, dernierCadrageAppliqué),
  );
}

engine.onCadrageApplique((zoom, panX, panY) => {
  dernierCadrageAppliqué = { zoom, panX, panY };
  majIndicateurCadrageAppliqué();
});

// La forme réelle de la bande de photos chez Jean (voir
// publierProportionRecueil côté Android) : 4/3 n'est qu'un repère avant la
// toute première mesure. Lue en JS (et non posée en CSS sur le panneau
// entier — voir ajusterCadre, renderCadrage) : c'est #recueilCadre, DEDANS,
// qui prend cette forme, jamais le panneau lui-même.
let dernierRatioBandeConnu = 4 / 3;
engine.onRecueilBandeAspectRatio((ratio) => {
  dernierRatioBandeConnu = ratio;
  renderCadrage();
});

function reinitialiserCadrage() {
  cadrageZoom = CADRAGE_ZOOM_MIN;
  cadragePanX = 0.5;
  cadragePanY = 0.5;
  cadrageLoupe = false;
  pointsParticuliers = [];
  dernierCadrageEnvoyé = null;
  dernierCadrageAppliqué = null;
  majIndicateurCadrageAppliqué();
  renderCadrage();
}

function envoyerCadrageMaintenant() {
  dernierCadrageEnvoyé = { zoom: cadrageZoom, panX: cadragePanX, panY: cadragePanY };
  majIndicateurCadrageAppliqué();
  engine.envoyerCadrage({
    zoom: cadrageZoom,
    panX: cadragePanX,
    panY: cadragePanY,
    loupe: cadrageLoupe,
  });
}

let _cadrageMinuterie = null;
let _cadrageEnAttente = false;
function envoyerCadrageThrottlé() {
  if (_cadrageMinuterie) {
    _cadrageEnAttente = true;
    return;
  }
  envoyerCadrageMaintenant();
  _cadrageMinuterie = setTimeout(() => {
    _cadrageMinuterie = null;
    if (_cadrageEnAttente) {
      _cadrageEnAttente = false;
      envoyerCadrageThrottlé();
    }
  }, CADRAGE_THROTTLE_MS);
}

function appliquerZoom(nouveau) {
  cadrageZoom = Math.min(Math.max(nouveau, CADRAGE_ZOOM_MIN), CADRAGE_ZOOM_MAX);
  renderCadrage();
  envoyerCadrageMaintenant();
}

function ajouterPointParticulier() {
  pointsParticuliers.push({
    nom: `Point ${pointsParticuliers.length + 1}`,
    zoom: cadrageZoom,
    panX: cadragePanX,
    panY: cadragePanY,
  });
  renderPointsParticuliers();
}

function allerAuPoint(point) {
  cadrageZoom = point.zoom;
  cadragePanX = point.panX;
  cadragePanY = point.panY;
  renderCadrage();
  envoyerCadrageMaintenant();
}

function renderPointsParticuliers() {
  if (!els.recueilPoints || !els.recueilAjouterPoint) return;
  els.recueilPoints.querySelectorAll(".recueil-point").forEach((n) => n.remove());
  pointsParticuliers.forEach((point) => {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "secondary recueil-point";
    bouton.textContent = point.nom;
    bouton.addEventListener("click", () => allerAuPoint(point));
    els.recueilPoints.insertBefore(bouton, els.recueilAjouterPoint);
  });
}

/** La rangée numérotée pour sauter directement à une photo du recueil. */
function renderFilmstrip() {
  if (!els.recueilFilmstrip) return;
  const courant = recueilCourant();
  if (!courant || !courant.prêts.length) {
    els.recueilFilmstrip.innerHTML = "";
    return;
  }
  els.recueilFilmstrip.innerHTML = courant.prêts
    .map((e, i) => {
      const style = `background-image:url('${échapper(e.source).replace(/'/g, "%27")}')`;
      return `<button type="button" class="secondary${i === recueilRang ? " actif" : ""}" data-rang="${i}" style="${style}">${i + 1}</button>`;
    })
    .join("");
}

if (els.recueilFilmstrip) {
  els.recueilFilmstrip.addEventListener("click", (évt) => {
    const bouton = évt.target.closest("button[data-rang]");
    if (bouton) présenterRecueil(recueilOuvertId, Number(bouton.dataset.rang));
  });
}

/**
 * Centre #recueilCadre dans le panneau (.recueil-vignette-pan), à la
 * proportion réelle de la bande chez Jean — letterboxé si cette proportion
 * diffère de celle, FIXE, du panneau (voir le commentaire CSS de
 * .recueil-vignette-pan). Même calcul que tailleAjustéeDansVignette, un
 * niveau au-dessus : là, la photo dans son cadre ; ici, le cadre dans son
 * panneau.
 */
function ajusterCadre() {
  const panneau = els.recueilVignettePan;
  const cadre = els.recueilCadre;
  if (!panneau || !cadre) return;
  const rect = panneau.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ratioPanneau = rect.width / rect.height;
  const ratioBande = dernierRatioBandeConnu;
  const largeur = ratioBande > ratioPanneau ? 1 : ratioBande / ratioPanneau;
  const hauteur = ratioBande > ratioPanneau ? ratioPanneau / ratioBande : 1;
  cadre.style.left = `${((1 - largeur) / 2) * 100}%`;
  cadre.style.top = `${((1 - hauteur) / 2) * 100}%`;
  cadre.style.width = `${largeur * 100}%`;
  cadre.style.height = `${hauteur * 100}%`;
}

/**
 * La taille, en fractions de #recueilCadre, qu'occupe la photo à zoom 1 —
 * avant tout zoom, exactement l'équivalent de l'object-fit: contain du CSS.
 *
 * ═══ À QUOI ÇA SERT ENCORE, MAINTENANT QUE L'IMAGE EST POSITIONNÉE EN JS ═══
 *
 * #recueilCadre EST l'écran de Jean : il garde toujours la proportion de
 * sa bande (voir ajusterCadre), qu'on soit zoomé ou non — voir
 * renderCadrage. Ce que cette fonction donne, c'est le facteur d'échelle de
 * référence (largeur/hauteur à zoom 1) dont part le zoom demandé, en
 * fractions DU CADRE : la seule inconnue qui dépend de la forme de la photo
 * plutôt que du cadrage en cours.
 *
 * null tant que l'image n'a pas encore ses dimensions naturelles (avant son
 * événement load) : les appelants retombent alors sur le cadre entier.
 */
function tailleAjustéeDansVignette() {
  const zone = els.recueilCadre;
  const img = els.recueilVignettePanImg;
  if (!zone || !img || !img.naturalWidth || !img.naturalHeight) return null;
  const rect = zone.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ratioBoite = rect.width / rect.height;
  const ratioPhoto = img.naturalWidth / img.naturalHeight;
  const largeur = ratioPhoto > ratioBoite ? 1 : ratioPhoto / ratioBoite;
  const hauteur = ratioPhoto > ratioBoite ? ratioBoite / ratioPhoto : 1;
  return { largeur, hauteur };
}

/**
 * Positionne le cadre dans le panneau, puis l'image dans le cadre, pour
 * qu'il montre EXACTEMENT ce que Jean a sous les yeux — pas un repère
 * approximatif.
 *
 * ═══ LE CADRE EST L'ÉCRAN, PAS UN REPÈRE DESSUS ═══
 *
 * Avant cette version, la vignette montrait la photo entière, et un petit
 * rectangle pointillé À L'INTÉRIEUR indiquait où le proche zoomait —
 * l'inverse de ce qui est utile : ce qu'on veut voir, c'est ce que Jean voit
 * EN GRAND, pas une mignature de la photo entière avec une case cochée
 * dessus. #recueilCadre garde donc toujours la même forme (celle de la
 * bande chez Jean) quel que soit le zoom, et c'est la photo DEDANS qui est
 * mise à l'échelle et déplacée pour occuper exactement ce que le cadre
 * (jaune ou vert) représente — lui-même centré dans un panneau de forme
 * FIXE (voir ajusterCadre), pour qu'une bande très large chez Jean ne
 * réduise pas tout le contrôle à une bande minuscule.
 *
 * ═══ LE CALCUL, ET POURQUOI IL REPRODUIT appliquerCadrage CÔTÉ ANDROID ═══
 *
 * zoomableState.transformedContentBounds, côté tablette, décrit la photo
 * après ajustement (ContentScale.Fit) puis zoom : exactement
 * largeurAjustée/hauteurAjustée ci-dessous, multipliées par cadrageZoom. Le
 * point à (panX, panY) DANS CETTE PHOTO se retrouve ensuite centré dans la
 * vue (panBy) — donc son coin haut-gauche est décalé de moitié-cadre moins
 * panX/panY fois sa taille. Les deux calculs sont le même, posé une fois ici
 * et une fois côté Kotlin : sans ça, le cadre montrerait autre chose que ce
 * que la tablette affiche réellement.
 */
function renderCadrage() {
  if (els.recueilVignettePanImg) {
    const courant = recueilCourant();
    const élément = courant && courant.prêts[recueilRang];
    els.recueilVignettePanImg.src = élément ? élément.source : "";
  }
  ajusterCadre();
  if (els.recueilVignettePanImg) {
    const taille = tailleAjustéeDansVignette();
    if (taille && taille.largeur > 0 && taille.hauteur > 0) {
      const largeur = taille.largeur * cadrageZoom;
      const hauteur = taille.hauteur * cadrageZoom;
      const gauche = 0.5 - cadragePanX * largeur;
      const haut = 0.5 - cadragePanY * hauteur;
      els.recueilVignettePanImg.style.left = `${gauche * 100}%`;
      els.recueilVignettePanImg.style.top = `${haut * 100}%`;
      els.recueilVignettePanImg.style.width = `${largeur * 100}%`;
      els.recueilVignettePanImg.style.height = `${hauteur * 100}%`;
    }
  }
  if (els.recueilLoupe) els.recueilLoupe.classList.toggle("actif", cadrageLoupe);
  renderPointsParticuliers();
  renderFilmstrip();
}

// L'image n'a ses dimensions naturelles qu'une fois chargée : sans ce
// rafraîchissement, le cadre pointillé resterait un temps calé sur la
// proportion de la PRÉCÉDENTE photo du recueil après un changement de rang.
if (els.recueilVignettePanImg) {
  els.recueilVignettePanImg.addEventListener("load", renderCadrage);
}

on("recueilZoomMoins", "click", () => appliquerZoom(cadrageZoom - CADRAGE_ZOOM_PAS));
on("recueilZoomPlus", "click", () => appliquerZoom(cadrageZoom + CADRAGE_ZOOM_PAS));
on("recueilAjuster", "click", () => {
  cadrageZoom = CADRAGE_ZOOM_MIN;
  cadragePanX = 0.5;
  cadragePanY = 0.5;
  renderCadrage();
  envoyerCadrageMaintenant();
});
on("recueilLoupe", "click", () => {
  cadrageLoupe = !cadrageLoupe;
  renderCadrage();
  envoyerCadrageMaintenant();
});
on("recueilAjouterPoint", "click", () => ajouterPointParticulier());

/**
 * Glisser le doigt (ou la souris) sur la vignette pose directement le centre
 * du cadrage — pas de bouton fléché à répéter pour atteindre un coin.
 * setPointerCapture : le relâchement hors de la vignette (doigt qui dérape)
 * continue d'être suivi plutôt que de couper le geste en plein milieu.
 */
(function brancherVignettePan() {
  const zone = els.recueilCadre;
  if (!zone) return;
  let actif = false;
  const déplacer = (évt) => {
    const rect = zone.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xBoite = (évt.clientX - rect.left) / rect.width;
    const yBoite = (évt.clientY - rect.top) / rect.height;
    const taille = tailleAjustéeDansVignette();
    if (taille && taille.largeur > 0 && taille.hauteur > 0) {
      // La boîte montre la photo TELLE QUE ZOOMÉE en ce moment (voir
      // renderCadrage) : le point du doigt n'est donc pas une fraction de
      // la photo entière, mais de la portion actuellement affichée. On
      // retrouve le point réel dans la photo en inversant exactement le
      // calcul de renderCadrage (gauche = 0.5 - panX * largeurActuelle).
      const largeurActuelle = taille.largeur * cadrageZoom;
      const hauteurActuelle = taille.hauteur * cadrageZoom;
      cadragePanX = Math.min(Math.max(cadragePanX + (xBoite - 0.5) / largeurActuelle, 0), 1);
      cadragePanY = Math.min(Math.max(cadragePanY + (yBoite - 0.5) / hauteurActuelle, 0), 1);
    } else {
      cadragePanX = Math.min(Math.max(xBoite, 0), 1);
      cadragePanY = Math.min(Math.max(yBoite, 0), 1);
    }
    renderCadrage();
    envoyerCadrageThrottlé();
  };
  zone.addEventListener("pointerdown", (évt) => {
    actif = true;
    zone.setPointerCapture(évt.pointerId);
    déplacer(évt);
  });
  zone.addEventListener("pointermove", (évt) => {
    if (actif) déplacer(évt);
  });
  const relâcher = () => { actif = false; };
  zone.addEventListener("pointerup", relâcher);
  zone.addEventListener("pointercancel", relâcher);
})();

on("recueilOuvrir", "click", () => {
  const id = els.recueilChoix && els.recueilChoix.value;
  if (id) présenterRecueil(id, 0);
});
on("recueilSuiv", "click", () => {
  const courant = recueilCourant();
  if (courant && recueilRang < courant.prêtes - 1) présenterRecueil(recueilOuvertId, recueilRang + 1);
});
on("recueilPrec", "click", () => {
  if (recueilRang > 0) présenterRecueil(recueilOuvertId, recueilRang - 1);
});
on("recueilFermer", "click", () => fermerRecueilPrésenté());

// Avant tout appel, et pas seulement une fois connecté (voir
// mettreÀJourRappelMêmePièce) : c'est sur l'écran d'attente qu'un proche qui
// rouvre la page doit savoir ce qui l'attend.
mettreÀJourRappelMêmePièce();

signalerPageIncomplète();
