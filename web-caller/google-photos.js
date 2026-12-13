/**
 * Récupération de photos depuis le compte Google Photos du proche, pour les
 * faire entrer dans le pipeline des recueils (voir recueils.js) exactement
 * comme un fichier choisi sur le téléphone.
 *
 * ═══ CE QUE CE MODULE NE FAIT PAS ═══
 *
 * Il ne pilote pas l'application Google Photos installée sur la tablette de
 * Jean (ça, c'est une idée écartée avec le reste du pilotage à distance —
 * voir docs/architecture-diaporama-galeries.md, §9). Il ne fait que
 * récupérer, côté PROCHE, de vraies photos de SON compte, pour les déposer
 * dans un recueil comme n'importe quel fichier. La tablette ne voit jamais
 * Google Photos : elle reçoit des octets, au même endroit, de la même façon.
 *
 * ═══ L'API « PICKER », PAS LA PHOTOS LIBRARY API ═══
 *
 * L'ancienne Photos Library API permettait de lister tout l'album d'un
 * compte avec un seul scope large. Elle est fermée aux nouvelles
 * applications. L'API « Picker » (photospicker.googleapis.com) ne donne
 * accès QU'AUX photos que le proche choisit lui-même dans une fenêtre
 * Google — plus restreint, mais c'est aussi exactement le bon modèle de
 * confiance ici : on ne demande jamais « tout l'album de ma mère », juste
 * « ces photos-ci ».
 *
 * ═══ RÉGLAGE PRÉALABLE, À FAIRE UNE FOIS PAR L'ADMINISTRATEUR ═══
 *
 * Comme pour FIREBASE_CONFIG, il faut un identifiant de projet Google Cloud
 * avant que ce module fonctionne : voir le commentaire au-dessus de
 * GOOGLE_PHOTOS_CLIENT_ID dans firebase-config.js.
 */

/**
 * Durée maximale d'attente d'une sélection, une fois la fenêtre Google
 * ouverte. Le proche peut hésiter, demander l'avis de Jean, chercher une
 * photo précise — mais une page qui attend en silence indéfiniment, onglet
 * oublié ouvert, n'est pas un repli acceptable non plus.
 */
const GOOGLE_PHOTOS_ATTENTE_MAX_MS = 10 * 60 * 1000;

/** Espacement entre deux vérifications de la sélection en cours. Les
 * sessions annoncent leur propre intervalle conseillé (pollingConfig) ; ceci
 * n'est qu'un repli si jamais ce champ manquait. */
const GOOGLE_PHOTOS_INTERVALLE_DEFAUT_MS = 3000;

class GooglePhotosPicker {
  /** @param clientId voir GOOGLE_PHOTOS_CLIENT_ID dans firebase-config.js. */
  constructor(clientId) {
    this._clientId = clientId;
    this._jeton = null;
    this._clientJeton = null;
  }

  /** Faux tant que le réglage Google Cloud (client ID) n'a pas été fait —
   * le bouton reste alors affiché mais explique pourquoi il ne fait rien,
   * plutôt que de disparaître sans explication. */
  get configuré() {
    return Boolean(this._clientId) && typeof google !== "undefined" && !!google.accounts;
  }

  /**
   * Un jeton d'accès valide, en redemandant le consentement du proche si
   * nécessaire. Un seul jeton par page : le proche ne doit autoriser l'accès
   * qu'une fois par appel, pas à chaque photo choisie.
   */
  _jetonValide() {
    return new Promise((résoudre, rejeter) => {
      if (this._jeton) {
        résoudre(this._jeton);
        return;
      }
      if (!this._clientJeton) {
        this._clientJeton = google.accounts.oauth2.initTokenClient({
          client_id: this._clientId,
          scope: "https://www.googleapis.com/auth/photospicker.mediaitems.readonly",
          callback: (réponse) => {
            if (réponse && réponse.access_token) {
              this._jeton = réponse.access_token;
              résoudre(this._jeton);
            } else {
              rejeter(new Error("Autorisation Google refusée ou interrompue."));
            }
          },
          error_callback: (erreur) => {
            rejeter(new Error(
              (erreur && erreur.type === "popup_closed")
                ? "Fenêtre Google fermée avant la fin de l'autorisation."
                : "Autorisation Google impossible."
            ));
          },
        });
      }
      this._clientJeton.requestAccessToken({ prompt: this._jeton ? "" : "consent" });
    });
  }

