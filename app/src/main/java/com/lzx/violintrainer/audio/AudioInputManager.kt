package com.lzx.violintrainer.audio

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.*
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.AtomicFile
import java.io.*
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.*

const val MAX_SECONDS = 300
data class Take(val ref: Int, val bpm: Int, val samples: ShortArray, val frames: List<Frame>)

// One private take per exercise. A failed or interrupted save leaves the last complete take intact.
class TakeStore(context: Context, score: Score) {
    private val disk = AtomicFile(File(context.noBackupFilesDir, "practice-${score.id}.bin"))
    fun write(take: Take) {
        val stream = disk.startWrite()
        try {
            val out = DataOutputStream(BufferedOutputStream(stream))
            out.writeInt(take.ref)
            out.writeInt(take.bpm)
            out.writeInt(take.samples.size)
            for (v in take.samples) out.writeShort(v.toInt())
            out.writeInt(take.frames.size)
            for (f in take.frames) {
                out.writeInt(f.sample)
                out.writeDouble(f.freq)
                out.writeDouble(f.level)
                out.writeFloat(f.confidence)
            }
            out.flush()
            disk.finishWrite(stream)
        } catch (e: Exception) {
            disk.failWrite(stream)
            throw e
        }
    }

    fun read(): Take? = try {
        DataInputStream(BufferedInputStream(disk.openRead())).use { input ->
            val ref = input.readInt()
            val bpm = input.readInt()
            val n = input.readInt()
            require(n in 1..MAX_SECONDS * RATE && ref in 400..480 && bpm in 30..240)
            val samples = ShortArray(n) { input.readShort() }
            val count = input.readInt()
            require(count == n / HOP)
            Take(
                ref, bpm, samples,
                List(count) { Frame(input.readInt(), input.readDouble(), input.readDouble(), input.readFloat()) }
            )
        }
    } catch (_: Exception) {
        null
    }

    fun delete() = disk.delete()
}

class AudioInputManager(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val version = AtomicInteger()
    @Volatile var rehearsal = false
    @Volatile var targetMode = 0
    @Volatile var calibration = 442
    @Volatile var paused = false
    @Volatile private var cancelled = false

    fun hasPermission() =
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun stopListening() {
        paused = false
        cancelled = false
        version.incrementAndGet()
    }

    fun cancelRecording() {
        paused = false
        cancelled = true
        version.incrementAndGet()
    }

    fun setPause(state: Boolean) {
        paused = state
    }

    fun close() {
        stopListening()
        worker.shutdown()
    }

    @Suppress("MissingPermission")
    private fun open(): AudioRecord {
        check(hasPermission())
        val manager = context.getSystemService(AudioManager::class.java)
        val raw = manager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED) == "true"
        val sources = listOfNotNull(
            if (raw) MediaRecorder.AudioSource.UNPROCESSED else null,
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC
        )
        for (rate in listOf(RATE, 48000)) for (src in sources) {
            val mono = AudioFormat.CHANNEL_IN_MONO
            val pcm = AudioFormat.ENCODING_PCM_16BIT
            val size = AudioRecord.getMinBufferSize(rate, mono, pcm)
            if (size <= 0) continue
            val reader = try {
                AudioRecord(src, rate, mono, pcm, max(size * 2, rate / 4))
            } catch (_: IllegalArgumentException) {
                continue
            }
            if (reader.state == AudioRecord.STATE_INITIALIZED) return reader
            reader.release()
        }
        error("麦克风不可用")
    }

    fun start(
        ref: Int,
        bpm: Int,
        record: Boolean,
        ready: () -> Unit,
        frame: (Frame) -> Unit,
        complete: (Take) -> Unit,
        error: () -> Unit
    ) {
        paused = false
        cancelled = false
        val token = version.incrementAndGet()
        fun send(action: () -> Unit) {
            main.post { if (token == version.get()) action() }
        }
        worker.execute {
            try {
                val input = open()
                try {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
                    val detector = Detector()
                    val ensemble = Ensemble()
                    val ratio = input.sampleRate / RATE
                    val block = ShortArray(HOP * ratio)
                    val mono = ShortArray(HOP)
                    val tape = ShortArray(if (record) MAX_SECONDS * RATE else 0)
                    val events = ArrayList<Frame>()
                    var pos = 0
                    input.startRecording()
                    check(input.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                    send(ready)
                    while (version.get() == token) {
                        var offset = 0
                        while (offset < block.size) {
                            val n = input.read(block, offset, block.size - offset)
                            check(n > 0)
                            offset += n
                        }
                        if (record && paused) continue
                        if (ratio == 1) {
                            block.copyInto(mono)
                        } else {
                            for (i in mono.indices) {
                                val k = i * ratio
                                var sum = 0
                                for (j in 0 until ratio) sum += block[k + j]
                                mono[i] = (sum / ratio).toShort()
                            }
                        }
                        val rawFrame = if (rehearsal) {
                            ensemble.add(mono, calibration, if (record) -1 else targetMode)
                        } else {
                            detector.add(mono)
                        }
                        val f = if (record) rawFrame.copy(sample = pos) else rawFrame
                        if (record) {
                            events.add(f)
                            mono.copyInto(tape, pos)
                            pos += HOP
                        }
                        send { frame(f) }
                        if (record && pos == tape.size) break
                    }
                    if (record && !cancelled) {
                        val take = Take(ref, bpm, tape.copyOf(pos), events)
                        main.post { complete(take) }
                    }
                } finally {
                    input.release()
                }
            } catch (_: Exception) {
                if (record) main.post { if (!cancelled) error() } else send(error)
            }
        }
    }
}

