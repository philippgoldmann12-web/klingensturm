<img src="assets/icon.svg" width="64" height="64" alt="">

# Klingensturm — Horden des Zwielichts

Fork von [philippgoldmann12-web/klingensturm](https://github.com/philippgoldmann12-web/klingensturm) mit überarbeitetem Kampfgefühl und neuen visuellen Effekten. Die unveränderte Originalfassung läuft unter https://philippgoldmann12-web.github.io/klingensturm/.

Ein 3D-Horden-Survivor im Browser (Three.js + Vite + TypeScript), komplett mit prozeduraler Grafik ohne externe Assets.

## Starten

```bash
npm install
npm run dev
```

Dann die angezeigte URL (standardmäßig `http://localhost:5173`) im Browser öffnen und auf **Spiel starten** klicken.

Produktions-Build: `npm run build`, Vorschau davon: `npm run preview`.

## Steuerung

| Eingabe | Aktion |
| --- | --- |
| `W` `A` `S` `D` / Pfeiltasten | Bewegen (relativ zur Kamera) |
| Maus | Umsehen & Zielen (Pointer Lock) |
| Linke Maustaste | Aktive **Nahkampfwaffe** – Klick = Kombo (schlägt schon beim Drücken), **gedrückt halten** und loslassen = Spezialangriff der Waffe |
| Rechte Maustaste | Aktive **Fernkampfwaffe** – **gedrückt halten** lädt auf; erst ab halber Spannung löst Loslassen einen Schuss aus (Dauerfeuerwaffen schießen, solange gehalten wird). Beim Zielen Schulterblick, Fadenkreuz frei nach oben/unten |
| `1` … `9`, `0` | Waffe aus Slot 1–10 ausrüsten (Nahkampf → Linksklick, Fernkampf → Rechtsklick) |
| `Q` | Superattacke entfesseln (ab Stufe 10, lädt durch Kills) |
| Mausrad | Kameraabstand ändern |
| `Shift` / `Leertaste` | Sprint-Ausweichen mit kurzer Unverwundbarkeit, im letzten Moment = perfektes Ausweichen |
| `1` `2` `3` / Klick | Upgrade-Karte bei Stufenaufstieg wählen |
| `Esc` / `P` | Pause (Klick auf den Pause-Bildschirm setzt fort, dort auch die Stärke des Kamerawackelns) |
| `M` | Ton stumm schalten |

## Kampfgefühl

- **Direkt:** Der Schlag startet beim Drücken der Taste. Frühe Klicks werden gepuffert, der nächste Kombo-Schritt bricht die Erholung ab.
- **Zielhilfe:** Nahkampfangriffe richten sich auf den nächsten Gegner in Blickrichtung aus und machen einen kurzen Ausfallschritt.
- **Wucht:** Hit-Stop je nach Waffe und Treffer, zitternde und weggeschleuderte Gegner, zerberstende Körper, Kamerastoß in Schlagrichtung.
- **Finisher:** Der letzte Schlag jeder Kombo trifft härter und hat eine eigene Animation.
- **Perfektes Ausweichen:** Kurz vor einem Treffer ausweichen bringt Zeitlupe, eine kürzere Abklingzeit und einen garantierten kritischen Gegenschlag.
- **Kombozähler:** Treffer in Folge zählen hoch (Stark, Wütend, Klingensturm, Entfesselt).

## Schwierigkeit

Vor jeder Runde wählst du im Startbildschirm eine von fünf Stufen (Maus, `←`/`→` oder `1`–`5`, `Enter` startet). Die Wahl wird gespeichert. Sie verändert nur die Gegner: mehr Leben und mehr Schaden (auch Projektile und Boss-Angriffe).

| Stufe | Gegnerleben | Gegnerschaden |
| --- | --- | --- |
| 😭 Crying Baby | ×0,45 | ×0,35 |
| 🥖 Breadstick | ×0,72 | ×0,65 |
| ⚔️ Normal | ×1 | ×1 |
| ⚙️ Wolfram | ×1,75 | ×1,6 |
| ☢️ Atomic Bomb | ×2,8 | ×2,6 |

## Superattacken

Ab **Stufe 10** (und alle 10 Stufen erneut) wählst du aus **drei Superattacken**. Sie laden sich durch **Kills** auf (Brute = 2, Boss = 10 Punkte) und werden mit **Q** entfesselt – mit Zeitstopp, Schriftband, verdunkelter Welt und viel Schaden. Wählst du dieselbe Attacke erneut, steigt sie bis Stufe III (mehr Schaden, schneller geladen).

| Superattacke | Wirkung |
| --- | --- |
| ☄️ Himmelsbrecher | Meteorhagel auf die Horde, zum Schluss schlägt ein gewaltiger Himmelskörper ein |
| ⚡ Zorn des Donnergotts | Du schwebst empor, Dutzende Blitze lähmen die Gegner, Finale: Donnersäule mit Schockwelle |
| ⚔️ Tausend Klingen | Die Zeit gefriert, du springst von Gegner zu Gegner – dann zerbricht alles auf einmal |
| ❄️ Eiszeit | Frostwelle friert alles in Eiskristallen ein, die dann zerspringen |
| ☀️ Sonnenlanze | Riesiger Lichtstrahl, den du mit der Maus über das Schlachtfeld ziehst |
| 🌀 Leerenstrudel | Schwarzes Loch saugt alle Gegner ein und kollabiert in einer Explosion |

## Cheat-Konsole

Drücke **`-` `+` `I` `G` `P`** gleichzeitig (oder schnell nacheinander, innerhalb von 1,5 Sekunden) – im Startmenü, im Spiel, in der Pause oder bei der Kartenauswahl –, dann öffnet sich die Cheat-Konsole. `Esc` schließt sie (danach mit „Weiter“ zurück ins Spiel), `Tab` ergänzt Befehle, `↑`/`↓` blättert durch den Verlauf. `hilfe` listet alle Befehle.

| Befehl | Wirkung |
| --- | --- |
| `xp <n>` / `xp unendlich` | Erfahrung geben / dauerhaft unendlich XP (Stufen steigen automatisch) |
| `stufe <n>` · `autolevel` | Stufen überspringen · Upgrades automatisch wählen |
| `gott` · `heilen` · `leben <max>` | Unverwundbar · volle Heilung · maximales Leben setzen |
| `schaden <f>` · `tempo <f>` · `angriffstempo <f>` | Multiplikatoren für Schaden, Laufgeschwindigkeit, Angriffstempo |
| `waffen` · `waffe <id>` | Alle 22 Waffen freischalten · bestimmte Waffe ausrüsten |
| `super <id> [stufe]` · `super voll` · `super unendlich` | Superattacke setzen · aufladen · immer geladen |
| `welle <n>` · `spawn <typ> [n]` · `boss` · `töten` | Welle springen · Gegner erzeugen · Boss rufen · alle Gegner töten |
| `upgrade <id> [n]` · `tp <x> <z>` | Bestimmtes Upgrade geben · teleportieren |
| `schwierigkeit <id>` | Schwierigkeit mitten in der Runde wechseln (`baby`, `breadstick`, `normal`, `wolfram`, `atomic`) – lebende Gegner werden angepasst |

Daneben gibt es Schnellknöpfe, Schalter (Gottmodus, XP unendlich, Super unendlich, Auto-Aufstieg) und eine Waffenkammer, in der man jede Waffe per Klick ausrüstet.

## Spielprinzip

- Endlose Wellen: Gegner erscheinen über Portale rund um den Spieler, jede geschaffte Welle bringt eine kurze Verschnaufpause und etwas Heilung.
- Alle 5 Wellen erscheint ein Boss mit eigener Lebensleiste, Flächenangriff, Projektilsalve und beschworenen Dienern.
- Gegnertypen: Grunts, schnelle Runner, zähe Brutes, schießende Kultisten und Bosse.
- Besiegte Gegner lassen Erfahrungskristalle (und gelegentlich Heilung) fallen – einsammeln, um aufzusteigen.
- Bei jedem Stufenaufstieg gibt es 3 zufällige Verbesserungen (18 Upgrades in drei Seltenheitsstufen: Schaden, Reichweite, Tempo, Krit, Lebensraub, Mehrfachschuss, Durchschlag, Magnet usw.).
- Große, frei begehbare Karte (ca. 168 m Radius) mit Steinkreis-Arena, Ruinen, Wäldern, Felsen und Bergkulisse unter Dämmerlicht.
- **Waffen:** Nach jeder 3. Welle wählst du aus 3 neuen Waffen (bei vollem Inventar ersetzt du eine). 22 Waffen insgesamt – 12 Nahkampf (Schwert, Zwillingsdolche, Kriegshammer, Sturmspeer, Sense, Katana, Berserkeraxt, Glutklinge, Eisfang, Sturmbringer, Kettenmorgenstern, Rapier) und 10 Fernkampf (Bogen, Armbrust, Wurfbeile, Glutstab, Frostzepter, Sturmzepter, Sonnenspeer, Chakram, Totenkopfstab, Splitterstab). Jede hat eigenes Modell, Angriffsstil und Spezialangriff; Effekte wie Brennen, Frost, Betäubung, Kettenblitz, Explosionen, Zielsuche und Abpraller.
- Prozedurale Audio-Synthese (WebAudio) mit geschichteten Treffersounds, Hall und Kompressor.

## Technik

- `src/game.ts` – Renderer, Kamera, Zustandsautomat, Wellen, Boss-Logik, Pointer-Lock-Handhabung
- `src/player.ts` – Spieler, Steuerung, Waffeninventar, Kombos & Spezialangriffe, Posen-Animation
- `src/weapons.ts` – Waffenkatalog (Werte, Spezialangriffe, Modelle)
- `src/supers.ts` – Superattacken: Auswahl, Aufladen, Inszenierung (Meteore, Blitze, Zeitstopp, Eis, Lichtstrahl, schwarzes Loch)
- `src/difficulty.ts` – Schwierigkeitsstufen (Multiplikatoren für Gegnerleben und -schaden, gespeicherte Wahl)
- `src/cheats.ts` – Cheat-Konsole (Tastenkombination, Befehle, Schalter, Waffenkammer)
- `src/trail.ts` – leuchtende Schwungspur der Waffen
- `src/enemies.ts` – Gegnertypen, KI, Boss-Angriffe
- `src/models.ts` – Modell-Baukasten: verschmolzene Körperteil-Geometrien, Figuren-Material mit Rauheit/Metall/Leuchten pro Vertex und Randlicht
- `src/enemyModels.ts` – Gegnermodelle (Ghul, Imp, Stein-Oger, Kultist, Dämonenfürst), geteilt zwischen allen Gegnern
- `src/projectiles.ts` / `src/pickups.ts` – Pfeile, Gegnerprojektile, XP- & Heil-Orbs
- `src/world.ts` – Terrain-Shader, Himmel mit Wolken/Sternen, Bäume, Felsen, Gebirgsring, Kollisionen
- `src/grass.ts` – GPU-Gras (~78 000 Halme) mit Wind und Spieler-Verdrängung
- `src/ambient.ts` – Staub, Pollen und Glühwürmchen
- `src/fog.ts` – Höhennebel mit Sonnen-Streulicht (ersetzt den Standardnebel)
- `src/postfx.ts` – Bloom, Farbkorrektur, Vignette, Filmkorn, Druckwellen-Verzerrung, Radialunschärfe, Zeitlupen-Tönung
- `src/time.ts` – Hit-Stop und Zeitlupe
- `src/camera.ts` – Kamerawackeln, Kamerastoß und Zoom-Impuls
- `src/effects.ts` / `src/vfx/` – Treffer- und Explosionseffekte: Partikel, Schnittbögen, Druckwellen, Bodenspuren, Trümmer
- `src/upgrades.ts` – Upgrade-Katalog und Auswahl
- `src/ui.ts` / `src/style.css` – HUD, Bildschirme, Schadenszahlen
- `src/audio.ts` – Sound-Synthese
