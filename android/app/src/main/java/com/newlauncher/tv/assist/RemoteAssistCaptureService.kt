package com.newlauncher.tv.assist

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import com.newlauncher.tv.R
import com.newlauncher.tv.system.NewLauncherAppRuntime
import java.io.ByteArrayOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Serviço Foreground de captura de tela via `MediaProjection` para Acesso Remoto Visual (API 21–35).
 *
 * ORDEM OBRIGATÓRIA API 29–35 (P0 — EVITA `SecurityException`/`IllegalStateException`):
 * 1º `startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)` (API 29+);
 * 2º `mpm.getMediaProjection(resultCode, projectionData)`;
 * 3º `mediaProjection.registerCallback(projectionCallback, captureHandler)` ANTES de `createVirtualDisplay(...)`;
 * 4º Criação do `ImageReader(RGBA_8888, maxImages=2)` + `VirtualDisplay` e aviso ao `RemoteAssistManager`.
 *
 * ZERO GRAVAÇÃO EM DISCO: todo frame JPEG vive exclusivamente na RAM (`ByteArrayOutputStream` reutilizado).
 */
class RemoteAssistCaptureService : Service() {

    private var captureThread: HandlerThread? = null
    private var captureHandler: Handler? = null
    private var uploadExecutor: ExecutorService? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    private var reusableBitmap: Bitmap? = null
    private var reusableBaos: ByteArrayOutputStream? = null

    private var activeSessionId: String = ""
    private var activeSessionToken: String = ""
    private var activeFrameEndpoint: String? = null
    private var captureWidth: Int = 640
    private var captureHeight: Int = 360
    private var jpegQuality: Int = 55
    private var baseMinIntervalMs: Long = 500L

