package com.lzx.violintrainer

import android.app.Activity
import android.os.Bundle
import android.graphics.Color
import android.view.View
import android.view.WindowManager
import com.lzx.violintrainer.ui.MainScreen

class MainActivity:Activity() {
    private lateinit var screen:MainScreen
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        window.statusBarColor=Color.TRANSPARENT
        window.navigationBarColor=Color.WHITE
        window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        screen=MainScreen(this)
        setContentView(screen)
        screen.setOnApplyWindowInsetsListener { v,insets ->
            v.setPadding(insets.systemWindowInsetLeft,insets.systemWindowInsetTop,
                insets.systemWindowInsetRight,insets.systemWindowInsetBottom)
            insets.consumeSystemWindowInsets()
        }
    }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:android.content.Intent?){
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode==52&&resultCode==RESULT_OK)data?.data?.let{screen.received(it)}
    }
    override fun onResume(){super.onResume();screen.resume()}
    override fun onPause(){screen.pause();super.onPause()}
    override fun onDestroy(){screen.close();super.onDestroy()}
    override fun onRequestPermissionsResult(code:Int,permissions:Array<out String>,grantResults:IntArray){
        super.onRequestPermissionsResult(code,permissions,grantResults)
        if(code==31)screen.permissionResult()
    }
}
