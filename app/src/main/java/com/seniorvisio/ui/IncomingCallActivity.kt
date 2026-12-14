package com.seniorvisio.ui

import android.app.NotificationManager
import android.content.Intent
import android.content.res.Configuration
import android.animation.ArgbEvaluator
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.animation.ValueAnimator
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import android.widget.TextView
import com.seniorvisio.BuildConfig
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import com.seniorvisio.R
import com.seniorvisio.core.AdminConfig
import com.seniorvisio.core.BureauDistantController
import com.seniorvisio.core.NavigationWebController
import com.seniorvisio.core.Environnement
import com.seniorvisio.core.KioskManager
import com.seniorvisio.core.MiseEnVeille
import com.seniorvisio.core.CallTrace
import com.seniorvisio.core.TranscriptionSource
import com.seniorvisio.core.UsageStats
import com.seniorvisio.core.WebRtcCallEngine
import com.seniorvisio.recueil.LecteurRecueil
import com.seniorvisio.recueil.RecueilStore
import com.seniorvisio.signaling.CallSignalingClient
import com.seniorvisio.service.CallListenerService
import com.seniorvisio.service.IncomingCallService
import com.seniorvisio.service.OrdonnanceurPhotos
import com.seniorvisio.service.TimedCallAlertController
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Écran plein format affiché à chaque appel entrant : décompte visible
 * de `AdminConfig.countdownSeconds` (30s par défaut), avec un bouton
 * "Bloquer l'appel" que Jean peut presser à tout moment. Si le délai
 * s'écoule sans action, la connexion vidéo démarre automatiquement.
 *
 * Une fois connecté, ce n'est plus vraiment un autre écran que l'accueil du
 * point de vue de Jean : les mêmes trois zones restent en place (voir
 * HomeZonesController), seul le fond change — la vidéo du proche remplace le
 * fond uni, puis ses photos s'il lance un diaporama. Le texte de l'appel
 * s'affiche dans la zone 3, avec les mêmes règles de défilement que celui de
 * la pièce (voir RollingCaptionZone).
 *
 * L'appelant peut à tout moment demander que la transcription écoute la pièce
 * plutôt que sa propre voix (voir setupCaptionMode, listenForMicToRoom) : le
 * texte passe alors en zone 2, la zone 3 s'efface faute de source, et les deux
 * gardent leur place — Jean retrouve toujours chaque chose au même endroit. Le
 * son, lui, continue de circuler dans les deux sens : l'appelant peut parler
 * avec la personne présente auprès de Jean pendant ce temps.
 */
class IncomingCallActivity : AppCompatActivity() {

    private val alertController = TimedCallAlertController()
    private lateinit var adminConfig: AdminConfig
    private lateinit var callEngine: WebRtcCallEngine
    private lateinit var zones: HomeZonesController
    private lateinit var buttonBlock: Button

    /**
     * Le groupe « consigne + bouton rouge », qui se déplace d'un bloc entre
     * portrait et paysage (voir applyOrientationLayout) — voir le commentaire
     * de groupeRaccrocher dans activity_incoming_call.xml.
     */
    private lateinit var groupeRaccrocher: LinearLayout

    /**
     * La zone 3 (transcription de l'appel, voir view_home_zones.xml) — gardée
     * ici pour lui réserver la largeur que prend groupeRaccrocher posé à côté
     * d'elle plutôt que par-dessus (voir applyOrientationLayout).
     */
    private lateinit var zoneCall: View

    /**
     * La pile des trois zones (voir view_home_zones.xml) — gardée ici pour
     * lui retirer son padding bas, SEULEMENT sur cet écran d'appel (voir
     * supprimerPaddingBasZoneStack) : il laissait un bandeau inutilisé entre
     * la zone 3 et le vrai bas de l'écran, visible une fois la page web/la
     * vidéo déjà calées sur le haut des zones de texte.
     */
    private lateinit var zoneStack: View

    /** Répondre sans attendre la fin du décompte. Masqué dès la connexion (voir connectVideoCall). */
    private lateinit var buttonAnswerNow: Button
    private var isConnected = false
    private var callHandled = false

    /**
     * Instant du décrochage effectif, pour mesurer la durée de la conversation
     * (voir UsageStats.noteCall). Zéro tant que l'appel n'a pas abouti : une
     * sonnerie sans réponse n'est pas un appel, et la compter comme telle
     * fausserait autant le nombre que la durée moyenne.
     */
    private var connectedAtMs = 0L

    /** Vrai dès que l'offre WebRTC du proche est reçue et acceptée (voir prepareIncomingCall). */
    private var isPrepared = false

    /** Connexion immédiate demandée avant que l'offre ne soit prête (bouton du PWA). */
    private var pendingForceConnect = false

    // Références gardées pour adapter la disposition à chaque rotation (voir
    // onConfigurationChanged / applyOrientationLayout) sans jamais recréer
    // l'Activity ni rattacher les renderers WebRTC — l'appel en cours n'est
    // jamais interrompu par une rotation.
    private var remoteRendererRef: SurfaceViewRenderer? = null
    private var localRendererRef: SurfaceViewRenderer? = null

    /** Agrandissement/rétrécissement en cours de la vidéo (voir fitVideoAboveCaptions). */
    private var videoHeightAnimator: ValueAnimator? = null

    /** La transition blanc→vert du panneau gauche, en cours (voir demarrerTransitionCouleurAppel). */
    private var transitionCouleurAnimator: ValueAnimator? = null

    /**
     * Le lecteur de recueil de CET appel. Null tant qu'aucun magasin n'est
     * en service — l'appel fonctionne alors normalement, sans recueils.
     */
    private var lecteurRecueil: LecteurRecueil? = null

    // Dernier état publié au PWA (voir publishScreenState) : sert à n'écrire
    // que lorsque quelque chose a réellement changé.
    private var lastPublishedCallText: String? = null
    private var lastPublishedRoomText: String? = null
    private var lastPublishedLagSeconds = -1f

    // Description de l'écran pour la réplique côté PWA (voir
    // publishScreenLayout). Conservée ici parce qu'elle se construit en deux
    // temps — la palette et la zone d'information n'arrivent pas ensemble.
    private var screenIsDark = true
    private var lastInfo: HomeZonesController.InfoSnapshot? = null

    // Cet écran ne se lie plus au service d'écoute de la pièce. Il l'a fait
    // jusqu'ici pour que la zone 2 continue de suivre la pièce pendant la
    // sonnerie ; l'écoute est désormais suspendue dès la demande de connexion
    // (voir onCreate), et il n'y a donc plus rien à afficher là pendant ces
    // quelques secondes. La zone 3, elle, reste alimentée par le son de
    // l'appel une fois connecté (voir WebRtcCallEngine).

    // ═══ LE MODE « SOUS-TITRES » ═══
    //
    // Un proche assis dans la même pièce que Jean appuie sur « Sous-titres »
    // depuis son téléphone. Ce qu'il dit s'écrit sur la tablette, et rien
    // d'autre ne change : pas de sonnerie, pas de vidéo, pas de son dans le
    // haut-parleur — Jean l'entend de ses oreilles, il est à côté. L'écran
    // garde ses photos, sa date et sa météo ; le texte se pose par-dessus.
    //
    // C'est techniquement un appel, et c'est tout l'intérêt : la chaîne de
    // transcription, la mise en page du texte, la coupure du haut-parleur et
    // celle du micro existent déjà et sont éprouvées. Ce mode ne fait que les
    // convoquer sans rien montrer d'un appel.
    private var modeSousTitres = false
    private var nomAppelant = "un proche"

    /**
     * Le minuteur qui raccroche après un silence prolongé.
     *
     * Sans lui, un proche qui range son téléphone sans appuyer sur
     * « Arrêter » laisse la tablette en communication indéfiniment : micro
     * pris, transcription facturée, et Jean devant un écran qu'il croit au
     * repos. Le compteur repart à chaque parole reconnue — c'est la
     * conversation qu'on mesure, pas le bruit de la pièce (une télévision
     * tiendrait l'appel ouvert toute la soirée).
     */
    private val silenceHandler = Handler(Looper.getMainLooper())
    private val raccrocherAprèsSilence = Runnable {
        if (!callHandled) {
            CallTrace.record(
                "SOUS-TITRES fin",
                "aucune parole depuis ${SILENCE_SOUS_TITRES_MS / 60_000} min",
            )
            callHandled = true
            callEngine.hangUp()
            terminer("mode sous-titres : silence prolongé")
        }
    }

    /**
     * ═══ LE BLOCAGE D'ACCUEIL (KioskManager) NE COUVRE PAS TOUT ═══
     *
     * Il ne s'applique qu'en Device Owner ET en production (voir
     * BuildConfig.KIOSK_ENABLED, volontairement faux en validation — sur
     * `test_tablet` on doit pouvoir sortir de l'appli). Sur `test_tablet`,
     * et sur une tablette de production pas encore provisionnée Device
     * Owner, le bouton Accueil fait donc toujours sortir de cet écran — et
     * sans ce filet, l'appel resterait ouvert côté signalisation (jamais
     * d'onDestroy) alors que plus personne ne le regarde : repéré en
     * testant le bureau Android distant, où quitter par Accueil laissait le
     * PWA persuadé que l'appel continuait.
     *
     * onStop (pas onPause) : un écran éteint pendant l'appel ne couvre pas
     * cet écran, seul un AUTRE écran qui prend le dessus déclenche onStop.
     * Le délai laisse le temps à des interruptions légitimes de courte durée
     * de se résoudre sans faux positif — la boîte de dialogue système de
     * consentement MediaProjection (bureau distant) en est une : elle couvre
     * aussi cet écran un instant.
     */
    private val abandonHandler = Handler(Looper.getMainLooper())
    private val raccrocherAprèsAbandon = Runnable {
        if (!callHandled) {
            CallTrace.record("APPEL abandon", "écran quitté sans raccrocher (Accueil ?)")
            callHandled = true
            callEngine.hangUp()
            terminer("écran quitté sans raccrocher")
        }
    }

    override fun onStart() {
        super.onStart()
        abandonHandler.removeCallbacks(raccrocherAprèsAbandon)
    }

    override fun onStop() {
        super.onStop()
        if (!isFinishing && !isChangingConfigurations) {
            abandonHandler.postDelayed(raccrocherAprèsAbandon, ABANDON_SCREEN_MS)
        }
    }

