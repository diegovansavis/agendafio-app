#!/usr/bin/env bash
# Build manual do ConfirmAí, Boy! (sem Gradle).
# Requer JDK 17 e Android SDK (build-tools 34 + platform android-34)
# em ../../android-tools/ — ajuste JAVA_HOME/ANDROID_HOME se estiverem em outro lugar.
set -euo pipefail
cd "$(dirname "$0")"

export JAVA_HOME="${JAVA_HOME:-$PWD/../../android-tools/jdk17}"
export ANDROID_HOME="${ANDROID_HOME:-$PWD/../../android-tools/sdk}"
BT="$ANDROID_HOME/build-tools/34.0.0"
PLATFORM="$ANDROID_HOME/platforms/android-34/android.jar"
export PATH="$JAVA_HOME/bin:$PATH"

rm -rf build && mkdir -p build/compiled build/classes build/dex build/gen

echo "== aapt2 compile =="
"$BT/aapt2" compile --dir res -o build/compiled/res.zip

echo "== aapt2 link =="
"$BT/aapt2" link -o build/app-unsigned.apk \
  -I "$PLATFORM" \
  --manifest AndroidManifest.xml \
  --java build/gen \
  --min-sdk-version 26 --target-sdk-version 34 \
  build/compiled/res.zip

echo "== javac =="
find src build/gen -name '*.java' > build/sources.txt
javac -encoding UTF-8 -source 8 -target 8 -classpath "$PLATFORM" \
  -d build/classes @build/sources.txt

echo "== d8 =="
D8="$BT/d8"; [ -f "$BT/d8.bat" ] && [ ! -x "$BT/d8" ] && D8="$BT/d8.bat"
"$D8" --lib "$PLATFORM" --min-api 26 --output build/dex \
  $(find build/classes -name '*.class')

echo "== empacotar classes.dex =="
(cd build/dex && jar uf ../app-unsigned.apk classes.dex)

echo "== zipalign =="
"$BT/zipalign" -f 4 build/app-unsigned.apk build/app-aligned.apk

echo "== assinar =="
# A keystore fica FORA do Git (ver .gitignore). Nunca publique este arquivo.
# Senha da keystore fica em .keystore-pass (fora do Git).
KS_PASS="$(cat .keystore-pass)"
if [ ! -f agendafio.keystore ]; then
  keytool -genkeypair -keystore agendafio.keystore -alias agendafio \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=AgendaFio, O=Diego, C=BR"
fi
"$BT/apksigner" sign --ks agendafio.keystore \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --out AgendaFio.apk build/app-aligned.apk

"$BT/apksigner" verify --verbose AgendaFio.apk
"$BT/aapt2" dump badging AgendaFio.apk | head -20
ls -lh AgendaFio.apk
echo "OK: AgendaFio.apk"
