package com.newlauncher.tv.assist

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.system.BackendApiClient
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

data class ActiveRemoteAssistBanner(
    val sessionId: String,
    val operatorName: String,
    val controlCapable: Boolean
)

/**
 * Orquestrador singleton da sessão de Acesso Remoto Visual & Controle Remoto v5.0.0.
 *
 * - 100% consentido pelo cliente na TV (`RemoteAssistConsentActivity` + `MediaProjection`);
 * - 100% fora da VPN (`DirectNetworkHttpClient`);
 * - Zero WebRTC, zero gravação de frames em disco;
 * - Auto-stop garantido por TTL (15 min), inatividade (2 min), perda de rede (30s) ou ação do cliente/operador.
 */
class RemoteAssistManager(
    context: Context,
    private val apiClient: BackendApiClient,
    private val syncedClock: ServerSyncedClockProvider,
    private val eventLog: DiagnosticEventLog
) {
    private val appContext = context.applicationContext
    private val inputDispatcher = RemoteInputDispatcher(appContext)
    private val overlay = RemoteAssistOverlay(appContext) {
        stopActiveSession(reason = "USER_STOPPED_ON_TV", notifyServer = true)
    }

    private val lock = Any()
    private val scheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "nl-assist-timer").apply { isDaemon = true }
    }
    private val controlExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nl-assist-control").apply { isDaemon = true }
    }

    private var pendingRequest: RemoteAssistSessionRequest? = null
    private var activeRequest: RemoteAssistSessionRequest? = null
    private var activeCaptureProfile: RemoteAssistCaptureProfile? = null
    private var activeDeadlineMs: Long = 0L
    private var lastOperatorActivityMs: Long = 0L
    private var networkDownSinceMs: Long? = null
    private var activeScreenWidth: Int = 1280
    private var activeScreenHeight: Int = 720

    private var consentTimeoutFuture: ScheduledFuture<*>? = null
    private var watchdogFuture: ScheduledFuture<*>? = null
    private var inputPollThread: Thread? = null
    private val inputPollRunning = AtomicBoolean(false)

    private val _activeBannerFlow = MutableStateFlow<ActiveRemoteAssistBanner?>(null)
    val activeBannerFlow: StateFlow<ActiveRemoteAssistBanner?> = _activeBannerFlow.asStateFlow()

    fun hasActiveOrPendingSession(): Boolean = synchronized(lock) {
        pendingRequest != null || activeRequest != null
    }

    fun isAwaitingConsentFor(sessionId: String): Boolean = synchronized(lock) {
        pendingRequest?.sessionId == sessionId
    }

    fun startSessionFromCommand(
        payload: JSONObject,
        isScreenOn: Boolean,
        remoteAssistEnabled: Boolean = true
    ): Pair<Boolean, String> {
        val nowMs = syncedClock.nowEpochMs()
        val req = RemoteAssistPolicy.parseStartCommandPayload(payload, nowMs)
            ?: return false to "Payload inválido de START_REMOTE_ASSIST (session_id/session_token ausentes)."

        if (!remoteAssistEnabled) {
            sendDeniedAsync(req, "REMOTE_ASSIST_DISABLED")
            return false to "Acesso Remoto Visual está desabilitado na política atual."
        }
        if (req.isExpired(nowMs)) {
            sendDeniedAsync(req, "SESSION_EXPIRED")
            return false to "Sessão de Acesso Remoto já expirou."
        }
        if (!isScreenOn) {
            sendDeniedAsync(req, "SCREEN_OFF")
            return false to "TV está em standby (tela desligada); acesso remoto recusado por segurança."
        }

        synchronized(lock) {
            if (activeRequest != null || pendingRequest != null) {
                sendDeniedAsync(req, "SESSION_ALREADY_ACTIVE")
                return false to "Já existe uma sessão de Acesso Remoto ativa ou aguardando consentimento."
            }
            pendingRequest = req
            consentTimeoutFuture?.cancel(false)
            consentTimeoutFuture = scheduler.schedule({
                onConsentDenied(req.sessionId, "CONSENT_TIMEOUT")
            }, RemoteAssistPolicy.CONSENT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        }

        eventLog.info("ASSIST", "ASSIST_CONSENT_REQUESTED", "session=${req.sessionId.take(12)} mode=${req.mode.name}")

        val launched = runCatching {
            val intent = RemoteAssistConsentActivity.createLaunchIntent(
                context = appContext,
                sessionId = req.sessionId,
                operatorName = req.operatorName,
                mode = req.mode
            )
            appContext.startActivity(intent)
            true
        }.getOrDefault(false)

        if (!launched) {
            onConsentDenied(req.sessionId, "CONSENT_UI_LAUNCH_FAILED")
            return false to "Não foi possível exibir a tela de consentimento na TV."
        }
        return true to "Solicitação de Acesso Remoto exibida na tela da TV (aguardando autorização do cliente)."
    }

    fun stopSessionFromCommand(sessionId: String?, reason: String?): Pair<Boolean, String> {
        val cleanReason = reason?.trim()?.takeIf { it.isNotEmpty() } ?: "OPERATOR_STOPPED"
        val currentId = synchronized(lock) { activeRequest?.sessionId ?: pendingRequest?.sessionId }
        if (currentId == null) {
            return true to "Nenhuma sessão de Acesso Remoto ativa para encerrar."
        }
        if (!sessionId.isNullOrBlank() && sessionId.trim() != currentId) {
            return true to "Sessão $sessionId já estava encerrada."
        }
        stopActiveSession(reason = cleanReason, notifyServer = true)
        return true to "Sessão de Acesso Remoto encerrada ($cleanReason)."
    }

    fun onConsentApproved(sessionId: String, resultCode: Int, projectionData: Intent) {
        val req = synchronized(lock) {
            val pending = pendingRequest
            if (pending == null || pending.sessionId != sessionId) return
            consentTimeoutFuture?.cancel(false)
            consentTimeoutFuture = null
            pendingRequest = null
            activeRequest = pending
            activeDeadlineMs = pending.effectiveDeadlineEpochMs(syncedClock.nowEpochMs())
            lastOperatorActivityMs = syncedClock.nowEpochMs()
            networkDownSinceMs = null
            pending
        }

        val ramMb = readRealRamMbSafely()
        val profile = RemoteAssistPolicy.resolveCaptureProfile(
            ramTotalMb = ramMb,
            requestedWidth = req.maxWidth,
            requestedHeight = req.maxHeight,
            requestedFps = req.maxFps,
            requestedQuality = req.jpegQuality
        )
        synchronized(lock) { activeCaptureProfile = profile }

        eventLog.info(
            "ASSIST",
            "ASSIST_CONSENT_ACCEPTED",
            "session=${req.sessionId.take(12)} ${profile.width}x${profile.height}@${profile.fps}fps q=${profile.jpegQuality}"
        )

        val svcIntent = Intent(appContext, RemoteAssistCaptureService::class.java).apply {
            action = RemoteAssistCaptureService.ACTION_START
            putExtra(RemoteAssistCaptureService.EXTRA_SESSION_ID, req.sessionId)
            putExtra(RemoteAssistCaptureService.EXTRA_SESSION_TOKEN, req.sessionToken)
            putExtra(RemoteAssistCaptureService.EXTRA_FRAME_ENDPOINT, req.frameEndpoint)
            putExtra(RemoteAssistCaptureService.EXTRA_RESULT_CODE, resultCode)
            putExtra(RemoteAssistCaptureService.EXTRA_PROJECTION_DATA, projectionData)
            putExtra(RemoteAssistCaptureService.EXTRA_CAPTURE_WIDTH, profile.width)
            putExtra(RemoteAssistCaptureService.EXTRA_CAPTURE_HEIGHT, profile.height)
            putExtra(RemoteAssistCaptureService.EXTRA_CAPTURE_FPS, profile.fps)
            putExtra(RemoteAssistCaptureService.EXTRA_JPEG_QUALITY, profile.jpegQuality)
        }

        runCatching {
            ContextCompat.startForegroundService(appContext, svcIntent)
        }.onFailure { err ->
            onProjectionStartFailed(req.sessionId, "FGS_START_FAILED:${err.javaClass.simpleName}")
        }
    }

    fun onConsentDenied(sessionId: String, reason: String) {
        val req = synchronized(lock) {
            val pending = pendingRequest
            if (pending == null || pending.sessionId != sessionId) return
            consentTimeoutFuture?.cancel(false)
            consentTimeoutFuture = null
            pendingRequest = null
            pending
        }
        eventLog.info("ASSIST", "ASSIST_CONSENT_DENIED", "session=${req.sessionId.take(12)} reason=$reason")
        sendDeniedAsync(req, reason)
    }

    fun onProjectionStarted(
        sessionId: String,
        screenWidth: Int,
        screenHeight: Int,
        captureWidth: Int,
        captureHeight: Int
    ) {
        val req = synchronized(lock) {
            val cur = activeRequest
            if (cur == null || cur.sessionId != sessionId) return
            activeScreenWidth = screenWidth.coerceAtLeast(1)
            activeScreenHeight = screenHeight.coerceAtLeast(1)
            lastOperatorActivityMs = syncedClock.nowEpochMs()
            cur
        }

        val accEnabled = NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        val controlCapable = (req.mode == RemoteAssistMode.VIEW_AND_CONTROL) && accEnabled
        val gestureCapable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N

        _activeBannerFlow.value = ActiveRemoteAssistBanner(
            sessionId = req.sessionId,
            operatorName = req.operatorName,
            controlCapable = controlCapable
        )
        overlay.show(req.operatorName)

        controlExecutor.execute {
            val res = apiClient.sendRemoteAssistConsent(
                sessionId = req.sessionId,
                sessionToken = req.sessionToken,
                decision = "ACCEPTED",
                controlCapable = controlCapable,
                accessibilityEnabled = accEnabled,
                gestureCapable = gestureCapable,
                screenWidth = screenWidth,
                screenHeight = screenHeight,
                captureWidth = captureWidth,
                captureHeight = captureHeight,
                customEndpoint = req.consentEndpoint
            ).getOrNull()
            if (res != null && (res.statusCode == 403 || res.statusCode == 404 || res.statusCode == 410)) {
                stopActiveSession("SERVER_REJECTED_CONSENT_${res.statusCode}", notifyServer = false)
                return@execute
            }
            startWatchdogLocked(req.sessionId)
            if (controlCapable) {
                startInputPollingLoop(req)
            }
        }
    }

    fun onProjectionStartFailed(sessionId: String, reason: String) {
        eventLog.error("ASSIST", "ASSIST_PROJECTION_FAILED", "session=${sessionId.take(12)} reason=$reason")
        stopActiveSession(reason = reason, notifyServer = true)
    }

    fun onProjectionStoppedBySystem(sessionId: String) {
        val matches = synchronized(lock) { activeRequest?.sessionId == sessionId }
        if (matches) {
            stopActiveSession(reason = "PROJECTION_STOPPED", notifyServer = true)
        }
    }

    fun onFrameUploadNetworkResult(sessionId: String, ok: Boolean, operatorActive: Boolean?) {
        val now = syncedClock.nowEpochMs()
        synchronized(lock) {
            if (activeRequest?.sessionId != sessionId) return
            if (ok) {
                networkDownSinceMs = null
                if (operatorActive != false) {
                    lastOperatorActivityMs = now
                }
            } else if (networkDownSinceMs == null) {
                networkDownSinceMs = now
            }
        }
    }

    fun onAccessibilityConnected() {
        val current = synchronized(lock) { activeRequest } ?: return
        overlay.show(current.operatorName)
    }

    fun stopActiveSession(reason: String, notifyServer: Boolean = true) {
        val endedReq: RemoteAssistSessionRequest?
        synchronized(lock) {
            endedReq = activeRequest ?: pendingRequest
            pendingRequest = null
            activeRequest = null
            activeCaptureProfile = null
            activeDeadlineMs = 0L
            lastOperatorActivityMs = 0L
            networkDownSinceMs = null
            consentTimeoutFuture?.cancel(false)
            consentTimeoutFuture = null
            watchdogFuture?.cancel(false)
            watchdogFuture = null
            inputPollRunning.set(false)
            runCatching { inputPollThread?.interrupt() }
            inputPollThread = null
        }

        _activeBannerFlow.value = null
        overlay.hide()
        runCatching {
            val stopIntent = Intent(appContext, RemoteAssistCaptureService::class.java).apply {
                action = RemoteAssistCaptureService.ACTION_STOP
            }
            appContext.startService(stopIntent)
        }

        if (endedReq != null) {
            eventLog.info("ASSIST", "ASSIST_ENDED", "session=${endedReq.sessionId.take(12)} reason=$reason")
            if (notifyServer) {
                controlExecutor.execute {
                    runCatching {
                        apiClient.sendRemoteAssistEnded(
                            sessionId = endedReq.sessionId,
                            sessionToken = endedReq.sessionToken,
                            reason = reason,
                            customEndpoint = endedReq.endedEndpoint
                        )
                    }
                }
            }
        }
    }

    private fun startWatchdogLocked(sessionId: String) {
        synchronized(lock) {
            if (activeRequest?.sessionId != sessionId) return
            watchdogFuture?.cancel(false)
            watchdogFuture = scheduler.scheduleWithFixedDelay({
                val timeoutReason = synchronized(lock) {
                    if (activeRequest?.sessionId != sessionId) return@scheduleWithFixedDelay
                    RemoteAssistPolicy.hasTimedOut(
                        nowMs = syncedClock.nowEpochMs(),
                        deadlineMs = activeDeadlineMs,
                        lastOperatorActivityMs = lastOperatorActivityMs,
                        networkDownSinceMs = networkDownSinceMs
                    )
                }
                if (timeoutReason != null) {
                    stopActiveSession(reason = timeoutReason, notifyServer = true)
                }
            }, 5_000L, 5_000L, TimeUnit.MILLISECONDS)
        }
    }

    private fun startInputPollingLoop(req: RemoteAssistSessionRequest) {
        synchronized(lock) {
            if (activeRequest?.sessionId != req.sessionId) return
            inputPollRunning.set(true)
            val thread = Thread({
                var lastSeq = 0L
                while (inputPollRunning.get() && !Thread.currentThread().isInterrupted) {
                    val stillActive = synchronized(lock) { activeRequest?.sessionId == req.sessionId }
                    if (!stillActive) break

                    val res = apiClient.pollRemoteAssistInputs(
                        sessionId = req.sessionId,
                        sessionToken = req.sessionToken,
                        afterSeq = lastSeq,
                        waitMs = 1_500,
                        customEndpoint = req.inputsEndpoint
                    )
                    val resp = res.getOrNull()
                    if (resp == null) {
                        onFrameUploadNetworkResult(req.sessionId, ok = false, operatorActive = null)
                        runCatching { Thread.sleep(500L) }
                        continue
                    }
                    if (resp.statusCode == 403 || resp.statusCode == 404 || resp.statusCode == 410) {
                        stopActiveSession("INPUTS_POLL_CLOSED_HTTP_${resp.statusCode}", notifyServer = false)
                        break
                    }
                    if (resp.statusCode in 200..299 && resp.body.isNotBlank()) {
                        val batch = RemoteAssistPolicy.parseInputsResponse(resp.body, lastSeq)
                        if (batch.status != "ACTIVE" && batch.status.isNotEmpty()) {
                            stopActiveSession("SESSION_STATUS_${batch.status}", notifyServer = false)
                            break
                        }
                        if (batch.highestSeq > lastSeq) {
                            lastSeq = batch.highestSeq
                        }
                        if (batch.inputs.isNotEmpty()) {
                            val now = syncedClock.nowEpochMs()
                            val (sw, sh) = synchronized(lock) {
                                lastOperatorActivityMs = now
                                activeScreenWidth to activeScreenHeight
                            }
                            for (action in batch.inputs) {
                                if (!inputPollRunning.get()) break
                                // REGRA P0: safeLogSummary() JAMAIS expõe o conteúdo de INPUT_TEXT!
                                Log.d(TAG, "Input remoto recebido: ${action.safeLogSummary()}")
                                runCatching { inputDispatcher.dispatch(action, sw, sh) }
                            }
                        }
                    } else {
                        runCatching { Thread.sleep(250L) }
                    }
                }
            }, "nl-assist-inputs").apply { isDaemon = true }
            inputPollThread = thread
            thread.start()
        }
    }

    private fun sendDeniedAsync(req: RemoteAssistSessionRequest, reason: String) {
        val dm = appContext.resources.displayMetrics
        val accEnabled = NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        controlExecutor.execute {
            runCatching {
                apiClient.sendRemoteAssistConsent(
                    sessionId = req.sessionId,
                    sessionToken = req.sessionToken,
                    decision = "DENIED",
                    controlCapable = false,
                    accessibilityEnabled = accEnabled,
                    gestureCapable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N,
                    screenWidth = dm.widthPixels,
                    screenHeight = dm.heightPixels,
                    captureWidth = 0,
                    captureHeight = 0,
                    reason = reason,
                    customEndpoint = req.consentEndpoint
                )
            }
        }
    }

    private fun readRealRamMbSafely(): Long {
        var amTotal = 0L
        var amAvail = 0L
        runCatching {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            amTotal = mi.totalMem
            amAvail = mi.availMem
        }
        val proc = HardwareMemoryParser.readProcMemInfoFromSystem()
        val resolved = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = proc,
            activityTotalMemBytes = amTotal,
            activityAvailMemBytes = amAvail,
            has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
        )
        return resolved.totalMb
    }

    companion object {
        private const val TAG = "RemoteAssistMgr"
    }
}
