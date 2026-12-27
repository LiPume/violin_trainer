package com.lzx.violintrainer.audio

import kotlin.math.*

/** Monophonic display candidate from competing harmonic series. Never quantize
 * to a scale: the selected string constrains the search, not the measured cents. */
class Ensemble {
    private val size=2048
    private val samples=DoubleArray(1024)
    private val window=DoubleArray(samples.size){.5-.5*cos(2*PI*it/(samples.size-1))}
    private val re=DoubleArray(size)
    private val im=DoubleArray(size)
    private val mag=DoubleArray(size/2)
    private val co=DoubleArray(size/2){cos(2*PI*it/size)}
    private val si=DoubleArray(size/2){-sin(2*PI*it/size)}
    private val bin=RATE.toDouble()/size
    private var pos=0
    private var previous=0.0
    private var lastMode=Int.MIN_VALUE
    private var lost=0
    private fun spectrum(){
        im.fill(0.0)
        for(i in re.indices)re[Integer.reverse(i) ushr 21]=if(i<samples.size)samples[i]*window[i] else 0.0
        var len=2
        while(len<=size){
            val half=len/2
            for(start in 0 until size step len)for(j in 0 until half){
                val a=start+j;val b=a+half;val k=j*(size/len)
                val x=re[b]*co[k]-im[b]*si[k];val y=im[b]*co[k]+re[b]*si[k]
                re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y
            }
            len*=2
        }
        for(i in mag.indices)mag[i]=sqrt(re[i]*re[i]+im[i]*im[i])
    }
    private fun peak(k:Int):Double {
        val a=ln(mag[k-1]+1e-8); val b=ln(mag[k]+1e-8);val c=ln(mag[k+1]+1e-8)
        return bin*(k+(.5*(a-c)/(a-2*b+c)).coerceIn(-.5,.5))
    }
    fun add(block:ShortArray,ref:Int,mode:Int):Frame {
        if(mode!=lastMode){previous=0.0;lastMode=mode}
        val shift=samples.size-HOP
        samples.copyInto(samples,0,HOP)
        var power=0.0
        for(i in 0 until HOP){
            val v=block[i]/32768.0;samples[shift+i]=v;power+=v*v
        }
        pos+=HOP
        val level=sqrt(power/HOP)
        fun blank():Frame {
            if(++lost>=6)previous=0.0
            return Frame(pos-512,0.0,level,0f)
        }
        if(pos<samples.size||level<.0015)return blank()
        spectrum()
        var top=.001
        for(k in 20..820)top=max(top,mag[k])
        var best=0.0;var runner=0.0;var freq=0.0
        val lock=if(mode>0)hz(mode.toDouble(),ref) else 0.0
        for(k in 22..330){
            if(mag[k]<.09*top||mag[k]<=mag[k-1]||mag[k]<mag[k+1])continue
            val f=peak(k)
            if(lock>0 && abs(1200*log2(f/lock))>110)continue
            if(mode==0 && abs(midi(f,ref)-target(midi(f,ref),0))>1.1)continue
            var weight=mag[k]/top;var sum=weight*f
            var quality=weight;var count=0;var odd=false
            for(h in 2..6){
                val center=(h*f/bin).roundToInt()
                if(center>mag.size-6)break
                val radius=min(4,1+h/2)
                var j=center
                for(i in center-radius..center+radius)if(mag[i]>mag[j])j=i
                if(mag[j]<top*.075 || mag[j]<mag[j-1] || mag[j]<mag[j+1])continue
                val part=peak(j)/h
                if(abs(part-f)>max(2.8,f*.010))continue
                val w=min(mag[j]/top,1.6*mag[k]/top)
                quality+=w/sqrt(h.toDouble())+.09
                weight+=w;sum+=w*part;count++
                if(h%2==1)odd=true
            }
            if(count==0 && mag[k]<.80*top)continue
            if(count==1 && !odd && mag[k]<.25*top)continue
            if(quality<.42)continue
            if(previous>0&&abs(1200*log2(f/previous))<62)quality*=1.35
            if(quality>best){runner=best;best=quality;freq=sum/weight}
            else runner=max(runner,quality)
        }
        if(best==0.0||runner>.89*best)return blank()
        previous=freq;lost=0
        return Frame(pos-512,freq,level,1f)
    }
}
