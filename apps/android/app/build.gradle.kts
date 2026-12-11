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
        versionCode = 2
        versionName = "0.2.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
