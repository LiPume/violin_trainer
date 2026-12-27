package com.lzx.violintrainer.ui.theme

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.View
import android.widget.LinearLayout

fun Context.panel(fill: Int, radius: Int = 16, edge: Int = 0) = GradientDrawable().apply {
    cornerRadius = dp(radius).toFloat()
    setColor(fill)
    if (edge != 0) setStroke(dp(1), edge)
}

fun Context.action(
    title: String,
    fill: Int = Navy,
    fg: Int = White,
    size: Int = 16,
    edge: Int = 0,
    radius: Int = 13,
    click: () -> Unit
) = label(title, size, fg, true).apply {
    background = RippleDrawable(
        ColorStateList.valueOf(0x243B82F6),
        panel(fill, radius, edge),
        panel(White, radius)
    )
    minimumHeight = dp(46)
    pad(8, 6)
    isFocusable = true
    setOnClickListener { click() }
}

fun Context.stack(horizontal: Boolean = false) = LinearLayout(this).apply {
    orientation = if (horizontal) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
    gravity = android.view.Gravity.CENTER
}

fun LinearLayout.put(
    view: View,
    h: Int = -2,
    w: Int = -1,
    weight: Float = 0f,
    top: Int = 0,
    start: Int = 0
) {
    val lp = LinearLayout.LayoutParams(
        if (w < 0) w else context.dp(w),
        if (h < 0) h else context.dp(h),
        weight
    )
    lp.topMargin = context.dp(top)
    lp.marginStart = context.dp(start)
    addView(view, lp)
}

fun LinearLayout.cell(view: View, weight: Float = 1f, gap: Int = 7, h: Int = -2) =
    put(view, h, 0, weight, start = if (childCount == 0) 0 else gap)
