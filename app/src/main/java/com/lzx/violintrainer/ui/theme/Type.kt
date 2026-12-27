package com.lzx.violintrainer.ui.theme

import android.content.Context
import android.graphics.Typeface
import android.view.Gravity
import android.widget.TextView
import android.view.View

fun Context.dp(n:Int)=(n*resources.displayMetrics.density+.5f).toInt()
fun View.pad(h:Int,v:Int=h) = setPadding(context.dp(h),context.dp(v),context.dp(h),context.dp(v))
fun Context.label(value:String, size:Int=17, color:Int=Ink, bold:Boolean=false) =
    TextView(this).apply {
        text=value; textSize=size.toFloat(); setTextColor(color)
        gravity=Gravity.CENTER
        if(bold) typeface=Typeface.DEFAULT_BOLD
        includeFontPadding=false
    }
