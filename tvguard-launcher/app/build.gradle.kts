plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.tvguard.launcher"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tvguard.launcher"
        minSdk = 21
        targetSdk = 35
        versionCode = 20001
        versionName = "2.0.1"

        buildConfigField("String", "HEALTH_CHECK_URL", "\"https://vpn.d9v63q.easypanel.host/api/v1/health\"")
        buildConfigField("String", "VPN_PACKAGE_NAME", "\"com.tvguard.vpn\"")
        buildConfigField("String", "DEFAULT_TV_PACKAGE", "\"com.global.unitviptv\"")
        buildConfigField("long", "MIN_VALID_EPOCH_MS", "1735689600000L")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/*.kotlin_module",
                "kotlin/**"
            )
        }
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
