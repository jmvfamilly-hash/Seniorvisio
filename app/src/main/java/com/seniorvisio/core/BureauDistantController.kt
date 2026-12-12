package com.seniorvisio.core

import android.app.Activity
import android.app.ActivityOptions
import android.content.Intent
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.net.Uri
import android.util.Log
import android.view.Surface

/**
 * Bureau Android distant piloté depuis le PWA (voir
 * docs/architecture-diaporama-galeries.md, §4.3 et §5).
 *
 * Au lieu de répliquer l'écran du proche ou un WebView piloté par
 * commandes haut niveau (les deux pistes écartées, voir §4.1-4.2 du doc),
 * on lance une vraie application sur un VirtualDisplay dimensionné à la
 * bande réservée (celle que se partagent d'ordinaire la vidéo et les
 * recueils, voir IncomingCallActivity.bandeDeConsultation) : l'application
 * y voit une fenêtre de cette taille réduite et adapte elle-même sa mise
 * en page, au lieu d'un plein écran qu'on recadrerait après coup.
 *
 * ═══ CE QUI N'EST PAS ENCORE VÉRIFIÉ SUR L'APPAREIL RÉEL ═══
 *
 * Lancer une AUTRE application (pas la nôtre) sur un VirtualDisplay créé
 * par une app tierce — même en Device Owner — est une zone grise
 * d'Android : le système peut refuser d'y poser l'activité d'une autre
 * app selon la version/le fabricant. Si [lancerApplication] échoue, c'est
 * journalisé et la bande reste simplement vide — jamais d'écran cassé
 * pour Jean, l'appel continue normalement. À confirmer par un essai réel
 * sur `test_tablet` avant d'aller plus loin (Google Photos, liens
 * profonds — voir §9 du doc).
 */
class BureauDistantController(private val activity: Activity) {

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null

    /** Crée le VirtualDisplay à la taille voulue et y lance l'application par défaut. */
    fun demarrer(projection: MediaProjection, surface: Surface, largeurPx: Int, hauteurPx: Int, densite: Int) {
        arreter()
        mediaProjection = projection
        val display = try {
            projection.createVirtualDisplay(
                "SeniorvisioBureauDistant",
                largeurPx.coerceAtLeast(1),
                hauteurPx.coerceAtLeast(1),
                densite,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY,
                surface,
                null,
                null,
            )
        } catch (e: Exception) {
            Log.e(TAG, "création du bureau distant impossible", e)
            null
        }
        virtualDisplay = display
        CallTrace.record("APPEL bureau distant", if (display != null) "VirtualDisplay créé" else "VirtualDisplay refusé")
        if (display != null) lancerApplication(display.display.displayId)
    }

    /**
     * Pour cette première étape, Chrome sur une page neutre — pas encore le
     * lien profond vers un album Google Photos précis (voir §9 du doc, pas
     * encore construit, PWA ou Android).
     */
    private fun lancerApplication(displayId: Int) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com")).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            }
            val options = ActivityOptions.makeBasic().apply { setLaunchDisplayId(displayId) }
            activity.startActivity(intent, options.toBundle())
            CallTrace.record("APPEL bureau distant", "Chrome lancé sur le bureau distant")
        } catch (e: Exception) {
            // Zone grise documentée en tête de fichier : on continue sans planter.
            Log.e(TAG, "lancement refusé sur le bureau distant", e)
            CallTrace.record("APPEL bureau distant", "lancement refusé : ${e.message}")
        }
    }

    /** Le VirtualDisplay change de taille en même temps que la bande (voir fitVideoAboveCaptions). */
    fun redimensionner(largeurPx: Int, hauteurPx: Int, densite: Int) {
        virtualDisplay?.resize(largeurPx.coerceAtLeast(1), hauteurPx.coerceAtLeast(1), densite)
    }

    fun arreter() {
        virtualDisplay?.release()
        virtualDisplay = null
        mediaProjection?.stop()
        mediaProjection = null
    }

    companion object {
        private const val TAG = "BureauDistant"
    }
}
