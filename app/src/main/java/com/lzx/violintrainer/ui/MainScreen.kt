package com.lzx.violintrainer.ui

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.view.*
import android.widget.*
import com.lzx.violintrainer.audio.*
import com.lzx.violintrainer.ui.theme.*
import java.util.concurrent.Executors
import kotlin.math.*

class MainScreen(private val host:Activity):LinearLayout(host) {
    private val prefs=host.getSharedPreferences("practice",Context.MODE_PRIVATE)
    private val input=AudioInputManager(host)
    private val output=Output()
    private val io=Executors.newSingleThreadExecutor()
    private val font=Typeface.createFromAsset(host.assets,"Bravura.otf")
    private fun asset(file:String)=host.assets.open(file).bufferedReader().use { it.readText() }
    private val scores=buildList<Score> {
        add(score("Ode","欢乐颂",asset("ode_to_joy.csv")))
        val drills=asset("kreutzer.csv")
        listOf("分弓","连弓","混合节奏","长音与揉弦").forEachIndexed { i,title ->
            add(score("ABCD"[i].toString(),"克莱采尔  ·  $title",drills))
        }
        imported().listFiles()?.filter{it.extension=="xml"}?.sortedBy{it.name}?.take(20)?.forEach{file->
            runCatching {importScore(file.readText(),file.nameWithoutExtension)}.getOrNull()?.let{add(it)}
        }
    }.toMutableList()
    private var tune=prefs.getInt("mode",0)
    private var rehearsal=prefs.getBoolean("rehearsal",false)
    private var tolerance=prefs.getInt("tolerance",10)
    private var ref=prefs.getInt("ref",442)
    private var page=0
    private var bpm=prefs.getInt("bpm",96)
    private var beats=prefs.getInt("beats",4)
    private var choice=prefs.getInt("score",0).coerceIn(scores.indices)
    private var drill:Score?=null
    private val song get()=drill?:scores[choice]
    private var speed=prefs.getInt(song.id,song.tempo)
    private var clickEnabled=prefs.getBoolean("guide",true)
    private var live=false
    private var metro=false
    private var running=false
    private var recording=false
    private var saving=false
    private var playing=false
    private var active=false
    private var closed=false
    private var token=0
    private var requesting=false
    private var afterPermission:(()->Unit)?=null
    private var reviewMode=false
    private var take:Take?=null
    private var report:Review?=null
    private val rowViews=mutableListOf<Staff>()
    private val dots=mutableListOf<TextView>()
    private var dial=Dial(host)
    private lateinit var scroll:ScrollView
    private lateinit var body:LinearLayout
    private lateinit var footer:LinearLayout
    private lateinit var status:TextView
    private var startStop:TextView?=null
    private var taps=mutableListOf<Long>()
    private var guideIndex=-1
    private val titles=listOf("调音器","节拍器","练习")
    private val maxWidth get()=min(504, (resources.displayMetrics.widthPixels/resources.displayMetrics.density).toInt())
    private val contentWidth get()=maxWidth-32

    init {
        orientation=VERTICAL;gravity=Gravity.CENTER_HORIZONTAL;setBackgroundColor(Paper)
    }

