# Changelog — Uurivo

Alle noemenswaardige wijzigingen aan Uurivo (werkbon- en tijdregistratie-app met Teamleader-koppeling).
Nieuwste bovenaan. Per fase: **Toegevoegd**, **Gewijzigd**, **Opgelost**, en waar nodig **Let op**.
Uitgebreide achtergrond per fase staat in de projectdocumenten (`claude/phaseNN-*.md`).

---

## [Fase 39] — 2026-11-28 — Projects V2 + testfeedback Swatt

Aanleiding: mail van Stijn (Swatt) van 26/11/2026 na de eerste echte test, en bevestiging dat Swatt met
Teamleader **Projects V2** werkt.

### Toegevoegd
- **Keuze projectenmodule** in Instellingen → Teamleader-integratie: V2 (nieuwe projecten), V1 (oude projecten) of automatisch detecteren. De keuze wint altijd van de detectie.
- **Uren naar Teamleader voor Projects V2**: geboekt op een projecttaak. Taak kiezen via Backoffice → Projecten, of automatisch de taak "Werkbon-uren (Uurivo)" gebruiken/aanmaken.
- **Uren aanpassen vóór ondertekening**: medewerker past datum, begin, einde en pauze van zijn eigen registratie aan (supervisor: alle registraties).
- **Werkbon verwijderen** zolang niet ondertekend: medewerker enkel eigen werkbon < 5 min, supervisor elke werkbon. Na een stop binnen 1 minuut stelt het timerscherm dit meteen voor. Nooit als de uren al in een loonafrekening zitten.
- **Werkbon heropenen** (supervisor): handtekening vervalt, uren aanpasbaar, opnieuw laten tekenen. Bij weekondertekening gaat de hele week open. Niet meer mogelijk na facturatie.
- **Weekondertekening**: week kiezen, per werkbon "Akkoord" uitvinken, knop "Niet akkoord — terug om aan te passen".
- Pauze en datum zichtbaar op de werkbon en in het weekoverzicht.

### Gewijzigd
- Weekondertekening groepeert op de **gewerkte datum** i.p.v. de datum waarop de werkbon ingegeven werd (Belgische kalenderweek, oudste week eerst).
- Werkbonnenoverzicht: kolom **"Gewerkt op"**; Van/Tot-filter op de gewerkte dag; kolom "PDF in Teamleader" met duidelijkere statussen.
- PDF-upload naar Teamleader telt pas als geslaagd wanneer het bestand effectief bij het project staat. Geen tweede exemplaar als het bestand er al staat.
- Na heropenen + aanpassen worden uren in Teamleader **bijgewerkt** (`timeTracking.update`) i.p.v. dubbel geboekt; de nieuwe PDF vervangt de oude.
- Business rule 3 verfijnd: ondertekende werkbon blijft onaanpasbaar, behalve via expliciet heropenen door een supervisor (auditlog).

### Opgelost
- `milestones.list gaf 403: You have no access to this module` — V2 kent geen milestones; alle werkbonnen bleven op "Synchronisatie mislukt" en Facturatie bleef leeg.
- Uren-export (en loon/PDF) toonde UTC-tijden: 7u30–16u werd 6u30–15u.
- Handtekening op gsm onmogelijk: het tekenveld werd gewist telkens de adresbalk of het toetsenbord in-/uitschoof.
- Vergeten pauze en per ongeluk aangemaakte werkbon van 0 minuten konden niet rechtgezet worden.
- PDF toonde "Geüpload" terwijl er niets in Teamleader stond.

### Database
- Migratie `20261128120000_teamleader_projects_v2_time_tracking`: `teamleader_connection.projects_module_override`, `project.time_tracking_task_teamleader_id`, `project.time_tracking_task_title`.

### Let op
- Uren boeken op een V2-taak (`nextgenTask`) staat niet in de officiële Teamleader-documentatie, maar wordt door andere integraties gebruikt. Live te bevestigen bij de eerste sync.
- Facturatie toont nog altijd enkel werkbonnen waarvan de urensync geslaagd is.

---

## [Fase 38] — 2026-10-07
### Gewijzigd
- Supervisor krijgt alle admin-rechten, behalve administrators beheren en instellingen wijzigen.
- Projectensync loopt automatisch bij het inloggen van een supervisor/admin.

