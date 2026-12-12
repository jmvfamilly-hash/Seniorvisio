package com.seniorvisio.core

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.webkit.WebView
import android.webkit.WebViewClient
import com.seniorvisio.signaling.CallSignalingClient
import java.io.ByteArrayOutputStream

/**
 * Navigation web pilotée à distance (voir
 * docs/architecture-diaporama-galeries.md, §4.4) : un WebView ordinaire,
 * posé dans la même bande que BureauDistantController (voir
 * IncomingCallActivity.afficherNavigationWeb), piloté par les commandes du
 * proche (taper/glisser/zoomer/écrire/revenir/avancer sur l'aperçu affiché
 * côté PWA) et renvoyant un aperçu JPEG après chaque commande.
 *
 * ═══ POURQUOI FIRESTORE ET PAS LE CANAL DE DONNÉES WEBRTC ═══
 *
 * L'étude initiale (§8 du doc) recommandait un data channel WebRTC pour ce
 * trafic — gestes et aperçus sont plus fréquents qu'un simple réglage. Mais
 * aucun data channel n'existe nulle part dans ce projet : WebRtcCallEngine
 * n'en crée ni n'en écoute aucun, et en ajouter un signifierait modifier la
 * négociation SDP des deux côtés (tablette ET navigateur) — exactement la
 * partie la plus fragile de tout le projet, couverte de corrections
 * durement acquises contre des défauts de concurrence invisibles. Risquer
 * ça pour une fonction de confort n'est pas raisonnable.
 *
 * Firestore, lui, pilote déjà tout le reste (bureau distant, recueils,
 * volume, sous-titres...) de façon fiable. La seule règle apprise à ce
 * sujet (voir CallSignalingClient.CommandeRecueil : "deux nombres, et aucun
 * octet d'image") est respectée ici : l'aperçu envoyé est volontairement
 * réduit (quelques dizaines de kilooctets, pas un flux vidéo) et déclenché
 * par les commandes du proche, jamais en continu.
 *
 * Conséquence acceptée pour cette première version : glisser pour faire
 * défiler la page n'est pas fluide comme un vrai doigt sur un écran — la
 * tablette renvoie une image après chaque geste, pas pendant. À revoir avec
 * un vrai data channel si cette latence s'avère trop gênante en usage réel.
 */
