# Monitoring ispita

Pokrenite Spring Boot aplikaciju na portu `6768`, pa iz direktorijuma `monitoring-web` pokrenite:

```powershell
npm.cmd ci
npm.cmd start
```

Otvorite [http://localhost:4200](http://localhost:4200) i prijavite se profesorskim nalogom.
Izaberite učionicu, predmet, ispitni rok i termin. Monitoring proverava statuse na pet sekundi
i ažurira podatke u tabeli bez ponovnog učitavanja stranice. Dugme **Osveži podatke** pokreće ručnu proveru.

Razvojni server prosleđuje zahteve sa putanje `/api/` na lokalni Spring Boot server.
Pri postavljanju produkcijskog builda, poslužite Angular i prosledite `/api/` na Spring Boot
sa istog domena.

```powershell
npm.cmd test -- --watch=false
npm.cmd run build
```
