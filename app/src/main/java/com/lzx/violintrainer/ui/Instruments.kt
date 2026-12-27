package com.lzx.violintrainer.ui

import android.content.Context
import android.graphics.*
import android.view.*
import com.lzx.violintrainer.audio.*
import com.lzx.violintrainer.ui.theme.*
import kotlin.math.*
import java.util.Locale

private val pale=Color.rgb(180,201,228)
private val low=Color.rgb(125,195,255)
private val high=Color.rgb(255,159,129)

class Dial(context: Context): View(context) {
    private val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign=Paint.Align.CENTER }
    private val trace=mutableListOf<Double?>()
    private var filter=DisplayPitch()
    private var tolerance=10
    private var reading:Double?=null
    private var ref=442
    private var mode=0
    private var listening=false
    private var lastTarget=-1
    private var ticks=0

    fun reset(a:Int,selection:Int,live:Boolean,limit:Int,rehearsal:Boolean) {
        ref=a;mode=selection;listening=live
        filter=DisplayPitch(rehearsal);tolerance=limit
        trace.clear();reading=null;lastTarget=-1
        invalidate()
    }
    fun feed(f:Frame) {
        reading=filter.update(f,ref)
        if(++ticks%2!=0)return
        val key=reading?.let {target(it,mode)}
        if(key!=null && key!=lastTarget) {trace.add(null);lastTarget=key}
        trace.add(reading?.let {(it-key!!)*100})
        while(trace.size>125)trace.removeAt(0)
        invalidate()
    }

    override fun onDraw(c:Canvas) {
        val scale=width/340f
        c.scale(scale,scale)
        val h=height/scale
        paint.shader=LinearGradient(0f,0f,340f,h,Color.rgb(28,56,96),Color.rgb(12,26,50),Shader.TileMode.CLAMP)
        c.drawRoundRect(0f,0f,340f,h,16f,16f,paint)
        paint.shader=null
        fun txt(value:String,y:Float,size:Float,color:Int=White,bold:Boolean=false,x:Float=170f) {
            paint.color=color;paint.textSize=size
            paint.typeface=if(bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            c.drawText(value,x,y,paint)
        }
        val pitch=reading
        val key=pitch?.let {target(it,mode)} ?: mode.takeIf{it>0}
        val cents=if(pitch!=null && key!=null)((pitch-key)*100).roundToInt() else null
        val tint=when {cents==null->pale; inTune(cents,tolerance)->Mint;cents<0->low;else->high}
        val cy=190f
        val bounds=RectF(25f,cy-145,315f,cy+145)
        paint.style=Paint.Style.STROKE; paint.strokeCap=Paint.Cap.ROUND
        paint.strokeWidth=5f
        paint.color=0x334E86C4
        c.drawArc(bounds,200f,140f,false,paint)
        paint.color=Mint
        val halfWidth=1.4f*tolerance
        c.drawArc(bounds,270f-halfWidth,2f*halfWidth,false,paint)
        paint.style=Paint.Style.FILL
        for(i in -25..25) {
            c.save(); c.rotate(i*2.8f,170f,cy)
            paint.color=if(abs(i)*2<=tolerance)Mint else if(i%5==0)pale else 0x666F91BC
            paint.strokeWidth=if(i%5==0)2f else 1f
            c.drawLine(170f,cy-131,170f,cy-if(i%5==0)119 else 126,paint)
            c.restore()
        }
        for(i in -2..2) {
            val a=i*35*PI/180
            txt(if(i>0) "+${i*25}" else "${i*25}",cy-(157*cos(a)).toFloat()+5,14f,
                if(i==0)Mint else pale,true,170+(157*sin(a)).toFloat())
        }
        if(cents!=null) {
            c.save();c.rotate(cents.coerceIn(-50,50)*1.4f,170f,cy)
            paint.color=tint
            c.drawCircle(170f,cy-145,6f,paint)
            paint.strokeWidth=3.5f
            c.drawLine(170f,cy-145,170f,cy-109,paint)
            c.restore()
        }
        val note=key?.let {name(it)} ?: "—"
        if(key!=null) {
            txt(note.dropLast(1),166f,99f,White,true,162f)
            val dx=paint.measureText(note.dropLast(1))/2
            txt(note.takeLast(1),164f,33f,pale,true,174f+dx)
        } else txt(note,144f,59f,White)
        val freq=if(pitch!=null) hz(pitch,ref) else key?.let {hz(it.toDouble(),ref)}
        txt(if(freq!=null) (if(pitch==null)"目标 " else "") + String.format(Locale.US,"%.1f Hz",freq)
            else if(listening) "请拉响琴弦" else "尚未开启",201f,20f,pale)
        val status=when {
            cents==null -> if(mode>0)"锁定 ${note}" else if(mode==0)"自动识弦" else "全音域"
            inTune(cents,tolerance) -> "已对准" + "   " + (if(cents>0)"+" else "") + "$cents 音分"
            cents<0 -> "偏低   ${-cents} 音分"
            else -> "偏高   $cents 音分"
        }
        txt(status,245f,27f,tint,true)
        contentDescription="$note $status"
        val y=(h+245)/2
        val size=(h-288)/2
        paint.strokeWidth=.9f
        for(i in -1..1) {
            paint.color=if(i==0)0x8065EDBF.toInt() else 0x334F82A9
            c.drawLine(21f,y+i*size,319f,y+i*size,paint)
        }
        for(i in 0..10) {
            paint.color=0x224F82A9
            c.drawLine(21+i*29.8f,y-size,21+i*29.8f,y+size,paint)
        }
        val path=Path()
        var move=true
        for((index,v) in trace.withIndex()) {
            if(v==null){move=true;continue}
            val x=318-(trace.size-1-index)*2.38f
            val py=y-v.toFloat().coerceIn(-50f,50f)*size/50
            if(move)path.moveTo(x,py) else path.lineTo(x,py)
            move=false
        }
        paint.style=Paint.Style.STROKE;paint.color=Mint;paint.strokeWidth=2.4f
        c.drawPath(path,paint);paint.style=Paint.Style.FILL
    }
}

