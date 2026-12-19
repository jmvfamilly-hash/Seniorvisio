package com.seniorvisio.signaling

import com.google.firebase.FirebaseApp
import com.google.firebase.firestore.DocumentChange
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import com.google.firebase.firestore.Source
import com.seniorvisio.BuildConfig
import com.seniorvisio.core.CallTrace
import com.seniorvisio.core.SessionTranscriptionPwa

data class RemoteIceCandidate(
    val sdpMid: String?,
    val sdpMLineIndex: Int,
    val candidate: String
)

/**
 * Boîte aux lettres Firestore pour l'échange SDP/ICE entre la tablette et le
 * PWA appelant (voir web-caller/webrtc-engine.js pour le pendant navigateur).
 * Un document par appel dans `calls`, avec une sous-collection de candidats
 * ICE par camp. Ne connaît rien à WebRTC : uniquement de la lecture/écriture
 * Firestore, pour garder WebRtcCallEngine indépendant du transport réseau.
 */
class CallSignalingClient {

    private val db get() = FirebaseFirestore.getInstance()
    private fun callDoc(callId: String) = db.collection(CALLS_COLLECTION).document(callId)

    /** false tant que google-services.json n'a pas été fourni (voir README). */
    fun isAvailable(): Boolean = try {
        FirebaseApp.getInstance()
        true
    } catch (e: IllegalStateException) {
        false
    }

    /**
     * Notifie uniquement des appels *nouvellement* mis en sonnerie après
     * l'appel de cette fonction. `callerPhotoBase64` est une photo (JPEG,
     * capturée sur le navigateur du proche à l'ouverture de l'appel) pour
     * une reconnaissance visuelle immédiate — null si absente ou trop lourde.
     */
    fun listenForRingingCalls(
        /**
         * ═══ L'ERREUR N'EST PLUS JETÉE, ET C'EST UN CORRECTIF DE PANNE ═══
         *
         * Cette écoute ignorait son erreur. Or un écouteur Firestore qui en
         * reçoit une est DÉFINITIVEMENT TERMINÉ : il ne se réarme jamais tout
         * seul. Une coupure réseau mal tombée, un refus momentané, et la
         * tablette cessait de voir les appels — sans rien afficher, sans rien
         * journaliser, et sans que personne puisse le deviner.
         *
         * Constaté en usage réel sur la tablette d'essai : elle est devenue
         * injoignable, et RELANCER L'APPLICATION N'A PAS SUFFI — seul un
         * redémarrage l'a rétablie. C'est la signature exacte de ce défaut :
         * l'écoute vit dans un service de premier plan qui survit à la
         * fermeture de l'application, donc l'écouteur mort lui survivait
         * aussi.
         *
         * Celui qui appelle doit réarmer (voir CallListenerService).
         */
        onErreur: (Exception) -> Unit = {},
        /**
         * En DERNIER, et ce n'est pas un détail de style : en Kotlin la lambda
         * écrite après la parenthèse se rattache au dernier paramètre. Placé
         * avant onErreur, ce rappel-ci ne pouvait pas être fourni ainsi — le
         * bloc allait remplir onErreur, et le compilateur réclamait onIncoming.
         */
        onIncoming: (
            callId: String,
            callerName: String,
            callerPhotoBase64: String?,
            sousTitres: Boolean,
        ) -> Unit,
    ): ListenerRegistration {
        var isFirstSnapshot = true
        return db.collection(CALLS_COLLECTION)
            .whereEqualTo(FIELD_STATUS, STATUS_RINGING)
            .addSnapshotListener { snapshot, erreur ->
                if (erreur != null) {
                    onErreur(erreur)
                    return@addSnapshotListener
                }
                val wasFirst = isFirstSnapshot
                isFirstSnapshot = false
                if (snapshot == null || wasFirst) return@addSnapshotListener
                snapshot.documentChanges.forEach { change ->
                    if (change.type == DocumentChange.Type.ADDED) {
                        val callerName = change.document.getString(FIELD_CALLER_NAME) ?: "un proche"
                        val photo = change.document.getString(FIELD_CALLER_PHOTO)
                        // Lu ICI, dans le même instantané que le nom, et non
                        // par une seconde lecture : le mode décide s'il faut
                        // faire sonner la tablette, et cette décision se prend
                        // avant tout le reste. Une lecture séparée arriverait
                        // après le premier son.
                        val sousTitres = change.document.getBoolean(FIELD_SOUS_TITRES_MODE) == true
                        onIncoming(change.document.id, callerName, photo, sousTitres)
                    }
                }
            }
    }

    /**
     * Relit le mode « Sous-titres » directement dans le document d'appel.
     *
     * ═══ POURQUOI UNE SECONDE SOURCE POUR LA MÊME INFORMATION ═══
     *
     * Le chemin normal porte le mode dans l'extra de l'intention, lu dans le
     * même instantané Firestore que le nom de l'appelant. Mais ce n'est pas
     * le seul chemin : quand Android suspend la connexion Firestore (Doze,
     * écran éteint depuis un moment — donc précisément après un appui sur
     * « Sommeil »), l'appel arrive par notification push, dont la charge
     * utile est composée par une fonction Cloud déployée séparément.
     *
     * Deux versions déployées à des moments différents finissent toujours par
     * diverger. Si cette fonction-là est en retard d'un déploiement, l'extra
     * manque, et un appel « Sous-titres » ferait sonner la tablette à côté
     * d'un proche assis dans la pièce.
     *
     * Le document, lui, porte la vérité dans les deux cas. L'extra reste la
     * voie rapide — elle évite le tout premier son — et cette lecture-ci
     * corrige si elle s'est trompée.
     */
    fun fetchSousTitresMode(callId: String, onResult: (Boolean) -> Unit) {
        callDoc(callId).get()
            .addOnSuccessListener { doc -> onResult(doc.getBoolean(FIELD_SOUS_TITRES_MODE) == true) }
            .addOnFailureListener { onResult(false) }
    }

