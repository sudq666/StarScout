-keepclassmembers class com.starscout.app.WebBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class ai.onnxruntime.** { *; }
-dontwarn ai.onnxruntime.**
