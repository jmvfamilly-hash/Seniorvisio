package com.seniorvisio.core

import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.Buffer
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Transcrit en direct le son déjà reçu par l'appel (voir WebRtcCallEngine,
 * qui lui fournit l'audio distant via AudioTrackSink) plutôt que de dépendre
 * de la reconnaissance vocale du navigateur de l'appelant — devenue le point
 * de fragilité du projet : absente sur Safari/iOS, présente mais privée de
 * son sur Android/Chrome (micro accaparé par l'appel WebRTC lui-même). Ici,
 * aucun navigateur n'est impliqué : la tablette transcrit ce qu'elle reçoit
 * déjà, quel que soit l'appareil ou le navigateur de la personne qui appelle.
 *
 * Service payant à l'usage (contrairement à la reconnaissance vocale du
 * navigateur, gratuite mais peu fiable) — n'est démarré que lorsque les
 * sous-titres sont effectivement activés (voir WebRtcCallEngine.
 * setCaptionsActive), pas en permanence pendant l'appel.
 *
 * Protocole "Universal-Streaming" (v3), qui a remplacé l'ancienne API temps
 * réel v2 (endpoint différent, messages différents — voir le guide de
 * migration d'AssemblyAI) : la v2 utilisée dans une première version de ce
 * fichier ne recevait jamais aucune transcription (rien ne s'affichait ni
 * pour les appels, ni pour la pièce), confirmé en cherchant la documentation
 * à jour au lieu de deviner davantage.
 */
class AssemblyAiRealtimeTranscriber(private val apiKey: String) : SpeechRecognizer {

    override val engine = TranscriptionEngineChoice.ASSEMBLYAI


    private var webSocket: WebSocket? = null
    private val pendingAudio = java.io.ByteArrayOutputStream()
    private val client = OkHttpClient.Builder()
        // Connexion longue durée (toute la durée de l'appel) : pas de délai
        // de lecture, sans quoi OkHttp couperait la connexion au premier
        // silence prolongé entre deux phrases.
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    /**
     * onText(text, isFinal) : isFinal distingue un texte encore provisoire
     * (revu au mot près pendant que la phrase continue) d'un texte
     * définitivement figé — utile pour accumuler un historique (voir
     * RollingCaptionZone). L'affichage actuel, à défilement continu, n'en a
     * pas besoin — il suit la parole telle qu'elle arrive, révisions
     * comprises — mais l'information est conservée : elle est gratuite, et
     * tout affichage qui raisonnerait par phrase en dépendrait.
     */
    override fun start(onText: (text: String, isFinal: Boolean) -> Unit, onError: (String) -> Unit) {
        val request = Request.Builder()
            .url(
                "$REALTIME_URL?sample_rate=${Pcm16.TARGET_SAMPLE_RATE_HZ}&encoding=pcm_s16le" +
                    "&speech_model=$SPEECH_MODEL" +
                    "&end_of_turn_confidence_threshold=$END_OF_TURN_CONFIDENCE_THRESHOLD" +
                    "&min_turn_silence=$MIN_TURN_SILENCE_MS&max_turn_silence=$MAX_TURN_SILENCE_MS"
            )
            .addHeader("Authorization", apiKey)
            .build()
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                Log.i(TAG, "Connexion AssemblyAI temps réel établie")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val json = JSONObject(text)
                    when (json.optString("type")) {
                        // "transcript" ne contient que les mots déjà
                        // confirmés par le modèle — end_of_turn distingue un
                        // tour de parole encore en cours (peut être révisé)
                        // d'un tour définitivement clos.
                        "Turn" -> {
                            val transcript = json.optString("transcript")
                            if (transcript.isNotBlank()) onText(transcript, json.optBoolean("end_of_turn", false))
                        }
                        "Begin" -> Log.i(TAG, "Session AssemblyAI démarrée : ${json.optString("id")}")
                        "Termination" -> Log.i(TAG, "Session AssemblyAI terminée")
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Message AssemblyAI illisible : $text", e)
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val detail = response?.let { " (HTTP ${it.code})" } ?: ""
                Log.w(TAG, "Connexion AssemblyAI temps réel perdue$detail", t)
                onError("connexion perdue$detail : ${t.message}")
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }
        })
    }

    /**
     * À appeler pour chaque bloc audio reçu de WebRTC (voir
     * WebRtcCallEngine.attachTranscriptionSink). Convertit vers le format
     * attendu par AssemblyAI (PCM 16 bits, mono, 16 kHz) quel que soit le
     * format réel livré par WebRTC — sa fréquence d'échantillonnage interne
     * peut varier selon l'appareil/codec, mais n'est jamais garantie être
     * déjà 16 kHz mono.
     *
     * Ré-échantillonnage volontairement simple (plus proche voisin, sans
     * filtre anti-repliement) : suffisant pour de la parole, à améliorer
     * seulement si la qualité de transcription s'avère insuffisante en usage
     * réel.
     *
     * Les blocs reçus de WebRTC sont bien plus courts (souvent ~10ms) que ce
     * qu'AssemblyAI attend par message (50 à 1000ms, documentation officielle) :
     * envoyer chaque bloc tel quel produisait une connexion établie mais
     * aucune transcription en retour côté appel — constaté en test réel, alors
     * que la pièce (blocs déjà assez grands côté AudioRecord) fonctionnait.
     * Les blocs sont donc accumulés ici jusqu'à un seuil raisonnable avant
     * d'être envoyés en un seul message.
     */
    override fun accept(pcm16: ByteArray, sampleRate: Int, channels: Int) {
        val socket = webSocket ?: return
        val converted = Pcm16.toBytes(Pcm16.toMono16k(pcm16, sampleRate, channels))
        val chunk = synchronized(pendingAudio) {
            pendingAudio.write(converted)
            if (pendingAudio.size() < MIN_CHUNK_BYTES) return
            val bytes = pendingAudio.toByteArray()
            pendingAudio.reset()
            bytes
        }
        // Trames binaires brutes, pas du JSON/base64 (protocole v3) : l'API
        // v2 précédente encodait l'audio en base64 dans un message texte,
        // ce que v3 n'accepte plus.
        socket.send(Buffer().write(chunk).readByteString())
    }

    override fun stop() {
        webSocket?.send(JSONObject().put("type", "Terminate").toString())
        webSocket?.close(1000, null)
        webSocket = null
        synchronized(pendingAudio) { pendingAudio.reset() }
    }

    companion object {
        private const val TAG = "AssemblyAiRealtime"
        private const val REALTIME_URL = "wss://streaming.assemblyai.com/v3/ws"

        /**
         * Sans ce modèle, AssemblyAI transcrit en ANGLAIS : c'est son réglage
         * par défaut en streaming, et rien dans la réponse ne le signale. On
         * lui envoyait donc du français à transcrire en anglais depuis le
         * premier jour — de quoi expliquer l'essentiel de ce qui a été pris
         * pour un problème de qualité audio.
         *
         * Ce modèle reconnaît six langues (anglais, espagnol, français,
         * allemand, italien, portugais) et détecte seul celle qui est parlée ;
         * il n'existe pas, à la connaissance actuelle, de moyen de le figer
         * sur le français uniquement en streaming. À ajouter si AssemblyAI
         * l'expose un jour : ici, personne ne parle autre chose.
         */
        private const val SPEECH_MODEL = "universal-streaming-multilingual"

        /**
         * Par défaut, AssemblyAI peut clore un tour de parole dès qu'un modèle
         * de confiance juge la phrase complète, parfois après une pause bien
         * trop courte pour une voix âgée ou un proche qui parle lentement —
         * coupant un mot encore en cours de reconnaissance. 1 désactive cette
         * détection par confiance et ne laisse plus que la durée de silence
         * ci-dessous décider (documentation AssemblyAI, paramètre
         * end_of_turn_confidence_threshold).
         */
        private const val END_OF_TURN_CONFIDENCE_THRESHOLD = 1

        /** En dessous de ce silence, jamais considérer le tour terminé. */
        private const val MIN_TURN_SILENCE_MS = 1000

        /**
         * Plafond dur : même au-delà de la durée ci-dessus, le tour peut
         * encore continuer tant que ce silence n'est pas atteint. Aligné sur
         * SHORT_SILENCE_MS (RollingCaptionZone) : au-delà, l'écran affiche de
         * toute façon un repère de silence, donc rien à gagner à faire
         * patienter le moteur plus longtemps que ce que Jean voit déjà.
         */
        private const val MAX_TURN_SILENCE_MS = 2000

        // 100ms à 16 kHz mono 16 bits (16000 × 2 octets × 0,1s) : dans la
        // plage 50-1000ms par message documentée par AssemblyAI, et bien
        // au-dessus des blocs ~10ms typiquement livrés par WebRTC.
        private const val MIN_CHUNK_BYTES = 3_200
    }
}
