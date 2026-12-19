package com.seniorvisio.ui

import android.view.Choreographer
import android.widget.ScrollView
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Fait défiler un ScrollView de sous-titres vers une position cible à une
 * vitesse plafonnée et constante, plutôt qu'un saut instantané ou une durée
 * fixe (qui accélérait d'autant plus que le texte en attente était long —
 * l'inverse de ce qu'il faut pour laisser le temps de lire, constaté lors
 * des tests réels). Suivi continu par interpolation image par image
 * (Choreographer), validé dans le labo de défilement
 * (experiment/caption-scroll) sur un enregistrement vocal réel — 60 im/s en
 * moyenne, quasi aucune image saccadée.
 *
 * Logique commune aux sous-titres d'appel (IncomingCallActivity) et de la
 * pièce (MainActivity), factorisée ici pour ne pas la dupliquer.
 */
class CaptionScrollAnimator(
    private val scrollView: ScrollView,
    private val maxSpeedPxPerSec: () -> Float,
    /** Appelé à chaque image avec la distance restante (px) jusqu'à la cible. */
    private val onFrame: ((remainingPx: Int) -> Unit)? = null,
) {
    private var target = 0
    private var frameScheduled = false
    private var lastFrameTimeNanos = 0L
    private var framesRefusésDeSuite = 0

    /** Fait défiler progressivement jusqu'à [targetY], à vitesse plafonnée. */
    fun scrollTo(targetY: Int) {
        target = targetY
        framesRefusésDeSuite = 0
        requestFrame()
    }

    /** Repositionne immédiatement, sans animation (ex. nouvelle phrase). */
    fun jumpTo(targetY: Int) {
        target = targetY
        scrollView.scrollTo(0, targetY)
        lastFrameTimeNanos = 0L
        framesRefusésDeSuite = 0
    }

    /**
     * Décale d'un coup la position ET la cible de la même quantité, sans rien
     * animer ni interrompre le défilement en cours. Sert quand du texte est
     * retiré au-dessus de la fenêtre (voir RollingCaptionZone) : le contenu
     * s'est déplacé sous le regard, la position doit suivre à l'identique pour
     * que rien ne bouge à l'écran.
     */
    fun shiftBy(deltaY: Int) {
        target = (target + deltaY).coerceAtLeast(0)
        scrollView.scrollTo(0, (scrollView.scrollY + deltaY).coerceAtLeast(0))
    }

    private fun requestFrame() {
        if (frameScheduled) return
        frameScheduled = true
        Choreographer.getInstance().postFrameCallback { frameTimeNanos ->
            frameScheduled = false
            val dtSeconds = if (lastFrameTimeNanos == 0L) {
                0f
            } else {
                ((frameTimeNanos - lastFrameTimeNanos) / 1_000_000_000f).coerceIn(0f, 0.1f)
            }
            lastFrameTimeNanos = frameTimeNanos
            val current = scrollView.scrollY
            val diff = (target - current).toFloat()
            if (abs(diff) < 1f) {
                scrollView.scrollTo(0, target)
            } else {
                val maxStep = (maxSpeedPxPerSec() * dtSeconds).coerceAtLeast(1f)
                val step = diff.coerceIn(-maxStep, maxStep)
                scrollView.scrollTo(0, (current + step).roundToInt())
                if (scrollView.scrollY != current) {
                    framesRefusésDeSuite = 0
                    requestFrame()
                } else if (framesRefusésDeSuite < MAX_FRAMES_REFUSES_AVANT_ABANDON) {
                    // La vue refuse d'aller plus loin CETTE image — mais pas
                    // forcément parce que la cible visait au-delà du contenu
                    // réel : juste après un nouveau texte, le ScrollView peut
                    // encore ignorer l'ancienne hauteur de son enfant (le
                    // nouveau passage de mesure/mise en page est asynchrone,
                    // pas instantané), et refuse alors un défilement pourtant
                    // légitime — jusqu'à ce que cette mesure rattrape le
                    // texte. Observé en usage réel comme un léger décalage
                    // permanent (un reste de ligne déjà censée être sortie,
                    // visible en haut de la zone) : la première image bloquée
                    // abandonnait aussitôt, sans jamais réessayer une fois la
                    // vraie hauteur disponible. On retente quelques images
                    // avant de conclure qu'il n'y a vraiment rien de plus à
                    // montrer.
                    framesRefusésDeSuite++
                    requestFrame()
                } else {
                    // Vraiment rien de plus à montrer, au-delà de ce délai de
                    // grâce : la cible visait au-delà du contenu réel, en
                    // général parce que celui-ci a raccourci depuis (voir
                    // RollingCaptionZone, qui jette le texte déjà sorti par le
                    // haut). Sans cette sortie, l'écart à la cible ne se
                    // réduirait jamais et on redemanderait une image soixante
                    // fois par seconde, indéfiniment.
                    framesRefusésDeSuite = 0
                    target = scrollView.scrollY
                }
            }
            onFrame?.invoke((target - scrollView.scrollY).coerceAtLeast(0))
        }
    }

    companion object {
        /**
         * Une dizaine d'images (~160 ms à 60 im/s) : largement assez pour
         * qu'une mesure/mise en page entamée juste avant ce défilement ait le
         * temps de se terminer, pas assez pour qu'un blocage réellement
         * permanent se remarque comme un délai.
         */
        private const val MAX_FRAMES_REFUSES_AVANT_ABANDON = 10
    }
}
