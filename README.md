# Chromatogramviewer

Legt runs van GC en LC over elkaar of onder elkaar, meet de pieken en slaat een figuur op voor een verslag. Voor wie runs wil vergelijken zonder het programma van het instrument.

*English: lays GC and LC runs over each other, measures the peaks and saves a figure for a report. Use the English button at the top right.*

<!-- screenshots:start -->
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png"><img src="docs/screenshots/overview.png" alt="Het voorbeeld in Chromatogramviewer" width="1200"></picture>
<!-- screenshots:end -->

## Gebruiken

1. Download `Chromatogram-Viewer.html` bij [Releases](../../releases/latest).
2. Dubbelklik op het bestand. Het opent in je browser.
3. Sleep bestanden of een hele `.D`-map in het venster.

Installeren is niet nodig. Op het startscherm staat een verzonnen voorbeeld.

## Wat het kan

- Runs over elkaar of onder elkaar tonen, zoals gemeten of met de hoogste piek op 100%.
- Inzoomen door te slepen, en een run in de tijd verschuiven.
- Pieken zoeken met tijd, hoogte, oppervlak en breedte. Je geeft ze een naam en neemt die over in andere runs.
- Een golflengte uit diode-arraydata of een m/z uit massaspectra als lijn toevoegen.
- De figuur opslaan als PNG (300 dpi) of SVG, met maat in centimeters, lettergrootte en een versie in zwart-wit. De pieken gaan naar CSV.

## Welke bestanden

| Bron | Bestanden |
| --- | --- |
| Agilent ChemStation en OpenLab | `.D`-map, `.ch`, `.uv`, `.ms`, `.dx` |
| Uitwisselformaten | AIA/ANDI (`.cdf`), mzML |
| Tekst | Shimadzu ASCII, Chromeleon, Waters `.arw`, elke tabel met een tijdkolom |

Niet leesbaar: Thermo `.raw`, Shimadzu `.lcd`, `.gcd` en `.qgd`, Waters `.raw`, Agilent MassHunter en mzML met numpress. Exporteer zulke runs als AIA, gewone mzML of tekst.

## Internet en updates

Je bestanden blijven op je eigen computer. Zodra je een bestand opent, blokkeert de browser elke verbinding. Het kijkt hoogstens één keer per dag bij GitHub of er een nieuwe versie is; uitzetten kan bij *Uitleg*. Met *Bijwerken* vervangt het zichzelf in Chrome en Edge. In andere browsers download je zo het nieuwe bestand.

## Waar je op moet letten

- Niet gevalideerd. Gebruik het om te vergelijken en voor verslagen, niet voor zaakwerk of in plaats van het instrumentprogramma.
- Dezelfde retentietijd bewijst niet dat het dezelfde stof is.
- Oppervlakken hangen af van de basislijn die een programma kiest. Bij 29 losse pieken week de helft hooguit 1,6% af van het oppervlak dat ChemStation gaf, en 0,4% in hoogte. Het programma vond 29 van de 50 losse pieken uit die tabellen. Over alle soorten pieken, ook overlappende en heel kleine, vond het 420 van de 1021 en was de mediane afwijking in oppervlak 26%. Gebruik voor een gehalte dus de integratie van het instrument.
- Negatieve pieken worden getekend, maar niet gezocht.

Getest met openbare bestanden van echte instrumenten:

- **Inlezen:** 27 signalen uit Agilent-bestanden (`.ch`, `.uv`, `.ms`, `.dx`) hebben dezelfde getallen als de controlewaarden van rainbow. AIA, mzML en tekst openen, maar zijn niet met een ander programma vergeleken. Van `.ch` versie 8 was er geen testbestand. Vier `.ms`-bestanden van een afgebroken run zijn niet te lezen.
- **Browser:** Chromium op Linux. Niet getest: Firefox, Safari, plakken vanaf het klembord en het opslagvenster van de updater.

## Bronnen

De formaten van Agilent zijn niet openbaar beschreven. De kennis erover komt uit [chromConverter](https://github.com/ethanbass/chromConverter) en [rainbow](https://rainbow-api.readthedocs.io); er is geen code uit overgenomen. De testbestanden komen uit [chromConverterExtraTests](https://github.com/ethanbass/chromConverterExtraTests) en rainbow en zitten niet in deze repository.

## Voor ontwikkelaars

Geschreven in JavaScript als één HTML-bestand, omdat het dan zonder installatie opent en bestanden de computer niet verlaten. Er zijn geen dependencies. `read.js` leest de bestanden, `calc.js` zoekt en meet pieken, `figure.js` tekent het chromatogram, `app.js` de interface, `text.js` de teksten en `example.js` het verzonnen voorbeeld. `style.css` bepaalt het uiterlijk. De bestanden die met `kit` beginnen zijn in elke tool uit [tool-starter](https://github.com/svgbml/tool-starter) hetzelfde.

```
node --test       # tests
node build.js     # maakt dist/Chromatogram-Viewer.html
node look.js      # opent het programma in een browser en maakt schermafbeeldingen (heeft Playwright nodig)
```

Nieuwe versie uitbrengen: verhoog `version` in `tool.js` en start bij *Actions* de workflow *Release*. Die maakt de release en zet het programma op de branch `program`, waar de updater kijkt. De updater werkt alleen als de repository openbaar is.