## [Fase 37] — 2026-10-07
### Opgelost
- Projectensync gaf 403 na het wisselen van Teamleader-account (verouderde projectenmodule in cache).
- Projecten van het vorige Teamleader-account worden gearchiveerd bij de sync.

## [Fase 36] — 2026-10-07
### Toegevoegd
- Supervisor kan medewerkers beheren.

## [Fase 35] — 2026-09-21
### Opgelost
- Vastzittend "niet ingelogd"-scherm zonder weg terug na een verlopen sessie.

## [Fase 34] — 2026-09-20
### Toegevoegd
- Plaats van tewerkstelling instelbaar per project (factuurhoofding).

## [Fase 32–33] — 2026-09-15/16
### Toegevoegd
- Rate limiting op de API.
### Opgelost
- npm-kwetsbaarheden (fast-uri, uuid).
- Km-vergoeding stond stil uit door ontbrekende API-sleutel in `render.yaml`; km-diagnose uitgebreid.
- Render-build: `prisma generate` expliciet vóór de build.

## [Fase 28–31] — 2026-09-14/15
### Toegevoegd
- Planningsbord: maandoverzicht, wie nog niet ingepland is, waarschuwing + link bij niet-gekoppeld project.
- Teamleader-factuur: normale uren, ploeguren en overuren apart.
- Werkbonnenoverzicht: filter op medewerker, alle betrokken technici zichtbaar.

## [Fase 21–27] — 2026-09-13
### Toegevoegd
- Klantportaal: eindklant volgt eigen werkbonnen.
- "Vandaag"-dashboard voor de admin.
- Doorzoekbare auditlog met filters en Excel-export.
- Voorbereiding onboarding nieuwe klant; gebruikershandleidingen.
### Opgelost
- Spraak-naar-tekst herbegon de zin bij elk woord.
- Download Excel/PDF gaf HTML terug.
- Echt databasewachtwoord verwijderd uit `.env.example`.

## [Fase 14–20] — 2026-09-10/11
### Toegevoegd
- Planningsmodule; ingepland project meteen op het homescherm.
- Export naar persoonlijk jaaroverzicht (Excel).
- Spraak-naar-tekst en offline-modus (app-shell caching + wachtrij voor timer/registraties).
- Menu herschikt volgens workflow met submenu's.
### Opgelost
- Planning gebruikte de serverdag i.p.v. de dag van de telefoon; ontbrekende Vercel-doorstuurregel.

## [Fase 12–13 / 10d–10e] — 2026-08-31 t.e.m. 2026-09-10
### Toegevoegd
- Werknemer vs. onderaannemer, overuren/ploegen-/nachttoeslag per project, personeelsuitbetaling.
- Ondertekening per werkbon of per week.
- Km-vergoeding per project met manuele correctie (HERE als afstandsprovider).
- Verkoopprijs per project; factuuropmaak per week/technieker.
- Werkbonnen-PDF-bundel per klant/maand of week; uren/km-correctie vóór de conceptfactuur.
- Werkbon naar klant mailen, herinneringen, auditlog, werkbonnenoverzicht.
- Belgische verplichte urenregistratie: algemene (niet-project)tijd.
- Uurivo-rebranding.

## [Fase 10–10c] — 2026-08-25/26
### Toegevoegd
- Facturatie-overzicht (facturatiebatches) en conceptfactuur in Teamleader.
- Tarief per medewerker; bedrijfsgegevensscherm; naam uitvoerder in de Teamleader-omschrijving.

## [Fase 9] — 2026-08-24/25
### Toegevoegd
- Teamleader-sync: tijdregistraties (`timeTracking.add`) en PDF-upload, met retries en "Opnieuw synchroniseren".

## [Fase 5–8] — 2026-08-24
### Toegevoegd
- Timer en tijdregistratie, werkbonnen, foto's, digitale handtekening, PDF-generatie, "onthoud mij".

## [Fase 1–3] — tot 2026-08-23
### Toegevoegd
- Basis: login, rollen, Teamleader OAuth, gebruikers- en projectensync, uitnodiging en wachtwoordherstel per mail.