class NavigationWebController(
    private val webView: WebView,
    private val onApercu: (ByteArray) -> Unit,
) {

    private val apercuHandler = Handler(Looper.getMainLooper())

    init {
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.loadWithOverviewMode = true
        webView.settings.useWideViewPort = true
        // Sans ça, zoomIn()/zoomOut() (voir executer, commande "zoom") ne
        // font RIEN — signalé après essai comme "la mécanique d'interaction
        // ne fonctionne pas". displayZoomControls à faux : les boutons +/-
        // natifs d'Android ne doivent jamais apparaître À L'ÉCRAN DE JEAN,
        // seuls ceux du PWA (navWebZoomInButton/navWebZoomOutButton)
        // pilotent ce zoom.
        webView.settings.setSupportZoom(true)
        webView.settings.builtInZoomControls = true
        webView.settings.displayZoomControls = false
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String?) {
                CallTrace.record("APPEL navigation web", "page chargée : $url")
                capturerApercu()
            }
        }
    }

    fun naviguer(url: String) {
        val cible = if (url.startsWith("http://") || url.startsWith("https://")) url else "https://$url"
        CallTrace.record("APPEL navigation web", "navigation demandée : $cible")
        webView.loadUrl(cible)
    }

    fun executer(commande: CallSignalingClient.CommandeNavigationWeb) {
        when (commande.type) {
            "tap" -> envoyerTap(commande.xNorm, commande.yNorm)
            "swipe" -> envoyerSwipe(commande.xNorm, commande.yNorm, commande.xFinNorm, commande.yFinNorm)
            "zoom" -> if (commande.zoom == "out") webView.zoomOut() else webView.zoomIn()
            "text" -> injecterTexte(commande.texte)
            "navigate" -> commande.url?.let { naviguer(it) }
            "back" -> if (webView.canGoBack()) webView.goBack()
            "forward" -> if (webView.canGoForward()) webView.goForward()
            else -> Log.w(TAG, "commande inconnue : ${commande.type}")
        }
        // La navigation et le chargement de page déclenchent déjà un aperçu
        // depuis onPageFinished ; les autres commandes (tap, swipe, zoom,
        // texte) n'ont pas d'équivalent et doivent le demander elles-mêmes,
        // après un court délai pour laisser la page réagir au geste.
        if (commande.type != "navigate" && commande.type != "back" && commande.type != "forward") {
            apercuHandler.postDelayed({ capturerApercu() }, APERCU_DELAI_GESTE_MS)
        }
    }

    private fun envoyerTap(xNorm: Double?, yNorm: Double?) {
        val x = xNorm ?: return
        val y = yNorm ?: return
        val xPx = (x * webView.width).toFloat()
        val yPx = (y * webView.height).toFloat()
        val maintenant = SystemClock.uptimeMillis()
        webView.dispatchTouchEvent(MotionEvent.obtain(maintenant, maintenant, MotionEvent.ACTION_DOWN, xPx, yPx, 0))
        webView.dispatchTouchEvent(MotionEvent.obtain(maintenant, maintenant + 20, MotionEvent.ACTION_UP, xPx, yPx, 0))
    }

    private fun envoyerSwipe(xNorm: Double?, yNorm: Double?, xFinNorm: Double?, yFinNorm: Double?) {
        val xDebut = xNorm ?: return
        val yDebut = yNorm ?: return
        val xFin = xFinNorm ?: return
        val yFin = yFinNorm ?: return
        val xDebutPx = (xDebut * webView.width).toFloat()
        val yDebutPx = (yDebut * webView.height).toFloat()
        val xFinPx = (xFin * webView.width).toFloat()
        val yFinPx = (yFin * webView.height).toFloat()
        val départ = SystemClock.uptimeMillis()
        val étapes = 8
        webView.dispatchTouchEvent(
            MotionEvent.obtain(départ, départ, MotionEvent.ACTION_DOWN, xDebutPx, yDebutPx, 0)
        )
        for (i in 1..étapes) {
            val fraction = i / étapes.toFloat()
            val x = xDebutPx + (xFinPx - xDebutPx) * fraction
            val y = yDebutPx + (yFinPx - yDebutPx) * fraction
            val instant = départ + i * SWIPE_PAS_MS
            webView.dispatchTouchEvent(MotionEvent.obtain(départ, instant, MotionEvent.ACTION_MOVE, x, y, 0))
        }
        val fin = départ + (étapes + 1) * SWIPE_PAS_MS
        webView.dispatchTouchEvent(MotionEvent.obtain(départ, fin, MotionEvent.ACTION_UP, xFinPx, yFinPx, 0))
    }

    /**
     * Injecté dans le champ actif plutôt que simulé touche par touche
     * (voir docs/architecture-diaporama-galeries.md, §4.4) : plus simple et
     * plus fiable sur un formulaire web ordinaire.
     */
    private fun injecterTexte(texte: String?) {
        if (texte == null) return
        val échappé = org.json.JSONObject.quote(texte)
        val js = """
            (function() {
                var e = document.activeElement;
                if (!e) return;
                e.value = $échappé;
                e.dispatchEvent(new Event('input', { bubbles: true }));
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    private fun capturerApercu() {
        val largeur = webView.width
        val hauteur = webView.height
        if (largeur <= 0 || hauteur <= 0) return
        val bitmap = Bitmap.createBitmap(largeur, hauteur, Bitmap.Config.ARGB_8888)
        // PixelCopy aurait donné une capture plus fiable sur un WebView
        // matériellement accéléré, mais sa signature exacte pour une View
        // ordinaire (par opposition à Surface/Window) a changé entre versions
        // d'Android d'une façon qu'il n'est pas possible de vérifier sans
        // appareil réel pour chaque minSdk visé (26 ici). View.draw(Canvas) est
        // moins garanti sur un rendu matériel, mais stable dans le temps — un
        // WebView moderne se laisse dessiner correctement dans la grande
        // majorité des cas. À revoir si l'essai réel montre un aperçu vide.
        try {
            bitmap.eraseColor(android.graphics.Color.WHITE)
            webView.draw(Canvas(bitmap))
            publierApercu(bitmap)
        } catch (e: Exception) {
            Log.e(TAG, "aperçu impossible", e)
        }
    }

    private fun publierApercu(bitmap: Bitmap) {
        val largeurCible = APERCU_LARGEUR_MAX
        val échelle = if (bitmap.width > largeurCible) {
            val hauteurCible = (bitmap.height.toFloat() * largeurCible / bitmap.width).toInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(bitmap, largeurCible, hauteurCible, true)
        } else {
            bitmap
        }
        val sortie = ByteArrayOutputStream()
        échelle.compress(Bitmap.CompressFormat.JPEG, APERCU_QUALITE_JPEG, sortie)
        onApercu(sortie.toByteArray())
    }

    fun arreter() {
        apercuHandler.removeCallbacksAndMessages(null)
        webView.stopLoading()
        webView.loadUrl("about:blank")
        webView.clearHistory()
    }

    companion object {
        private const val TAG = "NavigationWeb"
        private const val APERCU_DELAI_GESTE_MS = 350L
        private const val SWIPE_PAS_MS = 12L
        // 420px/qualité 45 — signalé après essai comme "illisible, résolution
        // trop dégradée" : un texte de page web ordinaire, déjà petit, ne
        // survit pas à une recompression aussi sévère. Remontés à 800/60 :
        // un JPEG de cette taille à cette qualité reste de l'ordre de la
        // centaine de kilooctets une fois encodé en base64 (le seuil à
        // surveiller est le document Firestore entier, 1 Mio), pour un gain
        // de lisibilité net sur du texte.
        private const val APERCU_LARGEUR_MAX = 800
        private const val APERCU_QUALITE_JPEG = 60
    }
}