    private val screenStateHandler = Handler(Looper.getMainLooper())
    private val screenStatePublisher = object : Runnable {
        override fun run() {
            // Relu à chaque passage : un réglage d'ergonomie changé depuis le
            // PWA pendant l'appel doit prendre effet dans la seconde, pas au
            // prochain appel.
            applyCaptionErgonomics()
            publishScreenStateIfChanged()
            screenStateHandler.postDelayed(this, SCREEN_STATE_PUBLISH_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        adminConfig = AdminConfig(this)
        callEngine = WebRtcCallEngine(applicationContext)

        // Réveille l'écran et l'affiche même si verrouillé, sans son.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        // setTurnScreenOn ne fait que réveiller l'écran une fois : sans ce
        // flag séparé (qui, lui, s'applique sur toutes les versions), rien
        // n'empêche l'écran de s'éteindre pendant le décompte ou l'appel une
        // fois le délai de veille système écoulé — retiré explicitement dans
        // onDestroy dès que l'écran d'appel se termine (voir plus bas), pour
        // ne pas garder l'écran forcé allumé hors fenêtre d'appel.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // Repère de latence réveil (voir CONSIGNES_veille_reveil_appel.md,
        // section 5) : mesure le délai entre la réception du signal d'appel
        // côté service et l'affichage effectif de cet écran, pour pouvoir
        // diagnostiquer une régression après une future mise à jour Android.
        val signalReceivedAtMs = intent.getLongExtra(EXTRA_SIGNAL_RECEIVED_AT, 0L)
        if (signalReceivedAtMs > 0) {
            val wakeLatencyMs = System.currentTimeMillis() - signalReceivedAtMs
            Log.i(TAG, "Réveil écran d'appel : ${wakeLatencyMs}ms depuis réception du signal")
        }

        // La notification plein écran qui a potentiellement déclenché cet
        // écran (voir IncomingCallService.launchAlertScreen) n'a plus lieu
        // d'être une fois l'écran effectivement affiché.
        (getSystemService(NOTIFICATION_SERVICE) as NotificationManager)
            .cancel(IncomingCallService.CALL_NOTIFICATION_ID)

        setContentView(R.layout.activity_incoming_call)
        appliquerMiseEnFormeSenior()
        hideNavigationBar()

        findViewById<TextView>(R.id.textBuildRev).text = Environnement.étiquetteVersion()
        // allowHome = false : voir KioskManager.startIfDeviceOwner. Le seul
        // moyen de quitter cet écran est la fin réelle de l'appel (raccroché,
        // bloqué, connexion perdue), jamais le bouton Accueil.
        KioskManager.startIfDeviceOwner(this, allowHome = false)

        // Les trois zones sont en place dès la sonnerie, pas seulement une
        // fois connecté — mais la zone d'information, elle, s'efface tout de
        // suite (voir setBackground juste après) : dès qu'un appel se
        // présente, l'écran ne doit plus montrer qu'une chose, qui appelle.
        // La date et la météo sont un repère d'écran au repos, et les laisser
        // au-dessus de la photo du proche et du décompte ajoute à lire là où
        // il faut au contraire que tout soit évident d'un coup d'œil.
        zones = HomeZonesController(
            root = findViewById(R.id.callRoot),
            onPalette = { palette ->
                // Le fond n'est visible que tant que ni photo d'appelant ni
                // vidéo ne le recouvrent — d'où une palette qui sert surtout
                // aux premières secondes de la sonnerie.
                findViewById<View>(R.id.callRoot).setBackgroundColor(palette.background)
                screenIsDark = palette.isDark
                publishScreenLayout()
            },
        )
        zones.onInfoChanged = { snapshot ->
            lastInfo = snapshot
            publishScreenLayout()
        }
        // Sans fondu : l'écran n'est pas encore visible, un fondu commencerait
        // par afficher le bandeau. La place reste réservée, les zones 2 et 3
        // ne bougent donc pas quand la vidéo prend le relais.
        zones.setBackground(HomeZonesController.Background.VIDEO, animate = false)

        val callId = intent.getStringExtra(EXTRA_CALL_ID)
        if (callId == null) {
            terminer("aucun identifiant d'appel dans l'intention reçue")
            return
        }
        handledCallId = callId

        val callerName = intent.getStringExtra("callerName") ?: "un proche"
        nomAppelant = callerName
        modeSousTitres = intent.getBooleanExtra(EXTRA_SOUS_TITRES, false)
        val textCallerName = findViewById<TextView>(R.id.textCallerName)
        val countdownFill = findViewById<View>(R.id.countdownProgressFill)
        buttonBlock = findViewById(R.id.buttonBlock)
        groupeRaccrocher = findViewById(R.id.groupeRaccrocher)
        zoneCall = findViewById(R.id.zoneCall)
        zoneStack = findViewById(R.id.zoneStack)
        buttonAnswerNow = findViewById(R.id.buttonAnswerNow)

        // Prénom renseigné côté PWA (panneau "Qui appelle ?") affiché quand il
        // existe, plutôt qu'un générique systématique : "Marie vous appelle"
        // aide Jean à savoir qui va apparaître avant même la connexion. "Un
        // proche" est la valeur de repli du PWA quand rien n'est renseigné —
        // seul cas où le message reste générique.
        textCallerName.text = if (callerName.equals("un proche", ignoreCase = true)) {
            "On vous appelle"
        } else {
            "$callerName vous appelle"
        }
        showCallerPhoto(intent.getStringExtra(EXTRA_CALLER_PHOTO_PATH))

        countdownFill.pivotX = 0f
        countdownFill.scaleX = 0f

        // Le même chemin exactement que la fin du décompte (onTimeoutConnect) :
        // on ne fait qu'abréger l'attente, on ne connecte pas autrement.
        // connectVideoCall se protège elle-même d'un second déclenchement, ce
        // qui couvre le cas où le décompte arrive à son terme dans la même
        // seconde que l'appui.
        buttonAnswerNow.setOnClickListener {
            CallTrace.record("APPEL décompte", "abrégé par le bouton de la tablette")
            alertController.cancel()
            connectVideoCall()
        }

        buttonBlock.setOnClickListener {
            alertController.cancel()
            callHandled = true
            if (isConnected) {
                callEngine.hangUp()
            } else {
                callEngine.blockCall()
            }
            terminer(if (isConnected) "bouton de la tablette : raccroché" else "bouton de la tablette : appel bloqué")
        }

        callEngine.prepareIncomingCall(
            callId = callId,
            onReady = {
                runOnUiThread {
                    isPrepared = true
                    // Demande de connexion immédiate arrivée avant l'offre (voir
                    // listenForForceConnect ci-dessous) : c'est maintenant qu'on
                    // peut y répondre.
                    if (pendingForceConnect && !isConnected) {
                        pendingForceConnect = false
                        connectVideoCall()
                    }
                }
            },
            onError = { error ->
                // La cause réelle (offre introuvable, échec WebRTC...) était
                // jusqu'ici entièrement ignorée : ni journalisée, ni remontée
                // nulle part — impossible de savoir pourquoi un appel raccrochait
                // aussitôt sans brancher la tablette. Remontée maintenant dans le
                // document Firestore de l'appel (visible depuis la console, sans
                // accès physique) et relayée au proche côté PWA.
                Log.e(TAG, "Échec de préparation de l'appel entrant", error)
                callEngine.reportPreparationError(error.message ?: error.javaClass.simpleName)
                runOnUiThread {
                    Toast.makeText(this, "Appel indisponible", Toast.LENGTH_SHORT).show()
                    terminer("préparation impossible : ${error.message ?: error.javaClass.simpleName}")
                }
            }
        )

        // Écoutée dès maintenant, et non à la connexion : la consigne doit être
        // connue AVANT que answer() ne crée la piste micro (voir
        // WebRtcCallEngine.pendingMicMuted), sans quoi le micro de la tablette
        // émet le temps d'un aller-retour Firestore — assez pour un larsen avec
        // le téléphone du proche posé à côté.
        callEngine.listenForMicMute()

        // Écouté dès maintenant pour la même raison que la coupure micro : la
        // consigne doit être connue AVANT qu'answer() ne crée la piste micro
        // et que la piste audio distante n'arrive, sans quoi la tablette
        // émet et diffuse le temps d'un aller-retour Firestore — assez pour
        // un larsen franc quand le téléphone du proche est dans la pièce.
        //
        // Sans rappel ici : seul le son est concerné (volume forcé à zéro et
        // micro coupé, gérés en interne par WebRtcCallEngine à partir de ce
        // même appel) — la vidéo du proche continue de s'afficher normalement,
        // « même pièce » ne la cache plus (voir web-caller/webrtc-engine.js,
        // setSameRoomMode).
        callEngine.listenForSameRoomMode()

        // L'appui secret de 5 s sur la barre de progression du PWA (voir
        // web-caller/app.js) écrit cette demande, et le proche peut le
        // déclencher AVANT que l'offre WebRTC n'ait été récupérée. Connecter à
        // ce moment-là échouait en silence — answer() abandonne sans rien dire
        // tant que la connexion n'existe pas — laissant le proche devant un
        // décompte qui ne se termine jamais, alors que la transcription, elle,
        // fonctionnait (elle passe par Firestore, pas par WebRTC) et donnait
        // l'illusion d'un appel établi. La demande est donc mise en attente
        // jusqu'à onReady si l'offre n'est pas encore là.
        var forceConnectHandled = false
        callEngine.listenForForceConnect {
            runOnUiThread {
                if (forceConnectHandled || isConnected) return@runOnUiThread
                forceConnectHandled = true
                CallTrace.record("APPEL connexion immédiate", "appui secret de 5 s côté PWA")
                alertController.cancel()
                if (isPrepared) connectVideoCall() else pendingForceConnect = true
            }
        }

        // Sans ça, un raccroché côté PWA (pendant l'attente ou une fois
        // connecté) n'était jamais détecté ici : la tablette restait bloquée
        // en communication. onDestroy() se charge du nettoyage (caméra/micro/
        // WebRTC) exactement comme pour le bouton "Bloquer"/"Raccrocher".
        callEngine.listenForRemoteHangup {
            runOnUiThread {
                if (!callHandled) terminer("raccroché demandé par le proche depuis le PWA")
            }
        }

        // ═══ LE MODE « SOUS-TITRES » NE SONNE PAS ═══
        //
        // Le proche est dans la pièce, assis à côté de Jean. Faire sonner la
        // tablette devant lui n'annoncerait rien qu'il ne voie déjà, et le
        // décompte de trente secondes ferait attendre pour rien avant que la
        // première phrase puisse s'écrire.
        //
        // Ni sonnerie, ni décompte, ni photo d'appelant : on connecte dès que
        // l'offre WebRTC est là. isPrepared peut déjà être vrai si elle est
        // arrivée pendant la construction de l'écran — d'où les deux chemins,
        // exactement comme pour la demande de connexion immédiate du PWA.
        if (modeSousTitres) {
            préparerÉcranSousTitres()
            if (isPrepared) connectVideoCall() else pendingForceConnect = true
            return
        }

        // ═══ LA RELECTURE QUI RATTRAPE LA VOIE PUSH ═══
        //
        // L'extra vient de l'écoute Firestore. Quand Android suspend cette
        // écoute — écran éteint depuis un moment, donc précisément après un
        // appui sur « Sommeil » — l'appel arrive par notification push, dont
        // la charge utile est composée par une fonction Cloud déployée à
        // part. Un déploiement de retard, et l'extra manque.
        //
        // La sonnerie a déjà commencé à ce stade : on ne peut pas dé-sonner.
        // Mais on peut l'arrêter tout de suite et tenir le reste de la
        // promesse — pas de vidéo, les photos conservées, le texte par-dessus.
        // Un début de sonnerie vaut mieux qu'un mode qui ne marche pas.
        callEngine.fetchSousTitresMode { sousTitres ->
            runOnUiThread {
                if (!sousTitres || modeSousTitres || isConnected || callHandled) return@runOnUiThread
                modeSousTitres = true
                CallTrace.record(
                    "SOUS-TITRES rattrapé",
                    "le mode manquait dans l'intention — sonnerie interrompue",
                )
                alertController.cancel()
                préparerÉcranSousTitres()
                if (isPrepared) connectVideoCall() else pendingForceConnect = true
            }
        }

        val durationSeconds = adminConfig.countdownSeconds
        callEngine.signalAlertStarted(durationSeconds)
        playDiscreetAlertSound()
        pulseAttentionAppel()
        demarrerTransitionCouleurAppel()
        alertController.startCountdown(
            callerName = callerName,
            durationSeconds = durationSeconds,
            onTick = { remaining ->
                // Seule la barre qui se remplit doucement porte l'information visuelle
                // (pas de chiffre affiché : évite l'effet de décompte anxiogène d'un
                // gros chiffre qui défile — recommandation ergonomique).
                val elapsedFraction = 1f - (remaining.toFloat() / durationSeconds.toFloat())
                countdownFill.animate().scaleX(elapsedFraction).setDuration(950).start()
            },
            onTimeoutConnect = { connectVideoCall() },
            onBlocked = { /* déclenché via le bouton, voir ci-dessus */ }
        )
    }

    /**
     * Efface tout ce qui ferait un écran d'appel, et rend à Jean son écran
     * habituel.
     *
     * Rien ici n'est nouveau à l'écran : la date, la météo, les photos et la
     * zone de texte sont celles de l'accueil, aux mêmes places. C'est ce qui
     * est demandé — le texte s'affiche « au-dessus de ce qui est présent à
     * l'écran », et non à la place.
     */
    private fun préparerÉcranSousTitres() {
        callEngine.setModeSousTitres(true)
        findViewById<View>(R.id.alertContent).visibility = View.GONE
        findViewById<View>(R.id.imageCallerPhoto).visibility = View.GONE
        findViewById<View>(R.id.remoteRenderer).visibility = View.GONE
        findViewById<View>(R.id.localRenderer).visibility = View.INVISIBLE

        // SOLID et non VIDEO : c'est ce qui ramène la zone d'information, que
        // l'arrivée d'un appel efface. Ici il n'y a pas d'appel à annoncer, et
        // la date reste ce qu'elle est le reste du temps — un repère.
        zones.setBackground(HomeZonesController.Background.SOLID, animate = false)

        // Le moment de la journée et « Écran noir » (voir
        // activity_incoming_call.xml) : GONE par défaut, montrés seulement
        // ici. Un appel vidéo ordinaire n'en a pas besoin — zoneInfo s'efface
        // déjà toute seule pendant que la vidéo du proche occupe l'écran
        // (voir setBackground ci-dessus) — mais ce groupe-ci vit HORS de
        // zoneInfo et ne suivait donc pas ce fondu : resté affiché par-dessus
        // la vidéo du proche tant que ce visibility n'était pas posé ici.
        findViewById<View>(R.id.groupeMomentEtSommeilAppel).visibility = View.VISIBLE

        // Qui parle, au-dessus de ce qu'il dit. Sans visage ni sonnerie, c'est
        // la seule chose à l'écran qui réponde à la question.
        findViewById<TextView>(R.id.textCallCaptionTitre)?.apply {
            text = if (nomAppelant.equals("un proche", ignoreCase = true)) {
                "Paroles d'un proche"
            } else {
                "Paroles de $nomAppelant"
            }
            visibility = View.VISIBLE
        }

        // ═══ LE BOUTON « SOMMEIL » DOIT MARCHER ICI AUSSI ═══
        //
        // L'écran ressemble à l'accueil, donc Jean y voit son bouton. Jusqu'à
        // présent cet écran-ci ne le branchait pas — il n'en avait pas besoin,
        // un appel occupant toute la dalle. En mode « Sous-titres », un bouton
        // visible et inerte serait le pire des deux mondes.
        //
        // Il met fin au mode : « Sommeil » endort maintenant la tablette pour
        // douze heures (voir MiseEnVeille), et garder une transcription
        // ouverte douze heures derrière un écran noir n'aurait aucun sens.
        zones.brancherSommeil {
            CallTrace.record("SOUS-TITRES fin", "Jean a demandé le sommeil")
            callHandled = true
            callEngine.hangUp()
            zones.clearTranscriptions()
            MiseEnVeille.endormir(this, window)
            terminer("mode sous-titres : Jean a appuyé sur Sommeil")
        }

        brancherPhotosAmbiantes()
        armerSilenceSousTitres()
        CallTrace.record("SOUS-TITRES début", "appel silencieux, sans vidéo — $nomAppelant")
    }

    /**
     * Les photos de l'accueil, dans l'écran d'appel.
     *
     * Le même ordonnanceur, et c'est la consigne : « utiliser la même logique
     * pour la gestion des photos, pas de duplication du code ». Il n'y a
     * qu'un emplacement d'observateur, et l'accueil libère le sien en se
     * mettant en pause quand cet écran passe devant — il le reprendra de
     * lui-même au retour.
     *
     * Aucune navigation branchée ici : le glissement et le zoom viennent de
     * la visionneuse elle-même (voir VisionneusePhotos), mais le rang choisi
     * par Jean n'est pas renvoyé à l'ordonnanceur comme il l'est sur
     * l'accueil. Ce mode dure quelques minutes ; le prochain créneau remettra
     * les choses en place.
     */
    private fun brancherPhotosAmbiantes() {
        val hôte = findViewById<ComposeView>(R.id.hotePhotosAmbiantes) ?: return
        hôte.setContent {
            val fichiers by photosAmbiantes
            val rang by rangAmbiant
            VisionneusePhotos(photos = fichiers, rang = rang, surRang = { voulu -> rangAmbiant.value = voulu })
        }

        val service = CallListenerService.enService
        if (service == null) {
            CallTrace.record("SOUS-TITRES photos", "service absent — fond uni")
            return
        }
        service.galerie.brancher(OrdonnanceurPhotos.Observateur { element, recueilId ->
            if (element == null || recueilId == null) {
                runOnUiThread {
                    photosAmbiantes.value = emptyList()
                    hôte.visibility = View.GONE
                }
                return@Observateur
            }
            val magasin = RecueilStore.actif
            val recueil = magasin?.disponibles()?.firstOrNull { it.id == recueilId }
            if (magasin == null || recueil == null) {
                runOnUiThread {
                    photosAmbiantes.value = emptyList()
                    hôte.visibility = View.GONE
                }
                return@Observateur
            }
            // L'ordonnanceur ne livre que des Éléments (une entrée du recueil,
            // avec son état et son nom de fichier) : VisionneusePhotos veut des
            // File, exactement comme sur l'accueil (voir MainActivity.
            // afficherPhotoCourante). mapNotNull écarte un élément déclaré
            // PRÊT dont le fichier aurait disparu, plutôt que de laisser la
            // visionneuse échouer sur un trou dans la liste.
            val fichiers = recueil.prêts.mapNotNull { magasin.fichier(recueil, it) }
            val fichierCourant = magasin.fichier(recueil, element)
            runOnUiThread {
                photosAmbiantes.value = fichiers
                rangAmbiant.value = fichierCourant
                    ?.let { fichiers.indexOf(it).coerceAtLeast(0) }
                    ?: 0
                hôte.visibility = if (fichiers.isEmpty()) View.GONE else View.VISIBLE
            }
        })
        service.galerie.réévaluer()
    }

    /**
     * (Re)lance le minuteur de silence. Appelé à chaque parole reconnue : ce
     * qu'on mesure est la conversation, pas le temps écoulé.
     */
    private fun armerSilenceSousTitres() {
        if (!modeSousTitres) return
        silenceHandler.removeCallbacks(raccrocherAprèsSilence)
        silenceHandler.postDelayed(raccrocherAprèsSilence, SILENCE_SOUS_TITRES_MS)
    }

    override fun onResume() {
        super.onResume()
        zones.onResume()
    }

    override fun onPause() {
        super.onPause()
        zones.onPause()
    }

    /** Voir MainActivity.onWindowFocusChanged — même raison. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideNavigationBar()
    }

    /**
     * Avec singleTask (voir AndroidManifest), un second déclenchement pour le
     * même appel (notification plein écran + startActivity explicite, voir
     * IncomingCallService.launchAlertScreen) est désormais livré ici plutôt
     * que de créer une seconde instance concurrente avec son propre moteur
     * WebRTC — cause du raccroché immédiat observé en test réel. Rien à faire
     * de plus : l'instance déjà affichée continue normalement son décompte ou
     * son appel en cours.
     */
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        val incomingCallId = intent.getStringExtra(EXTRA_CALL_ID)
        if (incomingCallId == null || incomingCallId == handledCallId) {
            Log.i(TAG, "Second déclenchement ignoré pour un appel déjà affiché")
            return
        }
        // Un AUTRE appel, donc un autre proche. Il ne doit normalement plus
        // arriver jusqu'ici — IncomingCallService le renvoie occupé avant même
        // d'afficher quoi que ce soit — mais l'ignorer en silence était
        // précisément le défaut : l'appelant restait sur « Connexion à sa
        // tablette… » indéfiniment, sans décompte et sans explication, caméra
        // et micro allumés. Dernier filet, au cas où le service serait
        // court-circuité.
        Log.w(TAG, "Appel $incomingCallId reçu pendant $handledCallId : renvoyé occupé")
        CallSignalingClient().updateStatus(incomingCallId, CallSignalingClient.STATUS_BUSY)
    }

    /**
     * Petit son discret au tout début du décompte, pour signaler l'appel sans
     * réveiller toute la maison.
     *
     * Le son reste celui des notifications — discret, c'est le but — mais il
     * est joué sur le flux ALARME et non sur celui des notifications : ce
     * flux ignore le mode silencieux. Un appel qui n'émet aucun son parce que
     * la tablette a été mise en silencieux par une fausse manœuvre est
     * exactement le genre de panne que Jean ne peut ni constater ni
     * signaler.
     */
    private fun playDiscreetAlertSound() {
        try {
            val soundUri = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_NOTIFICATION)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val ringtone = RingtoneManager.getRingtone(this, soundUri) ?: return
            ringtone.audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            ringtone.play()
        } catch (_: Exception) {
            // Pas de son système configuré : pas bloquant, le décompte visuel suffit.
        }
    }

