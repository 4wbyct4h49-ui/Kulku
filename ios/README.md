# Kulku: Turun bussit livenä, 3D-kartalla

iPhone-sovellus, joka näyttää kaikki Fölin bussit reaaliajassa Applen omalla 3D-kartalla tummassa teemassa. Sovellus kertoo omasta bussistasi, milloin kotoa pitää lähteä ja ehditkö kävellen vai pitääkö juosta.

## Mitä sovellus tekee

- **Live-kartta 3D:nä.** Applen kartta (MapKit) korkeusmallilla ja kallistetulla kameralla. Busseja päivitetään 4 sekunnin välein ja ne liukuvat kartalla. Jokainen bussi on hehkuva pallo linjan värissä, ja nuoli näyttää ajosuunnan. Punainen piste tarkoittaa yli 3 minuuttia myöhässä.
- **Omat bussit (suosikit).** Valitse pysäkki ja linja (ja suunta). Kortti näyttää isolla:
  - **Lähde X min päästä** ja kellonajan, jolloin pitää lähteä
  - tilan: *Ehdit kävellen*, *Lähde nyt*, *Kävele reippaasti*, *Juokse!* tai *Et ehdi* (silloin seuraava lähtö)
  - bussin todellisen lähtöajan ja onko se myöhässä tai etuajassa
  - kävelymatkan ja -ajan GPS-sijainnistasi (Apple Mapsin kävelyreitti)
- **Bussin seuranta.** Napauta bussia tai korttia: kamera lukittuu bussin perään 3D:nä, reitti piirtyy kartalle ja alalaidassa pyörii reaaliaikaisesti renderöity 3D-malli bussista linjan värissä ja kilvellä. Näet nopeuden, myöhästymisen, seuraavat pysäkit ajoineen ja suosikkipysäkkisi kohdalla, milloin lähteä.
- **Lähellä sinua.** Lähimmät pysäkit ja niiden seuraavat lähdöt.
- **Haku.** Linja (näyttää kartalla vain sen linjan bussit) tai pysäkki (nimi tai numero).
- **Lähtömuistutus.** Kortin pitkä painallus, sitten "Muistuta kun pitää lähteä": ilmoitus tulee lähtöhetkellä kävelyaika ja varmuusmarginaali huomioiden.

## Näin saat sen puhelimeesi

Tarvitset Macin, jossa on **Xcode 16 tai uudempi**, sekä iPhonen, jossa on **iOS 17 tai uudempi**.

1. Avaa `Kulku.xcodeproj` Xcodessa.
2. Valitse vasemmalta projekti **Kulku**, sitten **Signing & Capabilities**, ja valitse **Team**-kohtaan oma Apple ID:si (ilmainen Apple ID riittää).
3. Jos Xcode valittaa bundle ID:stä, vaihda `fi.kulku.live` esimerkiksi muotoon `fi.omanimi.kulku`.
4. Kytke iPhone, valitse se ylhäältä kohteeksi ja paina ▶︎ (Run).
5. Puhelimessa: Asetukset → Yleiset → VPN ja laitehallinta → luota kehittäjäprofiiliisi (vain ensimmäisellä kerralla).
6. Salli sijainti, kun sovellus kysyy.

Ilmaisella Apple ID:llä asennus on voimassa 7 päivää, jonka jälkeen sen voi asentaa uudelleen samalla tavalla. Maksullisella kehittäjätilillä se on voimassa vuoden, ja sovelluksen voi jakaa TestFlightin kautta.

Simulaattorissa sijainnin voi asettaa Turkuun: Features → Location → Custom Location (esim. 60.4518, 22.2666).

## Rakenne

```
Kulku/
  App/            sovelluksen käynnistys, teema, muotoilut
  Models/         Fölin datan mallit (SIRI ja GTFS)
  Services/       Föli-rajapinta, live-tila, GPS, kävelyaika ja lähtölaskenta, suosikit, ilmoitukset
  Views/          kartta, alapaneeli, suosikkikortti, bussin ja pysäkin näkymät, suosikin lisäys
  Views/Components/  lasipinnat, linjamerkit, karttamerkit, 3D-bussi (SceneKit)
```

Data tulee Fölin avoimesta rajapinnasta (`data.foli.fi`): `siri/vm` (bussien sijainnit), `siri/sm/{pysäkki}` (pysäkin lähdöt) ja GTFS (pysäkit, linjojen värit, reittiviivat). API-avainta ei tarvita.

## Lähtöajan laskenta

- Kävelyaika = Apple Mapsin kävelyreitin ETA sijainnistasi pysäkille (varalla suora matka × 1,3 tavallisella kävelyvauhdilla).
- **Lähde klo** = bussin *ennustettu* lähtöaika − kävelyaika − varmuusmarginaali (oletus 1 min, muutettavissa).
- Jos aikaa ei riitä tavalliseen kävelyyn, sovellus laskee, riittääkö reipas kävely (n. 1,9 m/s) tai juoksu (n. 3,1 m/s).
