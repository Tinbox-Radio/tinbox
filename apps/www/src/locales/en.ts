/**
 * The website in English: the source every other language is translated from. Its shape is
 * the shape of every language (`Messages`): a key that is missing, or a list that is shorter,
 * in another language's file fails the type check.
 *
 * `{name}` in a sentence is filled in where it is used (`fill` of `../i18n.ts`). Words for
 * Tinbox's own ideas are the app's (apps/web/src/lib/glossary.ts): `site.test.ts` holds the
 * English and the Dutch to it.
 */
export const en = {
  meta: {
    title: "Tinbox: radio automation for local stations",
    description:
      "Radio automation that runs a local station for you: music, news and ads planned days ahead, every file checked before it airs, and a mail to you before your listeners notice a fault. Open source.",
  },
  nav: {
    home: "Tinbox home",
    features: "Features",
    pricing: "Pricing",
    openSource: "Open source",
    waitlist: "Join the waitlist",
    language: "Language",
    menu: "Menu",
  },
  home: {
    title: "Tinbox: radio automation for local stations",
    eyebrow: "Radio automation for local stations",
    hero: "The radio station that runs itself.",
    lead: "Tinbox plans your music, news and ads days ahead, checks every file before it airs, and tells you when something needs you, before your listeners notice. Run it from any browser; a small box in the studio does the playing.",
    primary: "Join the waitlist",
    secondary: "See pricing",
    facts: [
      "Nobody needs to sit in the studio",
      "Open source under the AGPL, so you are never locked in",
      "One price per station, everything included",
    ],
    featuresTitle: "Everything a local station runs on",
    featuresLead:
      "One place for the music, the news, the ads and the box that plays them. These pictures come straight from Tinbox itself.",
    boxTitle: "It keeps going when things go wrong",
    boxLead:
      "A dead line, a power cut, a program that hangs at three in the morning. The box holds the next days and every file it needs, so none of these takes you off air.",
    boxPoints: [
      "It keeps playing for days without the internet, and says what it played once it is back.",
      "It starts by itself after a power cut, and a watchdog restarts what hangs.",
      "It takes a new system only when you say so, and goes back to the old one if the new one fails.",
    ],
    openTitle: "Open source, so your station is never locked in",
    openLead:
      "All of Tinbox, the cloud and the box, is open source under the GNU AGPL. Read it, run it yourself, or let us run it for you.",
    openMore: "Why open source",
    stationTitle: "Made on air",
    stationLead:
      "Tinbox is built with Radio Beach, a local station in Nieuwpoort that has been on air since 1981. Every screen is tried on a real station's day before it reaches yours.",
    endTitle: "Be among the first stations",
    endLead:
      "Tinbox takes a few stations at a time. Leave your address and we will tell you when it is your turn. The first ten stations get the founding price.",
  },
  features: {
    onAir: {
      label: "On air",
      title: "See what plays, to the second",
      text: "What is on air now, how long it has left and what comes next, as the box tells it. A wall screen shows the same across the studio.",
      points: [
        "The sound of the song as it plays",
        "Every item of the hour with how it went",
        "Listen live from any screen",
      ],
    },
    schedule: {
      label: "Schedule",
      title: "A schedule that explains itself",
      text: "Clocks for every hour of the week and rules for the rotation. Tinbox plans days ahead and tells you why it chose each song.",
      points: [
        "Why this song, and who would have played otherwise",
        "Replace, move or lock any item before it airs",
        "Special days on top of the usual week",
      ],
    },
    library: {
      label: "Library",
      title: "A library that checks every file",
      text: "Every audio file is measured when it comes in: its loudness, its silences, where it starts and ends. Files that will not play are flagged before they air.",
      points: ["Cue points on the waveform", "Loudness the same from song to song", "Bring your library from Caliope"],
    },
    ads: {
      label: "Ads",
      title: "Ads that are planned, aired and proven",
      text: "Advertisers, campaigns and their airing plans. Tinbox fills the ad breaks, keeps competitors apart and gives proof of play.",
      points: [
        "Ad breaks filled by the planner or by hand",
        "Proof of play per campaign, as CSV",
        "Break fill week by week",
      ],
    },
    bulletins: {
      label: "News",
      title: "News and weather that are never stale",
      text: "Tinbox fetches each bulletin from its source, on FTP or the web, or takes it as an upload. If a bulletin is not fresh in time, the box plays a fallback.",
      points: ["A deadline per feed", "An alert before a stale bulletin airs", "Upload from the browser"],
    },
    box: {
      label: "Box and studio",
      title: "Alerts before your listeners notice",
      text: "Tinbox listens to your public streams and keeps an eye on the box and the studio devices around it. When something is wrong, the right people get a mail.",
      points: ["Silence and dead streams", "The box, its disk and its sound card", "Encoders and UPS read over SNMP"],
    },
    log: {
      label: "Log",
      title: "Know what aired, and how well",
      text: "The log has every play the box reported, with gaps and fallbacks marked. A quality report sums up each day.",
      points: ["Search every play by title or artist", "Gaps in the log made plain", "Days to look at, at a glance"],
    },
  },
  media: {
    onAir: "The On air screen of a station: the song that plays with its sound, the time it has left and the hour.",
    schedule: "The schedule of an hour, with why the planner chose a song.",
    library: "An item of the library with its waveform and cue points.",
    ads: "The ad breaks of a day, with the spots in each break.",
    bulletins: "The news and weather feeds of a station, with how fresh each one is.",
    box: "The box, the public streams and the studio devices of a station, with what each one measures.",
    log: "The log of an hour, play by play.",
    wall: "The wall screen: the station's clock, what plays and how long it has left.",
    play: "Play",
    pause: "Pause",
  },
  pricing: {
    title: "Pricing",
    hero: "One price per station, everything included",
    lead: "No price per person, per screen or per feature. Prices are per month and exclude VAT.",
    perMonth: "per month",
    perStation: "per station",
    plans: {
      founding: {
        name: "Founding station",
        note: "For the first ten stations, for three years",
        cta: "Join the waitlist",
        points: [
          "Everything in Tinbox",
          "Moving from the system you have now, done with you",
          "A say in what we build next",
        ],
      },
      station: {
        name: "Tinbox",
        note: "Or {yearly} a year",
        cta: "Join the waitlist",
        points: [
          "Schedule, library, ads, news and log",
          "Monitoring and alerts by mail",
          "The box's system and its updates",
          "Support from people who run a station",
        ],
      },
      self: {
        name: "Run it yourself",
        price: "Free",
        note: "Open source under the AGPL",
        cta: "Read the code",
        points: ["All of Tinbox, on your own servers", "Help from the community", "No support from us"],
      },
    },
    extrasTitle: "The box and more",
    extras: {
      box: {
        name: "The box",
        text: "A small, quiet PC with Tinbox installed, ready to plug in.",
        price: "{price} once",
      },
      boxMonthly: {
        name: "Tinbox with the box",
        text: "The box included, over 36 months.",
        price: "{price} per month",
      },
      extraStation: {
        name: "Another station",
        text: "A second station that shares your library and advertisers.",
        price: "{price} per month",
      },
      move: {
        name: "Moving to Tinbox",
        text: "Your library, clocks and ads brought over, with you.",
        price: "{price} once",
      },
    },
    faqTitle: "Questions",
    faq: [
      {
        q: "Do I need your box?",
        a: "No. The box is a PC with Tinbox on it. You can also put Tinbox on a PC of your own from a USB stick.",
      },
      {
        q: "What happens when the internet goes down?",
        a: "The box keeps playing what was planned, days ahead. When the line comes back, it sends what it played.",
      },
      {
        q: "Can I leave?",
        a: "Yes, every month. Your library and your log are yours, and Tinbox is open source: you can even keep running it yourself.",
      },
      {
        q: "Where is my data?",
        a: "In the European Union, on Google Cloud in Belgium.",
      },
    ],
    note: "These prices hold for stations that join now. Prices exclude VAT.",
  },
  openSource: {
    title: "Open source",
    hero: "Open source, from the box to the cloud",
    lead: "Every line of Tinbox is public under the GNU Affero General Public License, version 3. That is a promise to every station: you can see what runs your station, and you are never locked in.",
    code: "See the code on GitHub",
    whyTitle: "Why we made Tinbox open source",
    why: [
      {
        title: "No lock-in",
        text: "If we ever stop, your station does not. The code is yours to run, change and pass on.",
      },
      {
        title: "Your data stays yours",
        text: "Your library, your schedule and your log are stored in open formats you can take with you.",
      },
      {
        title: "Built in the open",
        text: "Anybody can read how Tinbox plays, plans and measures. Mistakes are found sooner, by more people.",
      },
    ],
    whatTitle: "What is in it",
    what: [
      "The web app and its API",
      "The schedule planner and the ads planner",
      "The box: the software that plays out, its agent and its whole disk",
      "The importer for Caliope OnAir",
    ],
    licenceTitle: "The licence",
    licence:
      "The AGPL lets anyone use, change and share Tinbox, also to run it for others, as long as they share their changes under the same licence. Contributors sign a contributor agreement, so the project can stay whole.",
    helpTitle: "Run it, or let us run it",
    help: "Running Tinbox yourself is free. A subscription means we run the cloud, look after your box and answer when you call.",
    pricing: "See pricing",
  },
  waitlist: {
    title: "Join the waitlist",
    hero: "Join the waitlist",
    lead: "Tinbox takes a few stations at a time. Leave your address and we will tell you when it is your turn.",
    nextTitle: "What happens next",
    next: [
      "We write to you when Tinbox can take your station. We take a few stations at a time.",
      "The first ten stations pay {founding} a month for three years, and we move them over with them.",
      "Until then the code is open: read it, or try it on your own machine.",
    ],
    formTitle: "Your details",
    email: "Email",
    station: "Your station",
    stationHint: "Optional",
    country: "Country",
    countryHint: "Optional",
    countryNone: "Choose a country",
    countrySearch: "Start typing a country",
    countryUnknown: "Choose a country from the list, or leave it empty.",
    send: "Join the waitlist",
    privacy:
      "We use your address only to tell you about Tinbox. No newsletter, and we never share it. Ask us and we remove it.",
    thanksTitle: "You are on the list",
    thanksHero: "Thank you, you are on the list",
    thanksLead:
      "We will write to you when Tinbox can take your station. Until then, have a look at the code or the prices.",
    checkTitle: "Check your address",
    checkHero: "That address does not look right",
    checkLead: "Please check the address and send the form again.",
    laterTitle: "Try again in a minute",
    laterHero: "Many people are joining right now",
    laterLead: "Please send the form again in a minute.",
    back: "Back to Tinbox",
  },
  footer: {
    tagline: "Radio automation for local stations.",
    licence: "Open source under the GNU AGPL 3.0.",
    code: "Code on GitHub",
    made: "Made in Belgium with Radio Beach.",
  },
};

/** What every language says: the shape of the English. */
export type Messages = typeof en;