    /**
     * Un seul pulse lumineux de 2 s par-dessus tout l'écran, à l'arrivée d'un
     * appel — pour attirer le regard de qui se trouve dans la pièce sans
     * regarder la tablette à cet instant précis.
     *
     * Une seule respiration douce, jamais un clignotement répété : la montée
     * est plus rapide que la descente (700 ms puis 1300 ms) parce que c'est la
     * variation brusque qui capte un regard périphérique, tandis que la
     * descente lente évite tout effet de clignotement sec. Au-delà d'un pulse
     * isolé, le risque de déclencher une crise chez une personne photosensible
     * devient réel — inacceptable sur un appareil destiné à une personne âgée.
     *
     * Blanc et 55 % d'opacité maximale (contre doré et 35 % à l'essai
     * précédent, resté invisible sur la tablette de test) : c'est la couleur
     * qui contraste le plus, quelle que soit la photo affichée derrière.
     * La ligne de journal permet de distinguer, si ça reste invisible, un
     * code qui ne se déclenche pas d'un pulse qui se déclenche mais ne se
     * voit pas.
     */
    private fun pulseAttentionAppel() {
        CallTrace.record("APPEL pulse", "déclenché")
        val overlay = findViewById<View>(R.id.pulseAttentionAppel)
        overlay.animate().alpha(0.55f).setDuration(700L).withEndAction {
            overlay.animate().alpha(0f).setDuration(1300L).start()
        }.start()
    }

