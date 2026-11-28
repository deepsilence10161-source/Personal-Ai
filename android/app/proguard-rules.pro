# Keep OkHttp / Kotlin reflection minimal.
-keep class okhttp3.** { *; }
-keep class kotlin.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
