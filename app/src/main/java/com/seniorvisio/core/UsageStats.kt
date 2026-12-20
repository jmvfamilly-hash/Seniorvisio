package com.seniorvisio.core

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * Ce que la tablette a réellement fait de sa journée : temps de transcription
 * par moteur, appels reçus, heures d'éveil et de sommeil de l'écran.
 *
 * Deux besoins, tous deux hors de portée jusqu'ici. D'abord la facture : le
 * partage entre moteur embarqué et service payant ne se décide sérieusement
 * qu'en sachant ce que le second aurait coûté s'il avait tout fait — d'où deux
 * compteurs distincts, le temps réellement passé sur AssemblyAI et le temps
 * qu'il aurait facturé pour la même écoute. Ensuite la vie de Jean : savoir à
 * quelles heures l'écran s'allume, c'est savoir à quelles heures il y a
 * quelqu'un et de l'activité dans la pièce.
 *
 * Une journée est découpée en tranches de quart d'heure, ce qui permet à la
 * fois le graphique d'une journée et la moyenne d'une semaine — un total
 * quotidien ne dirait ni l'un ni l'autre. Huit jours conservés : sept pour la
 * moyenne, plus celui en cours.
 *
 * Le temps n'est jamais crédité au moment où l'état change, mais rattrapé
 * périodiquement depuis le dernier passage (voir [flush]). Une tablette peut
 * être coupée, redémarrée, ou son processus tué à tout moment : compter au
 * changement d'état perdrait tout ce qui précède le dernier changement, c'est-
 * à-dire précisément les longues plages de sommeil qu'on cherche à mesurer.
 */
object UsageStats {

    /** Un moteur, tel qu'il apparaît dans les compteurs. */
    const val ENGINE_ASSEMBLYAI = "assemblyai"
    const val ENGINE_ANDROID = "android"
    const val ENGINE_GLADIA = "gladia"
    const val ENGINE_NAVIGATEUR = "navigateur"

    /**
     * Le nom de compteur d'un moteur donné.
     *
     * Existe pour qu'un moteur ajouté plus tard ne se retrouve pas compté sous
     * le nom d'un autre. AUTO ne parvient jamais jusqu'ici — il est résolu en
     * un moteur réel avant toute ouverture de session (voir
     * TranscriptionEngine) — mais le cas est traité plutôt que laissé au
     * hasard d'une exception ; il vaut Gladia, ce que AUTO signifie pour le
     * moment (secours AssemblyAI, voir TranscriptionEngineChoice.AUTO).
     */
    fun engineFor(choice: TranscriptionEngineChoice): String = when (choice) {
        TranscriptionEngineChoice.GLADIA, TranscriptionEngineChoice.AUTO -> ENGINE_GLADIA
        TranscriptionEngineChoice.ANDROID -> ENGINE_ANDROID
        TranscriptionEngineChoice.ASSEMBLYAI -> ENGINE_ASSEMBLYAI
        TranscriptionEngineChoice.NAVIGATEUR -> ENGINE_NAVIGATEUR
    }

    /**
     * Le plafond mensuel de ce moteur payant est-il atteint ?
     *
     * Extrait de `TranscriptionEngine` (seul appelant jusqu'ici) pour que
     * `TranscriptionPwaMint` — qui mint une session côté PWA sans jamais
     * ouvrir lui-même de recognizer — applique exactement la même règle
     * plutôt que d'en tenir une copie qui pourrait diverger.
     *
     * Ne concerne que les moteurs facturés : plafonner un moteur embarqué
     * reviendrait à rendre la tablette muette pour économiser zéro euro.
     */
    fun quotaExhausted(context: Context, wanted: TranscriptionEngineChoice): Boolean {
        if (!wanted.billedByDuration) return false
        val quotaHours = AdminConfig(context).monthlyQuotaHours(wanted)
        if (quotaHours <= 0) return false
        val used = monthlySecondsFor(engineFor(wanted))
        return used >= quotaHours * 3600
    }

    private lateinit var prefs: SharedPreferences

