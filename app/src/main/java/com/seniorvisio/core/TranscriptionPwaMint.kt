package com.seniorvisio.core

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Ce que la tablette publie pour que le PWA transcrive lui-même la voix de
 * l'aidant (voir docs/architecture-transcription-pwa.md) : un moteur, et de
 * quoi s'y connecter — jamais la clé API elle-même, le PWA ne la reçoit
 * jamais.
 *
 * [valeur] est un jeton temporaire pour AssemblyAI (le PWA complète l'URL de
 * connexion lui-même, voir web-caller/transcription-pwa.js), une URL de
 * session Gladia déjà prête à l'emploi (rien à y ajouter), ou vide pour le
 * navigateur (rien à transmettre : sa reconnaissance tourne en local, sans
 * connexion réseau à ouvrir).
 */
data class SessionTranscriptionPwa(
    val moteur: String,
    val valeur: String,
    val expireAtMs: Long,
)

/**
 * Mint une session de transcription en direct pour que le PWA s'y connecte
 * directement — sans jamais recevoir la clé API elle-même, exactement le
 * même rôle décisionnaire que la tablette tient déjà aujourd'hui pour le
 * moteur payant (voir TranscriptionEngineChoice, AdminConfig.callEngine).
 *
 * ═══ POURQUOI CETTE RÉSOLUTION (ANDROID→GLADIA, GLADIA→secours ASSEMBLYAI,
 * PLAFONDS) EST DUPLIQUÉE PLUTÔT QUE PARTAGÉE AVEC TranscriptionEngine ═══
 *
 * `TranscriptionEngine.createRecognizerFor` fait déjà exactement cette
 * résolution, et le même code aurait pu servir ici. Mais il est au cœur
 * d'un chemin déjà éprouvé (recognizer embarqué, ring audio WebRTC) ; le
 * réusiner pour y faire aussi tenir le mint PWA (JSON et HTTP totalement
 * différents) aurait fait courir un risque de régression à du code qui
 * marche, pour économiser une quinzaine de lignes de branchement simple. Le
 * seul morceau qui DOIT rester unique — le calcul du plafond mensuel — l'est
 * (voir UsageStats.quotaExhausted, extrait pour cette raison précise). Si
 * cette résolution change un jour, le changer ici ET dans
 * TranscriptionEngine.createRecognizerFor.
 *
 * Bloquant (requêtes HTTP synchrones) : à appeler depuis un thread de fond,
 * jamais celui de l'UI.
 */
object TranscriptionPwaMint {

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    /** 10 minutes : le maximum documenté pour `expires_in_seconds` (AssemblyAI). */
    private const val ASSEMBLYAI_TOKEN_TTL_SECONDS = 600

    /**
     * Pas de date d'expiration documentée pour l'URL de session Gladia elle-
     * même — 3 heures est la durée maximale d'une session Gladia (documentation
     * officielle), prise ici comme plafond prudent plutôt que comme valeur
     * garantie.
     */
    private val GLADIA_SESSION_CEILING_MS = TimeUnit.HOURS.toMillis(3)

