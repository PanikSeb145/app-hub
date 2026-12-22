package de.panikseb.apphub.apkdownloads

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class PackageArgs {
    lateinit var packageId: String
}

@InvokeArg
class PathArgs {
    lateinit var path: String
}

@InvokeArg
class SettingsArgs {
    lateinit var kind: String
}

/**
 * Android-Brücke für den Hub: findet APK-Dateien in Downloads, liest deren
 * Paketname/Version, startet installierte Apps und öffnet den System-Installer
 * für eine APK aus Downloads.
 */
@TauriPlugin
class ApkDownloadsPlugin(private val activity: Activity) : Plugin(activity) {

    private fun downloadsDir(): File {
        @Suppress("DEPRECATION")
        return Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    }

    private fun hasAllFilesAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            @Suppress("DEPRECATION")
            activity.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    private fun canInstallPackages(): Boolean = activity.packageManager.canRequestPackageInstalls()

    private fun packageInfo(packageName: String, flags: Int): PackageInfo? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.packageManager.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(flags.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                activity.packageManager.getPackageInfo(packageName, flags)
            }
        } catch (_: PackageManager.NameNotFoundException) {
            null
        }
    }

    private fun archiveInfo(file: File): PackageInfo? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.packageManager.getPackageArchiveInfo(
                    file.absolutePath,
                    PackageManager.PackageInfoFlags.of(0L)
                )
            } else {
                @Suppress("DEPRECATION")
                activity.packageManager.getPackageArchiveInfo(file.absolutePath, 0)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun versionCodeOf(info: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }

    private fun collectApks(dir: File, depth: Int, out: MutableList<File>) {
        if (depth > 2 || out.size >= 50) return
        val files = try {
            dir.listFiles()
        } catch (_: SecurityException) {
            null
        } ?: return
        val sorted = files.sortedWith(
            compareByDescending<File> { it.isFile }.thenByDescending { it.lastModified() }
        )
        for (file in sorted) {
            if (out.size >= 50) return
            if (file.isFile && file.name.endsWith(".apk", ignoreCase = true)) {
                out.add(file)
            } else if (file.isDirectory && !file.name.startsWith(".")) {
                collectApks(file, depth + 1, out)
            }
        }
    }

    @Command
    fun scanDownloads(invoke: Invoke) {
        try {
            val ret = JSObject()
            val apks = JSArray()
            val accessible = hasAllFilesAccess()
            if (accessible) {
                val files = mutableListOf<File>()
                collectApks(downloadsDir(), 0, files)
                for (file in files) {
                    val info = archiveInfo(file) ?: continue
                    val obj = JSObject()
                    obj.put("packageId", info.packageName)
                    obj.put("versionName", info.versionName ?: "")
                    obj.put("versionCode", versionCodeOf(info))
                    obj.put("fileName", file.name)
                    obj.put("path", file.absolutePath)
                    obj.put("size", file.length())
                    obj.put("lastModified", file.lastModified())
                    apks.put(obj)
                }
            }
            ret.put("apks", apks)
            ret.put("hasAllFilesAccess", accessible)
            ret.put("canInstallPackages", canInstallPackages())
            Log.i(
                TAG,
                "scanDownloads: " + apks.length() + " APK(s), allFiles=" + accessible +
                    ", install=" + canInstallPackages()
            )
            invoke.resolve(ret)
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: ex.toString(), ex)
        }
    }

    @Command
    fun getInstalledVersion(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PackageArgs::class.java)
            val info = packageInfo(args.packageId, 0)
            val ret = JSObject()
            ret.put("installed", info != null)
            ret.put("versionName", info?.versionName ?: "")
            ret.put("versionCode", if (info != null) versionCodeOf(info) else 0L)
            invoke.resolve(ret)
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: ex.toString(), ex)
        }
    }

    @Command
    fun launchApp(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PackageArgs::class.java)
            val intent = activity.packageManager.getLaunchIntentForPackage(args.packageId)
            if (intent == null) {
                invoke.reject("App ist nicht installiert")
                return
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.applicationContext.startActivity(intent)
            Log.i(TAG, "launchApp: " + args.packageId)
            invoke.resolve()
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: ex.toString(), ex)
        }
    }

    @Command
    fun installApk(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PathArgs::class.java)
            val root = downloadsDir().canonicalFile
            val canonical = File(args.path).canonicalFile
            val insideDownloads =
                canonical.path == root.path || canonical.path.startsWith(root.path + File.separator)
            if (!insideDownloads || !canonical.name.endsWith(".apk", ignoreCase = true)) {
                invoke.reject("Nur APK-Dateien aus Downloads dürfen installiert werden")
                return
            }
            if (!canonical.isFile) {
                invoke.reject("APK nicht gefunden")
                return
            }
            if (!canInstallPackages()) {
                invoke.reject("Installation aus unbekannten Quellen ist nicht erlaubt")
                return
            }
            val uri = FileProvider.getUriForFile(
                activity,
                activity.packageName + ".fileprovider",
                canonical
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.applicationContext.startActivity(intent)
            Log.i(TAG, "installApk: " + canonical.name + " via " + uri)
            invoke.resolve()
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: ex.toString(), ex)
        }
    }

    @Command
    fun openSettings(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SettingsArgs::class.java)
            val packageUri = Uri.parse("package:" + activity.packageName)
            val intent = when (args.kind) {
                "allFiles" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, packageUri)
                    } else {
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
                    }
                }
                "install" -> Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri)
                else -> throw IllegalArgumentException("Unbekannte Einstellung: " + args.kind)
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                activity.applicationContext.startActivity(intent)
            } catch (_: Exception) {
                if (args.kind == "allFiles" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    activity.applicationContext.startActivity(fallback)
                } else {
                    throw Exception("Einstellungen konnten nicht geöffnet werden")
                }
            }
            invoke.resolve()
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: ex.toString(), ex)
        }
    }

    companion object {
        private const val TAG = "AppHub"
    }
}