private fun track(rate: Int): AudioTrack {
    val format = AudioFormat.Builder()
        .setSampleRate(rate)
        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .build()
    val size = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    return AudioTrack.Builder()
        .setAudioFormat(format)
        .setBufferSizeInBytes(max(size, rate / 10))
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
        )
        .build()
}

class Output {
    private val worker = Executors.newSingleThreadExecutor()
    private val version = AtomicInteger()
    private val main = Handler(Looper.getMainLooper())
    fun stop() {
        version.incrementAndGet()
    }

    fun close() {
        stop()
        worker.shutdown()
    }

    private fun play(done: (Boolean) -> Unit, body: (AudioTrack, () -> Boolean) -> Unit) {
        val id = version.incrementAndGet()
        worker.execute {
            if (id != version.get()) return@execute
            val ok = runCatching {
                val out = track(RATE)
                try {
                    out.play()
                    body(out) { id == version.get() }
                } finally {
                    out.release()
                }
            }.isSuccess
            main.post { if (id == version.get()) done(ok) }
        }
    }

    fun replay(samples: ShortArray, start: Int, end: Int, done: (Boolean) -> Unit) = play(done) { out, active ->
        var pos = start.coerceIn(0, samples.size)
        val safeEnd = end.coerceIn(pos, samples.size)
        while (active() && pos < safeEnd) {
            val n = out.write(samples, pos, min(HOP, safeEnd - pos))
            check(n > 0)
            pos += n
        }
        while (active() && out.playbackHeadPosition < pos - start) Thread.sleep(10)
    }

    // Warm string-like reference tone (fundamental + gentle 2nd & 3rd harmonics)
    fun reference(freq: Double, done: (Boolean) -> Unit) {
        val len = (RATE * 2.2).toInt()
        val tone = ShortArray(len) { i ->
            val amp = min(1.0, min(i, len - i) / (RATE * 0.035))
            val ph = 2.0 * PI * freq * i / RATE
            val wave = 0.72 * sin(ph) + 0.20 * sin(2.0 * ph) + 0.08 * sin(3.0 * ph)
            (9500.0 * amp * wave).roundToInt().toShort()
        }
        replay(tone, 0, tone.size, done)
    }

