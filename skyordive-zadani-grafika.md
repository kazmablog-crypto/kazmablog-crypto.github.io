# Zadání pro Claude: grafický upgrade Sky or Dive

> Zkopíruj celé do nové session Claude Code nad repem `kazmablog-crypto/skyordive-zdroj`.

---

## Kontext

Pracuješ na hře **Sky or Dive** (seskoky padákem a létání nad Mladou Boleslaví). Hra je v `letadlo.html` (three.js, WebGLRenderer, aktuálně v1082), assety v `assets/` (KTX2 textury, GLB modely), testy v `.test/`, vydání přes `vydat.py`.

Cílové platformy: **mobil, Meta Quest (WebXR) a desktop**. Kód rozlišuje `IS_PHONE` a `IS_QUEST`.

Hra už má:
- ACES tone mapping a PCFSoft stíny,
- PBR materiály s ORM mapami,
- mlhu, oblohu a vodu,
- odlesky slunce,
- v nastavení „Grafika“: Barvy (jako ve hře / jako na fotce), Rozmazání v pohybu, Objemové mraky, sluneční paprsky, Objektiv.

**Cíl:** aby hra vypadala jako film, ne jako hra. **Hratelnost, fyzika a ovládání zůstávají přesně stejné.** Měníme jen to, jak svět vypadá.

---

## Krok 0: audit, zatím nic neměň

Projdi kód a vytvoř tabulku pro všech 16 technik níže. U každé uveď:

| Technika | Stav (chybí / částečně / hotovo) | Kde v kódu | Co je slabé | Odhad ceny ve výkonu: mobil / Quest / desktop | Přínos 1–5 |
|---|---|---|---|---|---|

Pak navrhni **pořadí** podle poměru přínos/cena a počkej na moje schválení.

---

## 16 technik a co přesně od nich chci

### Svět
1. **Erosion noise (eroze terénu).** Okolní reliéf je skutečný DEM, ten **neměnit**. Eroze jen jako detail: vzdálené hory a pozadí za hranicí mapy, kde je dnes `fbm()`. Žádné hladké „kužely“, ale stružky, hřbety a sutě.
2. **Wave shader (vlny).** Jizera, rybníky a nádrže: animované normály vln (Gerstner nebo FFT detail), vlnky podle větru (vítr ve hře už je), pěna u břehů a jezů. Hladina nesmí být plochá modrá podlaha.
3. **Procedurální textury.** Prach, rez, popraskaný asfalt na ranveji, silnicích a hangárech. Navázat na existující „patinu“ (v919–v923) a nedělat ji znovu.

### Materiály
4. **PBR materiály.** Holá skála a hlína na svazích, opotřebovaný a poškrábaný kov na letadlech (An-2, L-410, Skyvan, Cessna 182, Mi-17), mat oproti lesku.
5. **Normal mapy.** Nýty, plechy a promáčkliny na trupu, vrásky látky na padáku a kombinéze.
6. **Roughness.** Zaprášený lak vs. lesklá mokrá ranvej po dešti.
7. **Subsurface scattering.** Pro nás **vrchlík padáku a větrný rukáv**: když je slunce za nimi, látka prosvítá a barevně září. To je jeden z nejsilnějších záběrů celé hry (pohled nahoru na otevřený padák proti slunci).
8. **Reflections (odrazy).** Louže a mokrá ranvej jako zrcadla, odraz oblohy v kokpitovém skle, ve vodě a na lesklém trupu.

### Světlo
9. **Golden hour slunce.** Jedno nízké, teplé světlo a dlouhé stíny. Ideálně jako volba času dne nebo výchozí scéna pro úvod a sdílení screenshotů.
10. **Soft shadows.** Měkké okraje podle vzdálenosti (PCSS nebo kaskády). Letadlo, auto i parašutista musí „sedět“ na zemi, ne plavat.
11. **Ambient occlusion.** Tma v každé spáře: pod křídly, v hangárech, mezi domy, pod stromy. Ověř, jestli stačí zapéct (aoMap už existuje), nebo je potřeba levné SSAO/GTAO jen na desktopu.

### Vzduch
12. **Atmospheric scattering a aerial perspective.** Tohle je nejdůležitější bod pro hru, kde se padá z 1 500–4 000 m. Vzdálená krajina modrá a vybledlá, opar v údolích, správná barva oblohy u obzoru a podle polohy slunce. Bez toho hra působí jako hračka, protože v ní „není vzduch“.
13. **Volumetric clouds a volumetric fog.** Ověř kvalitu stávajících objemových mraků. Musí jimi jít prolétnout a propadnout: vlhkost na brýlích, ztráta viditelnosti, světlo prosvítající okraji. Navíc přízemní mlha v údolí Jizery ráno.

### Post-processing
14. **Bloom.** Slunce, lampy, světla letiště a majáky září. Jemně, ne „rozmazaná“ hra.
15. **Motion blur.** Ověř stávající. Má se chovat jako skutečná kamera (podle rychlosti a pootočení, na kameře na helmě výraznější), nikdy ne při pomalém pohybu.
16. **Color grading a ACES.** ACES už je. Doplnit LUT a grading pro režim „jako na fotce“: filmové barvy, jemná vinětace, zrno. Režim „jako ve hře“ nechat živější.

---

## Pravidla

- **Jedna technika = jeden krok = jeden commit.** U každého kroku:
  - screenshot **před a po ze stejné pozice kamery** (stejné letadlo, místo i čas),
  - FPS na mobilní úrovni (`IS_PHONE`) a na Questu.
- **Výkonnostní rozpočet:**
  - Quest: 72 fps držet vždy, v XR žádný motion blur ani těžké post-processy,
  - mobil: minimálně 30 fps,
  - desktop: 60 fps.
  - Každá dražší věc musí jít do úrovní kvality a mít levnou náhradu.
- **Nic nerozbít.** Po každém kroku spustit testy v `.test/`. Žádné změny fyziky, kolizí, bodování ani UI logiky.
- **Nové volby v nastavení** přidat do „Grafika“ a přeložit do všech jazyků v `i18n/`.
- **Žádné nové velké knihovny bez schválení.** Pokud je potřeba post-processing pipeline, navrhni nejlehčí řešení a vysvětli proč.
- **Na konci** udělej srovnávací sadu screenshotů „v1082 vs. nová verze“ ze 4 záběrů:
  1. výhled z letadla ve 4 000 m,
  2. volný pád nad městem,
  3. otevřený padák proti slunci,
  4. přistání na letišti.

---

## Začni

Udělej **Krok 0 (audit)** a pošli mi tabulku a navržené pořadí.