    private fun message(value:String)=Toast.makeText(host,value,Toast.LENGTH_SHORT).show()
    private fun save(key:String,value:Int) {prefs.edit().putInt(key,value).apply()}
    private fun awake(){ keepScreenOn=live||metro||recording||playing }
    fun resume(){
        active=true
        if(requesting)return
        if(page==0) live=input.hasPermission() && prefs.getBoolean("listen",true)
        show()
        afterPermission?.let {afterPermission=null;it()}
    }
    fun pause(){
        active=false
        if(recording)finishTake()
        stopSound()
    }
    fun close(){closed=true;input.close();output.close();io.shutdown()}
    private fun stopSound(){
        input.stopListening();output.stop()
        running=false;live=false;metro=false;playing=false;awake()
    }
    private fun requireMic(launch:()->Unit){
        if(input.hasPermission()) { launch();return }
        afterPermission=launch
        requesting=true
        host.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO),31)
    }
    fun permissionResult(){
        requesting=false
        if(!input.hasPermission()){
            afterPermission=null
            AlertDialog.Builder(host).setTitle("需要麦克风权限")
                .setMessage("调音和录音需要使用麦克风。你也可以直接看谱、使用节拍器。")
                .setNegativeButton("取消",null)
                .setPositiveButton("打开设置"){_,_->host.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:"+host.packageName)))}.show()
        }
        if(active)resume()
    }

    private fun settings(){
        if(recording||saving||playing)return
        val picker=NumberPicker(host).apply {minValue=400;maxValue=480;value=ref;wrapSelectorWheel=false}
        AlertDialog.Builder(host).setTitle("标准音 A4（Hz）").setView(picker)
            .setNegativeButton("取消",null).setNeutralButton("开源信息"){_,_->licenses()}
            .setPositiveButton("确定"){_,_->picker.clearFocus();ref=picker.value;save("ref",ref);show()}.show()
    }
    private fun licenses(){
        val names=arrayOf("TarsosDSP 2.6.0  ·  GPL v3","Bravura  ·  SIL OFL","乐谱来源")
        AlertDialog.Builder(host).setTitle("弦音").setItems(names){_,i->
            val txt=when(i){
                0->"Joren Six · github.com/JorenSix/TarsosDSP\n"+asset("TarsosDSP-LICENSE.txt")
                1->asset("Bravura-LICENSE.txt")
                else->"贝多芬《第九交响曲》终乐章主题，G. Grove，1882 年版第 44 页，谱例 35。\n\n克莱采尔《42 首练习曲》第 2 首，E. Singer 编订，G. Schirmer 1894 年版第 4 页。含弓法、节奏和长音改编。"
            }
            AlertDialog.Builder(host).setTitle(names[i]).setMessage(txt).setPositiveButton("关闭",null).show()
        }.show()
    }
    private fun tabs(){
        val bar=host.stack(true).apply {setBackgroundColor(White);pad(12,7)}
        titles.forEachIndexed {i,label->
            val on=i==page
            bar.cell(host.action(label,if(on)Navy else White,if(on)White else Muted,17) {
                if(i!=page && !recording && !saving) {
                    stopSound();page=i;reviewMode=false
                    if(page==0) live=input.hasPermission() && prefs.getBoolean("listen",true)
                    show()
                } else if(recording)message("请先结束录音")
            })
        }
        put(bar)
    }
    private fun show(){
        if(!active || closed)return
        token++
        removeAllViews()
        dots.clear();rowViews.clear();startStop=null
        val head=host.stack(true).apply {pad(17,9)}
        head.cell(host.label(titles[page],29,Ink,true).apply {gravity=Gravity.START or Gravity.CENTER_VERTICAL})
        if(page==0) {
            head.put(host.action("±$tolerance 音分",White,Blue,16) {
                val values=intArrayOf(10,5)
                AlertDialog.Builder(host).setTitle("调音判准范围")
                    .setSingleChoiceItems(arrayOf("日常    ±10 音分","精调    ±5 音分"),
                        values.indexOf(tolerance)) { dialog, which ->
                        tolerance=values[which]
                        save("tolerance",tolerance)
                        dialog.dismiss()
                        show()
                    }.setNegativeButton("取消",null).show()
            },w=92)
        }
        head.put(host.action("A4  $ref Hz",White,Navy,16){settings()},w=105,start=6)
        put(head,w=maxWidth)
        scroll=ScrollView(host).apply {isVerticalScrollBarEnabled=false}
        body=host.stack().apply {pad(16,4)}
        scroll.addView(body)
        put(scroll,0,maxWidth,1f)
        footer=host.stack().apply {pad(16,7)}
        put(footer,w=maxWidth)
        when(page){
            0->tuner()
            1->metronome()
            else->practice()
        }
        tabs()
        awake()
    }

    private fun tuner(){
        val row=host.stack(true)
        val choices=listOf(0,55,62,69,76,-1)
        for(i in choices){
            val on=tune==i
            row.cell(host.action(when(i){0->"自动";-1->"全音域";else->name(i).take(1)},
                if(on)Navy else White,if(on)White else Ink,16){
                if(playing){output.stop();playing=false}
                tune=i;save("mode",i);show()
            }.apply {contentDescription=when(i){0->"自动识别四弦";-1->"十二平均律，所有音";else->name(i)+" 弦"}},weight=if(i==-1)1.65f else if(i==0)1.22f else 1f,gap=4)
        }
        body.put(row)
        dial=Dial(host)
        input.calibration=ref;input.targetMode=tune;input.rehearsal=rehearsal
        dial.reset(ref,tune,live,tolerance,rehearsal)
        body.put(dial,h=(contentWidth*1.14).toInt(),top=10)
        body.put(host.action(if(rehearsal)"抗干扰   ·   已开启" else "抗干扰   ·   关闭",if(rehearsal)Green else White,if(rehearsal)White else Ink,17){
            rehearsal=!rehearsal
            prefs.edit().putBoolean("rehearsal",rehearsal).apply()
            input.stopListening();running=false;show()
        },top=10)
        val quick=host.stack(true).apply {background=host.panel(White,18,Stroke);pad(8)}
        quick.cell(host.action("−",Paper,Blue,25){changeTempo(bpm-1);show()},.8f)
        quick.cell(host.action("$bpm BPM",White,Navy,19){pickSpeed(false)},2f)
        quick.cell(host.action("+",Paper,Blue,23){changeTempo(bpm+1);show()},.8f)
        quick.cell(host.action(if(metro)"暂停" else "打拍",if(metro)Green else Navy){
            toggleMetro();show()
        },1.4f)
        body.put(quick,top=12)
        val controls=host.stack(true)
        val key=if(tune>0)tune else 69
        controls.cell(host.action(if(playing)"停止示范" else "听 "+name(key),White,Blue,18) {
            if(playing) {
                output.stop();playing=false;show()
            } else {
                metro=false;playing=true;show()
                output.reference(hz(key.toDouble(),ref)) {ok->
                    playing=false;show()
                    if(!ok)message("标准音播放失败")
                }
            }
        },1f,h=56)
        controls.cell(host.action(if(live)"停止调音" else "开始调音",if(live)Navy else Green,White,19){
            if(live) {
                input.stopListening();running=false;live=false
                prefs.edit().putBoolean("listen",false).apply();show()
            } else requireMic {
                prefs.edit().putBoolean("listen",true).apply();live=true;show()
            }
        },1.6f,h=56)
        footer.put(controls)
        if(live && !running) {
            running=true
            input.start(ref,bpm,false,{}, {if(!playing)dial.feed(it)}, {}, {
                running=false;live=false;show();message("麦克风无法启动，请检查权限或其他录音应用")
            })
        }
    }

    private fun changeTempo(n:Int){
        bpm=n.coerceIn(30,240);save("bpm",bpm)
        if(metro)startMetro()
    }
    private fun pickSpeed(practice:Boolean){
        if(recording||saving||playing)return
        val picker=NumberPicker(host).apply {
            minValue=30;maxValue=240;value=if(practice)speed else bpm;wrapSelectorWheel=false
        }
        AlertDialog.Builder(host).setTitle("每分钟拍数").setView(picker).setNegativeButton("取消",null)
            .setPositiveButton("确定"){_,_->
                picker.clearFocus()
                if(practice){speed=picker.value;if(drill==null)save(song.id,speed)}else changeTempo(picker.value)
                show()
            }.show()
    }
    private fun startMetro(){
        metro=true;awake()
        output.click(bpm,beats,{n->
            dots.forEachIndexed {i,v->v.background=host.panel(if(i==n%beats)if(i==0)Mint else White else 0x335A88BD,12)}
        },{metro=false;show();message("节拍器启动失败")})
    }
    private fun toggleMetro(){
        playing=false
        if(metro){output.stop();metro=false;awake()}else startMetro()
    }
    private fun metronome(){
        val panel=host.stack().apply {background=host.panel(Navy,24);pad(14,26)}
        val indicator=host.stack(true)
        repeat(beats){i->
            val v=host.label("",15).apply {background=host.panel(if(i==0)Mint else 0x335A88BD,12)}
            dots.add(v);indicator.cell(v,h=17)
        }
        panel.put(indicator)
        val digits=host.label(bpm.toString(),80,White,true).apply {setOnClickListener{pickSpeed(false)}}
        panel.put(digits,top=18)
        panel.put(host.label("BPM",18,Mint,true))
        val adjust=host.stack(true)
        adjust.put(host.action("−",0x304D719D,White,24){changeTempo(bpm-1);show()},w=52)
        adjust.cell(SeekBar(host).apply {
            max=210;progress=bpm-30
            progressTintList=android.content.res.ColorStateList.valueOf(Mint)
            thumbTintList=progressTintList
            contentDescription="调节速度"
            setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
                override fun onStartTrackingTouch(bar:SeekBar){}
                override fun onProgressChanged(bar:SeekBar,v:Int,user:Boolean){digits.text=(v+30).toString()}
                override fun onStopTrackingTouch(bar:SeekBar){changeTempo(bar.progress+30)}
            })
        })
        adjust.put(host.action("+",0x304D719D,White,24){changeTempo(bpm+1);show()},w=52)
        panel.put(adjust,top=17)
        body.put(panel)
        val types=host.stack(true)
        for(n in listOf(2,3,4,5,6)) types.cell(host.action("$n/4",if(n==beats)Navy else White,
            if(n==beats)White else Navy,17){beats=n;save("beats",n);if(metro)startMetro();show()})
        body.put(types,top=16)
        val tap=host.action("点按测速",White,Blue,18) {
            val time=SystemClock.elapsedRealtime()
            if(taps.isNotEmpty() && time-taps.last()>2100)taps.clear()
            taps.add(time)
            if(taps.size>6)taps.removeAt(0)
            if(taps.size>=2) {
                val elapsed=time-taps.first()
                if(elapsed>0){changeTempo((60000.0*(taps.size-1)/elapsed).roundToInt());show()}
            } else message("跟着速度再点几下")
        }
        body.put(tap,h=64,top=14)
        footer.put(host.action(if(metro)"暂停" else "开始打拍",Green,White,19){toggleMetro();show()},h=56)
    }
