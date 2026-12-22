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
    description: "Tinbox picks the music, fills the ad breaks, fetches the news and plays it all, for local stations.",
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
    title: "Tinbox: radio automation that shows its work",
    eyebrow: "Radio automation for local stations",
    hero: { you: "You make it local.", tinbox: "Tinbox does the rest." },
    lead: "Tinbox picks the music, fills the ad breaks, fetches the news and plays it all, day and night. And it shows its work: why it chose a song, which spots aired and what needs you.",
    primary: "Join the waitlist",
    secondary: "See pricing",
    facts: [
      "Built with a station on air since 1981",
      "One price per station, everything included",
      "Open source, so you are never locked in",
    ],
    cornerTitle: "You know the PC in the corner",
    cornerLead:
      "It plays the music, so nobody dares to touch it. One person understands it. Everyone else works around it.",
    corner: [
      "The news is a file that somebody overwrites every morning. The day they forget, yesterday's news goes out.",
      "The ads live in another program. When the baker asks if the spot aired, somebody has to go and look it up.",
      "That song was on again this morning. Nobody can say why.",
      "The station goes quiet on a Sunday. A listener calls to tell you.",
    ],
    dayTitle: "The same station, one day with Tinbox",
    dayLead: "Seven moments, from the morning to the morning after. Every picture comes straight from Tinbox.",
    yoursTitle: "What is left is the part only you can make",
    yoursLead:
      "The council meeting, Sunday's match, the shop that wants to be heard. Tinbox has no synthetic presenters and writes no news. It takes care of the hours around your own voice.",
    nameTitle: "Why it is called Tinbox",
    nameLead:
      "In 1981 six people in Nieuwpoort started a radio station. Their first transmitter gave 1.5 watts and sat in a cookie tin. The station is called Radio Beach now, and it is still on air. Tinbox is built with them, and goes on air there first.",
    nameThen: { when: "1981", what: "A transmitter of 1.5 watts, in a cookie tin." },
    nameNow: { when: "Now", what: "A small PC, with the next days of radio on its own disk." },
    moveTitle: "Move over without one scary night",
    moveLead: "Your station stays on air with what it has until you say so.",
    moveSteps: [
      "We bring your library, clocks, advertisers and campaigns over. Coming from Caliope, an importer does it. Coming from another system, we look at it with you.",
      "The box runs beside the system you have now, for as long as you need to trust it.",
      "You switch. If you ever want to leave, your library is yours and the code is open: you can keep running it yourself.",
    ],
    priceTitle: "One price, on the page",
    priceLead:
      "{price} a month per station, with everything in it. The first ten stations pay {founding} for three years.",
    endTitle: "Be among the first stations",
    endLead:
      "Tinbox takes a few stations at a time. Leave your address and we will tell you when it is your turn. The first ten stations get the founding price.",
  },
  features: {
    schedule: {
      label: "Schedule",
      title: "The day is already planned",
      text: "Tinbox plans a week ahead, from your clocks and your rules. Ask why a song is there and it tells you: when it last played, what was passed over and what would have played otherwise.",
      points: ["Replace, move or lock any item before it airs", "Special days on top of the usual week"],
    },
    bulletins: {
      label: "News",
      title: "Today's news, or a mail that it is missing",
      text: "Tinbox fetches each bulletin from its source. If a fresh one is not in by your deadline, you get a mail while there is still time, and the box falls back on what you chose.",
      points: ["Fetched from FTP or the web, or uploaded in the browser", "A deadline per feed"],
    },
    library: {
      label: "Library",
      title: "A new song comes in and gets checked",
      text: "A hole in the middle, one side gone, a file that will not play: Tinbox measures every audio file as it comes in, so you find out before it airs.",
      points: ["Every song equally loud", "Cue points on the waveform"],
    },
    ads: {
      label: "Ads",
      title: "The baker books a campaign",
      text: "Enter the spots, the dates and how often. Tinbox fills the ad breaks and keeps two bakers out of the same one.",
      points: ["Filled by the planner, or placed by hand", "How full your breaks are, week by week"],
    },
    onAir: {
      label: "On air",
      title: "You are out in town, and the station is with you",
      text: "What plays now, how long it has left and what comes next, on your phone or on a screen on the wall. Press play and listen along.",
      points: ["Live, as the box tells it", "Every item of the hour with how it went"],
    },
    box: {
      label: "Box and studio",
      title: "Something goes quiet, and Tinbox mails you",
      text: "Tinbox listens to your public stream the way a listener does, and watches the box and the devices around it. A power cut or a dead line? The box starts by itself and plays on from its own disk.",
      points: [
        "Silence and dead streams, noticed within minutes",
        "The box, its disk and its sound card",
        "Encoders and UPS read over SNMP",
      ],
    },
    log: {
      label: "Log",
      title: "The baker asks if it aired. You send the proof.",
      text: "The log has every play the box reported, with the gaps marked. Each campaign has its proof of play, ready to send as a CSV.",
      points: ["Search every play by title or artist", "A quality report for each day"],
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
        q: "Can we go live?",
        a: "Not yet. Tinbox plays what is planned, and a show you recorded is planned like anything else.",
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