    fun fetchOfferSdp(callId: String, onResult: (String?) -> Unit) {
        callDoc(callId).get()
            .addOnSuccessListener { doc -> onResult(doc.getString(FIELD_OFFER_SDP)) }
            .addOnFailureListener { onResult(null) }
    }

    /**
     * La réponse SDP de la tablette, et le passage en « connecté ».
     *
     * ═══ L'ÉCRITURE LA PLUS IMPORTANTE DE TOUT L'APPEL ═══
     *
     * Sans elle, le proche reste sur un écran d'attente pendant que Jean, lui,
     * voit bien la visio démarrer : la tablette passe à l'état ACTIVE que
     * cette écriture aboutisse ou non. Les deux côtés racontent alors des
     * choses opposées, et celui qui appelle conclut que « ça ne marche pas »
     * sans qu'aucun des deux ne sache où ça s'est arrêté.
     *
     * Elle était écrite sans le moindre écouteur — ni succès, ni échec, ni
     * trace. Un refus disparaissait donc entièrement, exactement comme les
     * consignes du proche disparaissaient avant qu'on ne les instrumente
     * (voir _envoyerConsigne dans web-caller/webrtc-engine.js, et l'accident
     * du diaporama qu'il raconte).
     *
     * La taille est journalisée avec, et ce n'est pas décoratif : ce document
     * porte DÉJÀ l'offre SDP et la photo de l'appelant encodée. Firestore
     * refuse au-delà d'un mébioctet, et c'est précisément ainsi que la panne
     * du diaporama s'était produite. Si la cause est là, ce chiffre le dira
     * du premier coup au lieu de coûter une semaine.
     */
    fun sendAnswer(callId: String, sdp: String) {
        CallTrace.record("APPEL réponse envoi", "${sdp.length} caractères de SDP")
        callDoc(callId).update(mapOf(FIELD_ANSWER_SDP to sdp, FIELD_STATUS to STATUS_CONNECTED))
            .addOnSuccessListener {
                CallTrace.record("APPEL réponse envoi", "acceptée par Firestore — le proche peut se connecter")
            }
            .addOnFailureListener { e ->
                CallTrace.record(
                    "APPEL réponse ÉCHEC",
                    "${e.javaClass.simpleName} : ${e.message ?: "sans message"} — " +
                        "le proche ne recevra jamais la réponse",
                )
            }
    }

    /**
     * Où en est Jean dans le recueil présenté, quel que soit celui des deux
     * qui a commandé le déplacement.
     *
     * Écrit sans écouteur d'échec, contrairement à la réponse SDP : un rang
     * perdu désynchronise l'affichage du proche pendant quelques secondes,
     * là où une réponse perdue empêche l'appel d'exister. La position
     * suivante corrigera d'elle-même.
     */
    fun publierPositionRecueil(callId: String, rang: Int, total: Int) {
        callDoc(callId).update(
            mapOf(FIELD_RECUEIL_RANG_AFFICHE to rang, FIELD_RECUEIL_TOTAL_AFFICHE to total)
        )
    }

    /**
     * La forme réelle de la bande de consultation chez Jean (largeur / hauteur
     * en pixels), pour que le cadre pointillé du PWA ait la même proportion
     * que ce que Jean voit vraiment — sans quoi un cadrage posé pile sur une
     * vignette 4/3 peut laisser des bandes chez Jean si sa dalle a une autre
     * forme. Voir docs/architecture-zoom-pan-recueil.md.
     */
    fun publierProportionRecueil(callId: String, ratio: Double) {
        callDoc(callId).update(FIELD_RECUEIL_BANDE_RATIO, ratio)
    }

    /**
     * Le cadrage que la tablette vient réellement d'appliquer — pas celui
     * demandé, celui posé. Le PWA compare les deux pour savoir si sa consigne
     * a eu lieu (cadre vert) ou reste en attente (cadre jaune).
     */
    fun publierCadrageAppliqué(callId: String, zoom: Float, panX: Float, panY: Float) {
        callDoc(callId).update(
            mapOf(
                FIELD_RECUEIL_ZOOM_AFFICHE to zoom.toDouble(),
                FIELD_RECUEIL_PAN_X_AFFICHE to panX.toDouble(),
                FIELD_RECUEIL_PAN_Y_AFFICHE to panY.toDouble(),
            )
        )
    }

    fun updateStatus(callId: String, status: String) {
        callDoc(callId).update(FIELD_STATUS, status)
            .addOnFailureListener { e ->
                CallTrace.record("APPEL état ÉCHEC", "« $status » non écrit : ${e.message ?: e.javaClass.simpleName}")
            }
    }

