package com.lzx.violintrainer

import com.lzx.violintrainer.audio.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.Assume.assumeTrue
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.*

class MusicTest {
    private val root = if(File("app/src").exists()) File("app") else File(".")
    private fun read(id:String):Score {
        val file=if(id=="Ode")"ode_to_joy.csv" else "kreutzer.csv"
        return score(id,id,File(root,"src/main/assets/$file").readText())
    }

    @Test fun tuning() {
        assertEquals(69,target(midi(443.0,442),0))
        assertEquals(62,target(midi(440.0,442),62))
        assertEquals("F♯4",name(target(midi(372.0,442),-1)))
        assertEquals(0.0,midi(442.0,442)-69,0.0001)
        assertEquals(7.85,100*(midi(442.0,440)-69),.1)
        for(note in strings + listOf(58,66,71,85)) {
            val y=Detector()
            val f=hz(note.toDouble(),442)
            val tone=(0..9).map { block -> y.add(ShortArray(HOP){n->
                (10000*sin(2*PI*f*(block*HOP+n)/RATE)).toInt().toShort()
            }) }.last()
            assertEquals(note.toDouble(),midi(tone.freq,442),.05)
        }
    }
    @Test fun silence() {
        val y=Detector()
        val silent=List(50){y.add(ShortArray(HOP))}
        assertTrue(segment(silent,442).isEmpty())
        assertEquals(56,review(read("Ode"),silent,442).pairs.count { it==null })
    }
    @Test fun timeAndPitch() {
        val ode=read("Ode")
        assertEquals(56,ode.notes.size)
        assertEquals(64.0,ode.notes.sumOf{it.length},0.0)
        assertEquals(2.0,ode.notes.single {it.start==47.0}.length,0.0)
        assertEquals(listOf(32,32,24,4),listOf("A","B","C","D").map{read(it).notes.size})
        for(id in listOf("A","B","C","D","Ode")) {
            val song=read(id)
            var time=0
            val frames=song.notes.flatMap {note->
                List((note.length*50).toInt()) { Frame(time++*HOP,hz(note.key.toDouble(),442),.1) } +
                    List(6){Frame(time++*HOP,0.0,0.0)}
            }
            val r=review(song,frames,442)
            assertTrue(song.notes.indices.all {r.delta(it,song.notes[it])==0})
            assertEquals(0,r.extras)
        }
    }
    // Optional private fixture decoded locally. No user recording enters the APK.
    @Test fun recordedTakes() {
        val files=(1..3).map {File(root,"../demo/Demo$it.m4a")}
        assumeTrue(files.all{it.exists()} && System.getenv("CHECK_VIOLIN_DEMOS")=="1")
        fun decode(f:File):List<Frame> {
            val p=ProcessBuilder("ffmpeg","-loglevel","error","-i",f.absolutePath,
                "-ar","16000","-ac","1","-f","s16le","-").redirectError(ProcessBuilder.Redirect.INHERIT).start()
            val buf=ByteBuffer.wrap(p.inputStream.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
            assertEquals(0,p.waitFor())
            val y=Detector()
            return List(buf.remaining()/2/HOP){y.add(ShortArray(HOP){buf.short})}
        }
        val first=segment(decode(files[0]),442)
        println("Demo1: "+first.map {name(it.pitch.roundToInt())})
        val second=decode(files[1])
        val third=decode(files[2])
        fun stats(id:String, frames:List<Frame>):Int {
            val song=read(id)
            val r=review(song,frames,442)
            val match=song.notes.indices.count {abs(r.delta(it,song.notes[it])?:999)<50}
            println("$id $match/${song.notes.size}, extras=${r.extras}, "+r.pairs.map{it?.let{name(it.pitch.roundToInt())}})
            return match
        }
        val matches=mutableListOf(stats("Ode",second))
        // Hand-marked pauses in the single Demo3 recording, between separately bundled drills.
        listOf(0..10,11..21,22..36,37..53).forEachIndexed {i,range->
            matches.add(stats("ABCD"[i].toString(), third.filter{it.sample/RATE in range}))
        }
        assertTrue(matches.zip(listOf(47,26,26,20,3)).all{(m,min)->m>=min})
        assertEquals(strings,first.take(4).map {it.pitch.roundToInt()})
    }
}