    @Volatile private var screenOn = false
    @Volatile private var transcribingEngine: String? = null

    /** Instant du dernier rattrapage, en millisecondes depuis l'époque. */
    private var lastFlushAtMs = 0L

    @Synchronized
    fun init(context: Context) {
        if (::prefs.isInitialized) return
        prefs = context.applicationContext.getSharedPreferences("senior_visio_usage", Context.MODE_PRIVATE)
        lastFlushAtMs = prefs.getLong(KEY_LAST_FLUSH, 0L)
        screenOn = prefs.getBoolean(KEY_SCREEN_ON, false)
        transcribingEngine = prefs.getString(KEY_ENGINE, null)
    }

    private fun ready() = ::prefs.isInitialized

    // ---- Événements ----

    @Synchronized
    fun noteScreenState(on: Boolean) {
        if (!ready() || screenOn == on) return
        flushLocked(System.currentTimeMillis())
        screenOn = on
        prefs.edit().putBoolean(KEY_SCREEN_ON, on).apply()
    }

    /**
     * Une session de reconnaissance vient de s'ouvrir. C'est bien la session
     * qui compte et non la parole : AssemblyAI facture la durée de connexion,
     * pas le nombre de mots.
     */
    @Synchronized
    fun noteTranscriptionStart(engine: String) {
        if (!ready() || transcribingEngine == engine) return
        flushLocked(System.currentTimeMillis())
        transcribingEngine = engine
        prefs.edit().putString(KEY_ENGINE, engine).apply()
    }

    @Synchronized
    fun noteTranscriptionStop() {
        if (!ready() || transcribingEngine == null) return
        flushLocked(System.currentTimeMillis())
        transcribingEngine = null
        prefs.edit().remove(KEY_ENGINE).apply()
    }

