package com.newlauncher.tv.accessibility

import android.content.Context
import android.speech.tts.TextToSpeech
import com.newlauncher.tv.system.DeviceCredentialsStore
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/**
 * Adaptador fino de síntese de voz para permitir testes 100% puros em JVM (sem Robolectric/Mockito)
 * e isolamento total contra TV Boxes sem engine TTS instalada.
 */
interface TtsEngineAdapter {
    fun setLanguagePtBr(): Boolean
    fun setSpeechRate(rate: Float)
    fun speakFlush(text: String, utteranceId: String)
    fun stop()
    fun shutdown()
}

/**
 * Implementação Android padrão envolvendo `android.speech.tts.TextToSpeech` em `runCatching` silencioso.
 */
class AndroidTextToSpeechAdapter(
    context: Context,
    private val onInitResult: (Boolean) -> Unit
) : TtsEngineAdapter {

    private val tts: TextToSpeech? = runCatching {
        TextToSpeech(context.applicationContext) { status ->
            onInitResult(status == TextToSpeech.SUCCESS)
        }
    }.getOrNull()

    init {
        if (tts == null) {
            onInitResult(false)
        }
    }

    override fun setLanguagePtBr(): Boolean {
        val engine = tts ?: return false
        return runCatching {
            val ptBr = engine.setLanguage(Locale("pt", "BR"))
            val available = if (ptBr == TextToSpeech.LANG_MISSING_DATA || ptBr == TextToSpeech.LANG_NOT_SUPPORTED) {
                val pt = engine.setLanguage(Locale("pt"))
                pt != TextToSpeech.LANG_MISSING_DATA && pt != TextToSpeech.LANG_NOT_SUPPORTED && pt >= 0
            } else {
                ptBr >= 0
            }
            if (available) {
                runCatching { engine.setPitch(1.0f) }
            }
            available
        }.getOrDefault(false)
    }

    override fun setSpeechRate(rate: Float) {
        runCatching { tts?.setSpeechRate(rate) }
    }

    override fun speakFlush(text: String, utteranceId: String) {
        val engine = tts ?: return
        runCatching {
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        }
    }

    override fun stop() {
        runCatching { tts?.stop() }
    }

    override fun shutdown() {
        runCatching { tts?.stop() }
        runCatching { tts?.shutdown() }
    }
}

/**
 * Guia Falado por Voz em Português do Brasil (100% offline-safe, lazy init, zero crash).
 *
 * - Nunca trava a UI nem exige internet ou pacotes extras;
 * - Em TV Boxes sem TTS ou sem idioma PT-BR, marca `unavailable = true` silenciosamente;
 * - Mantém `pendingUtterance` caso [speak] seja chamado antes do callback `onInit(SUCCESS)`.
 */
