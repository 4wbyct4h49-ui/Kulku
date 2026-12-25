# Mis ny? – Turun bussit livenä 3D-kartalla

Avaa iPhonen Safarissa https://4wbyct4h49-ui.github.io/Kulku/, paina Jaa-painiketta ja valitse **Lisää Koti-valikkoon**. Sovellus aukeaa silloin koko näytölle kuin oikea sovellus.

- Kaikki Fölin bussit livenä 3D-kartalla (päivitys 4 s välein)
- Omat bussit: milloin lähteä, ehditkö kävellen vai pitääkö juosta, onko bussi myöhässä
- Bussin seuranta: kamera seuraa, reitti kartalla, 3D-malli bussista ja seuraavat pysäkit
- Yksi haku kaikelle: osoitteet, paikat, pysäkit ja linjat
- Reittihaku (lähde nyt, lähtöaika tai perilläoloaika) ja askel askeleelta etenevä opastus perille
- Lähtevät bussit läheltäsi, linjojen reitit ja pysäkit, liikennetiedotteet

Data: Fölin avoin rajapinta (data.foli.fi). Kartta: OpenFreeMap / OpenStreetMap, MapLibre GL. 3D: three.js.

Kansiossa `ios/` on natiivi SwiftUI-versio, joka käyttää Applen omaa 3D-karttaa (vaatii Macin ja Xcoden).

Sovellus julkaistaan GitHub Pagesissa. Netlify (kulku.netlify.app) vastaa vain reittihausta (`netlify/functions/`), ja sen etusivu `moved.html` ohjaa kävijän sovelluksen osoitteeseen omien bussien ja paikkojen kanssa.