    /** Un appel qui s'est réellement tenu, avec l'heure et la durée. */
    @Synchronized
    fun noteCall(startedAtMs: Long, durationSeconds: Int) {
        if (!ready()) return
        val start = LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(startedAtMs), ZoneId.systemDefault())
        val day = readDay(start.toLocalDate().toString())
        val calls = day.optJSONArray(FIELD_CALLS) ?: JSONArray()
        calls.put(
            JSONObject()
                .put("h", start.hour)
                .put("m", start.minute)
                .put("d", durationSeconds.coerceAtLeast(0))
        )
        day.put(FIELD_CALLS, calls)
        writeDay(start.toLocalDate().toString(), day)
    }

    /**
     * Un geste de Jean sur l'écran, compté pour la journée en cours.
     *
     * ═══ POURQUOI COMPTER, ET POURQUOI SI FINEMENT ═══
     *
     * Les boutons de navigation et le bouton de sommeil ont été ajoutés sans
     * qu'on sache s'ils serviraient. « Jean n'a jamais rien à faire » reste la
     * règle : tout ce qu'on lui propose de faire est une hypothèse, et une
     * hypothèse invérifiable finit par s'installer pour toujours faute de
     * preuve du contraire.
     *
     * Le glissement est compté SÉPARÉMENT du bouton, alors que les deux font
     * exactement la même chose. C'est précisément l'intérêt : le glissement a
     * été ajouté « juste au cas où », et rien ne disait s'il servait. Deux
     * compteurs répondent à la question ; un seul l'aurait enterrée.
     *
     * AUCUNE DONNÉE PERSONNELLE. Un nom de geste et un entier — pas quel titre
     * était affiché, pas à quelle heure précise, rien de ce qui a été dit ni
     * regardé. Ce qui est compté ici pourrait être affiché sur la porte de la
     * chambre.
     *
     * Rangé dans la journée en cours, donc publié avec elle (voir
     * DeviceStatusReporter.publishUsage, qui recopie toutes les clés du jour)
     * et purgé avec elle au bout de huit jours. Rien à ajouter ailleurs.
     */
    @Synchronized
    fun noteGeste(geste: String) {
        if (!ready()) return
        val aujourdhui = LocalDate.now().toString()
        val day = readDay(aujourdhui)
        val gestes = day.optJSONObject(FIELD_GESTES) ?: JSONObject()
        gestes.put(geste, gestes.optInt(geste, 0) + 1)
        day.put(FIELD_GESTES, gestes)
        writeDay(aujourdhui, day)
    }

    // ---- Rattrapage du temps écoulé ----

    /**
     * Crédite le temps écoulé depuis le dernier passage aux bons compteurs et
     * aux bonnes tranches. À appeler régulièrement (voir CallListenerService,
     * qui bat déjà toutes les cinq minutes) et à chaque changement d'état.
     */
    @Synchronized
    fun flush() {
        if (!ready()) return
        flushLocked(System.currentTimeMillis())
    }

    private fun flushLocked(nowMs: Long) {
        val from = lastFlushAtMs
        lastFlushAtMs = nowMs
        prefs.edit().putLong(KEY_LAST_FLUSH, nowMs).apply()

        // Premier passage, ou horloge reculée (changement d'heure, remise à
        // l'heure réseau après un démarrage) : on repart de maintenant plutôt
        // que de créditer un intervalle absurde.
        if (from <= 0L || nowMs <= from) return
        // Un écart énorme veut dire tablette éteinte ou processus tué pendant
        // tout ce temps : ce n'est ni de l'éveil ni du sommeil observé, et le
        // compter fausserait la moyenne de la semaine.
        if (nowMs - from > MAX_CATCH_UP_MS) return

        pourChaqueTranche(from, nowMs) { date, slot, seconds -> credit(date, slot, seconds) }
    }

    /**
     * Découpe un intervalle en tranches de quart d'heure et crédite chacune
     * séparément — jamais à cheval sur deux tranches, sinon le graphique de la
     * journée décalerait un peu plus à chaque appel. Partagée entre le
     * rattrapage de l'éveil ([flushLocked]) et la pause soignants
     * ([noteCareBreak]), qui créditent chacun leur propre compteur.
     */
    private fun pourChaqueTranche(fromMs: Long, toMs: Long, crédite: (LocalDate, Int, Int) -> Unit) {
        var cursor = fromMs
        while (cursor < toMs) {
            val moment = LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(cursor), ZoneId.systemDefault())
            val slot = moment.hour * SLOTS_PER_HOUR + moment.minute / SLOT_MINUTES
            val slotEnd = moment
                .withMinute((slot % SLOTS_PER_HOUR) * SLOT_MINUTES)
                .withSecond(0).withNano(0)
                .plusMinutes(SLOT_MINUTES.toLong())
                .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
            val chunkEnd = minOf(toMs, slotEnd)
            val seconds = ((chunkEnd - cursor) / 1000L).toInt()
            if (seconds > 0) crédite(moment.toLocalDate(), slot, seconds)
            cursor = chunkEnd
        }
    }

    /**
     * Une pause soignants déjà terminée, répartie dans les tranches de quart
     * d'heure qu'elle a traversées.
     *
     * Appelée une seule fois, une fois la pause levée (voir PauseAppels) : à
     * la différence de l'éveil de l'écran, l'intervalle entier est déjà connu
     * d'un coup, sans qu'aucun rattrapage périodique ne soit nécessaire.
     */
    @Synchronized
    fun noteCareBreak(startedAtMs: Long, endedAtMs: Long) {
        if (!ready() || endedAtMs <= startedAtMs) return
        pourChaqueTranche(startedAtMs, endedAtMs) { date, slot, seconds ->
            val key = date.toString()
            val day = readDay(key)
            val slots = day.optJSONArray(FIELD_CARE_BREAK_SLOTS) ?: emptySlots()
            slots.put(slot, slots.optInt(slot) + seconds)
            day.put(FIELD_CARE_BREAK_SLOTS, slots)
            writeDay(key, day)
        }
    }

    private fun credit(date: LocalDate, slot: Int, seconds: Int) {
        val key = date.toString()
        val day = readDay(key)

        if (screenOn) {
            day.put(FIELD_AWAKE, day.optInt(FIELD_AWAKE) + seconds)
            val slots = day.optJSONArray(FIELD_SLOTS) ?: emptySlots()
            slots.put(slot, slots.optInt(slot) + seconds)
            day.put(FIELD_SLOTS, slots)
        } else {
            day.put(FIELD_ASLEEP, day.optInt(FIELD_ASLEEP) + seconds)
        }

        transcribingEngine?.let { engine ->
            val engines = day.optJSONObject(FIELD_ENGINES) ?: JSONObject()
            engines.put(engine, engines.optInt(engine) + seconds)
            day.put(FIELD_ENGINES, engines)
            // Ce qu'AssemblyAI aurait facturé s'il avait tout transcrit :
            // toutes les secondes de session, quel que soit le moteur qui les a
            // réellement assurées. C'est la seule mesure qui permette de dire
            // ce que le moteur embarqué fait économiser.
            day.put(FIELD_BILLABLE_EQUIVALENT, day.optInt(FIELD_BILLABLE_EQUIVALENT) + seconds)
            // Cumul du mois, tenu à part des journées.
            //
            // Il ne peut pas se déduire d'elles : seules huit journées sont
            // conservées, et un plafond mensuel a besoin du mois entier. Un
            // compteur séparé, jamais reconstruit, est aussi ce qui garantit
            // qu'une purge de l'historique ne remette pas le quota à zéro —
            // sans quoi le garde-fou s'ouvrirait tout seul au pire moment.
            val monthKey = KEY_MONTH_PREFIX + date.year + "-" + "%02d".format(date.monthValue) + "_" + engine
            prefs.edit().putInt(monthKey, prefs.getInt(monthKey, 0) + seconds).apply()
        }

        writeDay(key, day)
    }

    /**
     * Secondes déjà consommées ce mois-ci par un moteur donné. C'est cette
     * valeur que le plafond compare à son quota (voir quotaExhausted
     * ci-dessous).
     */
    @Synchronized
    fun monthlySecondsFor(engine: String, date: LocalDate = LocalDate.now()): Int {
        if (!ready()) return 0
        val monthKey = KEY_MONTH_PREFIX + date.year + "-" + "%02d".format(date.monthValue) + "_" + engine
        return prefs.getInt(monthKey, 0)
    }

    /**
     * Efface les cumuls des mois révolus. Le mois en cours et le précédent
     * sont gardés : le second sert à répondre « et le mois dernier ? » sans
     * avoir à conserver une année entière de compteurs.
     */
    @Synchronized
    fun pruneOldMonths(today: LocalDate = LocalDate.now()) {
        if (!ready()) return
        val keep = setOf(
            "${today.year}-${"%02d".format(today.monthValue)}",
            today.minusMonths(1).let { "${it.year}-${"%02d".format(it.monthValue)}" },
        )
        val editor = prefs.edit()
        prefs.all.keys
            .filter { it.startsWith(KEY_MONTH_PREFIX) }
            .filterNot { key -> keep.any { key.startsWith(KEY_MONTH_PREFIX + it) } }
            .forEach { editor.remove(it) }
        editor.apply()
    }

    // ---- Lecture ----

    /** Le jour demandé au format ISO (2026-09-08), prêt à être publié. */
    @Synchronized
    fun dayAsJson(date: LocalDate): JSONObject {
        if (!ready()) return JSONObject()
        return readDay(date.toString()).put("date", date.toString())
    }

    @Synchronized
    fun today(): JSONObject = dayAsJson(LocalDate.now())

    /**
     * Supprime les journées trop anciennes. Appelé au même rythme que la
     * publication : sans ça, les préférences grossiraient indéfiniment sur une
     * tablette qui tourne des années.
     */
    @Synchronized
    fun pruneOldDays() {
        if (!ready()) return
        val keep = (0 until KEEP_DAYS).map { KEY_DAY_PREFIX + LocalDate.now().minusDays(it.toLong()) }.toSet()
        val editor = prefs.edit()
        prefs.all.keys
            .filter { it.startsWith(KEY_DAY_PREFIX) && it !in keep }
            .forEach { editor.remove(it) }
        editor.apply()
    }

    private fun readDay(key: String): JSONObject = try {
        prefs.getString(KEY_DAY_PREFIX + key, null)?.let { JSONObject(it) } ?: JSONObject()
    } catch (e: Exception) {
        // Journée illisible (écriture interrompue par une coupure) : on repart
        // d'une journée vide plutôt que de perdre toutes les suivantes.
        JSONObject()
    }

    private fun writeDay(key: String, day: JSONObject) {
        prefs.edit().putString(KEY_DAY_PREFIX + key, day.toString()).apply()
    }

    private fun emptySlots(): JSONArray {
        val slots = JSONArray()
        repeat(SLOTS_PER_DAY) { slots.put(0) }
        return slots
    }

    const val SLOT_MINUTES = 15
    const val SLOTS_PER_HOUR = 60 / SLOT_MINUTES
    const val SLOTS_PER_DAY = 24 * SLOTS_PER_HOUR

    /** Sept jours pour la moyenne, plus celui en cours. */
    const val KEEP_DAYS = 8

    const val FIELD_AWAKE = "awakeSeconds"
    const val FIELD_ASLEEP = "asleepSeconds"
    const val FIELD_SLOTS = "awakeSlots"

    /** Mêmes tranches que [FIELD_SLOTS], mais pour la pause soignants (voir noteCareBreak). */
    const val FIELD_CARE_BREAK_SLOTS = "careBreakSlots"
    const val FIELD_ENGINES = "engineSeconds"
    const val FIELD_BILLABLE_EQUIVALENT = "billableEquivalentSeconds"
    const val FIELD_CALLS = "calls"

    /** Les gestes de Jean, comptés par nom (voir noteGeste et GESTE_*). */
    const val FIELD_GESTES = "gestes"

    // Les noms sont des constantes et non des chaînes écrites à l'appel :
    // une faute de frappe créerait un compteur silencieux, qui monterait sans
    // que personne ne le lise jamais — et le compteur attendu resterait à zéro,
    // ce qui se conclurait par « la fonction ne sert pas ».
    // Les deux gestes « bouton » de la galerie d'accueil ont disparu avec les
    // boutons Précédent et Suivant : il ne reste que le glissement.
    //
    // Le NOM STOCKÉ change aussi (« actualite… » → « photo… »), et c'est
    // volontaire : les journées déjà enregistrées gardent l'ancien nom, que
    // plus rien n'incrémente. Les mélanger sous un même nom aurait additionné
    // deux gestes différents — un titre feuilleté à la main et une photo de
    // famille — dans une colonne qu'on lit justement pour savoir lequel sert.
    const val GESTE_PHOTO_SUIVANTE_GLISSE = "photoSuivanteGlissement"
    const val GESTE_PHOTO_PRECEDENTE_GLISSE = "photoPrecedenteGlissement"
    const val GESTE_RECUEIL_SUIVANT_GLISSE = "recueilSuivantGlissement"
    const val GESTE_RECUEIL_PRECEDENT_GLISSE = "recueilPrecedentGlissement"
    const val GESTE_SOMMEIL = "sommeil"

    /**
     * Le bouton « Sous-titres », par lequel Jean appelle lui-même la
     * transcription de Google.
     *
     * Compté à part de la bascule automatique, et c'est tout l'intérêt : si ce
     * compteur monte pendant que le mode automatique ne part jamais, c'est que
     * le déclencheur automatique ne convient pas — et inversement, s'il reste
     * à zéro alors que la bascule automatique tourne, le bouton ne sert à rien
     * et encombre l'écran.
     */
    const val GESTE_TRANSCRIPTION = "transcriptionBouton"

    private const val KEY_DAY_PREFIX = "day_"
    private const val KEY_MONTH_PREFIX = "month_"
    private const val KEY_LAST_FLUSH = "last_flush_at"
    private const val KEY_SCREEN_ON = "screen_on"
    private const val KEY_ENGINE = "engine"

    /** Au-delà, l'écart traduit une tablette éteinte, pas du sommeil observé. */
    private const val MAX_CATCH_UP_MS = 30 * 60 * 1000L
}
