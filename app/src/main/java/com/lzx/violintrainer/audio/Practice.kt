package com.lzx.violintrainer.audio

import java.io.StringReader
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.*
import org.xml.sax.helpers.DefaultHandler
import kotlin.math.*

/** Import a single line, preserving rests in the playback clock. No external resources. */
fun importScore(data:String,id:String):Score {
    require(data.length in 1..2_000_000 && !data.contains("<!DOCTYPE",true) &&
        !data.contains("<!ENTITY",true) && '\u0000' !in data)
    val notes=mutableListOf<Note>()
    val bars=mutableListOf<Double>()
    var title="导入练习"
    var divisions=1
    var beats=4
    var unit=4
    var elapsed=0.0
    var cursor=0.0
    var parts=0
    var firstBar=1
    var depth=0
    var duration=0
    var step=-1
    var octave=-1
    var alter=0
    var rest=false
    var tied=false
    var inNote=false
    var inBar=false
    var pulse=0
    val text=StringBuilder()
    val handler=object:DefaultHandler(){
        override fun resolveEntity(publicId:String?,systemId:String?):InputSource=throw SAXException("External reference")
        override fun startElement(uri:String?,local:String?,q:String,a:Attributes){
            require(++depth<=32)
            if(depth==1)require(q=="score-partwise")
            text.clear()
            when(q){
                "part"->require(++parts==1)
                "measure"->{require(parts==1&&!inBar&&bars.size<300);cursor=0.0;inBar=true
                    if(bars.isEmpty())firstBar=a.getValue("number")?.toIntOrNull()?.coerceIn(0,9999)?:1}
                "note"->{require(inBar&&!inNote);inNote=true;step=-1;octave=-1;alter=0;duration=0;rest=false;tied=false}
                "backup","chord","grace","forward","transpose"->error("仅支持单声部实音谱")
                "rest"->rest=true
                "tie"->if(a.getValue("type")=="stop")tied=true
            }
        }
        override fun characters(c:CharArray,start:Int,length:Int){text.append(c,start,length)}
        override fun endElement(uri:String?,local:String?,q:String){
            depth--
            val t=text.toString().trim()
            when(q){
                "work-title","movement-title"->if(t.isNotEmpty()) title=t.replace(Regex("\\s+")," ").take(48)
                "divisions"->divisions=t.toInt().also{require(it in 1..100000)}
                "beats"->beats=t.toInt().also{require(it in 1..32)}
                "beat-type"->unit=t.toInt().also{require(it in listOf(1,2,4,8,16,32))}
                "step"->if(inNote)step=listOf("C","D","E","F","G","A","B").indexOf(t)
                "alter"->if(inNote)alter=t.toInt().also{require(it in -2..2)}
                "octave"->if(inNote)octave=t.toInt().also{require(it in 2..7)}
                "duration"->if(inNote)duration=t.toInt()
                "note"->{
                    inNote=false
                    val len=duration.toDouble()/divisions
                    require(len in .025..64.0)
                    if(!rest){
                        require(step>=0&&octave>=0&&notes.size<1600)
                        val key=(octave+1)*12+listOf(0,2,4,5,7,9,11)[step]+alter
                        require(key in 52..100)
                        val prior=notes.lastOrNull()
                        if(tied&&prior!=null&&prior.key==key&&abs(prior.start+prior.length-elapsed-cursor)<.001)
                            notes[notes.lastIndex]=prior.copy(length=prior.length+len)
                        else notes+=Note(bars.size+1,cursor+1,len,key,elapsed+cursor)
                    }
                    cursor+=len
                }
                "measure"->{
                    val expected=beats*4.0/unit
                    val width=if(cursor>0)cursor else expected
                    require(width<=64)
                    bars+=width;elapsed+=width;inBar=false
                    val p=if(expected%1==0.0&&expected in 2.0..8.0)expected.toInt() else 1
                    pulse=if(pulse==0||pulse==p)p else 1
                }
            }
            text.clear()
        }
    }
    val parser=SAXParserFactory.newInstance().newSAXParser()
    parser.parse(InputSource(StringReader(data)),handler)
    require(notes.isNotEmpty()&&bars.isNotEmpty())
    return Score(id,title,96,notes,bars,pulse,firstBar)
}

data class Passage(val from:Int,val to:Int,val index:Int,val last:Int)