    @Volatile
    private var adaptiveMinIntervalMs: Long = 500L
    private val lastFrameSentElapsedMs = AtomicLong(0L)
    private val lastFrameHash = AtomicLong(0L)
    private val frameSeq = AtomicLong(0L)
    private val uploadInFlight = AtomicBoolean(false)
    private val stopping = AtomicBoolean(false)

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            Log.i(TAG, "MediaProjection encerrada pelo sistema/usuário.")
            val sid = activeSessionId
            cleanupCaptureResources()
            if (sid.isNotEmpty() && !stopping.get()) {
                runCatching {
                    NewLauncherAppRuntime.getInstance(applicationContext)
                        .remoteAssistManager.onProjectionStoppedBySystem(sid)
                }
            }
            stopSelf()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action.orEmpty()
        if (action == ACTION_STOP) {
            stopping.set(true)
            cleanupCaptureResources()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        // 1º PASSO OBRIGATÓRIO (API 29–35): promover para ForegroundService ANTES de getMediaProjection!
        val notification = buildForegroundNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                )
            } else {
                startForeground(NOTIF_ID, notification)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Falha ao promover RemoteAssistCaptureService para foreground: ${t.message}")
            stopSelf()
            return START_NOT_STICKY
        }

        if (action != ACTION_START || intent == null) {
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID)?.trim().orEmpty()
        val sessionToken = intent.getStringExtra(EXTRA_SESSION_TOKEN)?.trim().orEmpty()
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Int.MIN_VALUE)
        val projectionData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA)
        }

        if (sessionId.isEmpty() || sessionToken.isEmpty() || projectionData == null || resultCode == Int.MIN_VALUE) {
            Log.w(TAG, "Parâmetros inválidos para iniciar captura de Acesso Remoto.")
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        stopping.set(false)
        cleanupCaptureResources()

        activeSessionId = sessionId
        activeSessionToken = sessionToken
        activeFrameEndpoint = intent.getStringExtra(EXTRA_FRAME_ENDPOINT)?.trim()?.takeIf { it.isNotEmpty() }
        captureWidth = intent.getIntExtra(EXTRA_CAPTURE_WIDTH, 640).coerceIn(320, 854)
        captureHeight = intent.getIntExtra(EXTRA_CAPTURE_HEIGHT, 360).coerceIn(180, 480)
        jpegQuality = intent.getIntExtra(EXTRA_JPEG_QUALITY, 55).coerceIn(35, 65)
        val fps = intent.getIntExtra(EXTRA_CAPTURE_FPS, 2).coerceIn(1, 3)
        baseMinIntervalMs = (1_000L / fps).coerceAtLeast(333L)
        adaptiveMinIntervalMs = baseMinIntervalMs
        frameSeq.set(0L)
        lastFrameSentElapsedMs.set(0L)
        lastFrameHash.set(0L)
        uploadInFlight.set(false)

        val runtime = NewLauncherAppRuntime.getInstance(applicationContext)
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mpm == null) {
            runtime.remoteAssistManager.onProjectionStartFailed(sessionId, "MEDIA_PROJECTION_SERVICE_NULL")
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        // 2º PASSO OBRIGATÓRIO: obter MediaProjection após startForeground
        val projection = runCatching { mpm.getMediaProjection(resultCode, projectionData) }.getOrNull()
        if (projection == null) {
            runtime.remoteAssistManager.onProjectionStartFailed(sessionId, "GET_MEDIA_PROJECTION_FAILED")
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }
        mediaProjection = projection

        val thread = HandlerThread("nl-assist-capture").apply {
            isDaemon = true
            start()
        }
        captureThread = thread
        val handler = Handler(thread.looper)
        captureHandler = handler
        uploadExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "nl-assist-upload").apply { isDaemon = true }
        }

        // 3º PASSO OBRIGATÓRIO (API 34+): registrar callback ANTES de createVirtualDisplay!
        projection.registerCallback(projectionCallback, handler)

        val dm = resources.displayMetrics
        val screenW = dm.widthPixels.coerceAtLeast(captureWidth)
        val screenH = dm.heightPixels.coerceAtLeast(captureHeight)
        val densityDpi = dm.densityDpi.coerceAtLeast(160)

        try {
            val reader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2)
            imageReader = reader
            reader.setOnImageAvailableListener({ r ->
                handleImageAvailable(r, runtime)
            }, handler)

            virtualDisplay = projection.createVirtualDisplay(
                "nl-remote-assist",
                captureWidth,
                captureHeight,
                densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                handler
            )
            // 4º PASSO: notificar manager para enviar POST /consent ACCEPTED e iniciar inputs
            runtime.remoteAssistManager.onProjectionStarted(
                sessionId = sessionId,
                screenWidth = screenW,
                screenHeight = screenH,
                captureWidth = captureWidth,
                captureHeight = captureHeight
            )
        } catch (t: Throwable) {
            Log.e(TAG, "Falha ao criar VirtualDisplay para Acesso Remoto: ${t.message}")
            cleanupCaptureResources()
            runtime.remoteAssistManager.onProjectionStartFailed(sessionId, "VIRTUAL_DISPLAY_FAILED:${t.javaClass.simpleName}")
            stopForegroundCompat()
            stopSelf()
        }

        return START_NOT_STICKY
    }

    private fun handleImageAvailable(reader: ImageReader, runtime: NewLauncherAppRuntime) {
        if (stopping.get()) return
        val image = try {
            reader.acquireLatestImage()
        } catch (_: Throwable) {
            null
        } ?: return

        try {
            val nowElapsed = SystemClock.elapsedRealtime()
            val lastSent = lastFrameSentElapsedMs.get()
            if (uploadInFlight.get()) return
            if (lastSent > 0L && (nowElapsed - lastSent) < adaptiveMinIntervalMs) return

            val plane = image.planes.firstOrNull() ?: return
            val buffer = plane.buffer ?: return
            val pixelStride = plane.pixelStride.coerceAtLeast(4)
            val rowStride = plane.rowStride
            val imgW = image.width.coerceAtLeast(1)
            val imgH = image.height.coerceAtLeast(1)
            val rowPadding = (rowStride - pixelStride * imgW).coerceAtLeast(0)
            val paddedWidth = imgW + (rowPadding / pixelStride)

            val fullBmp = obtainReusableBitmap(paddedWidth, imgH)
            buffer.rewind()
            fullBmp.copyPixelsFromBuffer(buffer)

            val croppedBmp = if (paddedWidth > imgW) {
                Bitmap.createBitmap(fullBmp, 0, 0, imgW, imgH)
            } else {
                fullBmp
            }

            try {
                // Skip inteligente de frames idênticos (envia keepalive a cada 2s se tela estática)
                val sampleHash = computeFastBitmapSampleHash(croppedBmp)
                val isSameFrame = lastSent > 0L && sampleHash == lastFrameHash.get()
                if (isSameFrame && (nowElapsed - lastSent) < RemoteAssistPolicy.STATIC_KEEPALIVE_MS) {
                    return
                }

                val baos = reusableBaos ?: ByteArrayOutputStream(64 * 1024).also { reusableBaos = it }
                baos.reset()
                croppedBmp.compress(Bitmap.CompressFormat.JPEG, jpegQuality, baos)
                var jpegBytes = baos.toByteArray()

                // Garante teto rigoroso <= 512 KB (nunca grava em disco!)
                if (jpegBytes.size > RemoteAssistPolicy.MAX_FRAME_BYTES) {
                    baos.reset()
                    croppedBmp.compress(Bitmap.CompressFormat.JPEG, 38, baos)
                    jpegBytes = baos.toByteArray()
                    if (jpegBytes.size > RemoteAssistPolicy.MAX_FRAME_BYTES) return
                }

                lastFrameHash.set(sampleHash)
                lastFrameSentElapsedMs.set(nowElapsed)
                val seq = frameSeq.incrementAndGet()
                val sid = activeSessionId
                val tok = activeSessionToken
                val ep = activeFrameEndpoint
                val fw = imgW
                val fh = imgH

                val exec = uploadExecutor ?: return
                if (!uploadInFlight.compareAndSet(false, true)) return
                exec.execute {
                    val uploadStart = SystemClock.elapsedRealtime()
                    try {
                        val res = runtime.apiClient.uploadRemoteAssistFrame(
                            sessionId = sid,
                            sessionToken = tok,
                            jpegBytes = jpegBytes,
                            frameSeq = seq,
                            frameWidth = fw,
                            frameHeight = fh,
                            customEndpoint = ep
                        )
                        val rtt = (SystemClock.elapsedRealtime() - uploadStart).coerceAtLeast(0L)
                        // Redução adaptativa de FPS se RTT > 450ms
                        adaptiveMinIntervalMs = if (rtt > 450L) {
                            maxOf(baseMinIntervalMs, 1_000L)
                        } else {
                            baseMinIntervalMs
                        }

                        val resp = res.getOrNull()
                        if (resp == null) {
                            runtime.remoteAssistManager.onFrameUploadNetworkResult(sid, ok = false, operatorActive = null)
                        } else if (resp.statusCode == 403 || resp.statusCode == 404 || resp.statusCode == 410) {
                            runtime.remoteAssistManager.stopActiveSession(
                                reason = "SERVER_SESSION_CLOSED_HTTP_${resp.statusCode}",
                                notifyServer = false
                            )
                        } else if (resp.statusCode in 200..299) {
                            val opActive = runCatching {
                                val root = org.json.JSONObject(resp.body)
                                val data = root.optJSONObject("data") ?: root
                                if (data.has("operator_active")) data.optBoolean("operator_active", true) else null
                            }.getOrNull()
                            runtime.remoteAssistManager.onFrameUploadNetworkResult(sid, ok = true, operatorActive = opActive)
                        }
                    } catch (_: Throwable) {
                        runtime.remoteAssistManager.onFrameUploadNetworkResult(sid, ok = false, operatorActive = null)
                    } finally {
                        uploadInFlight.set(false)
                    }
                }
            } finally {
                if (croppedBmp !== fullBmp) {
                    runCatching { croppedBmp.recycle() }
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Frame ignorado com segurança: ${t.message}")
        } finally {
            runCatching { image.close() }
        }
    }

    private fun obtainReusableBitmap(width: Int, height: Int): Bitmap {
        val existing = reusableBitmap
        if (existing != null && !existing.isRecycled && existing.width == width && existing.height == height) {
            return existing
        }
        runCatching { existing?.recycle() }
        return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
            reusableBitmap = it
        }
    }

    private fun computeFastBitmapSampleHash(bmp: Bitmap): Long {
        val w = bmp.width
        val h = bmp.height
        var hash = 1125899906842597L
        val stepX = (w / 8).coerceAtLeast(1)
        val stepY = (h / 8).coerceAtLeast(1)
        var y = stepY / 2
        while (y < h) {
            var x = stepX / 2
            while (x < w) {
                hash = (hash * 31L) + bmp.getPixel(x, y).toLong()
                x += stepX
            }
            y += stepY
        }
        return hash
    }

    private fun buildForegroundNotification(): Notification {
        ensureNotificationChannel()
        val stopIntent = Intent(this, RemoteAssistCaptureService::class.java).apply {
            action = ACTION_STOP
        }
        val stopFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val stopPending = PendingIntent.getService(this, 7701, stopIntent, stopFlags)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_support)
            .setContentTitle(getString(R.string.remote_assist_notif_title))
            .setContentText(getString(R.string.remote_assist_notif_body))
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, "Encerrar", stopPending)
            .build()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            CHANNEL_ID,
            "Suporte Remoto NewLauncher",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Indicador de sessão ativa de suporte remoto autorizado."
            setShowBadge(false)
        }
        nm.createNotificationChannel(ch)
    }

    private fun stopForegroundCompat() {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
    }

    private fun cleanupCaptureResources() {
        runCatching { imageReader?.setOnImageAvailableListener(null, null) }
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        runCatching { imageReader?.close() }
        imageReader = null
        runCatching { mediaProjection?.unregisterCallback(projectionCallback) }
        runCatching { mediaProjection?.stop() }
        mediaProjection = null
        runCatching { uploadExecutor?.shutdownNow() }
        uploadExecutor = null
        runCatching { captureThread?.quitSafely() }
        captureThread = null
        captureHandler = null
        runCatching { reusableBitmap?.recycle() }
        reusableBitmap = null
        reusableBaos = null
    }

    override fun onDestroy() {
        stopping.set(true)
        cleanupCaptureResources()
        stopForegroundCompat()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "RemoteAssistCapture"
        private const val CHANNEL_ID = "nl_remote_assist_channel"
        private const val NOTIF_ID = 5001

        const val ACTION_START = "com.newlauncher.tv.assist.ACTION_START_CAPTURE"
        const val ACTION_STOP = "com.newlauncher.tv.assist.ACTION_STOP_CAPTURE"

        const val EXTRA_SESSION_ID = "extra_session_id"
        const val EXTRA_SESSION_TOKEN = "extra_session_token"
        const val EXTRA_FRAME_ENDPOINT = "extra_frame_endpoint"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_PROJECTION_DATA = "extra_projection_data"
        const val EXTRA_CAPTURE_WIDTH = "extra_capture_width"
        const val EXTRA_CAPTURE_HEIGHT = "extra_capture_height"
        const val EXTRA_CAPTURE_FPS = "extra_capture_fps"
        const val EXTRA_JPEG_QUALITY = "extra_jpeg_quality"
    }
}
