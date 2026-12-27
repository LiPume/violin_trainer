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
    @Test fun inclusiveLimits() {
        for (sign in listOf(-1,1)) {
            assertTrue(inTune(5*sign,5))
            assertFalse(inTune(6*sign,5))
            assertTrue(inTune(10*sign,10))
            assertFalse(inTune(11*sign,10))
        }
    }

    @Test fun displayRejectsShortErrorsButFollowsAChange() {
        val meter=DisplayPitch()
        fun feed(hz:Double)=meter.update(Frame(0,hz,.1),442)
        repeat(10){feed(442.0)}
        repeat(2){assertEquals(69.0,feed(884.0)!!,1e-5)}
        repeat(5){feed(442.0)}
        repeat(2){feed(663.0)}
        assertEquals(76.0,feed(663.0)!!,.05)
        repeat(9){assertNotNull(feed(0.0))}
        assertNull(feed(0.0))
        repeat(5){feed(442.0)}
        repeat(30){feed(hz(69.08,442))}
        assertEquals(69.08,feed(hz(69.08,442))!!,.002)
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
        val raw=decode(files[0])
        val first=segment(raw,442)
        // Compare the same sustained middle second of each open string at the
        // same 25 Hz screen refresh rate. Changes are in cents, not accuracy.
        for (n in first.take(4)) {
            val meter=DisplayPitch()
            val points=raw.filter { it.sample in n.first..n.end && it.freq>0 }
            val shown=points.map { meter.update(it,442) }
            val ids=(4 until points.size step 2).filter {
                points[it].sample in (n.first+RATE/4)..(n.first+RATE*5/4)
            }
            fun jumps(p:List<Double>)=p.zipWithNext{a,b->100*abs(a-b)}.average()
            val old=ids.map { i -> points.subList(i-4,i+1).map { midi(it.freq,442) }.sorted()[2] }
            val now=ids.map { shown[it]!! }
            println("Meter ${name(n.pitch.roundToInt())}: ${jumps(old)} -> ${jumps(now)} cents per update")
            assertTrue(jumps(now)<=jumps(old))
        }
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
@Test fun harmonicLockRejectsUnrelatedTones() {
        fun test(freq:Double,noise:Double,key:Int):Double? {
            val det=Ensemble()
            val meter=DisplayPitch(true)
            var reading:Double?=null
            for(j in 0..30) {
                val block=ShortArray(HOP){i->
                    val t=2*PI*(j*HOP+i)/RATE
                    (5400*sin(t*freq)+3300*sin(t*freq*2)+2100*sin(t*freq*3)+10000*sin(t*noise)).toInt().toShort()
                }
                reading=meter.update(det.add(block,442,key),442)
            }
            return reading
        }
        assertNull(test(0.0,523.25,69))
        for(key in strings){
            val goal=hz(key+.16,442)
            assertEquals(key+.16,test(goal,523.25,key)!!,.04)
        }
    }

    @Test fun reviewPassageNeedsSeveralSupportedErrors(){
        val song=read("Ode")
        val none=Review(List(song.notes.size){null},0)
        assertNull(trouble(song,none,10*RATE))
        val matches=song.notes.mapIndexed{i,n->Played(i*RATE,(i+1)*RATE,n.key+if(i in 3..6).23 else .01)}
        val p=trouble(song,Review(matches,0),matches.size*RATE)!!
        assertEquals(3,p.index)
        assertEquals(6,p.last)
        assertTrue(p.from>=0&&p.to<=matches.size*RATE)
        assertNull(trouble(song,Review(matches.map{it.copy(pitch=it.pitch+12)},0),matches.size*RATE))
    }

    @Test fun importKeepsTimingAndRejectsExternalResources(){
        val xml="""<score-partwise><part><measure number="33"><attributes><divisions>4</divisions></attributes><note><rest/><duration>4</duration></note><note><pitch><step>G</step><octave>4</octave></pitch><duration>12</duration></note></measure></part></score-partwise>"""
        val bytes=java.io.ByteArrayOutputStream()
        java.util.zip.ZipOutputStream(bytes).use{
            it.putNextEntry(java.util.zip.ZipEntry("sheet.xml"))
            it.write(xml.toByteArray())
        }
        val song=importScore(readSheet(bytes.toByteArray().inputStream()),"sample")
        assertEquals(33,song.number(0))
        assertEquals(67,song.notes.single().key)
        assertEquals(1.0,song.notes.single().start,.001)
        assertTrue(runCatching{importScore("<!DOCTYPE a>"+xml,"bad")}.isFailure)
        assertTrue(runCatching{importScore(xml.replace("<rest/>","<chord/>"),"bad")}.isFailure)
    }

    @Test fun localMusicXmlSmokeTest(){
        val dir=System.getenv("LOCAL_SCORE_TESTS")?:return
        for(file in File(dir).listFiles().orEmpty().filter{it.extension=="musicxml"}){
            val song=importScore(readSheet(file.inputStream()),"test")
            println("XML ${song.firstBar} + ${song.widths.size} measures, ${song.notes.size} targets")
            assertTrue(song.notes.zipWithNext().all{(a,b)->a.start<b.start})
        }
    }
    @Test fun independentRepractice() {
        val piece=read("Ode").copy(firstBar=33)
        val drill=focused(piece,2,3,72)!!
        assertEquals(34,drill.number(0))
        assertEquals(0.0,drill.notes.first().start,.001)
        assertEquals(2,drill.widths.size)
        assertNull(focused(piece,8,4,72))
        val pairs=drill.notes.map {Played((it.start*RATE).toInt(),((it.start+it.length)*RATE).toInt(),it.key+.02)}
        assertEquals(100,rating(drill,Review(pairs,0)).intonation)
        assertEquals(100,rating(drill,Review(pairs,0)).rhythm)
        assertNull(rating(drill,Review(pairs,20)).intonation)
    }
}
