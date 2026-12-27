package com.lzx.violintrainer.audio

import be.tarsos.dsp.pitch.Yin
import kotlin.math.*

const val RATE = 16000
const val HOP = 320
val strings = listOf(55, 62, 69, 76)
private val names = "C C# D D# E F F# G G# A A# B".split(" ")
fun name(midi: Int) = names[midi.mod(12)].replace("#","♯") + (midi / 12 - 1)
fun hz(note: Double, a: Int) = a * 2.0.pow((note - 69) / 12)
fun midi(hz: Double, a: Int) = 69 + 12 * log2(hz / a)
fun target(note: Double, mode: Int): Int = when (mode) {
    -1 -> note.roundToInt()
    0 -> strings.minBy { abs(it - note) }
    else -> mode
}

data class Note(val bar: Int, val beat: Double, val length: Double, val key: Int, val start:Double=(bar-1)*4+beat-1)
data class Score(val id: String, val title: String, val tempo: Int, val notes: List<Note>, val widths:List<Double> = emptyList(), val pulseCount:Int=4,val firstBar:Int=1) {
    fun number(index:Int)=notes[index].bar+firstBar-1
}

fun score(id: String, title: String, data: String): Score {
    val notes = data.lineSequence().filter { it.startsWith("$id,") }.map {
        val (_,bar,beat,len,pitch) = it.split(",")
        val key = 12 * (1 + pitch.last().digitToInt()) + names.indexOf(pitch.dropLast(1))
        Note(bar.toInt(), beat.toDouble(), len.toDouble(), key)
    }.toList()
    require(notes.isNotEmpty())
    return Score(id,title,if (id=="Ode") 96 else 60,notes)
}

data class Frame(val sample: Int, val freq: Double, val level: Double, val confidence:Float = 1f)
class Detector {
    private val window = FloatArray(768)
    private val yin = Yin(RATE.toFloat(),window.size)
    private var end = 0
    fun add(block: ShortArray): Frame {
        val offset = window.size-HOP
        window.copyInto(window,0,HOP)
        var power = 0.0
        for (i in 0 until HOP) {
            val value = block[i]/32768f
            window[offset+i] = value
            power += value * value
        }
        end += HOP
        val rms = sqrt(power/HOP)
        val result = if (rms > .0015 && end >= window.size) yin.getPitch(window) else null
        val freq = result?.pitch?.toDouble() ?: 0.0
        return Frame(end - window.size/2,
            if (freq in 155.0..2700.0 && result != null && result.probability >= .78f) freq else 0.0, rms,result?.probability ?: 0f)
    }
}

data class Played(val first: Int, val end: Int, val pitch: Double)
data class Review(val pairs: List<Played?>, val extras: Int) {
    fun delta(index: Int, item: Note) = pairs[index]?.let { ((it.pitch - item.key)*100).roundToInt() }
}
private fun median(x: List<Double>) = x.sorted()[x.size/2]

// Detect before aligning. Silent frames and bow changes are independent of the score.
fun segment(frames: List<Frame>, ref: Int, splitDips: Boolean = true): List<Played> {
    if (frames.size < 6) return emptyList()
    val levels = frames.map { it.level }.sorted()
    val gate = max(.0015,levels[levels.size*9/10]*.035)
    val values = frames.map { if(it.freq > 0 && it.level >= gate) midi(it.freq,ref) else null }
    val result = mutableListOf<Played>()
    var group = mutableListOf<Int>()
    var key = -1
    fun flush() {
        // A brief transient must have a stable periodic component.
        if(group.size >= 5 && (group.size >= 9 || group.count {frames[it].confidence>=.9f}>=3)) {
            val trim = group.size/5
            val pitch = median(group.subList(trim,group.size-trim).map { values[it]!! })
            result += Played(max(0,frames[group.first()].sample), frames[group.last()].sample+HOP,pitch)
        }
        group = mutableListOf()
    }
    for (i in values.indices) {
        if(values[i]==null) continue
        val smooth = median(values.subList(max(0,i-2),min(values.size,i+3)).filterNotNull())
        val label = smooth.roundToInt()
        if (group.isNotEmpty()) {
            val gap = i-group.last()
            val dip = splitDips && group.size >= 7 && i>=4 && i+4<frames.size &&
                frames[i].level < .52*min(frames[i-4].level,frames[i+4].level)
            if (gap>4 || (label!=key && abs(smooth-key)>.55) || dip) flush()
        }
        if (group.isEmpty()) key=label
        group.add(i)
    }
    flush()
    return result
}

// Needleman–Wunsch with explicit insertions and omissions, as in the offline reference.
fun review(score: Score, frames: List<Frame>, ref: Int): Review {
    val notes = score.notes
    // For a legato study without consecutive equal pitches, require a real gap
    // before treating a level dip within a sustained note as another onset.
    val played = segment(frames,ref,notes.zipWithNext().any { (a,b) -> a.key==b.key })
    val cost = Array(notes.size+1) { i -> IntArray(played.size+1) { j -> i+j } }
    fun diff(i:Int,j:Int) = if (notes[i-1].key == played[j-1].pitch.roundToInt()) 0 else 1
    for(i in 1..notes.size) for(j in 1..played.size)
        cost[i][j] = minOf(cost[i-1][j]+1,cost[i][j-1]+1,cost[i-1][j-1]+diff(i,j))
    val matches = MutableList<Played?>(notes.size){null}
    var i=notes.size
    var j=played.size
    var extras=0
    while(i>0 || j>0) when {
        i>0 && j>0 && cost[i][j]==cost[i-1][j-1]+diff(i,j) -> matches[--i]=played[--j]
        j>0 && cost[i][j]==cost[i][j-1]+1 -> { extras++; j-- }
        else -> i--
    }
    return Review(matches,extras)
}
