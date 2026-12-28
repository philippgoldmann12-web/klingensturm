<img src="assets/icon.svg" width="64" height="64" alt="">

# Klingensturm — Horden des Zwielichts

**Im Browser spielen:** https://philippgoldmann12-web.github.io/klingensturm/

Ein 3D-Horden-Survivor im Browser (Three.js + Vite + TypeScript). Alle 3D-Modelle, Texturen, Effekte und Klänge entstehen im Code; nur Symbole und Schriften kommen von außen (siehe [Nachweise](#nachweise)).

## Starten

```bash
npm install
npm run dev
```

Dann die angezeigte URL (standardmäßig `http://localhost:5173`) im Browser öffnen und auf **Spiel starten** klicken.

Produktions-Build: `npm run build`, Vorschau davon: `npm run preview`.

## Tutorial

Beim ersten Besuch fragt das Spiel, ob du das Tutorial spielen willst. Später startest du es jederzeit im Hauptmenü (Knopf *Tutorial* oder `T`), und zwar komplett oder nur ein einzelnes Kapitel.

Du spielst jede Mechanik selbst nach; eine Übung ist erst geschafft, wenn du es getan hast. Sterben kannst du dabei nicht, und am Spielstand (Material, Schmiede, Helden, Chronik, Schwierigkeit) ändert sich nichts.

| Kapitel | Inhalt |
| --- | --- |
| 1 Erste Schritte | Umsehen, Kameraabstand, Laufen, Ausweichen |
| 2 Die Klinge · 3 Der Bogen | Kombo, Trefferserie, Spezialangriff, Zielen und volle Spannung |
| 4 Überleben | Warnflächen, perfektes Ausweichen, Gegner-Tricks |
| 5 Stärker werden | Erfahrung, Verbesserungen, Heilung |
| 6 Waffen · 7 Mutationen | Neue Waffe wählen und wechseln, zwei Mutationen ausprobieren |
| 8 Superattacke · 9 Helden | Wählen, aufladen, entfesseln; die Heldenfähigkeit |
| 10 Sammeln | Erz abbauen, Baum fällen, alle Materialien |
| 11 Orte & Relikte | Relikttruhe, Resonanz, alle Orte |
| 12 Die Gefahren | Spezialisten, Elite-Gegner, Boss |
| 13 So läuft eine Runde | Wellen, Schwierigkeit, Welten, Tasten |

Danach führt ein **Menü-Rundgang** durch Schwierigkeitswahl, Helden, Welten, Schmiede und Chronik. Im Tutorial: `Enter` weiter, `N` Übung überspringen, `Esc` Pause (dort *Kapitel wählen* oder *Tutorial beenden*).

## Steuerung

| Eingabe | Aktion |
| --- | --- |
| `W` `A` `S` `D` / Pfeiltasten | Bewegen (relativ zur Kamera) |
| Maus | Umsehen & Zielen (Pointer Lock) |
| Linke Maustaste | Aktive **Nahkampfwaffe** – Klick = Kombo (schlägt schon beim Drücken), **gedrückt halten** und loslassen = Spezialangriff der Waffe |
| Rechte Maustaste | Aktive **Fernkampfwaffe** – **gedrückt halten** lädt auf; erst ab halber Spannung löst Loslassen einen Schuss aus (Dauerfeuerwaffen schießen, solange gehalten wird). Beim Zielen Schulterblick, Fadenkreuz frei nach oben/unten |
| `1` … `9`, `0` | Waffe aus Slot 1–10 ausrüsten (Nahkampf → Linksklick, Fernkampf → Rechtsklick) |
| `Q` | Superattacke entfesseln (ab Stufe 7, lädt durch Kills) |
| Mausrad | Kameraabstand ändern |
| `Shift` / `Leertaste` | Sprint-Ausweichen mit kurzer Unverwundbarkeit, im letzten Moment = perfektes Ausweichen |
| `1` `2` `3` / Klick | Upgrade-Karte bei Stufenaufstieg wählen |
| `E` | Kristallader abbauen / Sonderbaum fällen / Ort auf der Karte nutzen |
| `R` | Fähigkeit des gewählten Helden |
| `K` `H` `R` `F` `C` `T` `O` (Startmenü) | Mit Freunden · Helden · Welten · Schmiede · Chronik · Tutorial · Einstellungen |
| `Esc` / `P` | Pause (Klick auf den Pause-Bildschirm setzt fort, `O` öffnet die Einstellungen) |
| `M` | Ton stumm schalten (wird gespeichert) |

## Mit Freunden online

Bis zu **vier Spieler** kämpfen gemeinsam gegen dieselbe Horde, jeder am eigenen Gerät (PC oder Handy, auch gemischt). Einen eigenen Server oder ein Konto braucht niemand.

1. Einer klickt im Hauptmenü auf **Mit Freunden** (Taste `K`) → **Raum öffnen** und schickt den Link oder den fünfstelligen Code weiter.
2. Die anderen öffnen den Link oder geben den Code unter **Mit Freunden** ein und melden sich bereit.
3. Der Gastgeber wählt Welt und Schwierigkeit und startet. Wer später kommt, kann in die laufende Runde einsteigen und landet auf der Stufe der Gruppe.

| Im Koop gilt | |
| --- | --- |
| Horde | Pro Mitspieler kommen 35 % mehr Gegner, und sie halten mehr aus (+50 %, Bosse +75 %) |
| Beute | Jeder bekommt Erfahrung und Material selbst, niemand nimmt dem anderen etwas weg |
| Karten | Das Spiel hält beim Auswählen nicht an; du bist solange geschützt, und die nächste Welle wartet kurz auf alle |
| Am Boden | Wer fällt, bleibt liegen: Ein Mitspieler stellt sich ein paar Sekunden daneben und hilft auf. Ist die Welle geschafft, stehen alle wieder |
| Ende | Liegen alle am Boden, ist die Runde vorbei und es geht zurück in den Raum |
| Pause | Die Runde läuft weiter und dein Held steht ungeschützt da – also vorher in Sicherheit bringen |
| Zeitlupe | Entfällt, weil alle in derselben Zeit spielen |

Verlässt der Gastgeber den Raum, endet die Runde für alle. Bricht die Verbindung eines Gastes ab, kommt er über *Zurück zur Gruppe* wieder hinein; nach dem Neuladen der Seite geschieht das von selbst.

Die Geräte sind direkt miteinander verbunden (WebRTC). Öffentliche Vermittler (PeerJS-Cloud und Nostr-Relais) helfen nur beim Finden, der Raumcode geht dabei nur als Prüfsumme hinaus. Wie bei jeder Direktverbindung können die Geräte die IP-Adresse des Gegenübers sehen. In sehr strengen Netzen (manche Firmen-, Schul- und Mobilfunknetze) kommt keine Direktverbindung zustande; dann hilft ein anderes WLAN oder ein Hotspot.

## Smartphone & Touch

Auf Handys und Tablets schaltet Klingensturm automatisch in den **Touch-Modus** (Hoch- und Querformat, ohne Pointer-Lock):

- **Links:** virtueller Analog-Stick zum Bewegen (richtet sich am Daumendruck aus).
- **Mitte / Rechts wischen:** Kamera drehen – auch während du die **Fernkampf-** oder **Nahkampf-Taste** gedrückt hältst, um direkt zu zielen.
- **Aktions-Tasten rechts:** Nahkampf (Tippen = Kombo, Halten = Spezialangriff), Fernkampf (Halten & Loslassen), Ausweichen, Heldenfähigkeit, Superattacke sowie ein Kontext-Knopf zum **Sammeln / Öffnen**.
- **Waffenwechsel & Pause:** Hotbar-Plätze sind direkt antippbar; oben links sitzt ein eigener Pause-Knopf.
- **Minispiele & Menüs:** Erzabbau, Holzfällen, Schmiede, Heldenhalle, Welten, Chronik, Tutorial und Einstellungen sind für Touch und kleine Bildschirme angepasst.

## Einstellungen

Über **Einstellungen** im Hauptmenü oder Pausenmenü (Taste `O`) lassen sich alle Optionen dauerhaft anpassen – alle Änderungen wirken sofort:

- **Klang:** Ton ein/aus (`M`), getrennte Regler für Gesamt-, Effekte-, Ambiente- und Musik-Lautstärke mit Beispielton beim Loslassen. Beim Tab-Wechsel pausiert der Ton automatisch.
- **Steuerung & Kamera:** Mausempfindlichkeit (0,4× bis 2,5×), Sichtfeld / FOV (50° bis 85°) und Kamerawackeln (Aus / Halb / Voll).
- **Grafik & Anzeige:** Grafikqualität (Niedrig / Mittel / Hoch / Ultra, wirkt sofort), *Flüssig halten* (senkt bei Rucklern kurz die innere Auflösung), Schadenszahlen an/aus sowie eine optionale FPS-Anzeige oben rechts.
- **Standardwerte:** setzt alle Optionen mit einem Klick zurück.

Nach dem Tod oder Abbruch geht es ohne Neuladen der Seite direkt ins Hauptmenü, in die Schmiede oder per *Nochmal spielen* sofort in die nächste Runde.

## Grafik, Wetter und Musik

- **Licht:** Jedes Feuer, jeder Kristall und jede Explosion beleuchtet Boden, Bäume und Figuren. Lichtstrahlen fallen durch Dunst und Baumkronen, Umgebungsverdeckung und Kontaktschatten geben allem Bodenhaftung.
- **Spiegelungen:** Eis, Moorwasser und nasser Stein spiegeln die Szene, Metall spiegelt den aktuellen Himmel.
- **Tageszeiten und Wetter** (Zwielichtheide): Jede Welle hat eine eigene Stimmung – goldener Abend, Sonnenuntergang, Blaue Stunde, Vollmond, Gewitter, Nebel, Morgen, Sonnenregen, violette Dämmerung und Blutmond. Bei Regen wird der Boden nass, Blitze erhellen die Szene.
- **Natur:** dichtes Gras mit durchscheinendem Gegenlicht, Laubbäume und Tannen aus einzelnen Blättern und Zweigen, Büsche, Blumen, Farne, Felsen mit Bruchkanten.
- **Menüräume:** Schmiede, Heldenhalle, Chronik und Weltenwahl sind ausgebaute 3D-Orte. Jedes der 30 Relikte ist eine eigene Skulptur, jede Welt eine schwebende Insel.
- **Musik:** Jede Welt hat ihr eigenes, live erzeugtes Stück. Es wird im Kampf dichter und bekommt beim Boss eine eigene Lage.

| Stufe | Gedacht für |
| --- | --- |
| Niedrig | schwache Geräte: ohne Schatten und Bloom |
| Mittel | Handys und Tablets (dort voreingestellt) |
| Hoch | Desktop-Grafikkarten (voreingestellt), 60 Bilder/s bei 2560×1440 auf einer GTX 1060 |
| Ultra | starke Grafikkarten: volle Auflösung, 4096er-Schatten, feinste Lichtstrahlen und Spiegelungen |

## Kampfgefühl

- **Direkt:** Der Schlag startet beim Drücken der Taste. Frühe Klicks werden gepuffert, der nächste Kombo-Schritt bricht die Erholung ab.
- **Zielhilfe:** Nahkampfangriffe richten sich auf den nächsten Gegner in Blickrichtung aus und machen einen kurzen Ausfallschritt.
- **Wucht:** zitternde und weggeschleuderte Gegner, zerberstende Körper, Kamerastoß in Schlagrichtung.
- **Finisher:** Der letzte Schlag jeder Kombo trifft härter und hat eine eigene Animation.
- **Perfektes Ausweichen:** Kurz vor einem Treffer ausweichen bringt Zeitlupe, eine kürzere Abklingzeit und einen garantierten kritischen Gegenschlag.
- **Kombozähler:** Treffer in Folge zählen hoch (Stark, Wütend, Klingensturm, Entfesselt).

## Schwierigkeit

Vor jeder Runde wählst du im Startbildschirm eine von fünf Stufen (Maus, `←`/`→` oder `1`–`5`, `Enter` startet). Die Wahl wird gespeichert. Sie gibt den Gegnern mehr Leben und mehr Schaden (auch Projektile und Boss-Angriffe) und dir mehr Schmiede-Material.

| Stufe | Gegnerleben | Gegnerschaden |
| --- | --- | --- |
| 😭 Crying Baby | ×0,45 | ×0,35 |
| 🥖 Breadstick | ×0,72 | ×0,65 |
| ⚔️ Normal | ×1 | ×1 |
| ⚙️ Wolfram | ×1,75 | ×1,6 |
| ☢️ Atomic Bomb | ×2,8 | ×2,6 |

## Superattacken

Ab **Stufe 7** (danach bei 20, 30, 40 …) wählst du aus **drei Superattacken**. Sie laden sich durch **Kills** auf (Brute = 2, Boss = 10 Punkte) und werden mit **Q** entfesselt – mit Zeitstopp, Schriftband, verdunkelter Welt und viel Schaden. Wählst du dieselbe Attacke erneut, steigt sie bis Stufe III (mehr Schaden, schneller geladen).

| Superattacke | Wirkung |
| --- | --- |
| ☄️ Himmelsbrecher | Meteorhagel auf die Horde, zum Schluss schlägt ein gewaltiger Himmelskörper ein |
| ⚡ Zorn des Donnergotts | Du schwebst empor, Dutzende Blitze lähmen die Gegner, Finale: Donnersäule mit Schockwelle |
| ⚔️ Tausend Klingen | Die Zeit gefriert, du springst von Gegner zu Gegner – dann zerbricht alles auf einmal |
| ❄️ Eiszeit | Frostwelle friert alles in Eiskristallen ein, die dann zerspringen |
| ☀️ Sonnenlanze | Riesiger Lichtstrahl, den du mit der Maus über das Schlachtfeld ziehst |
| 🌀 Leerenstrudel | Schwarzes Loch saugt alle Gegner ein und kollabiert in einer Explosion |
| 🦌 Wilde Jagd | Eine Geisterherde stürmt durch die Horde |
| 🐙 Ruf der Tiefe | Etwas Großes greift aus dem Boden |
| 🪷 Morgenblüte | Eine Lichtblüte entfaltet sich über dem Schlachtfeld |

## Welten

Im Startmenü unter **Welten** (`R`) wählst du den Schauplatz. Die Wahl wird gespeichert.

| Welt | Was sie verändert |
| --- | --- |
| Zwielichtheide | Deckung durch Bäume und Säulen, keine Gefahren im Boden – gut zum Lernen |
| Glutschlund | Lava verbrennt dich und die Horde, Glutschlote werfen alles in die Luft, Vulkanausbrüche |
| Frostweite | Glatteis, platzende Frostkristalle, Schneestürme – an Lagerfeuern wärmst du dich |
| Leuchtsumpf | Sprungpilze, giftige Sporenblasen, bremsendes Wasser, Nachtblüten |

## Helden

Unter **Helden** (`H`) wählst du, wer kämpft. Neue Helden schaltest du durch erspielte Ziele oder Material frei.

| Held | Fähigkeit (`R`) | Eigenheit |
| --- | --- | --- |
| Stahlritter | – | Volle Wirkung aller Waffen und Mutationen |
| Nachtschleicher | Ernte: zerschneidet alle Gezeichneten | Drei Sprintladungen, die zeichnen |
| Glutkoloss | Ablassen: Magma-Explosion | Sammelt Hitze, Ausweichen ist ein Rammstoß |
| Sternenseherin | Sternbild: drei Sterne spannen ein Feld | Nachladender Schild, Ausweichen ist ein Teleport |

## Bosse und Elite-Gegner

Alle 5 Wellen kommt ein Boss mit drei Phasen und angekündigten Angriffen:

- **Grollhorn, der Mauerbrecher** – Sturmangriffe; lock es gegen einen Findling.
- **Morren, der Totenglöckner** – Klangwellen mit Lücken.
- **Vesperia, die Spiegelfürstin** – finde die echte unter den Trugbildern.
- **Orreron, der Sternenwächter** – rotierende Strahlen und Anker, die seinen Schild halten.
- **Der Dämonenfürst** – ab halbem Leben im Zorn.

Ab Welle 4 tauchen **Elite-Gegner** auf: Bollwerk, Glutbringer, Sturmgeladen, Schattenspringer, Wächter und Blutgier, später auch kombiniert.

## Relikte, Orte und Chronik

- **30 Relikte** in fünf Aspekten (Glut, Sturm, Frost, Blut, Leere). Zwei und vier Relikte eines Aspekts wecken eine Resonanz.
- **Orte auf der Karte:** Relikttruhe, Blutaltar, Obelisk, Fluchstein, Quelle, Schmiedefeuer, Schwurglocke und Gefallener Stern. Besiegte Bosse hinterlassen eine Truhe.
- **Chronik** (`C`): 26 Taten mit Belohnungen, vier Segen, freischaltbare Relikte.

## Die Schmiede

Die Schmiede ist ein eigenes Fenster im **Hauptmenü** (Knopf *Schmiede* oder `F`). Während einer Runde öffnet sie sich nicht: Dort sammelst du Material, hinterher baust du damit. Der Fortschritt wird im Browser gespeichert.

Dort kannst du:

- **Neue Waffen schmieden.** Sechs Waffen gibt es nur hier. Erst wenn sie gebaut sind, tauchen sie auch in den Runden auf.
- **Waffen aufwerten** (Stufe 1–5). Jede Stufe gibt mehr Schaden (bis ×1,75), bis zu drei Mutationsplätze gibt es ab Stufe 4. Das geht auch mit den Waffen, die du in den Runden findest.
- **Mutationen einsetzen und umbauen** (kostenlos).
- **Startwaffen wählen** – deine beiden Waffen für die nächste Runde (Start- und Schmiedewaffen).

| Schmiedewaffe | Art | So kämpft sie |
| --- | --- | --- |
| Titanenfäuste | Nah | Rasende Hiebfolgen; aufgeladen Aufwärtshaken und Bodenschlag |
| Leerenklinge | Nah | Aufgeladen reißt sie einen Riss, der ansaugt und kollabiert |
| Drachenzahn | Nah | Schweres Großschwert; aufgeladen Feueratem |
| Funkenrepetierer | Fern | Dauerfeuer, das immer schneller wird |
| Runenkanone | Fern | Schwere Kugeln mit Explosion und Rückstoß |
| Winterauge | Fern | Schwebende Frostkugel, die Blitze auf Gegner schleudert |

### Material

| Material | Woher | Wofür |
| --- | --- | --- |
| Schattenstahl | Fast alle Gegner, Bonus nach jeder Welle | Alles |
| Seelenglas | Brocken und Spezialisten | Aufwerten, manche Waffen |
| Dämonenkern | Nur Bosse | Die stärksten Waffen, Stufe 5 |
| Glut-, Frost-, Sturmkristall | Kristalladern auf der Karte | Schmiedewaffen und höhere Stufen |
| Eisenholz | Eisenholzbäume | Nahkampf: Bau und Aufwerten |
| Mondholz | Mondweiden | Fernkampf: Bau und Aufwerten |
| Blutholz | Blutbäume | Die schweren Waffen, alle Waffen ab Stufe 4 |

Eingesammeltes Material bleibt dir auch, wenn du fällst.

### Wie viel es gibt

Je weiter du kommst und je höher die Schwierigkeit, desto mehr Material gibt es.

| Schwierigkeit | Beute-Faktor | Zusätzliche Vorkommen |
| --- | --- | --- |
| Crying Baby | ×0,7 | – |
| Breadstick | ×0,85 | – |
| Normal | ×1 | +1 |
| Wolfram | ×1,35 | +2 |
| Atomic Bomb | ×1,75 | +3 |

Adern und Bäume bringen pro Welle zusätzlich 10 % mehr, Gegner 5 % mehr.

### Adern und Sonderbäume

Mit **jeder Welle** verschwindet, was noch auf der Karte steht, und neue Vorkommen tauchen rund um dich auf: zu Beginn vier bis sieben, später bis zu zwölf, je zur Hälfte Kristalladern und Sonderbäume. Lichtsäulen und Pfeile am Bildrand zeigen dir den Weg. Mit `E` startet das passende Minispiel. Ist es geschafft, geht es sofort weiter, und eine kleine Meldung am Rand nennt die Beute.

- **Kristallader:** Du schlägst die Erzbrocken mit der Spitzhacke ab. Treffer auf den leuchtenden Ring zählen dreifach. Dabei **läuft die Horde mit halbem Tempo weiter** und kann dich treffen (`Esc` bricht ab), dafür bringt die Ader **doppelt so viel**.
- **Sonderbaum:** Du fällst ihn im Takt: Klick oder Leertaste, wenn der schrumpfende Ring den Zielring trifft. Erst die eine Seite, dann die andere – dann kippt der Stamm. Währenddessen **läuft die Horde mit Vierteltempo weiter** (`Esc` bricht ab).

### Mutationen

Mutationen machen die Waffe nicht bloß stärker, sondern ändern, wie man spielt. Sie gehören zur Waffe und lassen sich stapeln (widersprüchliche schließen sich aus).

| Nahkampf | So spielst du dann |
| --- | --- |
| 🪃 Wurfklinge | Die Waffe fliegt zum Fadenkreuz und zurück; aufgeladen bleibt sie dort als Säge |
| 🌀 Klingentanz | Geisterklingen kreisen von selbst; halten weitet den Kreis, loslassen schleudert sie hinaus |
| 👥 Schattenecho | Schwache Hiebe, die ein Schatten 1 s später mit voller Wucht wiederholt – Fallen stellen |
| 💨 Klingensprint | Der Sprint zerschneidet alles; Kills laden ihn sofort nach |
| ⚖️ Richtersiegel | Klicks zeichnen, der aufgeladene Angriff sprengt alle Siegel auf dem Feld |
| 🎱 Kanonenschlag | Getroffene fliegen als Kugeln und reißen weitere mit |
| 🌙 Blutmond | Jeder Hieb schickt eine riesige Sichel und kostet Leben; Kills heilen |
| 🛡️ Konterklinge | Sechsfacher Schaden gegen ausholende Gegner, sonst schwach; Geschosse parieren |
| 🗡️ Titanenklinge | Riesige Waffe: viel Reichweite und Schaden, dafür träge |
| 🪨 Erdspalter | Jeder Hieb treibt eine Felsspalte durch die Horde |
| 👻 Phantomheer | Gefallene kämpfen als Geisterkrieger für dich |
| 🔥 Brandspur | Du hinterlässt brennenden Boden, der aufgeladene Angriff sprengt ihn |

| Fernkampf | So spielst du dann |
| --- | --- |
| ✨ Sprungschuss | Du teleportierst dich zum Einschlag |
| 🧲 Rückruf | Geschosse bleiben liegen; RMB antippen reißt sie durch die Gegner zurück |
| 🗼 Wachposten | Du stellst bis zu drei selbstfeuernde Kopien deiner Waffe auf |
| 🔆 Dauerstrahl | RMB halten: ein Strahl, der heißer wird, solange er trifft |
| ☄️ Sternenregen | Zielkreis am Boden, kurz darauf hagelt es von oben |
| ⛓️ Kettenharpune | Treffer reißen Gegner heran, der nächste Hieb ist kritisch |
| 🕳️ Singularität | Einschläge öffnen ein schwarzes Loch, das ansaugt und implodiert |
| 🔗 Seelenfessel | Getroffene werden verkettet, Schaden springt auf alle über |
| 💣 Sprengfallen | Statt zu schießen wirfst du Minen; RMB antippen zündet alle |
| 🌟 Sternenschild | Geschosse kreisen um dich; RMB antippen feuert alle ab |
| 💎 Splitterschuss | Jeder Treffer zerbirst in fünf Splitter |
| ☄️ Komet | Langsames Aufladen, ein riesiger Komet pflügt durch alles |

In der Cheat-Konsole: `rune <id>` (z. B. `rune strahl`), `rune weg`, `material [n]`, `freischalten`, `ader`, `baum`.

## Cheat-Konsole

Drücke **`-` `+` `I` `G` `P`** gleichzeitig (oder schnell nacheinander, innerhalb von 1,5 Sekunden) – im Startmenü, im Spiel, in der Pause oder bei der Kartenauswahl –, dann öffnet sich die Cheat-Konsole. `Esc` schließt sie (danach mit „Weiter“ zurück ins Spiel), `Tab` ergänzt Befehle, `↑`/`↓` blättert durch den Verlauf. `hilfe` listet alle Befehle.

| Befehl | Wirkung |
| --- | --- |
| `xp <n>` / `xp unendlich` | Erfahrung geben / dauerhaft unendlich XP (Stufen steigen automatisch) |
| `stufe <n>` · `autolevel` | Stufen überspringen · Upgrades automatisch wählen |
| `gott` · `heilen` · `leben <max>` | Unverwundbar · volle Heilung · maximales Leben setzen |
| `schaden <f>` · `tempo <f>` · `angriffstempo <f>` | Multiplikatoren für Schaden, Laufgeschwindigkeit, Angriffstempo |
| `waffen` · `waffe <id>` | Alle 36 Waffen freischalten · bestimmte Waffe ausrüsten |
| `super <id> [stufe]` · `super voll` · `super unendlich` | Superattacke setzen · aufladen · immer geladen |
| `welle <n>` · `spawn <typ> [n]` · `boss` · `töten` | Welle springen · Gegner erzeugen · Boss rufen · alle Gegner töten |
| `rune <id>` · `rune weg` | Mutation auf die geführte Waffe (nur für diese Runde) · Mutationen entfernen |
| `material [n]` · `freischalten` · `ader` · `baum` | Material geben · alles schmieden und auf Stufe 5 · Kristallader oder Sonderbaum erzeugen |
| `welt <zwielicht\|glut\|frost\|moor>` · `ereignis` | Welt wechseln · Weltereignis auslösen |
| `held <name>` · `helden` | Held wechseln · alle Helden freischalten |
| `boss <name>` · `elite [art\|alle]` | Bestimmten Boss oder Elite-Gegner rufen |
| `relikt <id\|wahl\|alle\|weg>` · `ort [name\|alle]` | Relikte geben · Orte auf der Karte erzeugen |
| `upgrade <id> [n]` · `tp <x> <z>` | Bestimmtes Upgrade geben · teleportieren |
| `schwierigkeit <id>` | Schwierigkeit mitten in der Runde wechseln (`baby`, `breadstick`, `normal`, `wolfram`, `atomic`) – lebende Gegner werden angepasst |

Daneben gibt es Schnellknöpfe, Schalter (Gottmodus, XP unendlich, Super unendlich, Auto-Aufstieg) und eine Waffenkammer, in der man jede Waffe per Klick ausrüstet.

## Spielprinzip

- Endlose Wellen: Gegner erscheinen über Portale rund um den Spieler, jede geschaffte Welle bringt eine kurze Verschnaufpause und etwas Heilung.
- Alle 5 Wellen erscheint ein Boss mit eigener Lebensleiste (siehe oben).
- Gegnertypen: Grunts, schnelle Runner, zähe Brutes, schießende Kultisten, Bosse – und zehn Spezialisten mit eigenen Kniffen (siehe unten).
- Besiegte Gegner lassen Erfahrungskristalle (und gelegentlich Heilung) fallen – einsammeln, um aufzusteigen.
- Bei jedem Stufenaufstieg gibt es 3 zufällige Verbesserungen (18 Upgrades in drei Seltenheitsstufen: Schaden, Reichweite, Tempo, Krit, Lebensraub, Mehrfachschuss, Durchschlag, Magnet usw.).
- Große, frei begehbare Karte (ca. 168 m Radius) mit Steinkreis-Arena, Ruinen, Wäldern, Felsen und Bergkulisse unter Dämmerlicht.
- **Waffen:** Nach jeder 3. Welle wählst du aus 3 neuen Waffen (bei vollem Inventar ersetzt du eine). 36 Waffen insgesamt, ein Teil davon aus der Schmiede. Von Anfang an im Spiel: 12 Nahkampf (Schwert, Zwillingsdolche, Kriegshammer, Sturmspeer, Sense, Katana, Berserkeraxt, Glutklinge, Eisfang, Sturmbringer, Kettenmorgenstern, Rapier) und 10 Fernkampf (Bogen, Armbrust, Wurfbeile, Glutstab, Frostzepter, Sturmzepter, Sonnenspeer, Chakram, Totenkopfstab, Splitterstab). Dazu kommen Blutkrallen, Pulverhorn, Totenglocke, Gezeitenzacke, Sonnenfächer, Spiegelharfe, Dornenkeim und Sternbohrer. Jede hat eigenes Modell, Angriffsstil und Spezialangriff; Effekte wie Brennen, Frost, Betäubung, Kettenblitz, Explosionen, Zielsuche und Abpraller.
- Prozedurale Audio-Synthese (WebAudio) mit geschichteten Treffersounds, Hall und Kompressor.

## Angriffsmuster

Jeder Sonderangriff kündigt sich mit einer Warnfläche oder einem Leuchten an. Schwere Treffer brechen Ghule, Imps und Kultisten dabei ab.

| Gegner | Angriffe |
| --- | --- |
| Ghul | Sprung dorthin, wo du hinläufst |
| Imp | Doppelstich: rast durch dich hindurch und zurück |
| Stein-Oger | Beben mit Druckwelle, Felswurf, Ansturm (in einen Fels gelockt ist er betäubt) |
| Kultist | Geschossfächer, Runenregen, Blinzelsprung mit brennender Lache |
| Dämonenfürst | Zwei versetzte Salven, häufigerer Stampfer |

Auch die Spezialisten haben dazugelernt: Seitenstrahlen beim Lichtschützen, Donnerschlag beim Kriegstrommler, Geschosskranz beim Schlundauge und beim Grabwurm, Gräberkreis beim Seelenhirten, Lachen bei Gallertmutter und Pulverzecke.

## Die zehn Spezialisten

Beim ersten Auftauchen erscheint oben rechts ein Steckbrief mit einem Tipp.

| Gegner | ab Welle | Kniff |
| --- | --- | --- |
| 💣 Pulverzecke | 2 | Explodiert neben dir. Die Explosion trifft auch Gegner: mitten in der Horde erledigt, gibt es eine Kettenreaktion |
| 💎 Gierschlund | 3 | Tarnt sich als Häufchen Erfahrungskristalle und schnappt zu, gibt dafür viel Erfahrung |
| 🟢 Gallertmutter | 3 | Teilt sich beim Tod zweimal |
| 🎯 Lichtschütze | 4 | Laser zielt, rastet weiß ein, feuert. Ausweichen oder hinter eine Säule |
| 💰 Goldwichtel | 4 | Flieht mit seinem Schatz und verschwindet nach 14 Sekunden |
| ⛓️ Kettenbrüder | 6 | Zwischen ihnen hängt eine glühende Kette. Stirbt einer, rast der andere |
| 🪱 Grabwurm | 6 | Unter der Erde unverwundbar, bricht unter dir hervor, oben nimmt er mehr Schaden |
| 🥁 Kriegstrommler | 7 | Jeder vierte Schlag macht die Horde schneller und härter |
| 👁️ Schlundauge | 8 | Zieht dich an und frisst deine Erfahrung – beim Tod gibt es sie mit Zinsen zurück |
| 🏮 Seelenhirte | 9 | Erweckt Gefallene als Wiedergänger |

In der Cheat-Konsole: `spawn alle` oder z. B. `spawn wurm 3`.

## Technik

- `src/game.ts` – Renderer, Kamera, Zustandsautomat, Wellen, Boss-Logik, Pointer-Lock-Handhabung
- `src/tutorial/` – Tutorial: Lehrplan (`lessons.ts`), Ablauf in der Arena, Kapitelwahl und Menü-Rundgang
- `src/sandbox.ts` – sperrt im Tutorial alles Speichern
- `src/net/` – Koop: Raum und Treffpunkt (`room.ts`, `lobby.ts`), Verbindung (`signal.ts`, `link.ts`), gemeinsame Runde (`coop.ts`), Mitschnitt der Horde (`recorder.ts`), Mitspieler und Gegner auf fremden Bildschirmen (`ghost.ts`, `puppet.ts`)
- `src/player.ts` – Spieler, Steuerung, Waffeninventar, Kombos & Spezialangriffe, Posen-Animation
- `src/weapons.ts` – Waffenkatalog (Werte, Spezialangriffe, Modelle)
- `src/supers.ts` – Superattacken: Auswahl, Aufladen, Inszenierung (Meteore, Blitze, Zeitstopp, Eis, Lichtstrahl, schwarzes Loch)
- `src/forge.ts` – die 24 Mutationen, Unverträglichkeiten, Karten-Skizzen
- `src/forgeScreen.ts` / `src/forge.css` – das Schmiede-Fenster mit eigener 3D-Werkstatt
- `src/meta.ts` – dauerhafter Fortschritt: Material, Baupläne, Waffenstufen, Ausrüstung
- `src/harvest.ts` – Adern und Bäume auf der Karte, Erneuerung pro Welle
- `src/minigame.ts` – gemeinsames Gerüst der Sammel-Minispiele
- `src/mining.ts` / `src/woodcutting.ts` – Erz abbauen, Bäume fällen
- `src/treeModels.ts` – die drei Sonderbäume
- `src/forgeMelee.ts` / `src/forgeRanged.ts` – was die Mutationen im Spiel tun
- `src/difficulty.ts` – Schwierigkeitsstufen (Multiplikatoren für Gegnerleben und -schaden, gespeicherte Wahl)
- `src/cheats.ts` – Cheat-Konsole (Tastenkombination, Befehle, Schalter, Waffenkammer)
- `src/trail.ts` – leuchtende Schwungspur der Waffen
- `src/vfx/ribbon.ts` – Leuchtbänder: Schweife, Strahlen, Ketten, Schnittspuren
- `src/vfx/magic.ts` – Geisterklingen, Runenkreise, Lichtsäulen, Strudel, Blutsichel
- `src/enemies.ts` – Gegnertypen, Werte, Grund-KI, Boss-Angriffe, Wellenmix
- `src/enemyAI.ts` – Verhalten und Steckbriefe der zehn Spezialisten
- `src/models.ts` – Modell-Baukasten: verschmolzene Körperteil-Geometrien, Figuren-Material mit Rauheit/Metall/Leuchten pro Vertex und Randlicht
- `src/enemyModels.ts` – Gegnermodelle (Ghul, Imp, Stein-Oger, Kultist, Dämonenfürst), geteilt zwischen allen Gegnern
- `src/enemyModelsNew.ts` – Modelle der Spezialisten, inklusive durchsichtigem Gallert-Material
- `src/projectiles.ts` / `src/pickups.ts` – Pfeile, Gegnerprojektile, XP- & Heil-Orbs
- `src/worlds/` – die drei neuen Welten, ihre Gefahren, Klänge und die Weltenwahl
- `src/boss/` – Bosse, Bodenangriffe, Elite-Arten
- `src/hero*.ts` – Helden: Werte, Modelle, Fähigkeiten, Heldenhalle
- `src/relics.ts` · `src/landmarks.ts` · `src/chronicle*.ts` · `src/discovery.ts` – Relikte, Orte, Chronik
- `src/arsenal*.ts` · `src/rites.ts` · `src/riteModels.ts` – die neuen Waffen und Superattacken
- `src/world.ts` – Terrain-Shader, Bäume, Felsen, Säulen, Feuerschalen, Gebirgsring, Kollisionen
- `src/arenaFloor.ts` / `src/scenery.ts` – Arenaboden (Steinplatten, Runen), Flammen, Banner
- `src/sky.ts` / `src/daytime.ts` – Himmel (Wolken, Sterne, Mond, Polarlicht, Regenbogen) und die zehn Tageszeiten samt Wetter
- `src/flora.ts` – Bäume, Büsche, Blumen und Felsen
- `src/rooms/` – Heldenhalle, Schmiede, Reliktkammer und die 30 Relikt-Skulpturen
- `src/music/` – Komposition und Klangerzeugung der Musik
- `src/footing.ts` – goldener Standring unter dem Spieler
- `src/grass.ts` – GPU-Gras (~78 000 Halme) mit Wind und Spieler-Verdrängung
- `src/ambient.ts` – Staub, Pollen und Glühwürmchen
- `src/fog.ts` – Höhennebel mit Sonnen-Streulicht (ersetzt den Standardnebel)
- `src/postfx.ts` – Bildaufbau: Szene, Lichtfeld, Spiegelungen, Bloom, Tiefenunschärfe, Farbkorrektur, Druckwellen-Verzerrung
- `src/render/` – Bausteine dafür: Shader, Lichtfeld, Stimmung pro Welt, Regen, Bergkette, Menüräume, automatische Auflösung
- `src/time.ts` – Zeitlupe
- `src/camera.ts` – Kamerawackeln, Kamerastoß und Zoom-Impuls
- `src/effects.ts` / `src/vfx/` – Treffer- und Explosionseffekte: Partikel, Schnittbögen, Druckwellen, Bodenspuren, Trümmer
- `src/upgrades.ts` – Upgrade-Katalog und Auswahl
- `src/ui.ts` / `src/style.css` / `src/hud.css` / `src/hudfx.css` – Bildschirme, HUD, Schadenszahlen
- `src/markers.ts` / `src/cardfx.ts` – Wegweiser am Bildrand, räumliche Auswahlkarten
- `src/icons.ts` – eingebettete Symbole (nur die benutzten)
- `src/audio.ts` – Sound-Synthese

## Nachweise

- Symbole: [game-icons.net](https://game-icons.net) von Lorc, Delapouite und Mitwirkenden, Lizenz [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) (eingefärbt, Auswahl in `src/icons.ts`).
- Schriften: [Cinzel](https://fonts.google.com/specimen/Cinzel) und [Barlow](https://fonts.google.com/specimen/Barlow), SIL Open Font License 1.1, über [Fontsource](https://fontsource.org).
- Koop-Verbindung: [PeerJS](https://peerjs.com) und [Trystero](https://github.com/dmotz/trystero), beide MIT-Lizenz.