class TvVoiceGuide(
    private val context: Context?,
    private val enabledProvider: () -> Boolean = { true },
    private val engineFactory: ((Context?, (Boolean) -> Unit) -> TtsEngineAdapter?)? = null
) {
    constructor(context: Context, store: DeviceCredentialsStore) : this(
        context = context.applicationContext,
        enabledProvider = { store.isVoiceGuideEnabled() },
        engineFactory = null
    )

    private val lock = Any()
    private val utteranceSeq = AtomicLong(1L)

    private var engine: TtsEngineAdapter? = null
    private var initStarted: Boolean = false
    private var ready: Boolean = false
    private var unavailable: Boolean = false
    private var shutdownCalled: Boolean = false
    private var pendingUtterance: String? = null

    fun isReady(): Boolean = synchronized(lock) { ready }

    fun isUnavailable(): Boolean = synchronized(lock) { unavailable }

    fun isShutdown(): Boolean = synchronized(lock) { shutdownCalled }

    fun speak(rawText: String?) {
        val sanitized = sanitizeSpeechText(rawText)
        if (sanitized.isEmpty()) return

        val enabled = runCatching { enabledProvider() }.getOrDefault(false)
        if (!enabled) return

        var engineToSpeak: TtsEngineAdapter? = null
        var shouldInit = false
        synchronized(lock) {
            if (shutdownCalled || unavailable) return
            if (ready && engine != null) {
                engineToSpeak = engine
            } else {
                pendingUtterance = sanitized
                if (!initStarted) {
                    if (engineFactory == null && context == null) {
                        unavailable = true
                        pendingUtterance = null
                        return
                    }
                    initStarted = true
                    shouldInit = true
                }
            }
        }

        if (engineToSpeak != null) {
            val id = "nl-voice-${utteranceSeq.getAndIncrement()}"
            runCatching { engineToSpeak?.speakFlush(sanitized, id) }.onFailure {
                markUnavailableSafely()
            }
            return
        }

        if (shouldInit) {
            initializeEngineSafely()
        }
    }

    fun stop() {
        val currentEngine = synchronized(lock) {
            pendingUtterance = null
            engine
        }
        runCatching { currentEngine?.stop() }
    }

    fun shutdown() {
        val toShutdown: TtsEngineAdapter?
        synchronized(lock) {
            if (shutdownCalled) return
            shutdownCalled = true
            ready = false
            pendingUtterance = null
            toShutdown = engine
            engine = null
        }
        runCatching { toShutdown?.stop() }
        runCatching { toShutdown?.shutdown() }
    }

    private fun initializeEngineSafely() {
        var syncCallbackResult: Boolean? = null
        var creating = true
        val created = runCatching {
            val factory = engineFactory
            if (factory != null) {
                factory.invoke(context) { ok ->
                    if (creating) {
                        syncCallbackResult = ok
                    } else {
                        handleEngineInitResult(ok)
                    }
                }
            } else {
                val ctx = context ?: return@runCatching null
                AndroidTextToSpeechAdapter(ctx) { ok ->
                    if (creating) {
                        syncCallbackResult = ok
                    } else {
                        handleEngineInitResult(ok)
                    }
                }
            }
        }.getOrNull()
        creating = false

        if (created == null) {
            markUnavailableSafely()
            return
        }

        var shutdownImmediately = false
        synchronized(lock) {
            if (shutdownCalled) {
                shutdownImmediately = true
            } else {
                engine = created
            }
        }
        if (shutdownImmediately) {
            runCatching { created.shutdown() }
            return
        }

        syncCallbackResult?.let { handleEngineInitResult(it) }
    }

    private fun handleEngineInitResult(success: Boolean) {
        val activeEngine: TtsEngineAdapter?
        synchronized(lock) {
            if (shutdownCalled) {
                activeEngine = engine
                engine = null
                pendingUtterance = null
                ready = false
                if (activeEngine != null) {
                    runCatching { activeEngine.shutdown() }
                }
                return
            }
            activeEngine = engine
        }

        if (!success || activeEngine == null) {
            markUnavailableSafely()
            return
        }

        val ptBrOk = runCatching { activeEngine.setLanguagePtBr() }.getOrDefault(false)
        if (!ptBrOk) {
            markUnavailableSafely()
            return
        }
        runCatching { activeEngine.setSpeechRate(DEFAULT_SPEECH_RATE) }

        val pendingToSpeak: String?
        synchronized(lock) {
            if (shutdownCalled || unavailable) {
                pendingUtterance = null
                return
            }
            ready = true
            pendingToSpeak = pendingUtterance
            pendingUtterance = null
        }

        if (!pendingToSpeak.isNullOrEmpty() && runCatching { enabledProvider() }.getOrDefault(false)) {
            val id = "nl-voice-${utteranceSeq.getAndIncrement()}"
            runCatching { activeEngine.speakFlush(pendingToSpeak, id) }.onFailure {
                markUnavailableSafely()
            }
        }
    }

    private fun markUnavailableSafely() {
        val toClose: TtsEngineAdapter?
        synchronized(lock) {
            unavailable = true
            ready = false
            pendingUtterance = null
            toClose = engine
            engine = null
        }
        runCatching { toClose?.shutdown() }
    }

    object Scripts {
        const val ACCESSIBILITY_OPEN =
            "Para proteger sua TV e liberar ajuda do suporte, aperte OK em Abrir Acessibilidade."
        const val ACCESSIBILITY_GO_SETTINGS =
            "Aperte a seta para baixo até encontrar Blindagem e Suporte NewLauncher e aperte OK duas vezes."
        const val ACCESSIBILITY_API33_DETAILS =
            "Abra o menu de três pontinhos no topo e toque em Permitir configurações restritas."
        const val WELCOME_STEP_1 =
            "Bem-vindo! Vamos preparar sua TV em três passos rápidos. Primeiro, aperte OK em Ativar Agora para ligar a proteção automática."
        const val WELCOME_STEP_2 =
            "Agora aperte OK em Limpar Agora para deixar sua TV mais rápida e sem arquivos velhos."
        const val WELCOME_STEP_3 =
            "Tudo pronto! Aperte OK para abrir sua TV agora."
        const val SOS_START =
            "Calma, estou verificando e consertando sua TV agora. Aguarde cinco segundos."
        const val SOS_FIXED_OPTIMIZED =
            "Sua TV foi otimizada! Aperte OK para abrir sua TV agora."
        const val SOS_FIXED_TURBO =
            "Detectamos bloqueio da operadora e ligamos o Modo Turbo! Aperte OK para abrir sua TV."
        const val SOS_SUPPORT_SENT =
            "Pedido enviado! Fique nesta tela que seu suporte já recebeu o alerta."
    }

    companion object {
        const val DEFAULT_SPEECH_RATE: Float = 0.95f
        const val MAX_SPEECH_CHARS: Int = 240

        private val STRIPPED_SYMBOLS = setOf(
            '•', '●', '⋮', '→', '←', '↑', '↓', '✓', '✔', '✕', '✖', '★', '☆', '▪', '▫', '◆', '◇', '·'
        )

        /**
         * Remove emojis e símbolos visuais de UI, transforma quebras de linha em pausas naturais
         * e limita a [MAX_SPEECH_CHARS] caracteres para leitura clara na TV.
         */
        fun sanitizeSpeechText(raw: String?): String {
            if (raw.isNullOrBlank()) return ""
            val sb = StringBuilder(raw.length.coerceAtMost(MAX_SPEECH_CHARS + 16))
            var i = 0
            while (i < raw.length) {
                val cp = raw.codePointAt(i)
                val charCount = Character.charCount(cp)
                when {
                    cp == '\r'.code -> {
                        // ignora \r; \n logo em seguida ou fim trata a pausa
                    }
                    cp == '\n'.code -> {
                        val trimmedEnd = sb.toString().trimEnd()
                        if (trimmedEnd.isNotEmpty()) {
                            val lastChar = trimmedEnd.last()
                            if (lastChar != '.' && lastChar != '!' && lastChar != '?' && lastChar != ':') {
                                sb.append(". ")
                            } else {
                                sb.append(' ')
                            }
                        }
                    }
                    charCount > 1 -> {
                        // Emojis fora do BMP (surrogate pairs) são descartados
                        sb.append(' ')
                    }
                    else -> {
                        val ch = cp.toChar()
                        val type = Character.getType(ch)
                        if (ch in STRIPPED_SYMBOLS || type == Character.OTHER_SYMBOL.toInt()) {
                            sb.append(' ')
                        } else {
                            sb.append(ch)
                        }
                    }
                }
                i += charCount
            }
            val collapsed = sb.toString()
                .replace(Regex("\\s+"), " ")
                .replace(Regex("\\s+([.,!?;:])"), "$1")
                .trim()
            if (collapsed.length <= MAX_SPEECH_CHARS) return collapsed
            val cut = collapsed.substring(0, MAX_SPEECH_CHARS)
            val lastSpace = cut.lastIndexOf(' ')
            return if (lastSpace >= MAX_SPEECH_CHARS - 32) {
                cut.substring(0, lastSpace).trimEnd(',', ';', ':', ' ')
            } else {
                cut.trimEnd()
            }
        }
    }
}
