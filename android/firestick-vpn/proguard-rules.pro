# NewLauncher Fire VPN v1.0.0 - Regras R8 / ProGuard
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

-keep class com.newlauncher.firevpn.FireVpnActivity { *; }
-keep class com.newlauncher.firevpn.service.** { *; }
-keep class com.newlauncher.firevpn.receiver.** { *; }
-keep class com.newlauncher.firevpn.core.** { *; }
-keep class com.newlauncher.firevpn.network.** { *; }
-keep class com.newlauncher.firevpn.ui.** { *; }
-keep class com.newlauncher.smartvpn.** { *; }
-keep class com.wireguard.** { *; }
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-keepclassmembers class * extends androidx.viewbinding.ViewBinding {
    public static *** inflate(...);
    public static *** bind(...);
}