class Staff(context:Context, private val score:Score, private val firstBar:Int,
            private val font:Typeface, private val listen:(Int)->Unit):View(context) {
    private val span=if(score.id=="Ode")2 else 1
    private val paint=Paint(Paint.ANTI_ALIAS_FLAG)
    private val indices=score.notes.indices.filter { score.notes[it].bar in firstBar until firstBar+span }
    var report:Review?=null
    var selected=-1
    private val positions=mutableMapOf<Int,Float>()
    init {
        contentDescription="第 $firstBar 小节"
        isClickable=true
    }
    fun contains(index:Int)=index in indices
    override fun onTouchEvent(event:MotionEvent):Boolean {
        if(event.action==MotionEvent.ACTION_UP && report!=null) {
            val x=event.x*342/width
            positions.minByOrNull { abs(it.value-x) }?.let { listen(it.key) }
            performClick()
        }
        return true
    }
    override fun performClick():Boolean {super.performClick();return true}
    override fun onDraw(c:Canvas) {
        c.scale(width/342f,width/342f)
        val custom=score.widths.isNotEmpty()
        if(custom)c.translate(0f,14f)
        val s=7f
        val mid=50f
        val left=if(span==2) 47f else 31f
        val bw=(337-left)/span
        fun line(x:Float,y:Float,x2:Float,y2:Float,w:Float=1f,color:Int=Ink) {
            paint.color=color;paint.strokeWidth=w;c.drawLine(x,y,x2,y2,paint)
        }
        fun glyph(char:String,x:Float,y:Float,color:Int=Ink) {
            paint.typeface=font;paint.color=color;paint.textSize=4*s
            paint.textAlign=Paint.Align.LEFT
            c.drawText(char,x,y,paint)
        }
        fun label(t:String,x:Float,y:Float,color:Int) {
            paint.typeface=Typeface.DEFAULT_BOLD;paint.color=color;paint.textSize=12f
            paint.textAlign=Paint.Align.CENTER;c.drawText(t,x,y,paint)
        }
        val active=score.notes.getOrNull(selected)
        fun at(note:Note):Float {
            if(custom){
                val count=indices.size
                val rank=indices.indexOfFirst {score.notes[it]===note}.coerceAtLeast(0)
                return 46f+280f*(.5f*rank/max(1,count)+.5f*((note.beat-1)/score.widths[firstBar-1]).toFloat())
            }
            val adjust=if(span==2)12f else 6f
            return left+(note.bar-firstBar)*bw+adjust+((note.beat-1)*(bw-adjust)/4).toFloat()
        }
        if(active!=null && contains(selected)) {
            paint.color=0x254587D6
            val x=at(active)
            c.drawRoundRect(x-9,15f,x+9,82f,6f,6f,paint)
        }
        for(i in -2..2)line(4f,mid+i*s,337f,mid+i*s,.8f)
        line(4f,36f,4f,64f)
        glyph("\uE050",6f,mid+s)
        if(span==2) {glyph("\uE262",28f,mid-2*s);glyph("\uE262",37f,mid-s/2)}
        for(k in 0 until span) {
            val x=left+k*bw
            label((score.firstBar-1+firstBar+k).toString(),if(k==0)10f else x+4,15f,Muted)
            line(x+bw,36f,x+bw,64f)
        }
        if(custom && indices.isEmpty())label("休止 / 延音",170f,22f,Muted)
        val beams=mutableMapOf<Int,MutableList<Pair<Float,Float>>>()
        for (i in indices) {
            val n=score.notes[i]
            val x=at(n)
            positions[i]=x
            val steps=if(custom)(n.key/12-5)*7+listOf(0,0,1,1,2,3,3,4,4,5,5,6)[n.key%12]-6 else when(n.key) {57->-8;62->-5;64->-4;66->-3;67->-2;69->-1
                71->0;72->1;74->2;76->3;77->4;79->5;else->0}
            val y=mid-steps*s/2
            val cents=report?.delta(i,n)
            val color=when {
                report==null -> if(selected==i) Blue else Ink
                cents==null || abs(cents)>50 -> Muted
                abs(cents)<=10 -> Green
                cents>0 -> Red
                else -> Blue
            }
            if(custom && steps>=6)for(j in 6..steps step 2)line(x-6,mid-j*s/2,x+6,mid-j*s/2)
            if(custom && n.key%12 in listOf(1,3,6,8,10))glyph("\uE262",x-12,y,color)
            if(steps<=-6)for(j in -6 downTo steps step 2)
                line(x-6,mid-j*s/2,x+6,mid-j*s/2)
            val tied=score.id=="Ode" && n.bar==12 && n.beat==4.0
            glyph(if(n.length>=2 && !tied)"\uE0A3" else "\uE0A4",x-4.1f,y,color)
            val up=steps<0
            val stem=x+(if(up)3.7f else -3.7f)
            val beam=!custom && n.length<=.5 && (span==1 || n.bar in 10..11)
            val end=if(beam) (if(up)34f else 71f) else if(up) min(mid,y-24) else y+24
            if(!custom || n.length<4)line(stem,y,stem,end,1f,color)
            if(beam) beams.getOrPut(n.bar*4+n.beat.toInt()){mutableListOf()}.add(stem to end)
            else if(custom && n.length<.99){
                val flag=when{ n.length<.24->if(up)"\uE244" else "\uE245";n.length<.49->if(up)"\uE242" else "\uE243";else->if(up)"\uE240" else "\uE241"}
                glyph(flag,stem-.4f,end,color)
            }
            else if(n.length==.5)glyph("\uE240",stem-.4f,end,color)
            if(n.length==1.5 || custom&&n.length in listOf(.375,.75,3.0))glyph("\uE1E7",x+6,if(steps%2==0)y-3.5f else y,color)
            if(tied || (score.id=="Ode" && n.bar==13 && n.beat==2.0)) {
                val start=if(tied)x else left+9
                if(!tied) {glyph("\uE0A4",start-4,y);line(start+3.7f,y,start+3.7f,y-24)}
                val path=Path()
                val length=if(tied)337f-start else -18f
                path.moveTo(start,y+6);path.quadTo(start+length*.3f,y+13,start+length,y+12)
                paint.style=Paint.Style.STROKE;paint.color=Blue;paint.strokeWidth=1.5f
                c.drawPath(path,paint);paint.style=Paint.Style.FILL
            }
            if(report!=null) {
                val t=if(cents==null || abs(cents)>50)"?" else if(cents>0)"+$cents" else "$cents"
                label(t,x.coerceIn(11f,330f),if(i%2==0)94f else 108f,color)
            }
        }
        for(group in beams.values) {
            val (x,y)=group.first()
            val tail=group.last().first
            val d=if(span==2)1f else -1f
            line(x,y+d,tail,y+d,3f)
            if(span==1) {
                val second=if(score.id=="C") group[1].first else x
                line(second,y-6,tail,y-6,3f)
            }
            if(score.id=="B") {
                val path=Path()
                path.moveTo(x+3,27f);path.quadTo((x+tail)/2,8f,tail+4,27f)
                paint.style=Paint.Style.STROKE;paint.color=Green;paint.strokeWidth=1.4f
                c.drawPath(path,paint);paint.style=Paint.Style.FILL
            }
        }
    }
}
