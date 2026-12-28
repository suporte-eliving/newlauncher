# TVGuard Launcher v2.0.0 - Regras R8/ProGuard
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

-keep class com.tvguard.launcher.core.DashboardConfig { *; }
-keep class com.tvguard.launcher.ui.DashboardActivity { *; }
-keep class com.tvguard.launcher.system.BootHomeReceiver { *; }
-keepclassmembers class * extends androidx.viewbinding.ViewBinding {
    public static *** inflate(...);
    public static *** bind(...);
}
