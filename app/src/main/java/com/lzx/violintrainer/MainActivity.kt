package com.lzx.violintrainer

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import com.lzx.violintrainer.ui.MainScreen

class MainActivity : Activity() {
    private lateinit var screen: MainScreen

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.WHITE
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        screen = MainScreen(this)
        setContentView(screen)
        screen.setOnApplyWindowInsetsListener { v, insets ->
            @Suppress("DEPRECATION")
            v.setPadding(
                insets.systemWindowInsetLeft,
                insets.systemWindowInsetTop,
                insets.systemWindowInsetRight,
                insets.systemWindowInsetBottom
            )
            @Suppress("DEPRECATION")
            insets.consumeSystemWindowInsets()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        when (requestCode) {
            52 -> data?.data?.let { screen.receivedDocument(it) }
            53 -> data?.data?.let { screen.receivedImage(it) }
            54 -> data?.data?.let { screen.receivedPdf(it) }
            55 -> screen.receivedCameraPhoto(data)
        }
    }

    override fun onResume() {
        super.onResume()
        screen.resume()
    }

    override fun onPause() {
        screen.pause()
        super.onPause()
    }

    override fun onDestroy() {
        screen.close()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(code, permissions, grantResults)
        if (code == 31) screen.permissionResult()
    }
}
