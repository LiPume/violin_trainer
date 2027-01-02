package com.lzx.violintrainer.audio

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Zero-dependency read-only ContentProvider that exposes only the downloaded in-app update APK
 * (cacheDir/updates/update.apk) to Android's package installer via grantUriPermissions.
 */
class ApkFileProvider : ContentProvider() {

    companion object {
        const val AUTHORITY = "com.lzx.violintrainer.apkprovider"
        val UPDATE_URI: Uri = Uri.parse("content://$AUTHORITY/update.apk")
    }

    override fun onCreate(): Boolean = true

    private fun updateFile(): File {
        val ctx = context ?: throw FileNotFoundException("No context")
        return File(File(ctx.cacheDir, "updates"), "update.apk")
    }

    override fun getType(uri: Uri): String? =
        if (uri.path == "/update.apk") "application/vnd.android.package-archive" else null

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? {
        if (uri.path != "/update.apk") return null
        val file = updateFile()
        val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val cursor = MatrixCursor(cols, 1)
        val row = Array<Any?>(cols.size) { i ->
            when (cols[i]) {
                OpenableColumns.DISPLAY_NAME -> "ViolinTrainer-update.apk"
                OpenableColumns.SIZE -> if (file.exists()) file.length() else 0L
                else -> null
            }
        }
        cursor.addRow(row)
        return cursor
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (uri.path != "/update.apk" || mode != "r") {
            throw FileNotFoundException("Unsupported URI or mode")
        }
        val file = updateFile()
        if (!file.exists()) throw FileNotFoundException("Update APK not found")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