  async _appel(chemin, options = {}) {
    const jeton = await this._jetonValide();
    const réponse = await fetch(`https://photospicker.googleapis.com/v1/${chemin}`, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${jeton}` },
    });
    if (réponse.status === 401) {
      // Jeton expiré en cours de route (session longue) : on en redemande un
      // et on retente une seule fois, plutôt que d'échouer sur une cause que
      // le proche ne peut pas deviner depuis un message d'erreur technique.
      this._jeton = null;
      const nouveauJeton = await this._jetonValide();
      const nouvelleRéponse = await fetch(`https://photospicker.googleapis.com/v1/${chemin}`, {
        ...options,
        headers: { ...(options.headers || {}), Authorization: `Bearer ${nouveauJeton}` },
      });
      if (!nouvelleRéponse.ok) throw new Error(`Google Photos a refusé la demande (${nouvelleRéponse.status}).`);
      return nouvelleRéponse.json();
    }
    if (!réponse.ok) throw new Error(`Google Photos a refusé la demande (${réponse.status}).`);
    return réponse.json();
  }

  /**
   * Ouvre le sélecteur Google Photos dans un nouvel onglet, attend que le
   * proche y choisisse ses photos, les télécharge, et renvoie des fichiers
   * utilisables tels quels par recueils.créer()/ajouter() — ce module ignore
   * tout des recueils, exactement comme recueils.js ignore tout des appels.
   *
   * @param onStatut appelée avec une phrase à afficher pendant l'attente.
   */
  async choisir(onStatut = () => {}) {
    if (!this.configuré) {
      throw new Error(
        "Import depuis Google Photos non configuré sur cette installation " +
        "(identifiant Google Cloud manquant — réglage à faire une fois par l'administrateur)."
      );
    }

    // ═══ OUVERTE TOUT DE SUITE, VIDE — PAS APRÈS COUP ═══
    //
    // Si on attend d'avoir l'adresse du sélecteur (après l'autorisation
    // Google ET la création de la session, deux allers-retours réseau) pour
    // appeler window.open(), le navigateur ne voit plus ça comme la
    // conséquence directe du clic et bloque la fenêtre — SANS TOUJOURS
    // PRÉVENIR : rien ne s'ouvre, et rien n'indique pourquoi. C'était
    // exactement ce qui se passait. Ouvrir une fenêtre vide ICI, avant le
    // premier `await`, reste dans le geste du clic ; on la fait ensuite
    // naviguer vers la bonne adresse une fois celle-ci connue — ça, aucun
    // navigateur ne le bloque.
    const fenêtre = window.open("", "_blank", "noopener");
    if (!fenêtre) {
      throw new Error("La fenêtre Google Photos a été bloquée par le navigateur. Autorisez les popups pour ce site et réessayez.");
    }

    onStatut("Autorisation Google…");
    let session;
    try {
      session = await this._appel("sessions", { method: "POST" });
    } catch (e) {
      fenêtre.close();
      throw e;
    }

    fenêtre.location.href = session.pickerUri;

    onStatut("Choisissez vos photos dans la fenêtre Google Photos, puis revenez ici…");
    const intervalleMs = analyserDuréePickerISO8601(
      session.pollingConfig && session.pollingConfig.pollInterval
    ) || GOOGLE_PHOTOS_INTERVALLE_DEFAUT_MS;

    const début = Date.now();
    let état = session;
    while (!état.mediaItemsSet) {
      if (Date.now() - début > GOOGLE_PHOTOS_ATTENTE_MAX_MS) {
        await this._appel(`sessions/${session.id}`, { method: "DELETE" }).catch(() => {});
        throw new Error("Sélection abandonnée : rien n'a été choisi dans le délai imparti.");
      }
      await new Promise((r) => setTimeout(r, intervalleMs));
      état = await this._appel(`sessions/${session.id}`);
    }

    onStatut("Photos choisies, téléchargement…");
    // La sélection est faite : la fenêtre Google Photos n'a plus rien à
    // montrer. On la referme nous-mêmes plutôt que de laisser un onglet
    // Google ouvert sans raison après coup.
    try { fenêtre.close(); } catch (e) { /* onglet déjà fermé par le proche, tant mieux */ }
    const { mediaItems } = await this._appel(`mediaItems?sessionId=${encodeURIComponent(session.id)}&pageSize=100`);
    await this._appel(`sessions/${session.id}`, { method: "DELETE" }).catch(() => {});

    if (!mediaItems || !mediaItems.length) {
      throw new Error("Aucune photo choisie.");
    }

    const jeton = await this._jetonValide();
    const fichiers = [];
    for (const item of mediaItems) {
      const fichier = item.mediaFile || {};
      // "=d" demande les octets d'origine plutôt qu'un aperçu redimensionné
      // — exactement ce que recueils.js attend (voir son en-tête : « on
      // transporte le fichier tel quel, et la tablette décide »).
      const réponse = await fetch(`${fichier.baseUrl}=d`, {
        headers: { Authorization: `Bearer ${jeton}` },
      });
      if (!réponse.ok) {
        console.warn("[GooglePhotos] Téléchargement refusé :", fichier.filename, réponse.status);
        continue;
      }
      const octets = await réponse.blob();
      fichiers.push(new File(
        [octets],
        fichier.filename || `photo-${item.id}.jpg`,
        { type: fichier.mimeType || octets.type || "image/jpeg" }
      ));
    }

    if (!fichiers.length) {
      throw new Error("Les photos choisies n'ont pas pu être téléchargées.");
    }
    return fichiers;
  }
}

/** Les durées renvoyées par l'API Picker suivent ISO 8601 ("3.5s"), pas de
 * simples secondes — un format que `Number()` ne lit pas. */
function analyserDuréePickerISO8601(texte) {
  const correspond = /^(\d+(?:\.\d+)?)s$/.exec(String(texte || ""));
  return correspond ? Math.round(parseFloat(correspond[1]) * 1000) : null;
}
