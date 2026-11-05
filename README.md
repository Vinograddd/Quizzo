# Quizzo – Live-Quiz für mehrere Spieler

Eigenes Quiz-Spiel im Stil von Kahoot: Host erstellt Quizze, Spieler treten per PIN bei.
Quizze werden im Browser des Hosts gespeichert (localStorage). Es ist keine Datenbank nötig.

## Lokal testen
    npm install
    npm start
Dann http://localhost:3000 öffnen (Host in einem Tab, Spieler in weiteren Tabs oder auf dem Handy im selben WLAN).

## Kostenlos online stellen (Render.com)
1. Ordner in ein neues GitHub-Repository hochladen.
2. Auf render.com anmelden → New → Web Service → Repository wählen.
3. Runtime: Node · Build Command: `npm install` · Start Command: `npm start` · Instance Type: Free.
4. Nach dem Deploy bekommst du eine Adresse wie https://quizzo-xxxx.onrender.com. Diese teilst du mit den Spielern.

Hinweise zum kostenlosen Tarif: Nach ca. 15 Minuten ohne Besuch schläft der Server ein, der erste Aufruf dauert dann
etwa eine Minute. Öffne die Seite also kurz vor dem Spiel. Laufende Spiele liegen im Arbeitsspeicher.
Alternativen: Railway, Fly.io oder Glitch. Reine statische Hoster (GitHub Pages, Netlify) gehen nicht, da ein Server nötig ist.
