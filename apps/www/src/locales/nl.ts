import type { Messages } from "./en.ts";

/**
 * De website in het Nederlands: Belgisch Nederlands dat "je" zegt, met de woorden van de app
 * (apps/web/src/lib/glossary.ts: zender, reclameblok, rubriek, melding, uitzendbewijs...).
 */
export const nl: Messages = {
  meta: {
    description:
      "Tinbox kiest de muziek, vult de reclameblokken, haalt het nieuws op en speelt alles af, voor lokale zenders.",
  },
  nav: {
    home: "Tinbox, startpagina",
    features: "Wat het doet",
    pricing: "Prijzen",
    openSource: "Open source",
    waitlist: "Zet je op de wachtlijst",
    language: "Taal",
    menu: "Menu",
  },
  home: {
    title: "Tinbox: radio-automatisering die toont wat ze doet",
    eyebrow: "Radio-automatisering voor lokale zenders",
    hero: { you: "Jij maakt lokale radio.", tinbox: "Tinbox doet de rest." },
    lead: "Tinbox kiest de muziek, vult de reclameblokken, haalt het nieuws op en speelt alles af, dag en nacht. En het toont wat het doet: waarom het een nummer koos, welke spots uitgezonden zijn en wat jouw aandacht vraagt.",
    primary: "Zet je op de wachtlijst",
    secondary: "Bekijk de prijzen",
    facts: [
      "Gebouwd met een zender die al sinds 1981 uitzendt",
      "Eén prijs per zender, alles inbegrepen",
      "Open source, dus je zit nooit vast",
    ],
    cornerTitle: "Je kent de pc in de hoek",
    cornerLead:
      "Hij speelt de muziek, dus niemand durft eraan te komen. Eén iemand weet hoe hij werkt. Alle anderen werken eromheen.",
    corner: [
      "Het nieuws is een bestand dat iemand elke ochtend overschrijft. Wordt dat een keer vergeten, dan hoort iedereen het nieuws van gisteren.",
      "De reclame zit in een ander programma. Vraagt de bakker of zijn spot gespeeld heeft, dan moet iemand dat gaan opzoeken.",
      "Dat nummer was er vanochtend alweer. Niemand kan zeggen waarom.",
      "Op een zondag valt de zender stil. Je hoort het van een luisteraar die belt.",
    ],
    dayTitle: "Dezelfde zender, één dag met Tinbox",
    dayLead: "Zeven momenten, van de ochtend tot de ochtend erna. Elk beeld komt rechtstreeks uit Tinbox.",
    yoursTitle: "Wat overblijft, kun alleen jij maken",
    yoursLead:
      "De gemeenteraad, de match van zondag, de winkel die gehoord wil worden. Tinbox heeft geen synthetische presentatoren en schrijft geen nieuws. Het zorgt voor de uren rond jouw eigen stem.",
    nameTitle: "Waarom het Tinbox heet",
    nameLead:
      "In 1981 begonnen zes mensen in Nieuwpoort met een radio. Hun eerste zendtoestel gaf 1,5 watt en zat in een koekendoos van blik: a tin box. De zender heet nu Radio Beach en is nog altijd op antenne. Tinbox wordt met hen gebouwd en gaat daar het eerst op antenne.",
    nameThen: { when: "1981", what: "Een zendtoestel van 1,5 watt, in een koekendoos." },
    nameNow: { when: "Nu", what: "Een kleine pc, met de komende dagen radio op zijn eigen schijf." },
    moveTitle: "Overstappen zonder één bange nacht",
    moveLead: "Je zender blijft op antenne met wat hij nu heeft, tot jij het zegt.",
    moveSteps: [
      "We brengen je bibliotheek, klokken, adverteerders en campagnes over. Kom je van Caliope, dan doet een importprogramma dat. Kom je van een ander systeem, dan bekijken we het samen met jou.",
      "De box draait naast het systeem dat je nu hebt, zolang je nodig hebt om hem te vertrouwen.",
      "Jij schakelt over. Wil je ooit weg, dan is je bibliotheek van jou en is de code open: je kunt het zelf blijven draaien.",
    ],
    priceTitle: "Eén prijs, en hij staat er gewoon",
    priceLead:
      "{price} per maand per zender, met alles erin. De eerste tien zenders betalen drie jaar lang {founding}.",
    endTitle: "Hoor bij de eerste zenders",
    endLead:
      "Tinbox neemt telkens een paar zenders tegelijk. Laat je adres achter en we laten je weten wanneer het jouw beurt is. De eerste tien zenders krijgen de stichtersprijs.",
  },
  features: {
    schedule: {
      label: "Planning",
      title: "De dag is al gepland",
      text: "Tinbox plant een week vooruit, met jouw klokken en jouw regels. Vraag waarom een nummer er staat en je krijgt antwoord: wanneer het laatst speelde, wat overgeslagen werd en wat er anders gespeeld had.",
      points: [
        "Vervang of verplaats elk item, of zet het vast, voor het uitgezonden wordt",
        "Speciale dagen bovenop de gewone week",
      ],
    },
    bulletins: {
      label: "Nieuws",
      title: "Het nieuws van vandaag, of een mail dat het ontbreekt",
      text: "Tinbox haalt elk bulletin op bij zijn bron. Is er tegen je deadline geen actueel bulletin, dan krijg je een mail terwijl er nog tijd is, en doet de box wat jij daarvoor koos.",
      points: ["Opgehaald via FTP of het web, of geüpload in de browser", "Een deadline per rubriek"],
    },
    library: {
      label: "Bibliotheek",
      title: "Een nieuw nummer komt binnen en wordt nagekeken",
      text: "Een gat in het midden, één kant die wegvalt, een bestand dat niet speelt: Tinbox meet elk audiobestand zodra het binnenkomt, zodat je het weet voor het uitgezonden wordt.",
      points: ["Elk nummer even luid", "Cuepunten op de golfvorm"],
    },
    ads: {
      label: "Reclame",
      title: "De bakker boekt een campagne",
      text: "Vul de spots in, de dagen en hoe vaak. Tinbox vult de reclameblokken en houdt twee bakkers uit hetzelfde reclameblok.",
      points: ["Gevuld door de planner, of met de hand geplaatst", "Hoe vol je reclameblokken zitten, week per week"],
    },
    onAir: {
      label: "Op antenne",
      title: "Je bent op stap, en je zender is bij je",
      text: "Wat er nu speelt, hoe lang het nog duurt en wat er volgt, op je telefoon of op een scherm aan de muur. Druk op afspelen en luister mee.",
      points: ["Live, zoals de box het vertelt", "Elk item van het uur, met hoe het ging"],
    },
    box: {
      label: "Box en studio",
      title: "Er valt iets stil, en Tinbox mailt je",
      text: "Tinbox luistert naar je publieke stream zoals een luisteraar dat doet, en houdt de box en de toestellen errond in het oog. Valt de stroom of de lijn uit? De box start vanzelf en speelt door van zijn eigen schijf.",
      points: [
        "Stilte en streams die wegvallen, binnen enkele minuten opgemerkt",
        "De box, zijn schijf en zijn geluidskaart",
        "Encoders en UPS uitgelezen via SNMP",
      ],
    },
    log: {
      label: "Logboek",
      title: "De bakker vraagt of zijn spot gespeeld heeft. Jij stuurt het bewijs.",
      text: "Het logboek heeft elke uitzending die de box meldde, met de gaten aangeduid. Elke campagne heeft haar uitzendbewijs, klaar om als CSV te versturen.",
      points: ["Zoek elke uitzending op titel of artiest", "Een kwaliteitsrapport voor elke dag"],
    },
  },
  media: {
    onAir:
      "Het scherm Op antenne van een zender: het nummer dat speelt met zijn geluid, de tijd die het nog heeft en het uur.",
    schedule: "De planning van een uur, met waarom de planner een nummer koos.",
    library: "Een item van de bibliotheek met zijn golfvorm en cuepunten.",
    ads: "De reclameblokken van een dag, met de spots in elk reclameblok.",
    bulletins: "De nieuws- en weerrubrieken van een zender, met hoe actueel elk is.",
    box: "De box, de publieke streams en de studiotoestellen van een zender, met wat elk meet.",
    log: "Het logboek van een uur, uitzending per uitzending.",
    wall: "Het wandscherm: de klok van de zender, wat er speelt en hoe lang het nog duurt.",
    play: "Afspelen",
    pause: "Pauzeren",
  },
  pricing: {
    title: "Prijzen",
    hero: "Eén prijs per zender, alles inbegrepen",
    lead: "Geen prijs per persoon, per scherm of per functie. Prijzen per maand, zonder btw.",
    perMonth: "per maand",
    perStation: "per zender",
    plans: {
      founding: {
        name: "Stichtende zender",
        note: "Voor de eerste tien zenders, drie jaar lang",
        cta: "Zet je op de wachtlijst",
        points: [
          "Alles van Tinbox",
          "De overstap van je huidige systeem, samen met jou",
          "Inspraak in wat we hierna bouwen",
        ],
      },
      station: {
        name: "Tinbox",
        note: "Of {yearly} per jaar",
        cta: "Zet je op de wachtlijst",
        points: [
          "Planning, bibliotheek, reclame, nieuws en logboek",
          "Bewaking en meldingen per mail",
          "Het systeem van de box en zijn updates",
          "Hulp van mensen die zelf een zender draaien",
        ],
      },
      self: {
        name: "Draai het zelf",
        price: "Gratis",
        note: "Open source onder de AGPL",
        cta: "Lees de code",
        points: ["Heel Tinbox, op je eigen servers", "Hulp van de gemeenschap", "Geen ondersteuning van ons"],
      },
    },
    extrasTitle: "De box en meer",
    extras: {
      box: {
        name: "De box",
        text: "Een kleine, stille pc met Tinbox erop, klaar om in te pluggen.",
        price: "{price} eenmalig",
      },
      boxMonthly: {
        name: "Tinbox met de box",
        text: "De box inbegrepen, gespreid over 36 maanden.",
        price: "{price} per maand",
      },
      extraStation: {
        name: "Nog een zender",
        text: "Een tweede zender die je bibliotheek en adverteerders deelt.",
        price: "{price} per maand",
      },
      move: {
        name: "Overstappen naar Tinbox",
        text: "Je bibliotheek, klokken en reclame overgezet, samen met jou.",
        price: "{price} eenmalig",
      },
    },
    faqTitle: "Vragen",
    faq: [
      {
        q: "Heb ik jullie box nodig?",
        a: "Nee. De box is een pc met Tinbox erop. Je kunt Tinbox ook vanaf een USB-stick op een eigen pc zetten.",
      },
      {
        q: "Wat als het internet wegvalt?",
        a: "De box speelt door wat gepland was, dagen vooruit. Komt de lijn terug, dan stuurt hij wat hij speelde.",
      },
      {
        q: "Kunnen we live uitzenden?",
        a: "Nog niet. Tinbox speelt wat gepland is, en een programma dat je opnam, plan je zoals al het andere.",
      },
      {
        q: "Kan ik opzeggen?",
        a: "Ja, elke maand. Je bibliotheek en je logboek zijn van jou, en Tinbox is open source: je kunt het zelfs zelf blijven draaien.",
      },
      {
        q: "Waar staan mijn gegevens?",
        a: "In de Europese Unie, op Google Cloud in België.",
      },
    ],
    note: "Deze prijzen gelden voor zenders die nu instappen. Prijzen zonder btw.",
  },
  openSource: {
    title: "Open source",
    hero: "Open source, van de box tot de cloud",
    lead: "Elke regel van Tinbox is openbaar onder de GNU Affero General Public License, versie 3. Dat is een belofte aan elke zender: je ziet wat je zender doet draaien, en je zit nooit vast.",
    code: "Bekijk de code op GitHub",
    whyTitle: "Waarom Tinbox open source is",
    why: [
      {
        title: "Nooit vast",
        text: "Stoppen wij ooit, dan stopt je zender niet. De code is van jou om te draaien, aan te passen en door te geven.",
      },
      {
        title: "Je gegevens blijven van jou",
        text: "Je bibliotheek, je planning en je logboek staan in open formaten die je kunt meenemen.",
      },
      {
        title: "Openlijk gebouwd",
        text: "Iedereen kan lezen hoe Tinbox speelt, plant en meet. Fouten worden sneller gevonden, door meer mensen.",
      },
    ],
    whatTitle: "Wat erin zit",
    what: [
      "De webapp en zijn API",
      "De planner van de planning en die van de reclame",
      "De box: zijn speelsoftware, zijn agent en zijn hele schijf",
      "Het importprogramma voor Caliope OnAir",
    ],
    licenceTitle: "De licentie",
    licence:
      "Met de AGPL mag iedereen Tinbox gebruiken, aanpassen en delen, ook om het voor anderen te draaien, zolang ze hun aanpassingen onder dezelfde licentie delen. Wie bijdraagt, tekent een bijdrageovereenkomst, zodat het project één geheel blijft.",
    helpTitle: "Draai het zelf, of laat ons het doen",
    help: "Tinbox zelf draaien is gratis. Met een abonnement draaien wij de cloud, zorgen we voor je box en nemen we op als je belt.",
    pricing: "Bekijk de prijzen",
  },
  waitlist: {
    title: "Zet je op de wachtlijst",
    hero: "Zet je op de wachtlijst",
    lead: "Tinbox neemt telkens een paar zenders tegelijk. Laat je adres achter en we laten je weten wanneer het jouw beurt is.",
    nextTitle: "Wat er nu gebeurt",
    next: [
      "We schrijven je zodra Tinbox je zender kan opnemen. We nemen telkens een paar zenders tegelijk.",
      "De eerste tien zenders betalen drie jaar lang {founding} per maand, en we zetten hun systeem samen met hen over.",
      "Tot dan is de code open: lees ze, of probeer ze op je eigen pc.",
    ],
    formTitle: "Je gegevens",
    email: "E-mail",
    station: "Je zender",
    stationHint: "Niet verplicht",
    country: "Land",
    countryHint: "Niet verplicht",
    countryNone: "Kies een land",
    countrySearch: "Begin een land te typen",
    countryUnknown: "Kies een land uit de lijst, of laat het leeg.",
    send: "Zet me op de wachtlijst",
    privacy:
      "We gebruiken je adres alleen om je over Tinbox te vertellen. Geen nieuwsbrief, en we geven het nooit door. Vraag het ons en we verwijderen het.",
    thanksTitle: "Je staat op de lijst",
    thanksHero: "Bedankt, je staat op de lijst",
    thanksLead: "We schrijven je zodra Tinbox je zender kan nemen. Kijk intussen gerust naar de code of de prijzen.",
    checkTitle: "Kijk je adres na",
    checkHero: "Dat adres lijkt niet te kloppen",
    checkLead: "Kijk het adres na en verstuur het formulier opnieuw.",
    laterTitle: "Probeer het over een minuut opnieuw",
    laterHero: "Er schrijven zich nu veel mensen in",
    laterLead: "Verstuur het formulier over een minuut opnieuw.",
    back: "Terug naar Tinbox",
  },
  footer: {
    tagline: "Radio-automatisering voor lokale zenders.",
    licence: "Open source onder de GNU AGPL 3.0.",
    code: "Code op GitHub",
    made: "Gemaakt in België, met Radio Beach.",
  },
};