// Rank clusters of repeated deviations, not omissions, wrong octaves or one extreme outlier.
fun trouble(score:Score,r:Review,size:Int):Passage? {
    val good=score.notes.indices.filter{abs(r.delta(it,score.notes[it])?:999)<=50}
    var best=0.0
    var range:Passage?=null
    for((i,k) in good.withIndex()){
        val first=r.pairs[k]!!.first
        var loss=0.0
        var bad=0
        var end=first
        for(j in i until good.size){
            val n=good[j]
            val v=r.pairs[n]!!
            if(v.first-first>RATE*6||v.first-end>RATE*2)break
            end=v.end
            val cents=abs(r.delta(n,score.notes[n])!!)
            if(cents>10){bad++;loss+=min(25,cents-10)}
            if(j-i<2||bad<2)continue
            val rank=loss/sqrt((j-i+1).toDouble())
            if(rank>best){
                best=rank
                range=Passage(max(0,first-RATE*3/4),min(size,min(end,first+RATE*8)+RATE*3/4),k,n)
            }
        }
    }
    return range
}

/** Accept a plain MusicXML file or a single-score Audiveris MXL. No zip entry
 * is extracted to disk. Bound total expanded bytes including metadata. */
fun readSheet(stream:java.io.InputStream):String=stream.buffered().use { src ->
    var remaining=2_000_000
    fun read(input:java.io.InputStream):String {
        val buf=ByteArray(8192)
        val out=java.io.ByteArrayOutputStream()
        while(true){
            val count=input.read(buf)
            if(count<0)break
            remaining-=count;require(remaining>=0)
            out.write(buf,0,count)
        }
        return out.toString("UTF-8")
    }
    src.mark(4)
    val zipped=src.read()==80 && src.read()==75
    src.reset()
    val xml=if(!zipped)read(src) else java.util.zip.ZipInputStream(src).use { zip->
        var body:String?=null
        var entries=0
        while(true){
            val entry=zip.nextEntry?:break
            require(++entries<=48)
            val text=read(zip)
            if(!entry.name.startsWith("META-INF/") && text.contains("<score-partwise")){
                require(body==null);body=text
            }
        }
        requireNotNull(body)
    }
    // Remove an external MusicXML declaration before parsing. Internal subsets
    // and any remaining DOCTYPE or ENTITY are rejected by importScore.
    xml.removePrefix("\uFEFF").replace(Regex("""<!DOCTYPE\s+score-partwise\s+(?:PUBLIC|SYSTEM)\s+[^\[<>]+>"""),"")
}

data class Rating(val matched:Int,val intonation:Int?,val rhythm:Int?)

fun rating(score:Score,r:Review):Rating {
    val matched=score.notes.indices.filter{abs(r.delta(it,score.notes[it])?:999)<=50}
    if(matched.size<.65*max(score.notes.size,r.pairs.count{it!=null}+r.extras))
        return Rating(matched.size,null,null)
    val tuned=matched.count {abs(r.delta(it,score.notes[it])!!)<=10}
    val ratios=matched.zipWithNext().mapNotNull{(a,b)->
        val beats=score.notes[b].start-score.notes[a].start
        if(beats<=0 || beats>3)null else (r.pairs[b]!!.first-r.pairs[a]!!.first)/beats
    }.sorted()
    val rhythm=if(ratios.size<4)null else {
        val base=ratios[ratios.size/2]
        (100.0*ratios.count{abs(it-base)<=base*.2}/ratios.size).roundToInt()
    }
    return Rating(matched.size,(100.0*tuned/matched.size).roundToInt(),rhythm)
}

fun focused(score:Score,first:Int,last:Int,bpm:Int):Score? {
    val widths=score.widths.ifEmpty{List(score.notes.last().bar){4.0}}
    if(first<1||last>widths.size||first>last)return null
    val offset=widths.take(first-1).sum()
    val part=score.notes.filter{it.bar in first..last}.map{
        it.copy(bar=it.bar-first+1,start=it.start-offset)
    }
    if(part.isEmpty())return null
    return Score("drill","第 "+(score.firstBar+first-1)+"–"+(score.firstBar+last-1)+" 小节",
        bpm,part,widths.subList(first-1,last),score.pulseCount,score.firstBar+first-1)
}