    fun mint(context: Context, wanted: TranscriptionEngineChoice, onIndisponible: (String) -> Unit = {}): SessionTranscriptionPwa? {
        var wanted = wanted
        // Rien à minter : la reconnaissance du navigateur tourne entièrement
        // en local chez l'aidant (voir web-caller/transcription-pwa.js), sans
        // clé ni jeton. Volontairement en dehors de la chaîne de secours
        // Gladia/AssemblyAI ci-dessous — un choix explicite, jamais une
        // retombée silencieuse d'AUTO (voir TranscriptionEngineChoice.
        // NAVIGATEUR). [valeur] vide, [expireAtMs] sans portée : rien à
        // renouveler (voir WebRtcCallEngine.gérerTranscriptionPwa, qui arrête
        // la boucle de mint dès ce moteur reçu, comme pour Gladia).
        if (wanted == TranscriptionEngineChoice.NAVIGATEUR) {
            return SessionTranscriptionPwa("navigateur", "", Long.MAX_VALUE)
        }
        if (wanted == TranscriptionEngineChoice.ANDROID) {
            onIndisponible("la reconnaissance Android n'écoute que le micro : impossible sur un appel, Gladia à la place")
            wanted = TranscriptionEngineChoice.GLADIA
        }

        if (wanted == TranscriptionEngineChoice.GLADIA) {
            val gladiaKey = AdminConfig(context).gladiaApiKey
            val exhausted = UsageStats.quotaExhausted(context, TranscriptionEngineChoice.GLADIA)
            if (!exhausted && gladiaKey.isNotBlank()) {
                val session = mintGladia(gladiaKey)
                if (session != null) return session
                onIndisponible("Gladia injoignable : AssemblyAI en secours")
            } else {
                val raison = if (exhausted) {
                    val used = UsageStats.monthlySecondsFor(UsageStats.engineFor(TranscriptionEngineChoice.GLADIA)) / 3600
                    "plafond mensuel atteint (${used}h)"
                } else {
                    "clé API absente"
                }
                onIndisponible("Gladia indisponible ($raison) : AssemblyAI en secours")
            }
            wanted = TranscriptionEngineChoice.ASSEMBLYAI
        }

        // wanted vaut ASSEMBLYAI ici, qu'il ait été choisi directement ou
        // atteint par le secours ci-dessus — un seul chemin pour les deux,
        // comme dans TranscriptionEngine.createRecognizerFor.
        if (UsageStats.quotaExhausted(context, wanted)) {
            val used = UsageStats.monthlySecondsFor(UsageStats.engineFor(wanted)) / 3600
            onIndisponible("plafond mensuel AssemblyAI atteint (${used}h) : transcription PWA arrêtée jusqu'au mois prochain, ou changez le plafond")
            return null
        }
        val apiKey = AdminConfig(context).assemblyAiApiKey
        if (apiKey.isBlank()) {
            onIndisponible("clé API AssemblyAI absente")
            return null
        }
        return mintAssemblyAi(apiKey).also {
            if (it == null) onIndisponible("AssemblyAI injoignable : aucune session de secours restante")
        }
    }

    /**
     * Même requête que GladiaStreamingTranscriber.requestSessionUrl (même
     * service, même format audio attendu) — voir ce fichier pour le détail
     * des champs. Dupliquée volontairement, voir le commentaire de tête.
     */
    private fun mintGladia(apiKey: String): SessionTranscriptionPwa? {
        val config = JSONObject()
            .put("encoding", "wav/pcm")
            .put("sample_rate", Pcm16.TARGET_SAMPLE_RATE_HZ)
            .put("bit_depth", 16)
            .put("channels", 1)
            .put(
                "language_config",
                JSONObject().put("languages", JSONArray().put("fr")).put("code_switching", false),
            )
            // Mêmes valeurs que GladiaStreamingTranscriber.requestSessionUrl,
            // dupliquées volontairement (voir le commentaire de tête) — ce
            // fichier-ci n'y a pas accès (companion object privé là-bas).
            // Raisonnement : défaut Gladia 0,05 s, bien trop court pour une
            // voix âgée ou un proche qui parle lentement.
            .put("endpointing", 0.8)
            .put("maximum_duration_without_endpointing", 30)
        val request = Request.Builder()
            .url("https://api.gladia.io/v2/live")
            .addHeader("x-gladia-key", apiKey)
            .post(config.toString().toRequestBody("application/json".toMediaType()))
            .build()
        return try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                val url = JSONObject(response.body?.string().orEmpty())
                    .optString("url").takeIf { it.isNotBlank() } ?: return null
                SessionTranscriptionPwa("gladia", url, System.currentTimeMillis() + GLADIA_SESSION_CEILING_MS)
            }
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Jeton temporaire, PAS la clé — un navigateur ne peut pas poser d'en-tête
     * sur une poignée de main WebSocket, contrairement à
     * GladiaStreamingTranscriber/AssemblyAiRealtimeTranscriber ici-même, qui
     * posent la vraie clé en en-tête HTTP (OkHttp le permet, un navigateur
     * non) — voir doc AssemblyAI (temporary-tokens). 600 s est le maximum
     * documenté pour la fenêtre d'USAGE du jeton (l'ouvrir en connexion), pas
     * la durée de la session une fois ouverte, qui n'est pas bornée par lui.
     */
    private fun mintAssemblyAi(apiKey: String): SessionTranscriptionPwa? {
        val request = Request.Builder()
            .url("https://streaming.assemblyai.com/v3/token?expires_in_seconds=$ASSEMBLYAI_TOKEN_TTL_SECONDS")
            .addHeader("Authorization", apiKey)
            .build()
        return try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                val token = JSONObject(response.body?.string().orEmpty())
                    .optString("token").takeIf { it.isNotBlank() } ?: return null
                SessionTranscriptionPwa(
                    "assemblyai",
                    token,
                    System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(ASSEMBLYAI_TOKEN_TTL_SECONDS.toLong()),
                )
            }
        } catch (e: Exception) {
            null
        }
    }
}