private fun imported()=java.io.File(host.noBackupFilesDir,"library").apply{mkdirs()}
    fun received(uri:Uri){
        io.execute {
            val parsed=runCatching{
                val stream=host.contentResolver.openInputStream(uri)?:error("读取失败")
                val data=readSheet(stream)
                val id="user"+System.currentTimeMillis()
                val result=importScore(data,id)
                val folder=imported()
                require((folder.list()?.size?:0)<20)
                java.io.File(folder,id+".xml").writeText(data)
                result
            }
            post{
                if(closed)return@post
                val item=parsed.getOrNull()
                if(item==null){message("导入失败，请使用单声部 MusicXML，最多保留 20 首");return@post}
                scores.add(item)
                if(recording||saving)return@post
                stopSound();page=2;drill=null;choice=scores.lastIndex;save("score",choice)
                speed=item.tempo;reviewMode=false;take=null;report=null;show()
                message(if(item.notes.any{it.key<55})"已导入，有低于 G3 的音，请回电脑校对" else "已导入 "+item.title+" · "+item.notes.size+" 个音")
            }
        }
    }
    private fun journal(){
        val picker=DatePicker(host)
        val log=host.label("",16,Ink).apply {pad(10)}
        val note=EditText(host).apply{hint="今天练了什么？";maxLines=3}
        fun key()="day-"+java.time.LocalDate.of(picker.year,picker.month+1,picker.dayOfMonth)
        fun refresh(){
            log.text=prefs.getString(key(),"当天没有练习记录")
            note.setText(prefs.getString(key()+"-note",""))
        }
        var old=key()
        picker.setOnDateChangedListener{_,_,_,_->
            prefs.edit().putString(old+"-note",note.text.toString()).apply()
            old=key();refresh()
        }
        refresh()
        val panel=host.stack().apply {put(picker);put(log);put(note)}
        AlertDialog.Builder(host).setTitle("练习日历").setView(ScrollView(host).apply{addView(panel)})
            .setPositiveButton("保存"){_,_->prefs.edit().putString(key()+"-note",note.text.toString()).apply()}
            .setNeutralButton("清空当天"){_,_->prefs.edit().remove(key()).remove(key()+"-note").apply()}.show()
    }

    private fun loop(p:Passage){
        val saved=take?:return
        val here=token
        val seq=++repeatToken
        playing=true;awake();startStop?.text="停止循环";focusNote(p.index)
        status.text="第 ${song.number(p.index)}–${song.number(p.last)} 小节 · 循环回听"
        output.replay(saved.samples,p.from,p.to){ok->
            if(!ok)playEnded()
            else postDelayed({if(playing&&active&&here==token&&repeatToken==seq)loop(p)},400)
        }
    }

    private fun startRange(first:Int,last:Int,slow:Boolean){
        val original=scores[choice]
        val bpm=if(slow)max(30,(speed*.75).roundToInt()) else speed
        val sub=focused(original,first,last,bpm)
        if(sub==null){message("请选择包含音符的连续小节");return}
        stopSound()
        drill=sub;take=null;report=null;reviewMode=false;speed=bpm
        show()
    }
    private fun chooseRange(){
        if(saving||recording||playing)return
        val original=scores[choice]
        val low=original.firstBar
        val high=low+max(original.notes.last().bar,original.widths.size)-1
        val a=NumberPicker(host).apply{minValue=low;maxValue=high;value=low;wrapSelectorWheel=false}
        val b=NumberPicker(host).apply{minValue=low;maxValue=high;value=min(high,low+3);wrapSelectorWheel=false}
        val box=host.stack(true).apply {put(a,w=108);put(host.label("至"),w=44);put(b,w=108)}
        AlertDialog.Builder(host).setTitle("分段练习 · 起止小节").setView(box)
            .setPositiveButton("开始"){_,_->a.clearFocus();b.clearFocus();startRange(a.value-low+1,b.value-low+1,false)}
            .setNegativeButton("取消",null).show()
    }

    private fun practice(){
        val here=token
        val selected=song
        val title=host.action(selected.title+"   ▾",White,Navy,20) {
            if(!recording && !saving) {
                AlertDialog.Builder(host).setTitle("选择乐谱")
                    .setItems(scores.map{it.title}.toTypedArray()){_,index->
                        stopSound()
                        drill=null;choice=index;save("score",choice);speed=prefs.getInt(song.id,song.tempo)
                        take=null;report=null;reviewMode=false;show()
                    }.show()
            }
        }
        body.put(title,h=54)
        if(drill!=null){
            body.put(host.action("返回全曲 · 此段录音只在本次保留",White,Blue,16){
                if(!recording&&!saving){
                    stopSound();drill=null;take=null;report=null;reviewMode=false
                    speed=prefs.getInt(song.id,song.tempo);show()
                }
            },top=8)
        }else if(!reviewMode){
            val manage=host.stack(true)
            manage.cell(host.action("导入乐谱",White,Blue,16){
                if(!saving&&!recording)host.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply{
                    addCategory(Intent.CATEGORY_OPENABLE);type="*/*"
                },52)
            })
            manage.cell(host.action("练习日历",White,Navy,16){if(!saving&&!recording)journal()})
            manage.cell(host.action("选小节",White,Navy,16){chooseRange()},.8f)
            if(selected.widths.isNotEmpty())manage.cell(host.action("移除",White,Red,16){
                if(!saving&&!recording)AlertDialog.Builder(host).setMessage("移除这份乐谱和对应录音？")
                    .setNegativeButton("取消",null).setPositiveButton("移除"){_,_->
                        stopSound();java.io.File(imported(),selected.id+".xml").delete()
                        io.execute {TakeStore(host,selected).delete()}
                        scores.removeAt(choice);choice=0;save("score",0);take=null;report=null;speed=prefs.getInt(song.id,song.tempo);show()
                    }.show()
            },.65f)
            body.put(manage,top=8)
        }
        if(reviewMode&&rating(selected,report!!).intonation!=null) trouble(selected,report!!,take!!.samples.size)?.let{p->
            body.put(host.action("循环听偏差集中段   ·   第 ${selected.number(p.index)}–${selected.number(p.last)} 小节",Navy,White,16){
                if(playing){output.stop();playEnded()}else loop(p)
            },h=52,top=10)
            if(drill==null)body.put(host.action("抽出这段慢练 · "+max(30,(speed*.75).roundToInt())+" BPM",White,Blue,17){
                startRange(selected.notes[p.index].bar,selected.notes[p.last].bar,true)
            },top=6)
        }
        val controls=host.stack(true)
        if(!reviewMode) {
            controls.cell(host.action("$speed BPM",White,Blue){pickSpeed(true)})
            controls.cell(host.action(if(clickEnabled)"节拍开" else "节拍关",if(clickEnabled)Navy else White,
                if(clickEnabled)White else Ink){
                if(!recording&&!saving){
                    clickEnabled=!clickEnabled
                    prefs.edit().putBoolean("guide",clickEnabled).apply()
                    show()
                }
            })
            body.put(controls,top=10)
        }
        val paper=host.stack().apply{background=host.panel(White,18,Stroke);pad(6,9)}
        val step=if(selected.id=="Ode")2 else 1
        if(selected.id=="D")paper.put(host.label("第一小节不揉弦，第二小节自然揉弦",16,Muted))
        for(bar in 1..max(selected.widths.size,selected.notes.last().bar) step step) {
            val staff=Staff(host,selected,bar,font){index->replay(index)}
            if(reviewMode)staff.report=report
            rowViews.add(staff)
            paper.put(staff,h=((contentWidth-12)*(if(selected.widths.isNotEmpty()) .43 else if(reviewMode) .34 else .25)).roundToInt())
        }
        body.put(paper,top=12)
        status=host.label("",16,Muted,true)
        footer.put(status)
        if(reviewMode) {
            val result=report!!
            val grade=rating(selected,result)
            status.text=(grade.intonation?.let{"音准 $it 分"}?:"匹配不足，暂不评分")+
                (grade.rhythm?.let{"  ·  节奏 $it%"}?:"")+"  ·  匹配 "+grade.matched+"/"+selected.notes.size
            body.put(host.label("蓝色偏低    绿色 ±10 音分内    红色偏高",16,Ink),top=14)
            body.put(host.label("点音符回听    ? 表示待确认",16,Muted),top=9)
            if(result.extras>0)body.put(host.label("另有 ${result.extras} 段未匹配",16,Muted),top=8)
            body.put(host.action("删除本次录音",Paper,Red){
                AlertDialog.Builder(host).setTitle("删除这段录音及复盘？")
                    .setNegativeButton("取消",null).setPositiveButton("删除"){_,_->
                        stopSound();reviewMode=false;report=null;take=null
                        io.execute {TakeStore(host,selected).delete()}
                        show()
                    }.show()
            },top=10)
            val row=host.stack(true)
            row.cell(host.action("返回乐谱",White,Navy){stopSound();reviewMode=false;show()})
            startStop=host.action("播放录音",Green){
                if(playing) {output.stop();playEnded()} else replay(null)
            }
            row.cell(startStop!!)
            footer.put(row,top=8)
        } else {
            status.text=when {
                saving -> "正在复盘…"
                clickEnabled -> "预备四拍 · 建议戴耳机"
                else -> "自由速度 · 录音后按完成"
            }
            val row=host.stack(true)
            val previous=host.action("上次复盘",White,Navy){
                if(take!=null && !recording && !saving){reviewMode=true;show()}
            }
            previous.visibility=if(take!=null&&!saving) VISIBLE else GONE
            row.cell(previous)
            startStop=host.action("开始录音",Green,White,19){
                if(recording)finishTake()
                else if(!saving)requireMic {
                    if(take==null)beginTake()
                    else AlertDialog.Builder(host).setTitle("完成后替换本曲上次录音？")
                        .setNegativeButton("取消",null).setPositiveButton("开始"){_,_->beginTake()}.show()
                }
            }
            row.cell(startStop!!,1.45f,h=54)
            footer.put(row,top=8)
            if(take==null && !saving && drill==null) {
                val start=startStop!!
                start.isEnabled=false
                io.execute {
                    val saved=TakeStore(host,selected).read()
                    val result=saved?.let {review(selected,it.frames,it.ref)}
                    post {if(here==token && !recording && !saving && !closed) {
                        start.isEnabled=true
                        if(saved!=null){take=saved;report=result;previous.visibility=VISIBLE}
                    }}
                }
            }
        }
    }
    private fun focusNote(i:Int){
        if(i==guideIndex && i>=0)return
        guideIndex=i
        rowViews.forEach { row->
            row.selected=i;row.invalidate()
            if(row.contains(i) && recording) {
                val top=(row.parent as View).top+row.top
                if(top<scroll.scrollY || top+row.height>scroll.scrollY+scroll.height)
                    scroll.smoothScrollTo(0,(top-host.dp(12)).coerceAtLeast(0))
            }
        }
    }
    private var repeatToken=0
    private fun playEnded(){
        repeatToken++
        playing=false;awake()
        startStop?.text="播放录音"
        focusNote(-1)
    }
    private fun replay(index:Int?){
        val saved=take?:return
        val item=index?.let {report?.pairs?.get(it)}
        if(index!=null && item==null){message("这处没有可靠的录音匹配");return}
        val from=item?.let {max(0,it.first-RATE/10)}?:0
        val to=item?.let {min(saved.samples.size,it.end+RATE/6)}?:saved.samples.size
        playing=true;awake();startStop?.text="停止播放"
        focusNote(index?:-1)
        if(index!=null && item!=null) {
            val n=song.notes[index]
            val delta=report!!.delta(index,n)!!
            status.text="第 ${song.number(index)} 小节  ${name(n.key)}   "+if(abs(delta)>50)"待确认"
                else (if(delta>0)"+" else "")+"$delta 音分"
        }
        output.replay(saved.samples,from,to) {ok->
            playEnded()
            if(!ok)message("无法播放录音")
        }
    }
    private fun beginTake(){
        if(!active||recording||saving)return
        recording=true;awake();guideIndex=-1
        status.announceForAccessibility("开始录音")
        startStop?.apply{text="完成录音";background=host.panel(Red,15)}
        status.text="准备录音…"
        scroll.scrollTo(0,0)
        val selected=song
        val button=startStop
        input.start(ref,speed,true,{
            if(clickEnabled)output.click(speed,if(selected.pulseCount==4)4 else 1,{}, {message("节拍播放失败，仍在录音")})
        },{ f->
            val sec=max(0.0,f.sample.toDouble()/RATE)
            val beat=sec*speed/60-4
            if(clickEnabled && beat<0)status.text="预备   ${ceil(-beat).toInt()}"
            else {
                if(clickEnabled)focusNote(selected.notes.indexOfLast { it.start<=beat })
                val s=sec.toInt()
                val duration="%02d:%02d".format(s/60,s%60)
                status.text=if(clickEnabled && beat>=selected.notes.last().start+selected.notes.last().length)
                    "谱面结束 · 可完成录音" else "录音中   $duration"
            }
        },{ saved->
            if(closed || (startStop!==button && !saving))return@start
            output.stop()
            recording=false;saving=true;awake()
            val offset=if(clickEnabled) (4.0*60/saved.bpm*RATE).toInt()-RATE/8 else 0
            val analysis=saved.frames.map { if(it.sample<offset)it.copy(freq=0.0) else it }
            val data=saved.copy(frames=analysis)
            io.execute {
                val result=review(selected,analysis,saved.ref)
                val valid=result.pairs.any {it!=null}
                val written=valid && (selected.id=="drill" || runCatching {TakeStore(host,selected).write(data)}.isSuccess)
                post {
                    if(!closed) {
                        saving=false
                        if(valid) {
                            val day="day-"+java.time.LocalDate.now()
                            val entry=java.time.LocalTime.now().toString().take(5)+"  "+(if(selected.id=="drill")scores[choice].title+" " else "")+selected.title+"  "+data.samples.size/RATE+" 秒"
                            prefs.edit().putString(day,((prefs.getString(day,"").orEmpty()+"\n"+entry).trim()).takeLast(3000)).apply()
                            take=data;report=result;reviewMode=true
                            if(!written)message("保存失败，本次只能临时回听")
                        } else message("未检测到稳定琴音，保留原录音")
                        show()
                    }
                }
            }
        },{
            if(closed)return@start
            recording=false;saving=false;output.stop();show();message("无法录音，请检查麦克风")
        })
    }
    private fun finishTake(){
        output.stop();input.stopListening();recording=false;saving=true
        status.text="正在复盘…";startStop?.isEnabled=false;awake()
    }
}
