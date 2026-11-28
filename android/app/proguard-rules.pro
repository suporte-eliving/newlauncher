# NewLauncher TV v2.1.0 - Regras R8 / ProGuard
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

-keep class com.newlauncher.tv.NewLauncherActivity { *; }
-keep class com.newlauncher.tv.NewLauncherDeviceAdminReceiver { *; }
-keep class com.newlauncher.tv.ui.NewLauncherActivity { *; }
-keep class com.newlauncher.tv.system.BootHomeReceiver { *; }
-keep class com.newlauncher.tv.system.EnrollmentReceiver { *; }
-keep class com.newlauncher.tv.cleaner.** { *; }
-keep class com.newlauncher.tv.core.** { *; }
-keep class com.wireguard.** { *; }
-keep class com.newlauncher.smartvpn.** { *; }
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-keepclassmembers class * extends androidx.viewbinding.ViewBinding {
    public static *** inflate(...);
    public static *** bind(...);
}
