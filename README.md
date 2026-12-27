# Quizzo

Live-Quiz für Gruppen (Kahoot-Alternative), Node.js + Express + Socket.IO.

## Lokal starten
    npm install
    npm start        # http://localhost:3000

## Online (Render, kostenlos)
Repository auf GitHub, bei Render "Web Service": Build `npm install`, Start `npm start`.
Im Gratis-Tarif schläft der Dienst nach ca. 15 Min. ohne Aktivität ein (Start dauert dann ca. 1 Min.). Vor dem Spiel einmal die Seite öffnen.

## Funktionen
- Spiel mit 6-stelliger PIN und QR-Code, Charakterwahl (20 Originalfiguren)
- Eigene Quizze (mit Bildern), 3 fertige Quizze, Export/Import als Datei
- Zeit-Bonus plus Serien-Bonus, Live-Zähler "X von Y offen", automatisches Weiterschalten
- Wiedereinstieg nach Verbindungsabbruch (Spieler und Host), Bildschirm bleibt an
- Beitritt zwischen den Fragen, Endstand mit Podium, Auszeichnungen und CSV-Export
- Lautstärke, Große Schrift, arabisch-ruhige Hintergrundmusik (synthetisiert)
- Schrift (Outfit, SIL OFL) liegt im Ordner public/fonts, keine Verbindung zu Google

## Dateien
server.js (Server) · public/index.html (Oberfläche) · public/avatars.js · public/quizzes.js · public/fonts/
