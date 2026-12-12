package com.seniorvisio.core

/**
 * Ce que doit savoir faire un moteur de reconnaissance vocale pour être
 * utilisable ici : démarrer, avaler du son, s'arrêter. Rien d'autre.
 *
 * Deux implémentations, pour les appels uniquement — plus de micro ouvert
 * hors appel (voir TranscriptionEngine) :
 *
 *  - AssemblyAiRealtimeTranscriber et GladiaStreamingTranscriber — services
 *    distants, payants à la durée, nettement plus justes sur une voix
 *    quelconque que ce qu'un modèle embarqué peut faire.
 */
interface SpeechRecognizer {

    /**
     * Lequel des moteurs est réellement derrière.
     *
     * Déclaré plutôt que déduit du type. La déduction par type marche tant
     * qu'aucune enveloppe ne s'intercale ; elle devient fausse dès qu'on
     * interpose une file d'attente (voir BufferedSpeechRecognizer) et
     * silencieusement fausse au moteur suivant, qui tomberait dans le
     * « sinon ». Les conséquences ne se voient pas tout de suite : du temps
     * gratuit compté comme du temps facturé, ou l'inverse.
     */
    val engine: TranscriptionEngineChoice

    /**
     * Ouvre une session. `onText` reçoit le texte au fil de l'eau, `isFinal`
     * distinguant une version encore révisable d'une phrase close. `onError`
     * remonte ce qui empêche la transcription de fonctionner, pour affichage
     * (voir CallSignalingClient.reportCaptionDebug et l'écran admin) — sans
     * accès au journal système de la tablette, c'est le seul moyen de savoir
     * qu'il se passe quelque chose.
     */
    fun start(onText: (text: String, isFinal: Boolean) -> Unit, onError: (String) -> Unit)

    /** Bloc de son brut (PCM 16 bits signé, petit-boutiste, entrelacé si plusieurs canaux). */
    fun accept(pcm16: ByteArray, sampleRate: Int, channels: Int)

    fun stop()
}