    /**
     * Le panneau gauche passe du blanc au vert en 10 s, le texte qu'il porte
     * changeant de couleur avec lui pour rester lisible aux deux bouts.
     *
     * Une couleur qui évolue doucement, plutôt qu'un chiffre qui défile :
     * même logique que la barre de décompte, qui ne montre pas non plus de
     * nombre (effet anxiogène d'un compte à rebours visible).
     *
     * Dix secondes fixes, indépendantes de la durée réelle du décompte
     * (30 s par défaut, réglable par l'administrateur) : c'est la demande
     * telle qu'elle a été formulée, et une transition calée sur une durée
     * variable aurait changé de rythme selon ce réglage, sans que personne
     * ne l'ait demandé.
     */
    private fun demarrerTransitionCouleurAppel() {
        val panneau = findViewById<View>(R.id.alertLeftPanel)
        val titre = findViewById<TextView>(R.id.textAppelEnCours)
        val nom = findViewById<TextView>(R.id.textCallerName)
        val indice = findViewById<TextView>(R.id.textCountdownHint)
        val évaluateur = ArgbEvaluator()
        val blanc = Color.parseColor("#FFFFFF")
        val vert = Color.parseColor("#145A31")
        val texteFoncé = Color.parseColor("#101A2E")
        val texteFoncéMuet = Color.parseColor("#41506A")
        val texteClairMuet = Color.parseColor("#CFE3D5")
        transitionCouleurAnimator?.cancel()
        transitionCouleurAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = TRANSITION_COULEUR_MS
            addUpdateListener { animation ->
                val f = animation.animatedValue as Float
                panneau.setBackgroundColor(évaluateur.evaluate(f, blanc, vert) as Int)
                titre.setTextColor(évaluateur.evaluate(f, texteFoncé, Color.WHITE) as Int)
                nom.setTextColor(évaluateur.evaluate(f, texteFoncéMuet, texteClairMuet) as Int)
                indice.setTextColor(évaluateur.evaluate(f, texteFoncéMuet, texteClairMuet) as Int)
            }
            start()
        }
    }

    /**
     * Photo du proche affichée en plein écran pendant la sonnerie, derrière le
     * nom et le décompte : c'est ce qui permet à Jean de reconnaître qui
     * l'appelle avant même de lire. Remplace la vignette ronde de 160dp,
     * minuscule sur une dalle de dix pouces.
     *
     * Photo choisie à l'avance par le proche depuis le PWA quand il en a
     * déposé une (voir app.js, panneau "Qui appelle ?"), sinon capture webcam
     * prise à l'ouverture de l'appel — d'où le voile, qui garantit la
     * lisibilité du texte quelle que soit la luminosité de l'image reçue.
     *
     * Décodée depuis un fichier (voir CallerPhotoCache), jamais depuis les
     * octets transportés directement dans l'Intent : au-delà d'une certaine
     * taille, ça faisait planter le service qui affiche cet écran avant même
     * qu'il n'apparaisse (TransactionTooLargeException), sans que la
     * tablette ne sonne jamais.
     */
    private fun showCallerPhoto(photoPath: String?) {
        if (photoPath.isNullOrEmpty()) return
        val imagePhoto = findViewById<ImageView>(R.id.imageCallerPhoto)
        val bitmap = BitmapFactory.decodeFile(photoPath) ?: return
        imagePhoto.setImageBitmap(bitmap)
        imagePhoto.visibility = View.VISIBLE
    }

    /**
     * Montre, ou retire, l'élément de recueil que le proche présente.
     *
     * ═══ LA PHOTO PREND LA PLACE DU VISAGE, PAS CELLE DU TEXTE ═══
     *
     * Elle occupe exactement la bande que fitVideoAboveCaptions accorde à la
     * vidéo, et le visage du proche s'efface le temps de la présentation. Les
     * zones de texte, elles, ne bougent pas d'un pixel.
     *
     * C'est le choix de l'administrateur, et il se défend : c'est précisément
     * pendant qu'un proche commente ses photos qu'il y a le plus à lire pour
     * Jean. Une photo en plein écran aurait emporté la transcription au pire
     * moment.
     *
     * Le visage revient de lui-même à la fermeture, sans rien à relancer : la
     * vidéo n'a jamais cessé de tourner derrière.
     */
    private fun afficherRecueil(état: LecteurRecueil.État) {
        val message = findViewById<TextView>(R.id.textRecueilImpossible) ?: return
        val renderer = remoteRendererRef

        // Les affichages possibles se partagent la même bande. Les masquer
        // TOUS avant d'en montrer un : sans ça, passer d'une photo à un motif
        // de refus laisserait la photo derrière le texte.
        message.visibility = View.GONE

        when {
            état.problème != null -> {
                photosRecueil.value = emptyList()
                hoteRecueil?.visibility = View.GONE
                message.text = état.problème
                message.visibility = View.VISIBLE
                renderer?.visibility = View.INVISIBLE
                zones.setBackground(HomeZonesController.Background.SLIDESHOW)
                CallTrace.record("APPEL recueil", "inaffichable : ${état.problème}")
            }

            état.fichiers.isEmpty() -> {
                photosRecueil.value = emptyList()
                cadrageRecueil.value = null
                hoteRecueil?.visibility = View.GONE
                // INVISIBLE et non GONE pour la vidéo, ici comme ailleurs dans
                // cet écran : une surface de rendu retirée de la mise en page
                // est détruite, et la recréer donne un écran noir de plusieurs
                // centaines de millisecondes au retour.
                renderer?.visibility = View.VISIBLE
                zones.setBackground(HomeZonesController.Background.VIDEO)
                CallTrace.record("APPEL recueil", "refermé")
            }

            else -> {
                photosRecueil.value = état.fichiers
                val nouveauRang = (état.position - 1).coerceAtLeast(0)
                // Changer de photo repart d'un cadrage ajusté : un gros plan
                // laissé sur la précédente n'a aucune raison de s'appliquer à
                // la suivante, que le proche n'a pas encore commentée.
                if (nouveauRang != rangRecueil.value) cadrageRecueil.value = null
                rangRecueil.value = nouveauRang
                hoteRecueil?.visibility = View.VISIBLE
                renderer?.visibility = View.INVISIBLE
                zones.setBackground(HomeZonesController.Background.SLIDESHOW)
                ajusterBandeRecueil()
                CallTrace.record(
                    "APPEL recueil",
                    "« ${état.titre} » ${état.position}/${état.total}",
                )
            }
        }
        // ═══ PLUS AUCUN BITMAP À REPRENDRE ICI ═══
        //
        // Il y avait à cet endroit un recyclage soigneux, avec garde
        // d'identité et ordre de pose : depuis Android 8 les pixels vivent
        // dans le tas natif tandis que le ramasse-miettes se déclenche sur le
        // tas Java, et les photos feuilletées pendant un appel s'accumulaient
        // jusqu'à 883 mégaoctets constatés.
        //
        // Cet écran ne décode plus rien. Coil tient un cache borné pour toute
        // l'application, et Telephoto ne lit que les tuiles visibles.
        majBarreNavigationRecueil(état)
        publierPositionRecueil(état)
    }

    /**
     * Montre ou cache les boutons de Jean, et grise celui qui ne mène nulle part.
     *
     * La barre n'existe que tant qu'il y a quelque chose à faire défiler : deux
     * boutons posés sur la vidéo du proche, sans rien à commander, invitent à
     * les toucher puis à les croire cassés.
     *
     * Grisé plutôt que masqué aux extrémités, pour la même raison que sur
     * l'accueil : un bouton qui disparaît déplace son voisin, et la cible que
     * Jean visait n'est plus là où il l'a vue.
     */
    private fun majBarreNavigationRecueil(état: LecteurRecueil.État) {
        val barre = findViewById<View>(R.id.barreNavigationRecueil) ?: return
        val précédent = findViewById<Button>(R.id.boutonRecueilPrecedent) ?: return
        val suivant = findViewById<Button>(R.id.boutonRecueilSuivant) ?: return

        val visible = état.fichiers.isNotEmpty() && état.total > 1
        barre.visibility = if (visible) View.VISIBLE else View.GONE
        if (!visible) return

        val rang = état.position - 1
        précédent.isEnabled = rang > 0
        suivant.isEnabled = rang < état.total - 1
        précédent.alpha = if (précédent.isEnabled) 1f else 0.4f
        suivant.alpha = if (suivant.isEnabled) 1f else 0.4f
    }

    /**
     * Branche les deux boutons et le glissement sur le lecteur.
     *
     * ═══ LE LECTEUR IGNORE QUI COMMANDE, ET C'ÉTAIT PRÉVU ═══
     *
     * LecteurRecueil expose suivant() et précédent() sans savoir d'où vient
     * l'ordre. C'est la couture posée dès l'origine pour ce moment précis (voir
     * docs/architecture-recueils.md, § 5) : ajouter la main de Jean à côté de
     * celle du proche n'a donc demandé aucune modification du lecteur.
     *
     * Les deux commandes cohabitent sans arbitrage particulier : la dernière
     * reçue gagne, ce qui est le comportement naturel d'une conversation où
     * l'un dit « reviens en arrière » pendant que l'autre avance.
     *
     * La position part ensuite vers le PWA (voir publierPositionRecueil) : sans
     * ça, le proche commenterait la photo précédente sans comprendre pourquoi
     * Jean ne suit pas.
     */
    private fun brancherNavigationRecueil() {
        val précédent = findViewById<Button>(R.id.boutonRecueilPrecedent) ?: return
        val suivant = findViewById<Button>(R.id.boutonRecueilSuivant) ?: return
        précédent.setOnClickListener {
            UsageStats.noteGeste(UsageStats.GESTE_RECUEIL_PRECEDENT)
            déplacerRecueil(-1)
        }
        suivant.setOnClickListener {
            UsageStats.noteGeste(UsageStats.GESTE_RECUEIL_SUIVANT)
            déplacerRecueil(+1)
        }

        // ═══ LE GLISSEMENT VIENT DU PAGER, PLUS DE NOUS ═══
        //
        // Il était détecté à la main sur la vue de la photo. C'est la
        // visionneuse qui s'en charge désormais, exactement comme sur
        // l'accueil — même code, donc mêmes gestes, même inertie, même
        // rattrapage de bord.
        //
        // Le contenu de l'hôte est posé UNE SEULE FOIS : setContent décrit
        // quoi afficher en fonction d'états, il ne pose pas une image. Le
        // rappeler à chaque photo reconstruirait le pager et son défilement
        // repartirait de zéro à chaque commande du proche.
        hoteRecueil?.setContent {
            val fichiers by photosRecueil
            val rang by rangRecueil
            val cadrage by cadrageRecueil
            VisionneusePhotos(
                photos = fichiers,
                rang = rang,
                surRang = { voulu -> allerAuRecueil(voulu) },
                cadrage = cadrage,
                onCadrageAppliqué = { appliqué ->
                    callEngine.publierCadrageAppliqué(appliqué.zoom, appliqué.panX, appliqué.panY)
                },
            )
        }
    }

    /**
     * Un cran, demandé par Jean.
     *
     * Ne publie rien ici : suivant() et précédent() ne renvoient pas d'état,
     * l'affichage étant asynchrone — une photo se décode hors du fil principal.
     * La position part donc depuis afficherRecueil, qui est le rappel
     * d'affichage et le seul endroit où l'état est réellement connu. Publier
     * ici aurait annoncé au proche une photo que Jean ne voit pas encore.
     */
    private fun déplacerRecueil(pas: Int) {
        val lecteur = lecteurRecueil ?: return
        CallTrace.record("APPEL recueil main", "Jean demande la ${if (pas > 0) "suivante" else "précédente"}")
        if (pas > 0) lecteur.suivant() else lecteur.précédent()
    }

    /**
     * Jean a fait glisser jusqu'à une photo précise.
     *
     * Passe par le lecteur plutôt que de poser le rang directement : c'est lui
     * qui tient la position de référence, et c'est son état republié qui
     * prévient le proche (voir publierPositionRecueil). Court-circuiter le
     * lecteur ferait diverger ce que Jean voit de ce que le proche commente —
     * très exactement le défaut que ce canal existe pour éviter.
     *
     * La garde sur le rang courant n'est pas une optimisation : sans elle,
     * l'état republié replacerait le pager, qui rappellerait, qui republierait.
     */
    private fun allerAuRecueil(rang: Int) {
        val lecteur = lecteurRecueil ?: return
        if (rang == rangRecueil.value) return
        UsageStats.noteGeste(
            if (rang > rangRecueil.value) UsageStats.GESTE_RECUEIL_SUIVANT_GLISSE
            else UsageStats.GESTE_RECUEIL_PRECEDENT_GLISSE
        )
        CallTrace.record("APPEL recueil main", "Jean glisse jusqu'à la photo ${rang + 1}")
        lecteur.allerA(rang)
    }

    /**
     * Dit au proche ce que Jean a sous les yeux.
     *
     * ═══ SANS ÇA, LA FONCTION SE RETOURNE CONTRE SON BUT ═══
     *
     * Le proche fait défiler les photos EN LES COMMENTANT. Si Jean avance de
     * son côté sans que le PWA ne l'apprenne, le proche continue de raconter
     * la photo précédente pendant que Jean en regarde une autre — et aucun des
     * deux ne comprend pourquoi l'autre ne suit pas. Donner la main à Jean
     * sans ce retour aurait donc rendu la conversation plus difficile, pas
     * moins.
     *
     * Publié à chaque affichage, y compris quand c'est le proche qui a
     * commandé : cela lui confirme ce qui est arrivé à l'écran, plutôt que ce
     * qu'il a demandé. Les deux diffèrent quand une photo est illisible.
     */
    private fun publierPositionRecueil(état: LecteurRecueil.État) {
        if (état.position <= 0) return
        // Par le moteur, qui détient l'identifiant d'appel et le client de
        // signalisation — comme reportPreparationError. Cet écran n'a ni l'un
        // ni l'autre, et lui donner les deux pour une ligne aurait ajouté un
        // second chemin d'écriture vers le document d'appel.
        callEngine.publierPositionRecueil(état.position - 1, état.total)
    }

    /**
     * Donne à la photo la même bande que la vidéo.
     *
     * La hauteur est recalculée comme pour le visage — même plancher d'un
     * tiers d'écran, même repère pris sur les zones de texte réellement
     * affichées. Recopier le calcul serait le condamner à diverger : les deux
     * passent donc par topOfVisibleTextZones.
     */
    /**
     * La bande où Jean regarde : les photos d'un recueil.
     *
     * ═══ DU BAS DU BOUTON DE SOMMEIL AU HAUT DU BOUTON « SUIVANT » ═══
     *
     * Elle partait du pixel zéro et descendait jusqu'aux zones de
     * transcription. Deux conséquences, toutes deux visibles :
     *
     * EN HAUT, elle passait sous la bande d'information — l'heure, la météo,
     * le bouton de sommeil, l'aperçu de la caméra. Ces vues sont déclarées
     * APRÈS elle dans le FrameLayout, donc dessinées par-dessus : le titre ne
     * débordait pas sur les boutons, il courait dessous. Vu de la chambre,
     * c'est la même chose en pire — le texte est là, illisible, et rien ne dit
     * pourquoi.
     *
     * EN BAS, topOfVisibleTextZones() rend null tant qu'AUCUNE transcription
     * n'est affichée, et le repli valait alors toute la hauteur de l'écran. Au
     * début d'un appel, avant le premier mot prononcé, la bande couvrait donc
     * aussi la barre de navigation et les boutons du bas.
     *
     * Les deux bornes sont désormais des vues, et non des fractions : sous le
     * contenu de la bande d'information (voir
     * HomeZonesController.basDuContenuInfo), au-dessus de la barre de
     * navigation. La transcription, quand elle apparaît, remonte la borne
     * basse — la bande se réduit d'elle-même pour lui laisser la place, ce qui
     * est bien le comportement voulu.
     *
     * UNE SEULE FONCTION POUR LES DEUX. Il y en avait deux, presque
     * identiques, l'une pour les titres et l'autre pour les photos. Elles ont
     * déjà divergé une fois ; elles ne le peuvent plus.
     */
    private fun bandeDeConsultation(): Pair<Int, Int>? {
        val root = findViewById<View>(R.id.callRoot) ?: return null
        if (root.height == 0) return null

        val haut = zones.basDuContenuInfo()

        val barre = findViewById<View>(R.id.barreNavigationRecueil)
        val basBarre = if (barre != null && barre.visibility == View.VISIBLE && barre.height > 0) {
            barre.top
        } else {
            root.height
        }
        val basTexte = zones.topOfVisibleTextZones() ?: root.height
        val bas = minOf(basBarre, basTexte)

        // Un plancher, pour le cas où les bornes se croiseraient — une
        // transcription haute et une bande d'information épaisse peuvent, sur
        // une dalle courte, ne rien laisser entre elles. Mieux vaut une bande
        // serrée qu'une hauteur nulle, qui ferait disparaître le titre sans
        // que rien ne l'explique.
        val hauteur = (bas - haut).coerceAtLeast(root.height / 5)
        return haut to hauteur
    }

    /**
     * Pose la bande, et RÉESSAIE UNE FOIS si les repères ne sont pas encore
     * mesurés.
     *
     * Les bornes sont des vues. Au tout premier affichage — le moment précis
     * où la bande est montrée — la disposition n'a pas encore eu lieu, la
     * hauteur de la bande d'information vaut zéro, et l'ancre haute aussi. La
     * bande repartirait donc du pixel zéro, c'est-à-dire exactement le défaut
     * qu'on corrige, et seulement au début : le genre d'anomalie qu'on
     * n'attrape pas en essayant, parce qu'elle se répare toute seule au
     * premier mot prononcé.
     *
     * Un seul report, jamais une boucle : la seconde tentative pose ce qu'elle
     * trouve, mesuré ou non.
     */
    private fun poserBande(vue: View?) {
        if (vue == null || vue.visibility != View.VISIBLE) return
        if (!appliquerBande(vue, exiger = true)) {
            vue.post { appliquerBande(vue, exiger = false) }
        }
    }

    private fun appliquerBande(vue: View, exiger: Boolean): Boolean {
        if (vue.visibility != View.VISIBLE) return true
        val (haut, hauteur) = bandeDeConsultation() ?: return false
        if (exiger && haut <= 0) return false
        val params = vue.layoutParams as? FrameLayout.LayoutParams ?: return true
        if (params.height == hauteur && params.topMargin == haut) return true
        params.height = hauteur
        params.topMargin = haut
        vue.layoutParams = params
        // La bande des photos a une forme propre (largeur de l'écran, hauteur
        // ci-dessus) : le PWA en a besoin pour que son cadre pointillé ait la
        // même proportion que ce que Jean voit vraiment (voir
        // publierProportionRecueil, docs/architecture-zoom-pan-recueil.md).
        // Pas pour la bande des titres/transcription, qui ne concerne pas le
        // cadrage.
        if (vue === hoteRecueil && hauteur > 0) {
            val largeur = findViewById<View>(R.id.callRoot)?.width ?: 0
            if (largeur > 0) {
                callEngine.publierProportionRecueil(largeur.toDouble() / hauteur.toDouble())
            }
        }
        return true
    }

    private fun ajusterBandeRecueil() = poserBande(hoteRecueil)

    /**
     * Rend la zone 3 (transcription de l'appel) un peu moins haute, SEULEMENT
     * sur cet écran d'appel — l'écran d'accueil garde le tiers d'écran prévu
     * pour elle (voir view_home_zones.xml), d'où un réglage en code ici
     * plutôt qu'un poids changé dans le XML partagé, qui aurait aussi réduit
     * le bandeau d'un message du répondeur ou d'un mot public affiché hors
     * appel.
     *
     * Les deux lignes affichées pendant un appel n'ont pas besoin de tout le
     * tiers d'écran qui leur est réservé : fitTextToVisibleLines (voir
     * RollingCaptionZone) plafonne déjà leur taille de police
     * (MAX_TEXT_SIZE_PX), si bien qu'au-delà d'une certaine hauteur, le texte
     * ne grandit plus et le reste n'est plus que du vide centré — signalé
     * après essai. Ce vide revient à la vidéo/page web juste au-dessus (voir
     * fitVideoAboveCaptions et ajusterBandeNavigationWeb, qui se calent sur
     * le haut de cette même zone).
     */
    private fun réduireZoneCallPourAppel() {
        val params = zoneCall.layoutParams as? LinearLayout.LayoutParams ?: return
        if (params.weight == ZONE_CALL_POIDS_EN_APPEL) return
        params.weight = ZONE_CALL_POIDS_EN_APPEL
        zoneCall.layoutParams = params
    }

    /**
     * Retire le padding bas de la pile des trois zones, SEULEMENT sur cet
     * écran d'appel — zoneStack porte 20dp de padding sur ses quatre côtés
     * (voir view_home_zones.xml), pensés pour l'écran d'accueil. Pendant un
     * appel, ce padding bas laissait un bandeau inutilisé entre la zone 3 et
     * le vrai bas de l'écran — signalé après essai, bien visible une fois le
     * bouton Raccrocher et le texte transcrit juste au-dessus. Haut/gauche/
     * droite gardés tels quels : seul le bas a été signalé.
     *
     * Ce padding borne aussi le partage proportionnel des trois zones (voir
     * fitVideoAboveCaptions) : le retirer agrandit donc légèrement la zone 3
     * ET avance d'autant le haut de la vidéo/page web, les deux se calant
     * sur sa position réelle.
     */
    private fun supprimerPaddingBasZoneStack() {
        if (zoneStack.paddingBottom == 0) return
        zoneStack.setPadding(
            zoneStack.paddingLeft,
            zoneStack.paddingTop,
            zoneStack.paddingRight,
            0,
        )
    }

    /**
     * Active ou ferme le bureau Android distant demandé depuis le PWA (voir
     * CallSignalingClient.listenForBureauDistant). Même bande que le
     * recueil, pour la même raison : les sous-titres ne doivent jamais être
     * recouverts.
     */
    private fun afficherBureauDistant(actif: Boolean) {
        val surface = surfaceBureauDistant ?: return
        if (!actif) {
            surface.visibility = View.GONE
            bureauDistantController.arreter()
            remoteRendererRef?.visibility = View.VISIBLE
            if (!modeSousTitres) zones.setBackground(HomeZonesController.Background.VIDEO)
            CallTrace.record("APPEL bureau distant", "fermé")
            return
        }
        surface.visibility = View.VISIBLE
        remoteRendererRef?.visibility = View.INVISIBLE
        zones.setBackground(HomeZonesController.Background.SLIDESHOW)
        poserBande(surface)
        CallTrace.record("APPEL bureau distant", "demandé")
        if (bureauDistantEnAttenteAutorisation) return
        bureauDistantEnAttenteAutorisation = true
        val mpm = getSystemService(MediaProjectionManager::class.java)
        if (mpm == null) {
            bureauDistantEnAttenteAutorisation = false
            CallTrace.record("APPEL bureau distant", "MediaProjectionManager indisponible")
            return
        }
        demandeProjectionEcran.launch(mpm.createScreenCaptureIntent())
    }

    private fun démarrerBureauDistantAvecProjection(projection: MediaProjection) {
        val surface = surfaceBureauDistant ?: return
        val (_, hauteur) = bandeDeConsultation() ?: return
        val largeur = findViewById<View>(R.id.callRoot)?.width ?: return
        if (largeur <= 0 || hauteur <= 0) return
        val densite = resources.displayMetrics.densityDpi

        fun lancer() {
            val vraieSurface = surface.holder?.surface ?: return
            bureauDistantController.demarrer(projection, vraieSurface, largeur, hauteur, densite)
        }

        if (surface.holder?.surface?.isValid == true) {
            lancer()
        } else {
            surface.holder?.addCallback(object : SurfaceHolder.Callback {
                override fun surfaceCreated(holder: SurfaceHolder) = lancer()
                override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}
                override fun surfaceDestroyed(holder: SurfaceHolder) {}
            })
        }
    }

    /**
     * Rappelé chaque fois que la bande de sous-titres change de taille (voir
     * zones.onTextZonesChanged) : le VirtualDisplay doit suivre, sans quoi
     * l'application qu'il héberge resterait dimensionnée pour une bande qui
     * n'existe plus.
     */
    private fun ajusterBandeBureauDistant() {
        val surface = surfaceBureauDistant ?: return
        if (surface.visibility != View.VISIBLE) return
        poserBande(surface)
        val (_, hauteur) = bandeDeConsultation() ?: return
        val largeur = findViewById<View>(R.id.callRoot)?.width ?: return
        if (largeur > 0 && hauteur > 0) {
            bureauDistantController.redimensionner(largeur, hauteur, resources.displayMetrics.densityDpi)
        }
    }

    /**
     * Active ou ferme la navigation web demandée depuis le PWA (voir
     * CallSignalingClient.listenForNavigationWebActif). Même bande que le
     * bureau distant et le recueil, pour la même raison : les sous-titres ne
     * doivent jamais être recouverts. Voir NavigationWebController pour le
     * pilotage effectif du WebView.
     */
    private fun afficherNavigationWeb(actif: Boolean) {
        val webView = webViewNavigationWeb ?: return
        if (!actif) {
            webView.visibility = View.GONE
            navigationWebController?.arreter()
            remoteRendererRef?.visibility = View.VISIBLE
            if (!modeSousTitres) zones.setBackground(HomeZonesController.Background.VIDEO)
            CallTrace.record("APPEL navigation web", "fermée")
            return
        }
        webView.visibility = View.VISIBLE
        remoteRendererRef?.visibility = View.INVISIBLE
        zones.setBackground(HomeZonesController.Background.SLIDESHOW)
        ajusterBandeNavigationWeb()
        CallTrace.record("APPEL navigation web", "activée")
    }

    /**
     * Pose la page web pilotée jusqu'en haut de l'écran, comme la vidéo du
     * proche qu'elle remplace à cet instant (voir fitVideoAboveCaptions) —
     * et non sous la bande d'information, comme poserBande/bandeDeConsultation
     * (utilisées par le recueil et le bureau distant) : demandé après essai,
     * la page web laissait sinon un bandeau vide à l'endroit même où la
     * météo s'affiche d'habitude, alors que la vidéo, elle, va déjà jusqu'en
     * haut à ce même endroit. Une page web n'a pas de titre fixe près du
     * bord qui risquerait de s'y retrouver caché, contrairement au titre
     * d'un recueil ou aux icônes d'un bureau distant — rien n'empêche donc
     * de la traiter comme la vidéo plutôt que comme eux.
     */
    private fun ajusterBandeNavigationWeb() {
        val webView = webViewNavigationWeb ?: return
        if (webView.visibility != View.VISIBLE) return
        val root = findViewById<View>(R.id.callRoot) ?: return
        val cible = hauteurAuDessusDesSousTitres(root) ?: return
        val params = webView.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.height == cible && params.topMargin == 0) return
        params.topMargin = 0
        params.height = cible
        webView.layoutParams = params
    }

    /**
     * La hauteur que vidéo ET page web partagent — un seul calcul, pour que
     * les deux se calent STRICTEMENT à la même place. Avant cette fonction,
     * fitVideoAboveCaptions et ajusterBandeNavigationWeb refaisaient chacune
     * le même calcul de leur côté ; elles ont fini par diverger (l'une allait
     * jusqu'en haut, l'autre pas) le temps qu'une des deux copies soit
     * retouchée sans l'autre — signalé trois fois de suite après essai avant
     * que cette fonction n'existe. La page web n'a pas de comportement
     * propre à elle : elle HÉRITE de celui de la vidéo qu'elle remplace à
     * l'écran, au pixel près.
     *
     * `null` si root n'est pas encore mesurée (hauteur nulle) — aux appelants
     * de renoncer silencieusement, comme avant.
     */
    private fun hauteurAuDessusDesSousTitres(root: View): Int? {
        if (root.height == 0) return null
        val minimum = root.height / 3
        return (zones.topOfVisibleTextZones() ?: root.height).coerceAtLeast(minimum)
    }

    private fun connectVideoCall() {
        // Deux chemins mènent ici (fin du décompte et demande de connexion
        // immédiate) : sans ce garde-fou, ils pouvaient se déclencher tous les
        // deux et réinitialiser des surfaces vidéo déjà initialisées, ce qui
        // faisait planter l'écran d'appel en pleine conversation — et
        // raccrochait donc côté proche, sans explication.
        if (isConnected) return
        isConnected = true
        // Sans effet visuel : alertContent, qui porte le panneau en
        // transition, disparaît juste après (voir plus bas) — mais le fil
        // continuerait à tourner pour rien sans cet arrêt explicite.
        transitionCouleurAnimator?.cancel()
        buttonAnswerNow.visibility = View.GONE
        // Le micro a déjà changé de main à l'arrivée de l'appel (voir
        // onCreate) : WebRTC le trouve libre, sans avoir à attendre une
        // libération dans la seconde.
        // Sans effet dans le cas courant, le fond étant déjà en VIDEO depuis
        // onCreate.
        //
        // Sauté en mode « Sous-titres » : le fond y est resté SOLID pour que
        // la date et la météo demeurent, et les photos de l'accueil sont
        // dessinées derrière (voir préparerÉcranSousTitres).
        if (!modeSousTitres) zones.setBackground(HomeZonesController.Background.VIDEO)
        // Confirmation de présence, sans un mot à lire : voit le voyant qui
        // respire aussi bien en appel vidéo qu'en mode « Sous-titres », les
        // deux étant un vrai appel en cours (voir
        // docs/architecture-repondeur.md, §4 — à ne jamais poser ici pour la
        // lecture d'un message du répondeur, qui ne passe pas par ce chemin).
        zones.afficherIndicateurEnDirect()
        findViewById<View>(R.id.alertContent).visibility = View.GONE
        // La photo est dans la barre basse, fille d'alertContent : sa
        // visibilité suit déjà celle de son parent, mais elle est aussi
        // masquée ici par sécurité pour ne jamais réapparaître par-dessus la
        // vidéo une fois l'appel connecté.
        findViewById<View>(R.id.imageCallerPhoto).visibility = View.GONE
        val localRenderer = findViewById<SurfaceViewRenderer>(R.id.localRenderer)
        val remoteRenderer = findViewById<SurfaceViewRenderer>(R.id.remoteRenderer)
        // Miniature de Jean masquée par défaut (retirée de l'écran) : ne
        // s'affiche que si le proche l'active à distance depuis le PWA, voir
        // listenForSelfPreviewMode ci-dessous. INVISIBLE plutôt que GONE :
        // un SurfaceViewRenderer en GONE (taille nulle, jamais posé à
        // l'écran) ne crée jamais sa surface, ce qui perturbait aussi le
        // rendu de la vidéo du proche (écran noir constaté en test réel) —
        // les deux renderers partagent le même contexte EGL (voir
        // attachRenderers). INVISIBLE garde la vue mise en page normalement
        // (donc sa surface bien créée), juste non dessinée à l'écran.
        localRenderer.visibility = View.INVISIBLE
        // ═══ EN MODE « SOUS-TITRES », AUCUNE SURFACE VIDÉO N'EST CRÉÉE ═══
        //
        // Ni l'une ni l'autre n'est affichée, et attachRenderers initialise un
        // contexte EGL et deux surfaces qui ne serviraient à rien — sur cette
        // tablette, c'est la partie la plus coûteuse d'un appel.
        //
        // Le flux vidéo du proche continue d'arriver s'il en envoie un ; il
        // n'a simplement aucun destinataire à l'écran, ce qui est exactement
        // la consigne. Le téléphone, lui, n'en envoie pas : le mode demande
        // le micro seul (voir webrtc-engine.js).
        //
        // « Même pièce » ne touche plus cette visibilité : elle ne coupe que
        // la voix du proche (voir web-caller/webrtc-engine.js,
        // setSameRoomMode) — Jean continue de le voir, assis à côté de lui.
        remoteRenderer.visibility = if (modeSousTitres) View.GONE else View.VISIBLE
        if (!modeSousTitres) callEngine.attachRenderers(localRenderer, remoteRenderer)
        // L'image entière du proche, à ses proportions réelles.
        //
        // Le réglage par défaut d'un SurfaceViewRenderer est un compromis qui
        // recadre : sur une dalle 16/10 recevant un flux de téléphone tenu à
        // la verticale, il rognait franchement les côtés — et donc, selon la
        // façon dont le proche tient son téléphone, une partie de son visage.
        // Une bande noire ne gêne personne ; un menton coupé, si.
        //
        // Après attachRenderers, donc après init() : ces deux réglages n'en
        // dépendent pas aujourd'hui, mais les poser avant reviendrait à
        // configurer une vue dont le rendu n'existe pas encore — un ordre qui
        // marche par hasard est un ordre qui cassera à la prochaine montée de
        // version de la bibliothèque.
        remoteRenderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
        // ═══ PAS DE MISE À L'ÉCHELLE MATÉRIELLE, ET C'EST UN RETRAIT ═══
        //
        // J'avais ajouté setEnableHardwareScaler(true) ici « par bonne
        // pratique », sans que personne le demande. C'est très probablement
        // lui qui annulait le letterboxing : il fait rendre la vidéo dans un
        // tampon dont les proportions sont celles de la VUE, que l'affichage
        // étire ensuite pour la remplir. Sur une dalle large recevant un flux
        // de téléphone tenu à la verticale, cela revient exactement au
        // symptôme constaté — l'image du proche élargie à toute la largeur.
        //
        // Ce réglage est fait pour les cas où la vue a déjà les proportions
        // de la vidéo, ce qui n'est pas le nôtre et ne peut pas l'être : la
        // bande vidéo suit la hauteur laissée libre par le texte, pas les
        // proportions du flux.
        //
        // Ce qu'on perd : un peu de travail confié au processeur graphique
        // plutôt qu'à l'affichage. Sur un flux de 720×1280, c'est sans
        // conséquence mesurable — et une image juste vaut mieux qu'une image
        // efficace.
        // AVANT answer(), et non après comme jusqu'ici. Même raison que pour la
        // coupure micro et le mode même pièce : la piste audio du proche peut
        // arriver dans la milliseconde qui suit answer(), et c'est à sa
        // création que son niveau est posé. Écouter le curseur ensuite, c'est
        // laisser la première valeur du proche arriver trop tard pour le
        // premier son — celui qu'on entend, ou pas, au début de l'appel.
        callEngine.listenForRemoteVolumeControl()
        callEngine.answer()
        buttonBlock.text = "Raccrocher"
        remoteRendererRef = remoteRenderer
        localRendererRef = localRenderer
        // ═══ REPARTIR D'UN ÉTAT PROPRE, MÊME SUR UNE ACTIVITÉ RÉUTILISÉE ═══
        //
        // L'activité est en launchMode singleTask (voir AndroidManifest) et
        // peut donc être réutilisée d'un appel au suivant, sans repasser par
        // onCreate() : si le bureau distant ou la navigation web étaient
        // restés affichés au moment où l'appel PRÉCÉDENT s'est terminé sans
        // repasser par leur fermeture propre, ils réapparaissaient tout seuls
        // sur ce nouvel appel, avant même que le proche n'ait rien demandé.
        //
        // listenForBureauDistant/listenForNavigationWebActif ci-dessous ne
        // réagissent qu'à un CHANGEMENT du champ Firestore — un document tout
        // neuf, qui ne porte pas encore ce champ, ne déclenche jamais leur
        // callback et ne dit donc rien sur l'état de départ. Ce reset
        // explicite, lui, s'applique à chaque connexion, qu'elle reparte
        // d'une vue neuve ou d'une vue réutilisée.
        afficherBureauDistant(false)
        afficherNavigationWeb(false)
        réduireZoneCallPourAppel()
        supprimerPaddingBasZoneStack()
        setupCaptionMode()
        callEngine.listenForSelfPreviewMode { enabled ->
            runOnUiThread { localRenderer.visibility = if (enabled) View.VISIBLE else View.INVISIBLE }
        }
        callEngine.listenForBureauDistant { actif ->
            runOnUiThread { afficherBureauDistant(actif) }
        }
        callEngine.listenForNavigationWebActif { actif ->
            runOnUiThread { afficherNavigationWeb(actif) }
        }
        callEngine.listenForNavigationWebCommande { commande ->
            runOnUiThread { navigationWebController?.executer(commande) }
        }
        // Dégradation progressive selon le débit (voir CallQualityAdaptation) :
        // à partir du palier SANS_VIDEO_PROCHE, la vidéo du proche cède la
        // place à sa photo — déjà chargée et affichée à la sonnerie, voir
        // showCallerPhoto — plutôt qu'à un flux qui ramerait sans rien
        // apporter. L'inverse à l'amélioration, sans rien recharger.
        callEngine.listenForQualityPalier { palier ->
            runOnUiThread {
                if (modeSousTitres) return@runOnUiThread
                val masquerVidéoProche = palier.niveau >= com.seniorvisio.core.CallQualityAdaptation.Palier.SANS_VIDEO_PROCHE.niveau
                remoteRendererRef?.visibility = if (masquerVidéoProche) View.GONE else View.VISIBLE
                findViewById<View>(R.id.imageCallerPhoto).visibility = if (masquerVidéoProche) View.VISIBLE else View.GONE
            }
        }
        // Ferme proprement l'écran si la connexion se perd sans qu'un
        // raccroché explicite n'ait été envoyé (Wi-Fi coupé, navigateur du
        // proche qui plante...) : sans ça, la caméra/le micro restaient
        // engagés indéfiniment côté tablette (voir WebRtcCallEngine.
        // onConnectionLost et le commentaire dans cleanup()).
        callEngine.onConnectionLost {
            runOnUiThread { if (!callHandled) terminer("connexion WebRTC perdue sans raccroché explicite") }
        }
        // ═══ LE RECUEIL, COMMANDÉ PAR LE PROCHE ═══
        //
        // Le lecteur ignore d'où vient la commande : c'est la couture qui
        // permettra d'ajouter plus tard la navigation par Jean, du doigt ou de
        // la voix, sans rouvrir ce fichier (docs/architecture-recueils.md § 5).
        //
        // Le magasin est celui du service de premier plan, emprunté : c'est
        // lui qui a téléchargé et vérifié les photos, bien avant cet appel.
        // Absent — service non démarré, tablette qui vient de redémarrer — le
        // reste de l'appel fonctionne sans, et c'est dit une fois dans le
        // journal plutôt que découvert à la première commande.
        val magasin = RecueilStore.actif
        if (magasin == null) {
            CallTrace.record("APPEL recueil", "indisponible : aucun magasin en service")
        } else {
            val lecteur = LecteurRecueil(magasin)
            lecteurRecueil = lecteur
            lecteur.onAffichage = { état -> afficherRecueil(état) }
            // Les boutons de Jean, sur le même lecteur que les commandes du
            // proche. Branchés ici et non dans onCreate : sans magasin il n'y a
            // pas de lecteur, donc rien à commander, et des boutons inertes
            // valent moins que pas de boutons.
            brancherNavigationRecueil()
            callEngine.listenForRecueilCommande { commande ->
                runOnUiThread {
                    val id = commande.recueilId
                    // ═══ LA COMMANDE REÇUE EST JOURNALISÉE, PAS SEULEMENT SON EFFET ═══
                    //
                    // « APPEL recueil | refermé » disait ce qui s'était passé,
                    // jamais qui l'avait demandé. Or la fenêtre se refermait
                    // toute seule au milieu d'une consultation, et il a fallu
                    // relire les deux côtés du code pour établir que l'ordre
                    // venait du PWA — un identifiant vide, envoyé par une
                    // fermeture automatique.
                    //
                    // Une ligne de plus, et la prochaine fois la question se
                    // tranche à la lecture.
                    CallTrace.record(
                        "APPEL recueil commande",
                        if (id.isNullOrEmpty()) "fermeture demandée (identifiant vide)"
                        else "ouverture demandée · rang ${commande.index}",
                    )
                    if (id.isNullOrEmpty()) lecteur.fermer() else lecteur.ouvrir(id, commande.index)
                }
            }
            // Zoom/pan sur la photo montrée — écrit dans cadrageRecueil, lu
            // par brancherNavigationRecueil. Voir docs/architecture-zoom-
            // pan-recueil.md.
            callEngine.listenForCadrageCommande { commande ->
                runOnUiThread {
                    cadrageRecueil.value = Cadrage(
                        zoom = commande.zoom,
                        panX = commande.panX,
                        panY = commande.panY,
                        loupe = commande.loupe,
                    )
                }
            }
        }
        // La vidéo cède la place au texte, et la reprend quand il s'efface. La
        // photo d'un recueil suit la même bande, au même instant : les deux
        // sont recalculées ensemble pour qu'elles ne puissent pas diverger.
        zones.onTextZonesChanged = {
            fitVideoAboveCaptions()
            ajusterBandeRecueil()
            ajusterBandeBureauDistant()
            ajusterBandeNavigationWeb()
        }
        remoteRenderer.post { fitVideoAboveCaptions(animate = false) }
        connectedAtMs = System.currentTimeMillis()
        screenStateHandler.post(screenStatePublisher)
        // Pose le bouton Raccrocher et la miniature de Jean (voir
        // applyOrientationLayout) dès la connexion.
        applyOrientationLayout()
    }

    /**
     * Donne à la vidéo du proche la bande libre au-dessus du texte, et toute
     * la hauteur quand il n'y a pas de texte.
     *
     * ═══ CE QUI CHANGE, ET POURQUOI ═══
     *
     * La vidéo était un fond plein écran que les zones de texte recouvraient.
     * Deux conséquences, toutes deux au détriment de ce que Jean regarde : le
     * visage du proche était en partie caché par un cadre semi-opaque, et il
     * était de toute façon recadré pour remplir une dalle qui n'a pas les
     * proportions du téléphone d'en face.
     *
     * Désormais les deux se partagent la hauteur : l'image occupe ce qui
     * reste au-dessus de la première zone de texte affichée, et la reprend
     * entièrement dès que le silence efface le texte. Pendant une
     * conversation, l'écran alterne donc entre « on parle, je lis » et « on
     * s'est tu, je regarde », ce qui est exactement le rythme d'un appel.
     *
     * ═══ POURQUOI EN PIXELS, ET PAS EN POIDS DE MISE EN PAGE ═══
     *
     * Un poids dans la pile des zones aurait été plus court à écrire, mais la
     * vidéo n'est pas dans cette pile : c'est un calque plein écran, frère du
     * diaporama et de la photo d'appelant, et l'y déplacer signifierait
     * détruire puis recréer la surface de rendu — un écran noir à chaque
     * apparition de texte.
     *
     * On lui donne donc une hauteur mesurée, prise sur la pile elle-même
     * telle qu'elle est réellement empilée à cet instant : l'ordre des zones
     * est réglable, et supposer que le texte est en bas serait faux le jour
     * où quelqu'un change ce réglage.
     *
     * L'animation dure le temps du fondu du texte (voir RollingCaptionZone) :
     * l'image s'agrandit pendant que la phrase s'efface, en un seul geste.
     */
    private fun fitVideoAboveCaptions(animate: Boolean = true) {
        // Aucune vidéo à loger en mode « Sous-titres » : la mesurer et
        // l'animer consommerait une passe de mise en page à chaque phrase
        // reconnue, pour redimensionner une vue que personne ne voit.
        if (modeSousTitres) return
        val renderer = remoteRendererRef ?: return
        val root = findViewById<View>(R.id.callRoot) ?: return
        // Plancher indispensable, et pas seulement esthétique : l'ordre des
        // zones est réglable, et rien n'interdit de mettre une zone de texte
        // en tête — la bande libre au-dessus d'elle serait alors nulle. Un
        // SurfaceViewRenderer de hauteur nulle ne crée jamais sa surface, ce
        // qui donne un écran noir dont le projet a déjà payé le prix (voir le
        // commentaire sur INVISIBLE plutôt que GONE, plus haut).
        //
        // Sous ce plancher, on revient au comportement d'avant : le texte se
        // pose par-dessus l'image, qui est dessinée sous les zones. Une
        // dégradation lisible, jamais un écran noir. Même plancher, même
        // calcul que la page web (voir hauteurAuDessusDesSousTitres) : les
        // deux doivent rester strictement alignées.
        val cible = hauteurAuDessusDesSousTitres(root) ?: return
        val params = renderer.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.height == cible) return
        // Les proportions de la BANDE, à côté de celles du flux que le journal
        // réseau donne déjà (« ↓ 720×1280@25 »). Les deux ensemble suffisent à
        // trancher la prochaine fois : si la bande est large, le flux étroit,
        // et que l'image remplit quand même la largeur, alors ce n'est ni la
        // mise en page ni la source — c'est le rendu.
        CallTrace.record(
            "APPEL bande vidéo",
            "${root.width}×$cible px" + if (cible == root.height) " (pleine hauteur)" else "",
        )
        // ═══ LA LARGEUR DOIT RESTER LIBRE ═══
        //
        // SCALE_ASPECT_FIT ne dessine JAMAIS de bandes noires. EglRenderer
        // recadre toujours la vidéo pour remplir la vue ; l'ajustement vient
        // d'ailleurs — de VideoLayoutMeasure, qui redimensionne LA VUE aux
        // proportions du flux. Et il contient ceci :
        //
        //     // If the measure specification is forcing a specific size - yield.
        //     if (MeasureSpec.getMode(widthSpec) == MeasureSpec.EXACTLY)
        //         layoutSize.x = maxWidth;
        //
        // En laissant la largeur à match_parent, je la forçais, et j'annulais
        // ainsi le seul mécanisme qui produisait l'ajustement. La vue faisait
        // toute la largeur, et le rendu prélevait la tranche centrale du flux
        // pour l'y étirer : l'image zoomée constatée en usage réel, avec le
        // haut et le bas du visage coupés.
        //
        // WRAP_CONTENT laisse un mode AT_MOST, borné par le parent : la vue
        // prend alors la plus grande taille aux proportions du flux qui tienne
        // dans la bande, et le rendu n'a plus rien à recadrer. Centrée
        // horizontalement, elle laisse du fond de part et d'autre — ce qui
        // était l'intention depuis le début.
        params.width = FrameLayout.LayoutParams.WRAP_CONTENT
        params.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        // La taille réellement obtenue après mise en page, pour ne plus avoir à
        // la déduire. Trois nombres suffisent désormais à tout trancher : le
        // flux (journal réseau), la bande qu'on accorde, et ce que la vue prend.
        renderer.post {
            CallTrace.record("APPEL vue vidéo", "${renderer.width}×${renderer.height} px réellement occupés")
        }
        if (!animate) {
            params.height = cible
            renderer.layoutParams = params
            return
        }
        val départ = if (params.height > 0) params.height else root.height
        videoHeightAnimator?.cancel()
        videoHeightAnimator = ValueAnimator.ofInt(départ, cible).apply {
            duration = VIDEO_RESIZE_MS
            addUpdateListener { animation ->
                params.height = animation.animatedValue as Int
                renderer.layoutParams = params
            }
            start()
        }
    }

    /**
     * Adapte à l'orientation ce qui ne s'y adapte pas tout seul. Les trois
     * zones, elles, n'ont plus rien à recalculer : leur hauteur vient d'un
     * partage proportionnel de l'espace disponible (voir view_home_zones.xml),
     * qui suit la rotation de lui-même — contrairement au bandeau de
     * sous-titres qu'elles remplacent, dont la hauteur en pixels devait être
     * recalculée à la main à chaque rotation, à chaque changement de taille de
     * texte et à chaque changement du nombre de lignes.
     *
     * Le bouton Bloquer/Raccrocher reste désormais en bas à droite dans
     * TOUTES les orientations (demandé en retour : il passait en haut à
     * droite en paysage, par-dessus la vidéo), à côté de la zone 3
     * (transcription de l'appel) plutôt que par-dessus — elle lui laisse sa
     * largeur (voir réserverLargeurPourRaccrocher) au lieu de se faire
     * recouvrir au moment précis où elle affiche le plus de texte.
     */
    private fun applyOrientationLayout() {
        val localRenderer = localRendererRef ?: return
        val density = resources.displayMetrics.density
        val margin16 = (16 * density).roundToInt()

        (groupeRaccrocher.layoutParams as FrameLayout.LayoutParams).apply {
            gravity = Gravity.BOTTOM or Gravity.END
            topMargin = 0
            bottomMargin = (24 * density).roundToInt()
            marginEnd = (24 * density).roundToInt()
            groupeRaccrocher.layoutParams = this
        }
        réserverLargeurPourRaccrocher()

        (localRenderer.layoutParams as FrameLayout.LayoutParams).apply {
            gravity = Gravity.TOP or Gravity.END
            marginStart = margin16; marginEnd = margin16; bottomMargin = 0
            // Le bouton est maintenant toujours en bas (voir ci-dessus) :
            // plus besoin de décaler la miniature de Jean pour lui échapper,
            // dans aucune orientation.
            topMargin = margin16
            localRenderer.layoutParams = this
        }
    }

    /**
     * Réserve, dans la zone 3 (transcription de l'appel), la largeur que
     * prend groupeRaccrocher posé à côté d'elle — dans toutes les
     * orientations désormais, le bouton restant toujours en bas à droite
     * (voir applyOrientationLayout).
     *
     * groupeRaccrocher est en wrap_content : sa largeur réelle (texte
     * "Bloquez si vous le souhaitez" ou "Raccrocher" une fois connecté,
     * selon la taille de police de l'appareil) n'est connue qu'après une
     * passe de mise en page, d'où le post() plutôt qu'une valeur fixe qui
     * aurait fini par ne plus correspondre au bouton réellement affiché.
     */
    private fun réserverLargeurPourRaccrocher() {
        groupeRaccrocher.post {
            val largeurBouton = groupeRaccrocher.width
            if (largeurBouton == 0) return@post
            val réserve = largeurBouton + (24 * resources.displayMetrics.density).roundToInt()
            val p = zoneCall.layoutParams as? LinearLayout.LayoutParams ?: return@post
            if (p.marginEnd == réserve) return@post
            p.marginEnd = réserve
            zoneCall.layoutParams = p
        }
    }

    /**
     * Rotation de la tablette pendant l'appel : configChanges (voir
     * AndroidManifest) empêche déjà la destruction de l'Activity, il ne
     * reste qu'à réadapter la disposition aux nouvelles dimensions.
     */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!isConnected) return
        applyOrientationLayout()
        // La hauteur de l'écran et la position des zones viennent de changer :
        // la bande vidéo se recalcule, une fois la nouvelle mise en page faite
        // — la mesurer maintenant rendrait encore les valeurs d'avant.
        remoteRendererRef?.post { fitVideoAboveCaptions(animate = false) }
        // Les proportions de l'écran viennent de changer : la réplique côté
        // PWA doit tourner avec, sans quoi le proche verrait des zones aux
        // mauvaises places jusqu'au prochain rafraîchissement horaire.
        publishScreenLayout()
    }

    /**
     * Ergonomie de lecture réglée par l'administrateur depuis le PWA (voir
     * AdminConfig.captionVisibleLines et suivants). Même code que sur l'écran
     * d'accueil, pour que Jean lise de la même façon qu'un appel soit en cours
     * ou non.
     */
    /** Ce que réappliquerPoliceSiChangée a posé la dernière fois. */
    private var policeAppliquée: com.seniorvisio.core.PoliceSenior? = null

    /**
     * L'hôte de la visionneuse, dans la bande du recueil (voir
     * activity_incoming_call.xml et VisionneusePhotos).
     *
     * LA MÊME visionneuse que l'accueil, et c'est tout l'objet : les photos de
     * la galerie de Jean et celles qu'un proche lui présente passaient par
     * deux chemins entièrement séparés — deux décodages, deux gestions de
     * mémoire, deux façons de changer d'image. Ils ne peuvent plus diverger.
     */
    private val hoteRecueil: ComposeView? by lazy { findViewById<ComposeView>(R.id.hoteRecueil) }

    // ═══ BUREAU ANDROID DISTANT (voir docs/architecture-diaporama-galeries.md, §5) ═══
    private val surfaceBureauDistant: SurfaceView? by lazy { findViewById<SurfaceView>(R.id.surfaceBureauDistant) }
    private val bureauDistantController by lazy { BureauDistantController(this) }
    private var bureauDistantEnAttenteAutorisation = false

    // ═══ NAVIGATION WEB PILOTÉE À DISTANCE (voir docs/architecture-diaporama-galeries.md, §4.4) ═══
    private val webViewNavigationWeb: android.webkit.WebView? by lazy {
        findViewById<android.webkit.WebView>(R.id.webViewNavigationWeb)
    }
    private val navigationWebController: NavigationWebController? by lazy {
        webViewNavigationWeb?.let { vue ->
            NavigationWebController(vue) { apercu -> publierApercuNavigationWeb(apercu) }
        }
    }

    private fun publierApercuNavigationWeb(apercu: ByteArray) {
        val base64 = android.util.Base64.encodeToString(apercu, android.util.Base64.NO_WRAP)
        callEngine.publishNavigationWebApercu(base64)
    }

    /**
     * L'autorisation de capture d'écran (voir MediaProjectionManager) est
     * demandée UNE FOIS par appel, pas à chaque activation — Jean n'a jamais
     * rien à faire, donc rien ne doit redemander quoi que ce soit pendant
     * qu'il regarde. Si elle est refusée, la bande reste simplement vide.
     */
    private val demandeProjectionEcran = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { résultat ->
        bureauDistantEnAttenteAutorisation = false
        val data = résultat.data
        if (résultat.resultCode != RESULT_OK || data == null) {
            CallTrace.record("APPEL bureau distant", "autorisation de capture refusée")
            return@registerForActivityResult
        }
        val mpm = getSystemService(MediaProjectionManager::class.java) ?: return@registerForActivityResult
        val projection = mpm.getMediaProjection(résultat.resultCode, data)
        démarrerBureauDistantAvecProjection(projection)
    }

    /** Ce que la visionneuse de cet écran a sous les yeux (voir afficherRecueil). */
    private val photosRecueil = mutableStateOf<List<java.io.File>>(emptyList())
    private val rangRecueil = mutableStateOf(0)

    /**
     * Le cadrage demandé par le proche sur la photo courante (consigne lue
     * via listenForCadrageCommande, voir docs/architecture-zoom-pan-
     * recueil.md). Null tant qu'aucune consigne n'est arrivée — la photo
     * reste alors ajustée à l'écran, au geste de Jean près.
     */
    private val cadrageRecueil = mutableStateOf<Cadrage?>(null)

    /** Les photos de l'accueil, en mode « Sous-titres » (voir brancherPhotosAmbiantes). */
    private val photosAmbiantes = mutableStateOf<List<java.io.File>>(emptyList())
    private val rangAmbiant = mutableStateOf(0)

    private fun applyCaptionErgonomics() {
        zones.setVisibleLines(adminConfig.captionVisibleLines)
        zones.setScrollSpeedDpPerSec(adminConfig.captionScrollSpeedDp.toFloat())
        zones.setClearDelaySeconds(adminConfig.captionClearDelaySeconds)
        // Relu à chaque battement comme les autres réglages d'ergonomie :
        // l'administrateur qui bouge le curseur à distance doit en voir l'effet
        // sur la tablette dans la seconde, et surtout PENDANT un appel — c'est
        // là qu'il juge s'il en veut plus ou moins. Les valeurs identiques sont
        // ignorées en aval, la relecture ne coûte donc rien.
        zones.setCaptionLineSpacing(adminConfig.captionInterligne)
        // La police aussi, et pour la même raison que tout le reste ici : le
        // choix se fait depuis le PWA pendant que l'écran est déjà affiché.
        // L'appliquer au seul gonflage revenait à n'en tenir compte qu'au
        // redémarrage suivant.
        policeAppliquée = réappliquerPoliceSiChangée(policeAppliquée)
    }

    /**
     * Branche la zone 3 (les paroles de l'appel) sur la transcription temps
     * réel de la tablette, et relaie les réglages que le proche pilote depuis
     * le PWA.
     *
     * Le texte vient d'AssemblyAI, alimenté par le son déjà reçu par l'appel
     * (voir WebRtcCallEngine.attachTranscriptionSink) : plus rien ne dépend de
     * la reconnaissance vocale du navigateur du proche, absente sur Safari/iOS
     * et privée de son sur Android/Chrome (micro accaparé par l'appel
     * lui-même) — c'était le point de fragilité du projet.
     *
     * Les réglages "nombre de lignes" et "délai d'effacement" ont disparu avec
     * le bandeau : la zone occupe une part fixe de l'écran, et elle s'efface
     * quand il n'y a plus rien à lire, pas au bout d'un délai réglé à
     * l'avance (voir RollingCaptionZone).
     */
    private fun setupCaptionMode() {
        // La source du texte suffit à décider de sa zone : rien ici n'a à
        // savoir laquelle (voir HomeZonesController).
        callEngine.listenForCaptions { source, text, isFinal ->
            noteCaptionShape(source, text, isFinal)
            runOnUiThread {
                zones.submitTranscription(source, text, isFinal)
                // Une phrase reconnue : la conversation continue, le minuteur
                // de silence repart. Sur les textes partiels comme sur les
                // définitifs — quelqu'un qui parle longuement sans pause
                // produit des partiels pendant des dizaines de secondes, et
                // raccrocher au milieu d'une phrase serait absurde.
                if (text.isNotBlank()) armerSilenceSousTitres()
            }
        }

        // Ergonomie de lecture : réglages d'administrateur, pas d'appel. Ils
        // décrivent la façon dont Jean lit, qui ne change pas selon qui
        // l'appelle, et ils doivent valoir aussi pour la pièce hors de tout
        // appel — ils viennent donc d'AdminConfig, alimenté par le document
        // d'appareil (voir DeviceStatusReporter). Avoir laissé chaque appelant
        // les régler pour lui-même faisait varier l'écran de Jean d'un appel à
        // l'autre sans que personne ne sache pourquoi.
        applyCaptionErgonomics()

        // Ce listener écoute tout le document d'appel Firestore, donc il se
        // redéclenche à chaque écriture (volume, etc.), pas seulement quand
        // l'activation change — d'où le garde-fou, répété plus bas pour les
        // autres réglages.
        var captionsCurrentlyEnabled: Boolean? = null
        callEngine.listenForCaptionMode { enabled ->
            runOnUiThread {
                if (captionsCurrentlyEnabled == enabled) return@runOnUiThread
                captionsCurrentlyEnabled = enabled
                // Démarre/arrête la transcription temps réel AssemblyAI en
                // même temps que la zone : service payant, inutile de le
                // faire tourner quand le proche n'a pas activé les sous-titres.
                callEngine.setCaptionsActive(enabled)
                if (!enabled) zones.clearTranscriptions()
            }
        }

        // Bascule de la transcription vers le microphone de la tablette : Jean
        // lit alors ce que dit quelqu'un présent dans sa pièce plutôt que son
        // correspondant. La zone d'appel n'est pas masquée, elle perd
        // simplement sa source et s'efface d'elle-même après le délai habituel
        // — les deux zones gardent leur place, pour que Jean retrouve toujours
        // le texte de la pièce au même endroit.
        var currentMicToRoom: Boolean? = null
        callEngine.listenForMicToRoom { enabled ->
            runOnUiThread {
                if (currentMicToRoom == enabled) return@runOnUiThread
                currentMicToRoom = enabled
                callEngine.setMicToRoom(enabled)
            }
        }
    }

    /**
     * Envoie au PWA ce que Jean a réellement sous les yeux, pour qu'il montre
     * la même chose au même instant (voir CallSignalingClient.
     * publishScreenState). N'écrit que lorsque le texte affiché change, ou que
     * l'avance de lecture bouge d'au moins une demi-seconde : appelée
     * plusieurs fois par minute pendant tout l'appel, une écriture
     * systématique multiplierait sans raison les écritures Firestore et les
     * réveils du listener d'en face.
     *
     * La zone 2 (paroles de la pièce) est toujours vide pendant un appel —
     * mais elle est publiée quand même : le jour où la tablette saura faire
     * les deux, le PWA n'aura rien à changer.
     */
    /**
     * Décrit l'écran de Jean au PWA, pour qu'il en dessine une réplique
     * fidèle (voir CallSignalingClient.publishScreenLayout). Appelée à chaque
     * changement de palette et à chaque rafraîchissement de la zone
     * d'information, soit quelques fois par heure — sans garde-fou, donc,
     * contrairement à l'état du texte affiché qui suit le rythme de la parole.
     *
     * Les proportions viennent des dimensions réelles de la dalle et non
     * d'une valeur codée en dur : la même application tourne sur des
     * tablettes différentes, et une réplique aux mauvaises proportions
     * donnerait au proche une idée fausse de la place qu'occupe chaque zone.
     */
    private fun publishScreenLayout() {
        val metrics = resources.displayMetrics
        if (metrics.heightPixels <= 0) return
        val info = lastInfo
        callEngine.publishScreenLayout(
            aspectRatio = metrics.widthPixels.toDouble() / metrics.heightPixels.toDouble(),
            zoneOrder = zones.zoneOrderNames(),
            isDark = screenIsDark,
            infoMoment = info?.moment,
            infoWeather = info?.weather,
            infoDate = info?.date,
            captionCharsPerLine = zones.captionCharsPerLine(),
            captionLines = zones.captionLines(),
        )
    }

    /**
     * Note la FORME d'un texte transcrit dans le journal technique, jamais son
     * contenu.
     *
     * ═══ Pourquoi la forme suffit, et pourquoi le contenu est exclu ═══
     *
     * La question posée est précise : un nombre nu — « 75 » — apparaît sur
     * l'écran de Jean quand le proche bouge le curseur de volume. Or il
     * n'existe que deux écrivains dans ces zones, et tous deux ne font que
     * transmettre ce qu'un moteur de reconnaissance a produit. Si ce nombre
     * est bien arrivé par là, c'est donc que la tablette a ENTENDU quelque
     * chose qu'elle a transcrit ainsi — et non qu'un réglage s'affiche par
     * erreur. Les deux causes se traitent à l'opposé.
     *
     * « quatre mots, 23 caractères » ne dit rien de ce qui se passe dans la
     * chambre. « deux caractères, uniquement des chiffres » répond à la
     * question. Le journal technique reste donc ce qu'il promet d'être : des
     * nombres et des états, rien qui puisse être lu comme une parole.
     *
     * Seuls les textes COURTS ET ENTIÈREMENT NUMÉRIQUES sont signalés à part.
     * Un texte court et numérique n'est pas une parole : c'est exactement
     * l'objet de l'enquête, et le distinguer ne révèle rien d'autre.
     */
    private fun noteCaptionShape(source: TranscriptionSource, text: String, isFinal: Boolean) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val numérique = trimmed.length <= 6 && trimmed.all { it.isDigit() || it == ' ' || it == '%' }
        if (numérique) {
            // ═══ ON NE CITE PLUS. LE COMPTE SUFFIT. ═══
            //
            // Cette ligne reproduisait le texte tel quel, sous prétexte qu'un
            // texte court et numérique « ne peut pas constituer une parole ».
            // C'était faux, et ça l'est devenu dangereux : un code de porte, un
            // âge, une posologie, un fragment de numéro de téléphone sont des
            // nombres — prononcés dans une chambre, recopiés dans un journal
            // que ces règles Firestore laissent lire à qui en connaît
            // l'adresse.
            //
            // La citation servait à identifier un nombre qui s'affichait chez
            // Jean. Cette recherche est close. Ce qui reste utile — savoir
            // qu'un texte numérique est passé — tient dans sa longueur.
            CallTrace.record(
                "APPEL texte",
                "source=$source figé=$isFinal — texte numérique, ${trimmed.length} caractère(s)",
            )
            return
        }
        // Seulement les textes FIGÉS, et non plus un relevé par seconde.
        //
        // Ce relevé-là a coûté une version entière. Un par seconde, sur un
        // appel de deux minutes, remplissait à lui seul le journal et poussait
        // dehors les lignes d'ouverture — version installée, permissions,
        // focus, routage. On en a conclu que le focus n'avait pas été demandé,
        // alors que sa ligne avait simplement été évincée par celle-ci.
        //
        // Un texte figé par phrase suffit largement à connaître la forme de ce
        // qui s'écrit, et ne noie plus rien.
        if (!isFinal) return
        CallTrace.record(
            "APPEL texte",
            "source=$source figé=$isFinal — ${trimmed.count { it == ' ' } + 1} mot(s), " +
                "${trimmed.length} caractère(s)",
        )
    }


    private fun publishScreenStateIfChanged() {
        val callText = zones.displayedText(TranscriptionSource.CALL)
        val roomText = zones.displayedText(TranscriptionSource.ROOM)
        val lag = zones.pendingSeconds()
        val lagMoved = abs(lag - lastPublishedLagSeconds) >= LAG_PUBLISH_THRESHOLD_SECONDS
        if (callText == lastPublishedCallText && roomText == lastPublishedRoomText && !lagMoved) return
        lastPublishedCallText = callText
        lastPublishedRoomText = roomText
        lastPublishedLagSeconds = lag
        callEngine.publishScreenState(roomText = roomText, callText = callText, lagSeconds = lag)
    }

    /**
     * Bloque les boutons physiques de volume pendant l'appel : sans ça, Jean
     * peut couper le son que le proche a réglé à distance (le volume système
     * multiplie en dernier le gain envoyé par le curseur du PWA, voir
     * WebRtcCallEngine.configureAudioForCall). Seul le curseur du proche doit
     * faire foi tant que l'appel est connecté.
     */
    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (isConnected && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            callEngine.pinSystemVolume()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    /**
     * Ne raccroche que si cet écran se termine réellement (bouton "Bloquer"/
     * "Raccrocher", ou l'appel se termine côté proche). Un changement de
     * configuration (rotation, redimensionnement multi-fenêtre) détruit puis
     * recrée l'Activity par défaut sans que ce soit une vraie fin d'appel —
     * voir aussi android:configChanges sur cette Activity dans le manifest,
     * qui évite déjà cette destruction pour les cas courants (rotation...) ;
     * ce garde-fou couvre les cas non listés là-bas.
     */
    /**
     * Ferme l'écran d'appel en DISANT pourquoi.
     *
     * ═══ LA PILE D'APPEL NE SUFFIT PAS, ET ON L'A CRU ═══
     *
     * [WebRtcCallEngine.hangUp] journalise sa pile d'appel pour distinguer les
     * causes d'un appel qui « s'arrête tout seul ». Sauf qu'il est appelé
     * depuis [onDestroy], et que la destruction arrive bien après le geste qui
     * l'a demandée : la pile relevée décrit le chemin du framework, pas le
     * nôtre. Cinq `finish()` très différents — raccroché du proche, connexion
     * perdue, préparation impossible, bouton de la tablette, intention sans
     * identifiant — produisaient donc TOUS la même ligne.
     *
     * La raison est donc notée là où elle est connue : au moment de la
     * décision, pas au moment de ses conséquences.
     */
    private fun terminer(raison: String) {
        CallTrace.record("APPEL fermeture", raison)
        finish()
    }

    override fun onDestroy() {
        // Ces deux booléens tranchent une question que le journal laissait
        // ouverte : une activité qui disparaît a-t-elle été fermée, ou
        // seulement recréée pour un changement de configuration ? Les deux se
        // ressemblent trait pour trait dans une pile d'appel, et mènent à des
        // recherches opposées.
        CallTrace.record(
            "APPEL écran détruit",
            "fermeture=$isFinishing changementDeConfig=$isChangingConfigurations " +
                "déjàTraité=$callHandled connecté=$isConnected",
        )
        // Ne garde jamais l'écran forcé allumé hors de la fenêtre d'appel
        // (voir le flag posé dans onCreate) — usage 24/7, risque batterie/
        // chauffe/marquage d'écran sinon.
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        screenStateHandler.removeCallbacks(screenStatePublisher)
        // Le minuteur du mode « Sous-titres » tient une référence sur cette
        // activité : sans ce retrait, il la garde en mémoire jusqu'à son
        // échéance, et il raccrocherait un appel qui n'existe plus.
        silenceHandler.removeCallbacks(raccrocherAprèsSilence)
        abandonHandler.removeCallbacks(raccrocherAprèsAbandon)
        videoHeightAnimator?.cancel()
        videoHeightAnimator = null
        transitionCouleurAnimator?.cancel()
        transitionCouleurAnimator = null
        // Le fil de décodage du lecteur est un fil démon, donc il n'empêcherait
        // pas l'application de s'arrêter — mais il survivrait à l'appel, à
        // décoder une photo dont plus personne ne veut. Un appel qui se termine
        // ne doit rien laisser tourner derrière lui.
        lecteurRecueil?.libérer()
        lecteurRecueil = null
        bureauDistantController.arreter()
        navigationWebController?.arreter()
        zones.masquerIndicateursZoneAppel()
        zones.release()
        alertController.cancel()
        if (!callHandled && !isChangingConfigurations) {
            callHandled = true
            callEngine.hangUp()
        }
        if (connectedAtMs > 0L) {
            val seconds = ((System.currentTimeMillis() - connectedAtMs) / 1000L).toInt()
            UsageStats.noteCall(connectedAtMs, seconds)
            connectedAtMs = 0L
        }
        // La tablette redevient joignable. Pas pendant une rotation, où
        // l'Activity est détruite et aussitôt recréée : la déclarer libre un
        // instant renverrait « occupé » à personne, mais laisserait passer un
        // second appel en plein milieu de la conversation en cours.
        if (!isChangingConfigurations) handledCallId = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "IncomingCallActivity"

        /** Cadence de publication de l'état de l'écran de Jean vers le PWA (voir publishScreenStateIfChanged). */
        /**
         * Durée de l'agrandissement de la vidéo quand le texte s'efface.
         *
         * Volontairement égale au fondu des zones de texte (voir
         * RollingCaptionZone.FADE_MS) : les deux mouvements doivent se lire
         * comme un seul. Une valeur différente donnerait une image qui
         * s'agrandit après coup, ou un texte qui s'efface sur une image déjà
         * repositionnée — dans les deux cas un à-coup, sur un écran dont
         * toute la règle est que rien ne surprenne Jean.
         */
        private const val VIDEO_RESIZE_MS = 400L

        /**
         * Poids de la zone 3 pendant un appel — 1f, comme à l'accueil (voir
         * view_home_zones.xml). Un essai à 0,65f avait rendu le texte
         * nettement trop petit (fitTextToVisibleLines recalcule la police
         * sur une zone plus basse) ; demandé en retour : revenir à 1f.
         * réduireZoneCallPourAppel reste en place pour pouvoir rejouer ce
         * réglage plus tard sans retoucher connectVideoCall.
         */
        private const val ZONE_CALL_POIDS_EN_APPEL = 1f

        /** Voir demarrerTransitionCouleurAppel : la demande fixe dix secondes. */
        private const val TRANSITION_COULEUR_MS = 10_000L

        /**
         * Le silence au bout duquel le mode « Sous-titres » se termine de
         * lui-même.
         *
         * Cinq minutes, comme demandé. Ce n'est pas une durée d'appel : le
         * compteur repart à chaque parole reconnue. Il ne se déclenche donc
         * que si le proche a réellement quitté la pièce sans appuyer sur
         * « Arrêter » — le cas qu'il existe pour couvrir.
         */
        private const val SILENCE_SOUS_TITRES_MS = 5 * 60 * 1000L

        /** Voir raccrocherAprèsAbandon. Assez long pour la boîte de dialogue MediaProjection. */
        private const val ABANDON_SCREEN_MS = 10_000L

        private const val SCREEN_STATE_PUBLISH_MS = 1_000L
        private const val LAG_PUBLISH_THRESHOLD_SECONDS = 0.5f

        /**
         * L'appel actuellement traité par cet écran, ou null quand aucun appel
         * n'est en cours. Lu par IncomingCallService avant d'afficher quoi que
         * ce soit, pour renvoyer « occupé » à un second proche plutôt que de
         * le laisser attendre dans le vide (voir sa méthode onStartCommand).
         *
         * Une variable de classe, ce qui se justifie mal d'ordinaire — mais
         * l'information vit exactement le temps de cette Activity, qui est en
         * singleTask (une instance au plus) et dans le même processus que le
         * service. La faire transiter par Firestore reviendrait à demander au
         * réseau ce que la mémoire sait déjà, et à retarder d'autant la
         * réponse au second appelant.
         */
        @Volatile
        var handledCallId: String? = null
            private set

        const val EXTRA_CALL_ID = "extra_call_id"
        const val EXTRA_CALLER_PHOTO_PATH = "extra_caller_photo_path"
        const val EXTRA_SIGNAL_RECEIVED_AT = "extra_signal_received_at"

        /**
         * Vrai quand le proche a lancé le mode « Sous-titres » (voir onCreate,
         * préparerÉcranSousTitres). Déclarée ici, et non seulement dans
         * IncomingCallService : c'est cette activité-ci qui la lit
         * (getBooleanExtra), et IncomingCallService la qualifie en
         * IncomingCallActivity.EXTRA_SOUS_TITRES en construisant l'intention
         * qui la lance — même convention que EXTRA_CALL_ID juste au-dessus.
         */
        const val EXTRA_SOUS_TITRES = "extra_sous_titres"
    }
}
