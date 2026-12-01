# NewLauncher PIX v1.0.0 - Regras R8 / ProGuard
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

-keep class com.newlauncher.pix.ui.** { *; }
-keep class com.newlauncher.pix.service.** { *; }
-keep class com.newlauncher.pix.receiver.** { *; }

-keep class com.journeyapps.barcodescanner.** { *; }
-keep class com.google.zxing.** { *; }
-dontwarn com.google.zxing.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**

-keepclassmembers class * extends androidx.viewbinding.ViewBinding {
    public static *** inflate(...);
    public static *** bind(...);
}
