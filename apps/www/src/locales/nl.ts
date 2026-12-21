import type { Messages } from "./en.ts";

/**
 * De website in het Nederlands: Belgisch Nederlands dat "je" zegt, met de woorden van de app
 * (apps/web/src/lib/glossary.ts: zender, reclameblok, rubriek, melding, uitzendbewijs...).
 */
export const nl: Messages = {
  meta: {
    title: "Tinbox: radio-automatisering voor lokale zenders",
    description:
      "Radio-automatisering die je lokale zender voor je draait: muziek, nieuws en reclame dagen vooruit gepland, elk audiobestand nagekeken voor het uitgezonden wordt, en een mail aan jou voor je luisteraars een fout merken. Open source.",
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
    title: "Tinbox: radio-automatisering voor lokale zenders",
    eyebrow: "Radio-automatisering voor lokale zenders",
    hero: "De zender die zichzelf draait.",
    lead: "Tinbox plant je muziek, nieuws en reclame dagen vooruit, kijkt elk audiobestand na voor het uitgezonden wordt, en zegt het je als iets jou nodig heeft, nog voor je luisteraars iets merken. Beheer alles vanuit de browser; een kleine box in de studio speelt het af.",
    primary: "Zet je op de wachtlijst",
    secondary: "Bekijk de prijzen",
    facts: [
      "Niemand hoeft in de studio te zitten",
      "Open source onder de AGPL, zodat je nooit vastzit",
      "Eén prijs per zender, alles inbegrepen",
    ],
    featuresTitle: "Alles waar een lokale zender op draait",
    featuresLead:
      "Eén plek voor de muziek, het nieuws, de reclame en de box die ze afspeelt. Deze beelden komen rechtstreeks uit Tinbox zelf.",
    boxTitle: "Hij speelt door als er iets misgaat",
    boxLead:
      "Een lijn die wegvalt, een stroomonderbreking, een programma dat om drie uur 's nachts vastloopt. De box heeft de komende dagen en elk audiobestand dat hij nodig heeft, zodat geen van die dingen je van de antenne haalt.",
    boxPoints: [
      "Hij speelt dagenlang door zonder internet, en zegt wat hij speelde zodra het terug is.",
      "Hij start vanzelf na een stroomonderbreking, en een waakhond herstart wat vastloopt.",
      "Hij neemt een nieuw systeem pas als jij het zegt, en gaat terug naar het oude als het nieuwe faalt.",
    ],
    openTitle: "Open source, zodat je zender nooit vastzit",
    openLead:
      "Heel Tinbox, de cloud en de box, is open source onder de GNU AGPL. Lees de code, draai het zelf, of laat ons het voor je draaien.",
    openMore: "Waarom open source",
    stationTitle: "Gemaakt op antenne",
    stationLead:
      "Tinbox wordt gebouwd met Radio Beach, een lokale zender in Nieuwpoort die al sinds 1981 uitzendt. Elk scherm wordt uitgeprobeerd op de dag van een echte zender voor het bij de jouwe komt.",
    endTitle: "Hoor bij de eerste zenders",
    endLead:
      "Tinbox neemt telkens een paar zenders tegelijk. Laat je adres achter en we laten je weten wanneer het jouw beurt is. De eerste tien zenders krijgen de stichtersprijs.",
  },
  features: {
    onAir: {
      label: "Op antenne",
      title: "Zie wat er speelt, tot op de seconde",
      text: "Wat nu op antenne is, hoe lang het nog duurt en wat er volgt, zoals de box het vertelt. Een wandscherm toont hetzelfde in de hele studio.",
      points: [
        "Het geluid van het nummer terwijl het speelt",
        "Elk item van het uur, met hoe het ging",
        "Luister live vanaf elk scherm",
      ],
    },
    schedule: {
      label: "Planning",
      title: "Een planning die zichzelf uitlegt",
      text: "Klokken voor elk uur van de week en regels voor de rotatie. Tinbox plant dagen vooruit en vertelt je waarom het elk nummer koos.",
      points: [
        "Waarom dit nummer, en wat er anders gespeeld had",
        "Vervang, verplaats of zet elk item vast voor het uitgezonden wordt",
        "Speciale dagen bovenop de gewone week",
      ],
    },
    library: {
      label: "Bibliotheek",
      title: "Een bibliotheek die elk audiobestand nakijkt",
      text: "Elk audiobestand wordt gemeten zodra het binnenkomt: de luidheid, de stiltes, waar het begint en eindigt. Wat niet zal spelen, wordt gemeld voor het uitgezonden wordt.",
      points: ["Cuepunten op de golfvorm", "Even luid van nummer tot nummer", "Breng je bibliotheek mee uit Caliope"],
    },
    ads: {
      label: "Reclame",
      title: "Reclame die gepland, uitgezonden en bewezen is",
      text: "Adverteerders, campagnes en hun uitzendplannen. Tinbox vult de reclameblokken, houdt concurrenten uit elkaar en geeft een uitzendbewijs.",
      points: [
        "Reclameblokken gevuld door de planner of met de hand",
        "Uitzendbewijs per campagne, als CSV",
        "Hoe vol de reclameblokken zitten, week per week",
      ],
    },
    bulletins: {
      label: "Nieuws",
      title: "Nieuws en weer die altijd actueel zijn",
      text: "Tinbox haalt elk bulletin op bij zijn bron, via FTP of het web, of je uploadt het. Is een bulletin niet op tijd actueel, dan speelt de box een vervanging.",
      points: [
        "Een deadline per rubriek",
        "Een melding voor een verouderd bulletin uitgezonden wordt",
        "Uploaden vanuit de browser",
      ],
    },
    box: {
      label: "Box en studio",
      title: "Meldingen voor je luisteraars iets merken",
      text: "Tinbox luistert naar je publieke streams en houdt de box en de studiotoestellen errond in het oog. Loopt er iets mis, dan krijgen de juiste mensen een mail.",
      points: [
        "Stilte en streams die wegvallen",
        "De box, zijn schijf en zijn geluidskaart",
        "Encoders en UPS uitgelezen via SNMP",
      ],
    },
    log: {
      label: "Logboek",
      title: "Weet wat er uitgezonden is, en hoe goed",
      text: "Het logboek heeft elke uitzending die de box meldde, met gaten en vervangingen aangeduid. Een kwaliteitsrapport vat elke dag samen.",
      points: [
        "Zoek elke uitzending op titel of artiest",
        "Gaten in het logboek duidelijk gemaakt",
        "In één oogopslag de dagen om na te kijken",
      ],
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
