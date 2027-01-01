---
description: Welche Daten auf deinem Gerät bleiben, was verbundene Dienste erhalten und wie Naisho mit Websitebesuchen, Supportanfragen und Rückmeldungen zur Beta umgeht.
layout: ../../layouts/Article.astro
title: Datenschutzerklärung
---

# Datenschutzerklärung

_Stand 31. Dezember 2026_

Maytide synchronisiert deine Kalender, Aufgaben und Kontakte direkt mit deinen Konten. Dabei werden sie nicht über einen Server von Naisho geleitet. Die App enthält keine eigenen Funktionen zur Nutzungsanalyse oder für Absturzberichte und zeigt keine Werbung. Wir verkaufen keine personenbezogenen Daten.

Die Naisho GmbH betreibt [die Website](#die-website) und bearbeitet [Supportanfragen und Rückmeldungen zur Beta](#support-und-rückmeldungen-zur-beta). Hier erfährst du, was auf deinem Gerät bleibt, welche Daten andere Dienste erhalten und welche [Rechte du hast](#deine-rechte).

## Worauf Maytide zugreifen kann

Wenn du dein Google-Konto verbindest, bittet Maytide um folgende Berechtigungen.

- **Kalender.** Maytide kann Kalender auflisten, erstellen, umbenennen, umfärben, löschen und abbestellen. Die App kann Termine anzeigen, bearbeiten, verschieben und löschen sowie Gäste vorschlagen. Googles gemeinsame Berechtigung dafür umfasst auch die Freigabeeinstellungen. Maytide ändert diese nie.
- **Aufgaben, wenn ausgewählt.** Maytide kann Aufgabenlisten und Aufgaben anzeigen und bearbeiten.
- **Kontakte und weitere Kontakte, wenn ausgewählt.** Maytide liest Namen, E-Mail-Adressen und Geburtstage für Gästevorschläge und Geburtstagserinnerungen. Die App kann deine Kontakte nicht bearbeiten.
- **Profil.** Maytide zeigt deinen Namen, deine E-Mail-Adresse und dein Bild an, damit du das Konto erkennst.

Mit deiner Erlaubnis liest und bearbeitet Maytide auch Termine im Apple-Kalender und Einträge in Apple Erinnerungen. Für Gästevorschläge und Geburtstage liest die App dein Adressbuch.

## Speicherung und Synchronisierung

Maytide speichert Termine, Aufgaben und Kontakte von Google sowie Erinnerungen von Apple auf deinem Gerät zwischen. Apple-Termine liest die App aus dem Systemkalender. Kontakte aus dem Adressbuch hält sie im Arbeitsspeicher. Anmeldetoken bleiben außerhalb der Datenbank. iOS speichert sie im Schlüsselbund. Die Mac-App verschlüsselt sie mit einem Schlüssel aus dem Schlüsselbund.

Die Mac-App protokolliert Warnungen und Fehler in ihrem Datenordner. Das Protokoll ist höchstens etwa 2 MB groß. Eine Zeile kann Angaben aus einer fehlgeschlagenen Anfrage enthalten, etwa die Kennung eines Kalenders. Das kann eine E-Mail-Adresse sein. Maytide versendet das Protokoll nicht.

Änderungen an Google-Daten gehen an dein Google-Konto. Apple Kalender und Erinnerungen speichern Änderungen in den Datenspeichern des Systems. Diese können sich mit iCloud oder einem anderen Konto wie Exchange oder CalDAV synchronisieren. Wenn du einen Eintrag in ein anderes Konto verschiebst, werden seine Daten dorthin kopiert.

Für die Ortssuche und die Kartenansicht nutzt Maytide Apple Karten. Wenn du für einen Google-Termin einen Ort auswählst, speichert Maytide dessen Koordinaten in privaten Feldern des Termins. Öffnest du zur Routenplanung Google Maps, erhält Google Maps die Adresse oder die Koordinaten. Das gilt auch für Apple-Termine.

## Assistent, Diktat und Suche

Der Assistent läuft auf deinem Gerät, sofern du keinen Modellserver auswählst (siehe unten). Er versteht Sprache und Text, findet freie Zeiten, beantwortet Fragen und erkennt Termine in Texten und Bildern. Apple verarbeitet Diktate und erkennt Texte auf dem Gerät. Wenn du ein Sprachmodell herunterlädst, verarbeitet es Sprache ebenfalls lokal und nutzt dabei Namen und Orte aus deinen Kontakten und deinem Kalender. In der Regel ist das Modell Cohere Transcribe. Parakeet kommt zum Einsatz, wenn nur dieses Modell deine Diktiersprache unterstützt, du es unter „Settings → Dictation“ auswählst oder es schon früher heruntergeladen hast.

Die Suche verwendet einen lokalen Index und kommt ohne KI-Modell aus.

**Prüfe vor dem Speichern die Notizen zum Termin.** Maytide fügt Text aus eingefügten oder geteilten Inhalten und Screenshots zu den Terminnotizen hinzu. Du kannst ihn bearbeiten oder entfernen. Gespeicherte Notizen werden mit dem Kalender synchronisiert. Gäste eines Google-Termins können sie lesen.

**Ein Modellserver deiner Wahl.** Unter „Settings → Assistant“ auf dem iPhone oder „Settings → AI Model“ auf dem Mac kannst du den Assistenten so einstellen, dass er anstelle seines eigenen Modells Ollama oder einen kompatiblen Server befragt. Zusammen mit dem heutigen Datum und deiner Zeitzone erhält dieser Server folgende Daten.

- Was du dem Assistenten schreibst oder sagst, den aktuellen Stand des Eintrags einschließlich der Adressen der Gäste und kurzer Notizen sowie die Namen deiner Kalender und Listen.
- Deine Eingaben in „Find a time“ und deine Fragen an „Ask your calendar“.
- Text, den du einfügst oder teilst oder der aus einem Screenshot ausgelesen wird. Das sind bis zu 24.000 Zeichen in Abschnitten von jeweils höchstens 4.000 Zeichen.

Bei einem entfernten Server verlassen diese Informationen dein Gerät. Ein API-Schlüssel bleibt verschlüsselt auf dem Gerät gespeichert, auf dem iPhone im Schlüsselbund. Er wird nur an diesen Server gesendet. Diktat und Texterkennung laufen lokal. Ihre Ergebnisse können Teil einer Anfrage an den Server werden. Greift der Assistent auf sein eigenes Modell zurück, verarbeitet er die Anfrage lokal. Eine frühere Anfrage kann den Server bereits erreicht haben, auch wenn er keine Antwort gesendet hat.

### Optionaler Sitzungsverlauf

„Keep Assistant Sessions“ ist standardmäßig ausgeschaltet. Du findest die Einstellung unter „Settings → Advanced → Diagnostics“ auf iOS oder „Settings → AI Model“ auf dem Mac. Wenn du sie aktivierst, speichert Maytide bis zu 200 der letzten Unterhaltungen auf deinem Gerät. Dazu gehören folgende Daten.

- Eingegebener Text und Abschriften deiner Spracheingaben, jedoch keine Tonaufnahmen.
- Eingaben und Antworten des Modells einschließlich Einzelheiten zu Einträgen, Adressen der Gäste, kurzer Notizen, Kalender- und Listennamen sowie zugeordneter Kontakte und Orte.
- Was du bearbeitet, gespeichert oder verworfen hast sowie die Versionen der App und des Modells.

Die Datei kann in Gerätesicherungen enthalten sein. Du kannst sie exportieren oder den lokalen Verlauf mit „Delete All“ löschen.

## Welche Daten du selbst freigibst

- **Spiegelungen.** Unter „Settings → Mirrors“ kannst du Einträge in einen Google- oder Apple-Kalender deiner Wahl kopieren, auch anbieterübergreifend. Alle mit Zugriff auf diesen Kalender sehen die von dir ausgewählten Angaben, etwa „Beschäftigt“ oder Titel und Ort. Ein Code auf jeder Kopie hilft Maytide, sie wiederzufinden, ohne die Quelle zu nennen.
- **Agenten auf dem Mac.** Unter „Settings → Agents“ kannst du einem anderen Programm Zugriff auf bestimmte Kalender und Listen geben. Standardmäßig hat kein Agent Zugriff. Der Agent und sein Anbieter bestimmen, wie sie die erhaltenen Daten verwenden.
- **Einstellungen.** Eine exportierte Datei oder ein Einstellungscode kann E-Mail-Adressen von Konten und Kalendernamen enthalten. Passwörter und Anmeldetoken sind ausgeschlossen. Auf dem Mac kann außerdem eine Einstellungsdatei in deinem Benutzerordner liegen.

## Downloads und Updates

Downloaddienste sehen Dateianfragen und Netzwerkinformationen wie deine IP-Adresse. Sie erhalten dabei keinen Zugriff auf deinen Kalender, deine Kontakte, Tonaufnahmen, Bilder oder eingefügte Texte.

- Maytide fragt dich vor dem Herunterladen des Assistentenmodells von GitHub (ca. 800 MB) oder des Sprachmodells von Hugging Face. Cohere Transcribe ist ca. 600 MB groß. Parakeet (ca. 700 MB) kommt zum Einsatz, wenn nur dieses Modell deine Diktiersprache unterstützt, du es ausgewählt oder schon früher heruntergeladen hast. Auf dem iPhone erfolgen beide Downloads über WLAN, sofern du keine mobilen Daten erlaubst. Das Sprachmodell kannst du unter „Settings → Dictation“ deaktivieren oder löschen.
- Die Mac-App sucht etwa eine Minute nach dem Start, danach stündlich und beim Aufwachen des Mac auf GitHub nach Updates. Sie lädt Updates im Hintergrund herunter und installiert sie, wenn du die App beendest oder neu startest.
- Die iOS-App bezieht Updates über den Updatedienst von Expo.

## Die Website

Cloudflare hostet und schützt maytide.app. Um die Website auszuliefern und Missbrauch zu erkennen, erhält Cloudflare deine IP-Adresse, die angeforderte Seite, den Zeitpunkt und Angaben zu deinem Browser.

Wenn du auf „Mac-Beta laden“ klickst, fragt dein Browser bei GitHub nach der aktuellen Version. Dabei sieht GitHub deine IP-Adresse.

Mit Cloudflare Web Analytics zählen wir Besuche. Der Dienst erfasst die aufgerufene Seite, die verweisende Website, dein Land, deinen Browser, dein Betriebssystem, den Gerätetyp und die Ladezeit. Er setzt keine Cookies, speichert nichts in deinem Browser und erstellt keinen digitalen Fingerabdruck. Wir sehen zusammengefasste Zahlen und können keine einzelnen Besucher erkennen. Ein Besuch wird nicht mit der App verknüpft.

Die Seite wertet Angaben zu Browser und Gerät lokal aus, um die passenden Downloadschaltflächen anzuzeigen. Wählst du ein helles oder dunkles Farbschema, speichert dein Browser die Wahl im lokalen Speicher unter `maytide-theme`. Wähle „Auto“ oder lösche die Websitedaten, um den Eintrag zu entfernen. Die Website übermittelt uns deine Wahl nicht.

## Support und Rückmeldungen zur Beta

Schreibst du uns per E-Mail, erhalten wir und unser E-Mail-Anbieter deine Adresse, deine Nachricht und etwaige Anhänge, damit wir antworten können. Du entscheidest, was du uns schickst. Zur Fehlersuche brauchen wir unter Umständen weitere Angaben. Entferne private Kalendereinträge, Adressen von Gästen und Zugangsdaten aus Screenshots und Protokollen. Öffentliche GitHub-Issues kann jeder lesen. Schicke uns vertrauliche Meldungen per E-Mail.

Wenn du über [Apple TestFlight](https://developer.apple.com/testflight/testers/) testest, stellt uns Apple Informationen zur Verbesserung der Beta bereit. Das können dein Name und deine E-Mail-Adresse, Angaben zu Gerät und App-Version, Nutzungsdaten, Absturzprotokolle sowie Rückmeldungen oder Screenshots sein, die du über TestFlight übermittelst.

## Warum und wie lange wir Daten verarbeiten

- **Website.** Wir haben ein berechtigtes Interesse daran, die Website bereitzustellen und zu schützen und zu verstehen, welche Seiten besucht werden und wie schnell sie laden (Art. 6(1)(f) DSGVO). Die Anfragedaten sind nötig, um die Seite auszuliefern. Für die Auswertung der Ladezeiten verwenden wir zusammengefasste Statistiken. Sicherheitsprotokolle werden so lange benötigt, wie es zur Erkennung und Untersuchung von Missbrauch erforderlich ist.
- **Support und Tests.** Wir bearbeiten Anfragen, die zur Bereitstellung der Beta oder für vorvertragliche Maßnahmen auf deinen Wunsch erforderlich sind, nach Art. 6(1)(b) DSGVO. Bei anderen Anfragen und Diagnosedaten der Beta stützen wir uns auf unser berechtigtes Interesse, Fragen zu beantworten und Fehler zu beheben (Art. 6(1)(f) DSGVO). Wir behalten die Korrespondenz und Berichte, solange wir sie zur Klärung und für Rückfragen benötigen. Gesetzliche Pflichten (Art. 6(1)(c) DSGVO) oder die Geltendmachung oder Abwehr von Rechtsansprüchen (Art. 6(1)(f) DSGVO) können eine längere Aufbewahrung einzelner Unterlagen erfordern.

Dienstleister können Daten außerhalb des Europäischen Wirtschaftsraums verarbeiten, unter anderem in den USA. Bei von uns veranlassten Übermittlungen gelten je nach Empfänger insbesondere Angemessenheitsbeschlüsse der Europäischen Kommission oder Standardvertragsklauseln. Siehe dazu die [Bedingungen zur Datenverarbeitung von Cloudflare](https://www.cloudflare.com/cloudflare-customer-dpa/). Für Einzelheiten oder eine Kopie der Garantien kannst du uns kontaktieren. Für Dienste, die du direkt verbindest, gelten deren eigene Datenschutzbestimmungen und Speicherfristen.

## Daten aus Google-APIs

Bei der Nutzung und Weitergabe von Informationen aus Google-APIs hält sich Maytide an die [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) einschließlich der Anforderungen zur eingeschränkten Nutzung („Limited Use“). Google-Daten dienen ausschließlich den oben beschriebenen Kalender-, Aufgaben- und Kontaktfunktionen.

## Deine Daten löschen

Trenne ein Konto in den Einstellungen, um die zwischengespeicherten Daten und Anmeldetoken dieses Kontos vom Gerät zu löschen. Du kannst auch [den Google-Zugriff widerrufen](https://myaccount.google.com/permissions). Bereits in deinen Kalendern gespeicherte Einträge und Kopien in Exporten oder Sicherungen bleiben erhalten. Lösche sie separat. Das Protokoll auf dem Mac bleibt ebenfalls erhalten. Neue Einträge verdrängen nach und nach die älteren. Wenn du auf dem Mac nur die App löschst, bleibt ihr Datenordner unter `~/Library/Application Support/` bestehen.

## Deine Rechte

Für Daten, die Naisho verarbeitet, kannst du Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung und gegebenenfalls Datenübertragbarkeit verlangen. **Du kannst der Verarbeitung auf Grundlage berechtigter Interessen aus Gründen widersprechen, die sich aus deiner besonderen Situation ergeben.** Beruht die Verarbeitung auf deiner Einwilligung, kannst du sie jederzeit widerrufen. Die Rechtmäßigkeit der Verarbeitung bis zum Widerruf bleibt unberührt.

Schreib uns dazu über die unten angegebene Adresse. Du kannst dich auch bei einer Aufsichtsbehörde beschweren, etwa bei der [österreichischen Datenschutzbehörde](https://dsb.gv.at/eingabe-an-die-dsb/beschwerde) oder der Behörde an deinem Wohn- oder Arbeitsort in der EU.

## Kontakt

Wir sind die Naisho GmbH, Zollergasse 2/18, 1070 Wien, Österreich. Für alle personenbezogenen Daten, die wir verarbeiten, sind wir Verantwortlicher im Sinne der DSGVO.

Bei Fragen erreichst du uns unter [maytide@naisho.org](mailto:maytide@naisho.org).