    /**
     * Cause exacte d'un échec de préparation d'appel côté tablette (voir
     * WebRtcCallEngine.reportPreparationError) — jusqu'ici entièrement
     * silencieuse, un raccroché sans la moindre explication ni pour le
     * proche, ni depuis la console Firebase.
     */
    fun reportCalleeError(callId: String, message: String) {
        callDoc(callId).update(FIELD_CALLEE_ERROR, message)
    }

    /**
     * Diagnostic de la transcription temps réel de l'appel (voir
     * WebRtcCallEngine.attachTranscriptionSink) : confirme si le flux audio
     * distant atteint bien le transcripteur, et remonte les échecs de
     * connexion AssemblyAI — utile tant que ce circuit n'a pas encore été
     * confirmé fiable en usage réel, sans quoi seul le journal système
     * (inaccessible sans Mac ni ordinateur relié à la tablette) le révélerait.
     */
    fun reportCaptionDebug(callId: String, message: String) {
        callDoc(callId).update(FIELD_CAPTION_DEBUG, message)
    }

    /**
     * Ce que le PWA doit utiliser pour transcrire lui-même la voix de
     * l'aidant (voir docs/architecture-transcription-pwa.md) — un jeton
     * (AssemblyAI) ou une URL de session déjà prête (Gladia), jamais la clé
     * elle-même. `session` à null efface les champs (moteur vide), signal
     * pour le PWA de couper sa connexion : la transcription PWA vient de
     * s'arrêter côté tablette (sous-titres décochés, ou bascule micro→pièce).
     */
    fun publierSessionTranscriptionPwa(callId: String, session: SessionTranscriptionPwa?) {
        callDoc(callId).update(
            mapOf(
                FIELD_TRANSCRIPTION_PWA_MOTEUR to (session?.moteur ?: ""),
                FIELD_TRANSCRIPTION_PWA_VALEUR to (session?.valeur ?: ""),
                FIELD_TRANSCRIPTION_PWA_EXPIRE to (session?.expireAtMs ?: 0L),
            )
        )
    }

    /**
     * Le texte que le PWA vient de transcrire lui-même, provisoire ou clos
     * (voir docs/architecture-transcription-pwa.md). Relayé tel quel vers
     * HomeZonesController.submitTranscription par WebRtcCallEngine — il n'y a
     * plus d'audio à transcrire ici, seulement du texte déjà produit.
     */
    data class TexteTranscritPwa(val texte: String, val estFinal: Boolean)

    fun listenForTranscriptionPwa(callId: String, onTexte: (TexteTranscritPwa) -> Unit): ListenerRegistration =
        listenForFieldChange(
            callId,
            read = { snapshot ->
                val texte = snapshot.getString(FIELD_TRANSCRIPTION_PWA_TEXTE)
                if (texte.isNullOrBlank()) null
                else TexteTranscritPwa(texte, snapshot.getBoolean(FIELD_TRANSCRIPTION_PWA_FINAL) ?: false)
            },
            onChange = onTexte,
        )