    // Continuous warm cello/viola-like tonic Drone (seamless phase-continuous loop until stop())
    fun drone(freq: Double, fail: () -> Unit = {}) = play({ ok -> if (!ok) fail() }) { out, active ->
        val buffer = ShortArray(HOP)
        var phase = 0.0
        val step = 2.0 * PI * freq / RATE
        var env = 0.0
        while (active()) {
            for (i in buffer.indices) {
                env = min(1.0, env + 1.0 / (RATE * 0.25))
                val w = 0.56 * sin(phase) + 0.24 * sin(2.0 * phase) + 0.12 * sin(3.0 * phase) + 0.06 * sin(4.0 * phase)
                buffer[i] = (6200.0 * env * w).roundToInt().coerceIn(-32767, 32767).toShort()
                phase += step
                if (phase >= 2.0 * PI) phase -= 2.0 * PI
            }
            check(out.write(buffer, 0, HOP) == HOP)
        }
    }

    // Play-along scale sequence with synchronized beat/note highlight callbacks
    fun playScaleGuide(
        score: Score,
        bpm: Int,
        ref: Int,
        countIn: Boolean,
        onProgress: (noteIdx: Int, countInLeft: Int) -> Unit,
        done: (Boolean) -> Unit
    ) = play(done) { out, active ->
        val pcm = Scales.renderPlayAlongPcm(score, bpm, ref, countIn)
        val spb = 60.0 / bpm
        val lead = if (countIn) 4.0 else 0.0
        var pos = 0
        var lastIdx = -99
        var lastCount = -99
        while (active() && pos < pcm.size) {
            val n = out.write(pcm, pos, min(HOP, pcm.size - pos))
            check(n > 0)
            pos += n
            val headBeats = out.playbackHeadPosition.toDouble() / RATE / spb
            if (headBeats < lead) {
                val left = ceil(lead - headBeats).toInt().coerceIn(1, 4)
                if (left != lastCount) {
                    lastCount = left
                    main.post { if (active()) onProgress(-1, left) }
                }
            } else {
                val b = headBeats - lead
                val idx = score.notes.indexOfLast { it.start <= b + 0.05 }
                if (idx != lastIdx) {
                    lastIdx = idx
                    main.post { if (active()) onProgress(idx, 0) }
                }
            }
        }
        while (active() && out.playbackHeadPosition < pos) {
            val headBeats = out.playbackHeadPosition.toDouble() / RATE / spb
            if (headBeats >= lead) {
                val b = headBeats - lead
                val idx = score.notes.indexOfLast { it.start <= b + 0.05 }
                if (idx != lastIdx) {
                    lastIdx = idx
                    main.post { if (active()) onProgress(idx, 0) }
                }
            }
            Thread.sleep(15)
        }
    }

    // Round absolute beat boundaries to samples so fractional intervals never accumulate drift.
    fun click(bpm: Int, beats: Int, onBeat: (Int) -> Unit, fail: () -> Unit) =
        play({ ok -> if (!ok) fail() }) { out, active ->
            val buffer = ShortArray(HOP)
            var pos = 0L
            var pulse = 0L
            var shown = -1L
            var since = 0
            var accent = false
            val interval = RATE * 60.0 / bpm
            while (active()) {
                for (i in buffer.indices) {
                    if (pos >= (pulse * interval).roundToLong()) {
                        since = 0
                        accent = pulse % beats == 0L
                        pulse++
                    }
                    val t = since.toDouble() / RATE
                    buffer[i] = if (t < 0.032) {
                        (sin(2.0 * PI * (if (accent) 1480 else 960) * t) *
                            exp(-t * 145) * (if (accent) 21000 else 13800)).toInt().toShort()
                    } else 0
                    since++
                    pos++
                }
                check(out.write(buffer, 0, HOP) == HOP)
                val now = (out.playbackHeadPosition / interval).toLong()
                if (now != shown) {
                    shown = now
                    main.post { if (active()) onBeat(now.toInt()) }
                }
            }
        }
}
