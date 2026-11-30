plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Fixed SHA-256 signing keystore — debug + release dono ek signature se sign.
// Isliye sab APK updates ka signature match karta hai, bina uninstall ke.
val mabKeystore = file("../keystore/mab-release.p12")
val mabStorePass = "mab_store_pass_2026"
val mabKeyAlias = "mab"

android {
    namespace = "dev.mab.bridge"
    compileSdk = 34

    signingConfigs {
        getByName("debug").apply {
            storeFile = mabKeystore
            storePassword = mabStorePass
            keyAlias = mabKeyAlias
            keyPassword = mabStorePass
        }
        maybeCreate("release").apply {
            storeFile = mabKeystore
            storePassword = mabStorePass
            keyAlias = mabKeyAlias
            keyPassword = mabStorePass
        }
    }

    defaultConfig {
        applicationId = "dev.mab.bridge"
        minSdk = 26
        targetSdk = 34
        versionCode = 45
        versionName = "2.5.18"
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = false
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // v2.5: on-device OCR (vision fallback for non-accessibility / canvas apps)
    implementation("com.google.mlkit:text-recognition:16.0.0")
    implementation("com.google.mlkit:text-recognition-devanagari:16.0.0")
}