    /**
     * Le PWA signale ici l'état réel de SA connexion au service de
     * transcription (ouverte/fermée) — pas `captionsActive`, qui dit
     * seulement que la fonction est demandée. C'est ce signal, et lui seul,
     * qui doit déclencher UsageStats.noteTranscriptionStart/Stop : la
     * tablette ne voit plus l'audio ni la session elle-même, et facturer sur
     * la seule demande compterait du temps y compris quand le PWA n'a en
     * réalité jamais réussi à se connecter.
     */
    fun listenForTranscriptionPwaConnectee(callId: String, onChange: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(
            callId,
            read = { snapshot -> snapshot.getBoolean(FIELD_TRANSCRIPTION_PWA_CONNECTEE) },
            onChange = onChange,
        )

    fun addCandidate(callId: String, candidate: RemoteIceCandidate) {
        callDoc(callId).collection(CALLEE_CANDIDATES).add(
            mapOf(
                "sdpMid" to candidate.sdpMid,
                "sdpMLineIndex" to candidate.sdpMLineIndex,
                "candidate" to candidate.candidate
            )
        )
    }

    /**
     * Écoute UN champ du document d'appel, et ne prévient que lorsque sa
     * valeur a réellement changé.
     *
     * ═══ POURQUOI CETTE COMPARAISON EST INDISPENSABLE ═══
     *
     * Firestore ne sait pas écouter un champ : il écoute un document. Or
     * toutes les consignes du proche — volume, micro, même pièce, sous-titres
     * géants, aperçu caméra, écoute de la pièce — vivent dans le MÊME document
     * que le texte affiché chez Jean, que `publishScreenState` réécrit
     * plusieurs fois par seconde pendant que le proche parle.
     *
     * Chacune de ces écritures redéclenchait donc les six écouteurs, qui
     * relisaient leur champ inchangé et réappliquaient leur effet. Le coût
     * n'est pas théorique :
     *
     *   - le journal technique se remplissait de consignes identiques au
     *     rythme de la parole. Un appel de sept minutes a chassé **25 843
     *     lignes** de son propre journal, dont tout le milieu de l'appel ;
     *   - `rampVolumeTo` relançait une rampe d'une seconde plusieurs fois par
     *     seconde, donc une rampe n'arrivait jamais à son terme ;
     *   - `setEnabled` était reposé sur le micro à la même cadence.
     *
     * Rien de tout cela ne plantait, et c'est précisément le problème : la
     * seule victime visible était le journal, c'est-à-dire l'instrument avec
     * lequel on cherche les pannes.
     *
     * La toute première notification passe toujours (rien n'a encore été vu),
     * donc l'état initial de l'appel est bien appliqué.
     */
    private fun <T : Any> listenForFieldChange(
        callId: String,
        read: (DocumentSnapshot) -> T?,
        onChange: (T) -> Unit,
    ): ListenerRegistration {
        var lastSeen: T? = null
        return callDoc(callId).addSnapshotListener { snapshot, _ ->
            val value = snapshot?.let(read) ?: return@addSnapshotListener
            if (value == lastSeen) return@addSnapshotListener
            lastSeen = value
            onChange(value)
        }
    }

    /**
     * Ce que l'appelant demande de montrer d'un recueil : lequel, et à quel
     * rang. `recueilId` à null signifie « referme ».
     *
     * DEUX NOMBRES, ET AUCUN OCTET D'IMAGE. C'est la leçon de la galerie qui
     * ne s'affichait pas : une photo encodée dans le document d'appel le
     * faisait dépasser le mébioctet, l'écriture était refusée, et le refus
     * tombait dans un catch muet. Ici les photos sont déjà sur la tablette —
     * ce qui circule pèse quelques octets, et le défilement ne dépend plus du
     * réseau.
     */
    data class CommandeRecueil(val recueilId: String?, val index: Int)

    /**
     * Suit la consigne de lecture d'un recueil.
     *
     * Les deux champs sont lus dans le MÊME instantané et comparés ensemble :
     * changer de rang ne doit pas produire deux notifications, dont une avec
     * l'ancien recueil et le nouveau rang. L'égalité de la data class s'en
     * charge, et c'est la raison de son existence ici plutôt que deux
     * écouteurs séparés.
     */
    fun listenForRecueilCommande(
        callId: String,
        onCommande: (CommandeRecueil) -> Unit,
    ): ListenerRegistration =
        listenForFieldChange(
            callId,
            { snapshot ->
                CommandeRecueil(
                    recueilId = snapshot.getString(FIELD_RECUEIL_ID),
                    index = (snapshot.getLong(FIELD_RECUEIL_INDEX) ?: 0L).toInt(),
                )
            },
            onCommande,
        )

    /**
     * Le cadrage voulu par le proche sur la photo actuellement montrée :
     * zoom absolu, centre normalisé (0..1 dans la photo), et loupe flottante
     * active ou non. Voir docs/architecture-zoom-pan-recueil.md.
     *
     * Aucun octet d'image ici non plus — même raison que [CommandeRecueil] :
     * trois nombres et un booléen, pesant rien, plutôt qu'une capture
     * d'écran à chaque geste.
     */
    data class CommandeCadrage(
        val zoom: Float,
        val panX: Float,
        val panY: Float,
        val loupe: Boolean,
    )

    fun listenForCadrageCommande(
        callId: String,
        onCommande: (CommandeCadrage) -> Unit,
    ): ListenerRegistration =
        listenForFieldChange(
            callId,
            { snapshot ->
                CommandeCadrage(
                    zoom = (snapshot.getDouble(FIELD_RECUEIL_ZOOM) ?: 1.0).toFloat(),
                    panX = (snapshot.getDouble(FIELD_RECUEIL_PAN_X) ?: 0.5).toFloat(),
                    panY = (snapshot.getDouble(FIELD_RECUEIL_PAN_Y) ?: 0.5).toFloat(),
                    loupe = snapshot.getBoolean(FIELD_RECUEIL_LOUPE) ?: false,
                )
            },
            onCommande,
        )

    /** Niveau de volume choisi à distance par l'appelant (voir web-caller/webrtc-engine.js). */
    fun listenForRemoteVolume(callId: String, onVolume: (Double) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getDouble(FIELD_REMOTE_VOLUME) }, onVolume)

    /**
     * Signale le début du décompte d'alerte côté tablette, pour que le PWA
     * appelant puisse en afficher la progression en direct (voir
     * web-caller/app.js). L'horodatage vient du serveur Firestore, pas de
     * l'horloge locale de la tablette, pour rester cohérent malgré un
     * éventuel décalage d'horloge entre les deux appareils.
     */
    fun startAlertCountdown(callId: String, durationSeconds: Int) {
        callDoc(callId).update(
            mapOf(
                FIELD_ALERT_STARTED_AT to FieldValue.serverTimestamp(),
                FIELD_ALERT_DURATION to durationSeconds
            )
        )
    }

