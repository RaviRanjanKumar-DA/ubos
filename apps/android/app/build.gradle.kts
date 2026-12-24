plugins {
    id("com.android.application")
}

android {
    namespace = "app.ubos.mobile"
    compileSdk { version = release(37) }

    defaultConfig {
        applicationId = "app.ubos.mobile"
        minSdk = 26
        targetSdk = 36
        versionCode = 11
        versionName = "0.8.0"
    }

    // The release key is never in the repository: the build reads it from the environment (GitHub secrets).
    val keystore = System.getenv("UBOS_KEYSTORE_FILE")
    if (keystore != null) {
        signingConfigs.create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("UBOS_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("UBOS_KEY_ALIAS")
            keyPassword = System.getenv("UBOS_KEYSTORE_PASSWORD")
        }
        buildTypes.getByName("release").signingConfig = signingConfigs.getByName("release")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // The only library: Google allows no other way to wake a phone at once.
    implementation("com.google.firebase:firebase-messaging:26.0.3")
    testImplementation("junit:junit:4.13.2")
}
