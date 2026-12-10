# OrderPortal Mobile

Mobilapp för tidskrivning mot Projektportalen, byggd som en webbapp (`www/`) och paketerad för Android med [Capacitor](https://capacitorjs.com/).

Desktopversionen finns i [orderportal](https://github.com/oscarjio/orderportal).

## Skärmbilder

*Bilderna visar testdata, inga riktiga kunder.*

| Inloggning | Tid | Ordrar | Order |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/login.png" width="200" alt="Inloggning"> | <img src="docs/screenshots/time.png" width="200" alt="Tidsregistrering"> | <img src="docs/screenshots/orders.png" width="200" alt="Orderlista"> | <img src="docs/screenshots/detail.png" width="200" alt="Orderdetalj"> |

## Ladda ner

Färdig apk finns under [Releases](https://github.com/oscarjio/orderportal-mobile/releases/latest). Ladda ner `OrderPortal-x.y.z.apk` på telefonen och tillåt installation från okända källor.

**Uppgradera från 0.1.x eller 0.2.0:** avinstallera den gamla appen först. Äldre apk:er signerades med en ny slumpad nyckel vid varje bygge, så Android vägrar installera ovanpå dem ("Appen installerades inte"). Från 0.2.1 signeras alla byggen med samma nyckel (`android/app/orderportal-debug.keystore`), så senare versioner kan installeras som vanliga uppdateringar.

Apk:n byggs automatiskt av GitHub Actions. Ny release skapas när en release publiceras på GitHub (Releases → Draft a new release) eller när en tagg som `v0.2.0` pushas.

## Inloggning (från 0.2.0)

Projektportalen bytte i december 2026 till ett nytt API (`new-api.projektportalen.se`). Det gamla (`api-app3`, HTTP Digest) svarar inte längre, så version 0.1.x kan inte logga in.

Från 0.2.0 öppnar **Logga in med Projektportalen** Projektportalens egen inloggningssida i appen. Du loggar in som på webben (Microsoft-konto eller BankID). När sessionen är aktiv tar appen över den: sessionscookien ligger kvar i telefonens WebView och CSRF-token förnyas automatiskt via `api/session/refresh`. Appen ser eller sparar aldrig ditt lösenord. **Logga ut** avslutar sessionen och rensar inloggningsfönstrets cookies och sparade konto.

## Kom igång

Du behöver Node.js 18+ och Android Studio (med Android SDK).

```bash
npm install
npm run sync          # kopierar www/ till Android-projektet
npm run open:android  # öppnar projektet i Android Studio
```

## Tester

```bash
npm test   # API-klienten mot ett simulerat new-api (påhittad data)
```

## Bygga APK

```bash
npm run build:apk          # debug-APK
npm run build:apk-release  # release-APK (kräver signeringsnyckel)
```

Den färdiga debug-APK:n hamnar under `android/app/build/outputs/apk/debug/`.

## Struktur

- `www/` – själva appen (HTML, CSS, JS), inklusive Projektportalen-klienten (`pp-client.js`, session och CSRF)
- `android/app/src/main/java/se/jio/orderportal/PPLogin*.java` – inloggningsfönstret (Capacitor-plugin)
- `android/` – Capacitor-genererat Android-projekt
- `capacitor.config.json` – app-id, namn och tillåtna domäner