    /** Active/désactive à distance le mode "sous-titres géants" côté tablette (voir web-caller/app.js). */
    fun listenForCaptionMode(callId: String, onEnabled: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_CAPTION_MODE) }, onEnabled)

    /**
     * L'appelant demande que la transcription écoute la pièce de Jean plutôt
     * que sa propre voix (voir WebRtcCallEngine.listenForMicToRoom) — pour
     * suivre par écrit ce que dit quelqu'un présent auprès de lui, un soignant
     * par exemple, sans raccrocher.
     *
     * Seule la source de la transcription bascule : le son continue de
     * circuler dans les deux sens, l'appelant peut donc parler avec la
     * personne présente dans la pièce pendant tout ce temps.
     */
    fun listenForMicToRoom(callId: String, onEnabled: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_MIC_TO_ROOM) }, onEnabled)


    /**
     * Active/désactive à distance l'aperçu de sa propre caméra affiché à
     * Jean (petite vignette en haut de son écran) — masqué par défaut,
     * c'est le proche qui décide de l'activer depuis le PWA, pas un bouton
     * sur la tablette.
     */
    fun listenForSelfPreviewMode(callId: String, onEnabled: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_SELF_PREVIEW) }, onEnabled)

    /**
     * Micro de la tablette coupé à distance par le proche (voir
     * WebRtcCallEngine.listenForMicMute) : sert à localiser un écho sans
     * ambiguïté, et à couper un bruit de fond gênant chez Jean.
     */
    fun listenForMicMute(callId: String, onMuted: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_MIC_MUTED) }, onMuted)

    /**
     * Bureau Android distant activé depuis le PWA (voir
     * docs/architecture-diaporama-galeries.md, §5) : le proche bascule une
     * application (Chrome pour l'instant) dans la bande que se partagent
     * d'ordinaire la vidéo et les recueils, pilotée depuis le PWA plutôt que
     * montrée en miroir.
     */
    fun listenForBureauDistant(callId: String, onActif: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_BUREAU_DISTANT) }, onActif)

    /**
     * Navigation web pilotée à distance (voir
     * docs/architecture-diaporama-galeries.md, §4.4 et
     * NavigationWebController) : même bande que le bureau distant et les
     * recueils, mais le contenu est un WebView ordinaire de cette app plutôt
     * qu'une autre application sur un VirtualDisplay.
     */
    fun listenForNavigationWebActif(callId: String, onActif: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_NAVIGATION_WEB_ACTIF) }, onActif)

    /**
     * Un geste ou une instruction de navigation envoyé par le proche depuis
     * l'aperçu affiché côté PWA (taper, glisser, zoomer, écrire, revenir,
     * avancer, charger une adresse).
     *
     * `sequence` est un compteur qui augmente à chaque envoi, même pour deux
     * commandes identiques (deux appuis au même endroit) : sans lui,
     * listenForFieldChange — qui ignore une valeur inchangée — avalerait le
     * second appui silencieusement.
     */
    data class CommandeNavigationWeb(
        val type: String,
        val xNorm: Double? = null,
        val yNorm: Double? = null,
        val xFinNorm: Double? = null,
        val yFinNorm: Double? = null,
        val zoom: String? = null,
        val texte: String? = null,
        val url: String? = null,
        val sequence: Long = 0,
    )

    fun listenForNavigationWebCommande(
        callId: String,
        onCommande: (CommandeNavigationWeb) -> Unit,
    ): ListenerRegistration =
        listenForFieldChange(
            callId,
            { snapshot ->
                val type = snapshot.getString(FIELD_NAV_WEB_CMD_TYPE) ?: return@listenForFieldChange null
                CommandeNavigationWeb(
                    type = type,
                    xNorm = snapshot.getDouble(FIELD_NAV_WEB_CMD_X),
                    yNorm = snapshot.getDouble(FIELD_NAV_WEB_CMD_Y),
                    xFinNorm = snapshot.getDouble(FIELD_NAV_WEB_CMD_X_FIN),
                    yFinNorm = snapshot.getDouble(FIELD_NAV_WEB_CMD_Y_FIN),
                    zoom = snapshot.getString(FIELD_NAV_WEB_CMD_ZOOM),
                    texte = snapshot.getString(FIELD_NAV_WEB_CMD_TEXTE),
                    url = snapshot.getString(FIELD_NAV_WEB_CMD_URL),
                    sequence = snapshot.getLong(FIELD_NAV_WEB_CMD_SEQ) ?: 0L,
                )
            },
            onCommande,
        )

    /**
     * Aperçu de ce que Jean voit dans le WebView, renvoyé après chaque
     * commande (voir NavigationWebController). Volontairement petit —
     * quelques dizaines de kilooctets, jamais un flux continu — pour ne pas
     * reproduire la mésaventure de la galerie (voir CommandeRecueil :
     * "deux nombres, et aucun octet d'image").
     */
    fun publishNavigationWebApercu(callId: String, apercuBase64: String) {
        callDoc(callId).update(FIELD_NAV_WEB_APERCU, apercuBase64)
            .addOnFailureListener { e ->
                CallTrace.record("APPEL navigation web ÉCHEC", "aperçu non écrit : ${e.message ?: e.javaClass.simpleName}")
            }
    }

    /**
     * L'appelant signale qu'il est dans la même pièce que Jean (voir
     * WebRtcCallEngine.listenForSameRoomMode) : le son de la tablette est
     * alors entièrement coupé, le texte continue de s'afficher.
     */
    fun listenForSameRoomMode(callId: String, onEnabled: (Boolean) -> Unit): ListenerRegistration =
        listenForFieldChange(callId, { it.getBoolean(FIELD_SAME_ROOM_MODE) }, onEnabled)

    /**
     * Publie l'état de l'écran de Jean : le texte réellement affiché dans
     * chacune de ses deux zones (null quand la zone est vide), et l'avance en
     * secondes que le proche a prise sur ce que Jean a eu le temps de lire
     * (voir RollingCaptionZone.pendingSeconds).
     *
     * Le PWA rejoue ces textes tels quels plutôt que la transcription brute,
     * qui a toujours de l'avance : c'est ce qui lui permet de montrer au
     * proche exactement ce que Jean a sous les yeux, au même instant (voir
     * web-caller/app.js).
     *
     * Les trois valeurs partent dans une seule écriture : appelée plusieurs
     * fois par minute pendant tout l'appel, la découper en trois multiplierait
     * d'autant les écritures Firestore et les réveils du listener d'en face,
     * qui écoute le document entier.
     */
    /**
     * Décrit l'écran de Jean au PWA pour qu'il puisse en dessiner une réplique
     * fidèle : proportions réelles de la dalle, ordre des zones tel que réglé
     * par l'admin, palette claire ou sombre en cours, et contenu de la zone
     * d'information.
     *
     * Ces valeurs sont publiées plutôt que recalculées côté PWA : le proche
     * peut être dans une autre ville (météo différente), sur une tablette aux
     * proportions différentes, et l'ordre des zones n'existe que côté
     * tablette. Tout recalcul divergerait, ce qui viderait de son sens l'idée
     * même de montrer au proche ce que Jean voit.
     *
     * Écrit rarement (à la connexion, puis au changement de palette ou au
     * rafraîchissement du quart d'heure), contrairement à publishScreenState
     * qui suit le rythme de la parole — d'où deux méthodes séparées.
     */
    fun publishScreenLayout(
        callId: String,
        aspectRatio: Double,
        zoneOrder: String,
        isDark: Boolean,
        infoMoment: String?,
        infoWeather: String?,
        infoDate: String?,
        captionCharsPerLine: Int,
        captionLines: Int,
    ) {
        callDoc(callId).update(
            mapOf(
                FIELD_SCREEN_ASPECT_RATIO to aspectRatio,
                // Géométrie réelle des zones de texte, mesurée chez Jean : le
                // PWA en a besoin pour couper ses lignes aux mêmes endroits
                // (voir RollingCaptionZone.charsPerLine).
                FIELD_CAPTION_CHARS_PER_LINE to captionCharsPerLine,
                FIELD_CAPTION_LINES to captionLines,
                FIELD_SCREEN_ZONE_ORDER to zoneOrder,
                FIELD_SCREEN_IS_DARK to isDark,
                FIELD_SCREEN_INFO_MOMENT to infoMoment,
                FIELD_SCREEN_INFO_WEATHER to infoWeather,
                FIELD_SCREEN_INFO_DATE to infoDate,
            )
        )
    }

    fun publishScreenState(callId: String, roomText: String?, callText: String?, lagSeconds: Float) {
        callDoc(callId).update(
            mapOf(
                FIELD_DISPLAYED_ROOM_TEXT to roomText,
                FIELD_DISPLAYED_CALL_TEXT to callText,
                FIELD_CAPTION_CATCHUP_LAG to lagSeconds.toDouble(),
            )
        )
    }

    /**
     * Écoute la demande de connexion immédiate déclenchée à distance par le
     * proche (bouton "Se connecter maintenant" côté PWA), pour ne pas
     * attendre la fin du décompte.
     */
    fun listenForForceConnect(callId: String, onForce: () -> Unit): ListenerRegistration {
        return callDoc(callId).addSnapshotListener { snapshot, _ ->
            val requested = snapshot?.getBoolean(FIELD_FORCE_CONNECT) ?: false
            if (requested) onForce()
        }
    }

    /**
     * Écoute la fin d'appel déclenchée à distance par le proche (bouton
     * "Annuler" pendant l'attente, ou "Raccrocher" une fois connecté), pour
     * que la tablette se referme aussi — sans ça, un raccroché côté proche
     * laissait la communication tourner indéfiniment côté tablette.
     *
     * Accuse réception tout de suite (voir accuserRéceptionRaccroché) : le
     * PWA attend ce champ avant de fermer sa propre connexion WebRTC (voir
     * cancelCall côté web-caller), pour ne jamais fermer l'ICE avant que la
     * tablette n'ait eu la moindre chance de recevoir ce statut.
     */
    fun listenForRemoteEnded(callId: String, onEnded: () -> Unit): ListenerRegistration {
        return callDoc(callId).addSnapshotListener { snapshot, _ ->
            if (snapshot?.getString(FIELD_STATUS) == STATUS_ENDED) {
                accuserRéceptionRaccroché(callId)
                onEnded()
            }
        }
    }

    /**
     * Écrit que la tablette a bien reçu le raccroché distant — c'est ce champ
     * que le PWA attend avant de fermer sa connexion WebRTC (voir
     * webrtc-engine.js, cancelCall) plutôt que de la fermer dès l'écriture de
     * "ended", sans savoir si la tablette l'a seulement reçue.
     *
     * Appelée des deux endroits qui peuvent détecter un raccroché distant :
     * l'écouteur normal (listenForRemoteEnded) et le filet posé sur la perte
     * ICE (voir lireStatutImmédiat côté WebRtcCallEngine) — si l'accusé
     * n'arrive toujours pas à temps côté PWA, elle a son propre repli
     * (fermeture après un court délai) plutôt que d'attendre indéfiniment.
     */
    fun accuserRéceptionRaccroché(callId: String) {
        callDoc(callId).update(FIELD_CALLEE_HANGUP_ACK, true)
            .addOnFailureListener { e ->
                CallTrace.record(
                    "APPEL raccroché accusé ÉCHEC",
                    e.message ?: e.javaClass.simpleName,
                )
            }
    }

    /**
     * Lecture ponctuelle du statut, forcée sur le serveur plutôt qu'attendue
     * d'un écouteur (voir listenForRemoteEnded) — sert de filet quand la
     * liaison ICE se rompt (voir WebRtcCallEngine.scheduleAutoHangupOnIceFailure) :
     * un raccroché propre côté PWA ferme la connexion WebRTC juste après avoir
     * écrit "ended", et rien ne garantit que l'écouteur livre ce changement
     * avant que l'ICE ne tombe — observé en production, la tablette attendait
     * alors les vingt secondes de grâce pour un lien qui n'avait jamais été
     * coupé par accident.
     *
     * Source.SERVER et non le cache : c'est justement le cas où le cache
     * local peut ne pas encore avoir reçu l'écriture.
     */
    fun lireStatutImmédiat(callId: String, onRésultat: (String?) -> Unit) {
        callDoc(callId).get(Source.SERVER)
            .addOnSuccessListener { snapshot -> onRésultat(snapshot.getString(FIELD_STATUS)) }
            .addOnFailureListener { onRésultat(null) }
    }

    /**
     * Enregistre le token FCM courant de la tablette, pour que la Cloud
     * Function (functions/index.js) puisse la réveiller par notification
     * push dès qu'un appel apparaît — voir SeniorVisioMessagingService.
     * Appelé au démarrage de l'appli et à chaque renouvellement du token
     * (celui-ci peut changer à tout moment, décision d'Android/Firebase).
     */
    fun registerDeviceToken(token: String) {
        if (!isAvailable()) return
        db.document(DEVICE_TOKEN_DOC).set(mapOf(FIELD_FCM_TOKEN to token), SetOptions.merge())
    }

    fun listenForCallerCandidates(callId: String, onCandidate: (RemoteIceCandidate) -> Unit): ListenerRegistration {
        return callDoc(callId).collection(CALLER_CANDIDATES)
            .addSnapshotListener { snapshot, _ ->
                snapshot?.documentChanges?.forEach { change ->
                    if (change.type == DocumentChange.Type.ADDED) {
                        val d = change.document
                        val candidate = d.getString("candidate") ?: return@forEach
                        onCandidate(
                            RemoteIceCandidate(
                                sdpMid = d.getString("sdpMid"),
                                sdpMLineIndex = (d.getLong("sdpMLineIndex") ?: 0L).toInt(),
                                candidate = candidate
                            )
                        )
                    }
                }
            }
    }

    companion object {
        /**
         * Boîte aux lettres des appels, propre à l'environnement (voir les
         * variantes dans app/build.gradle).
         *
         * Partagée entre production et validation, un appel d'essai ferait
         * sonner la tablette de Jean. Ce n'est pas une précaution de style :
         * c'est la seule chose qui sépare une séance de mise au point d'un
         * dérangement chez quelqu'un qui n'a aucun moyen de comprendre ce qui
         * se passe.
         */
        private val CALLS_COLLECTION = BuildConfig.CALLS_COLLECTION
        private const val CALLER_CANDIDATES = "callerCandidates"
        private const val CALLEE_CANDIDATES = "calleeCandidates"

        private const val FIELD_STATUS = "status"

        /** Voir accuserRéceptionRaccroché. */
        private const val FIELD_CALLEE_HANGUP_ACK = "calleeHangupAck"
        private const val FIELD_CALLER_NAME = "callerName"
        private const val FIELD_CALLER_PHOTO = "callerPhotoBase64"
        private const val FIELD_OFFER_SDP = "offerSdp"
        private const val FIELD_ANSWER_SDP = "answerSdp"
        private const val FIELD_RECUEIL_RANG_AFFICHE = "recueilRangAffiche"
        private const val FIELD_RECUEIL_TOTAL_AFFICHE = "recueilTotalAffiche"
        private const val FIELD_RECUEIL_BANDE_RATIO = "recueilBandeAspectRatio"
        private const val FIELD_RECUEIL_ZOOM_AFFICHE = "recueilZoomAffiche"
        private const val FIELD_RECUEIL_PAN_X_AFFICHE = "recueilPanXAffiche"
        private const val FIELD_RECUEIL_PAN_Y_AFFICHE = "recueilPanYAffiche"
        private const val FIELD_REMOTE_VOLUME = "remoteVolume"
        private const val FIELD_ALERT_STARTED_AT = "alertStartedAt"
        private const val FIELD_ALERT_DURATION = "alertDurationSeconds"
        private const val FIELD_CAPTION_MODE = "captionModeEnabled"
        private const val FIELD_MIC_TO_ROOM = "micToRoom"
        private const val FIELD_FORCE_CONNECT = "forceConnectRequested"
        private const val FIELD_SELF_PREVIEW = "selfPreviewEnabled"
        private const val FIELD_CAPTION_CATCHUP_LAG = "captionCatchUpLagSeconds"
        private const val FIELD_DISPLAYED_ROOM_TEXT = "displayedRoomText"
        private const val FIELD_DISPLAYED_CALL_TEXT = "displayedCallText"
        private const val FIELD_SCREEN_ASPECT_RATIO = "screenAspectRatio"
        private const val FIELD_CAPTION_CHARS_PER_LINE = "captionCharsPerLine"
        private const val FIELD_CAPTION_LINES = "captionLines"
        private const val FIELD_SCREEN_ZONE_ORDER = "screenZoneOrder"
        private const val FIELD_SCREEN_IS_DARK = "screenIsDark"
        private const val FIELD_RECUEIL_ID = "recueilId"
        private const val FIELD_RECUEIL_INDEX = "recueilIndex"
        private const val FIELD_RECUEIL_ZOOM = "recueilZoom"
        private const val FIELD_RECUEIL_PAN_X = "recueilPanX"
        private const val FIELD_RECUEIL_PAN_Y = "recueilPanY"
        private const val FIELD_RECUEIL_LOUPE = "recueilLoupe"
        private const val FIELD_SCREEN_INFO_MOMENT = "screenInfoMoment"
        private const val FIELD_SCREEN_INFO_WEATHER = "screenInfoWeather"
        private const val FIELD_SCREEN_INFO_DATE = "screenInfoDate"
        private const val FIELD_CALLEE_ERROR = "calleeErrorMessage"
        private const val FIELD_CAPTION_DEBUG = "captionDebugMessage"

        // Voir docs/architecture-transcription-pwa.md.
        private const val FIELD_TRANSCRIPTION_PWA_MOTEUR = "transcriptionPwaMoteur"
        private const val FIELD_TRANSCRIPTION_PWA_VALEUR = "transcriptionPwaValeur"
        private const val FIELD_TRANSCRIPTION_PWA_EXPIRE = "transcriptionPwaExpireAtMs"
        private const val FIELD_TRANSCRIPTION_PWA_TEXTE = "transcriptionPwaTexte"
        private const val FIELD_TRANSCRIPTION_PWA_FINAL = "transcriptionPwaFinal"
        private const val FIELD_TRANSCRIPTION_PWA_CONNECTEE = "transcriptionPwaConnectee"
        private const val FIELD_MIC_MUTED = "tabletMicMuted"
        private const val FIELD_BUREAU_DISTANT = "bureauDistantActif"
        private const val FIELD_NAVIGATION_WEB_ACTIF = "navigationWebActif"
        private const val FIELD_NAV_WEB_CMD_TYPE = "navigationWebCommandeType"
        private const val FIELD_NAV_WEB_CMD_X = "navigationWebCommandeX"
        private const val FIELD_NAV_WEB_CMD_Y = "navigationWebCommandeY"
        private const val FIELD_NAV_WEB_CMD_X_FIN = "navigationWebCommandeXFin"
        private const val FIELD_NAV_WEB_CMD_Y_FIN = "navigationWebCommandeYFin"
        private const val FIELD_NAV_WEB_CMD_ZOOM = "navigationWebCommandeZoom"
        private const val FIELD_NAV_WEB_CMD_TEXTE = "navigationWebCommandeTexte"
        private const val FIELD_NAV_WEB_CMD_URL = "navigationWebCommandeUrl"
        private const val FIELD_NAV_WEB_CMD_SEQ = "navigationWebCommandeSeq"
        private const val FIELD_NAV_WEB_APERCU = "navigationWebApercuBase64"
        private const val FIELD_SAME_ROOM_MODE = "sameRoomMode"

        /**
         * Le mode « Sous-titres », posé par le proche à la création de
         * l'appel et jamais changé ensuite.
         *
         * IMMUABLE POUR UNE RAISON : il décide s'il faut faire sonner, et on
         * ne peut pas dé-sonner. Les autres consignes de cet écran — volume,
         * micro coupé, même pièce — se règlent en pleine conversation ; celle
         * -ci se décide une fois, au départ, et le document la porte dès sa
         * création (voir app.js, demarrerSousTitres).
         */
        private const val FIELD_SOUS_TITRES_MODE = "sousTitresMode"

        /**
         * Document où la tablette dépose son jeton de notification.
         *
         * C'EST LE PLUS DANGEREUX DES QUATRE CHEMINS PARTAGÉS. Un seul jeton
         * y tient à la fois : une tablette d'essai qui écrirait le sien
         * VOLERAIT les appels de Jean, définitivement et sans le moindre
         * signe — sa tablette cesserait simplement de sonner, et rien nulle
         * part ne dirait pourquoi.
         */
        private val DEVICE_TOKEN_DOC = "devices/" + BuildConfig.DEVICE_ID
        private const val FIELD_FCM_TOKEN = "fcmToken"

        const val STATUS_RINGING = "ringing"
        const val STATUS_CONNECTED = "connected"
        const val STATUS_BLOCKED = "blocked"

        /**
         * Un appel arrivé alors qu'une conversation est déjà en cours (voir
         * IncomingCallService). Distinct de "blocked", qui veut dire que Jean
         * a refusé : ici il n'a rien refusé du tout, il n'a même pas été
         * dérangé — et le proche n'a pas à croire qu'on lui a raccroché au nez.
         */
        const val STATUS_BUSY = "busy"

        /**
         * Un appel arrivé pendant qu'un soignant a posé une pause de 30 minutes
         * (voir PauseAppels, IncomingCallService.isBlockedForCareBreak).
         * Distinct de "blocked" pour la même raison que "busy" : Jean n'a rien
         * refusé, il n'a même pas été dérangé.
         */
        const val STATUS_BLOCKED_CARE = "blocked_care"
        const val STATUS_ENDED = "ended"
    }
}
