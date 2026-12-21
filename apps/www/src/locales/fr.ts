import type { Messages } from "./en.ts";

/** Le site en français, qui vouvoie. */
export const fr: Messages = {
  meta: {
    title: "Tinbox : l'automatisation radio pour les radios locales",
    description:
      "L'automatisation radio qui fait tourner votre radio locale : musique, info et pub planifiées des jours à l'avance, chaque fichier vérifié avant sa diffusion, et un mail pour vous avant que vos auditeurs ne remarquent une panne. Open source.",
  },
  nav: {
    home: "Tinbox, accueil",
    features: "Fonctions",
    pricing: "Tarifs",
    openSource: "Open source",
    waitlist: "Rejoindre la liste d'attente",
    language: "Langue",
    menu: "Menu",
  },
  home: {
    title: "Tinbox : l'automatisation radio pour les radios locales",
    eyebrow: "L'automatisation radio pour les radios locales",
    hero: "La radio qui tourne toute seule.",
    lead: "Tinbox planifie votre musique, votre info et votre pub des jours à l'avance, vérifie chaque fichier avant sa diffusion, et vous prévient quand quelque chose a besoin de vous, avant que vos auditeurs ne le remarquent. Gérez tout depuis le navigateur ; un petit boîtier au studio s'occupe de la diffusion.",
    primary: "Rejoindre la liste d'attente",
    secondary: "Voir les tarifs",
    facts: [
      "Personne n'a besoin de rester au studio",
      "Open source sous licence AGPL : vous n'êtes jamais captif",
      "Un prix par radio, tout compris",
    ],
    featuresTitle: "Tout ce qui fait tourner une radio locale",
    featuresLead:
      "Un seul endroit pour la musique, l'info, la pub et le boîtier qui les diffuse. Ces images viennent directement de Tinbox.",
    boxTitle: "Il continue quand quelque chose tourne mal",
    boxLead:
      "Une ligne coupée, une panne de courant, un programme qui se bloque à trois heures du matin. Le boîtier garde les jours à venir et chaque fichier dont il a besoin, pour qu'aucun de ces incidents ne vous coupe de l'antenne.",
    boxPoints: [
      "Il continue de diffuser pendant des jours sans internet, et dit ce qu'il a diffusé dès qu'il est de retour.",
      "Il redémarre seul après une coupure de courant, et un chien de garde relance ce qui se bloque.",
      "Il ne prend un nouveau système que quand vous le décidez, et revient à l'ancien si le nouveau échoue.",
    ],
    openTitle: "Open source, pour que votre radio ne soit jamais captive",
    openLead:
      "Tout Tinbox, le cloud comme le boîtier, est open source sous la GNU AGPL. Lisez le code, faites-le tourner vous-même, ou laissez-nous le faire pour vous.",
    openMore: "Pourquoi l'open source",
    stationTitle: "Conçu à l'antenne",
    stationLead:
      "Tinbox est construit avec Radio Beach, une radio locale de Nieuport à l'antenne depuis 1981. Chaque écran est essayé sur la journée d'une vraie radio avant d'arriver chez vous.",
    endTitle: "Faites partie des premières radios",
    endLead:
      "Tinbox accueille quelques radios à la fois. Laissez votre adresse et nous vous dirons quand ce sera votre tour. Les dix premières radios ont le prix fondateur.",
  },
  features: {
    onAir: {
      label: "À l'antenne",
      title: "Voyez ce qui passe, à la seconde près",
      text: "Ce qui est à l'antenne, le temps qu'il reste et ce qui suit, tel que le boîtier le dit. Un écran mural montre la même chose dans tout le studio.",
      points: [
        "Le son du titre pendant qu'il passe",
        "Chaque élément de l'heure et comment il s'est passé",
        "Écoutez en direct depuis n'importe quel écran",
      ],
    },
    schedule: {
      label: "Programmation",
      title: "Une programmation qui s'explique",
      text: "Des horloges pour chaque heure de la semaine et des règles de rotation. Tinbox planifie des jours à l'avance et vous dit pourquoi il a choisi chaque titre.",
      points: [
        "Pourquoi ce titre, et lequel serait passé sinon",
        "Remplacez, déplacez ou verrouillez un élément avant sa diffusion",
        "Des jours spéciaux en plus de la semaine habituelle",
      ],
    },
    library: {
      label: "Bibliothèque",
      title: "Une bibliothèque qui vérifie chaque fichier",
      text: "Chaque fichier audio est mesuré à son arrivée : son volume, ses silences, où il commence et finit. Ce qui ne passera pas est signalé avant la diffusion.",
      points: [
        "Les points de repère sur la forme d'onde",
        "Le même volume d'un titre à l'autre",
        "Reprenez votre bibliothèque de Caliope",
      ],
    },
    ads: {
      label: "Pub",
      title: "Une pub planifiée, diffusée et prouvée",
      text: "Annonceurs, campagnes et plans de diffusion. Tinbox remplit les écrans publicitaires, sépare les concurrents et fournit la preuve de diffusion.",
      points: [
        "Des écrans remplis par le planificateur ou à la main",
        "La preuve de diffusion par campagne, en CSV",
        "Le remplissage des écrans semaine par semaine",
      ],
    },
    bulletins: {
      label: "Info",
      title: "Une info et une météo toujours fraîches",
      text: "Tinbox va chercher chaque bulletin à sa source, par FTP ou sur le web, ou vous le téléversez. Si un bulletin n'est pas frais à temps, le boîtier diffuse un remplacement.",
      points: [
        "Une échéance par rubrique",
        "Une alerte avant qu'un bulletin périmé passe",
        "Téléversement depuis le navigateur",
      ],
    },
    box: {
      label: "Boîtier et studio",
      title: "Des alertes avant que vos auditeurs s'en aperçoivent",
      text: "Tinbox écoute vos flux publics et surveille le boîtier et les appareils du studio autour de lui. Quand quelque chose ne va pas, les bonnes personnes reçoivent un mail.",
      points: [
        "Les silences et les flux coupés",
        "Le boîtier, son disque et sa carte son",
        "Encodeurs et onduleurs lus en SNMP",
      ],
    },
    log: {
      label: "Journal",
      title: "Sachez ce qui est passé, et comment",
      text: "Le journal contient chaque diffusion signalée par le boîtier, avec les trous et les remplacements marqués. Un rapport de qualité résume chaque jour.",
      points: [
        "Cherchez chaque diffusion par titre ou artiste",
        "Les trous du journal mis en évidence",
        "Les jours à examiner, d'un coup d'œil",
      ],
    },
  },
  media: {
    onAir: "L'écran À l'antenne d'une radio : le titre qui passe avec son son, le temps qu'il lui reste et l'heure.",
    schedule: "La programmation d'une heure, avec pourquoi le planificateur a choisi un titre.",
    library: "Un élément de la bibliothèque avec sa forme d'onde et ses points de repère.",
    ads: "Les écrans publicitaires d'une journée, avec les spots de chaque écran.",
    bulletins: "Les rubriques info et météo d'une radio, avec la fraîcheur de chacune.",
    box: "Le boîtier, les flux publics et les appareils du studio d'une radio, avec ce que chacun mesure.",
    log: "Le journal d'une heure, diffusion par diffusion.",
    wall: "L'écran mural : l'horloge de la radio, ce qui passe et le temps qu'il reste.",
    play: "Lire",
    pause: "Pause",
  },
  pricing: {
    title: "Tarifs",
    hero: "Un prix par radio, tout compris",
    lead: "Pas de prix par personne, par écran ou par fonction. Prix mensuels, hors TVA.",
    perMonth: "par mois",
    perStation: "par radio",
    plans: {
      founding: {
        name: "Radio fondatrice",
        note: "Pour les dix premières radios, pendant trois ans",
        cta: "Rejoindre la liste d'attente",
        points: ["Tout Tinbox", "Le passage depuis votre système actuel, avec vous", "Votre mot à dire sur la suite"],
      },
      station: {
        name: "Tinbox",
        note: "Ou {yearly} par an",
        cta: "Rejoindre la liste d'attente",
        points: [
          "Programmation, bibliothèque, pub, info et journal",
          "Surveillance et alertes par mail",
          "Le système du boîtier et ses mises à jour",
          "L'aide de gens qui font eux-mêmes de la radio",
        ],
      },
      self: {
        name: "Hébergez-le vous-même",
        price: "Gratuit",
        note: "Open source sous licence AGPL",
        cta: "Lire le code",
        points: ["Tout Tinbox, sur vos propres serveurs", "L'aide de la communauté", "Pas de support de notre part"],
      },
    },
    extrasTitle: "Le boîtier et plus",
    extras: {
      box: {
        name: "Le boîtier",
        text: "Un petit PC silencieux avec Tinbox installé, prêt à brancher.",
        price: "{price} une fois",
      },
      boxMonthly: {
        name: "Tinbox avec le boîtier",
        text: "Le boîtier compris, sur 36 mois.",
        price: "{price} par mois",
      },
      extraStation: {
        name: "Une autre radio",
        text: "Une deuxième radio qui partage votre bibliothèque et vos annonceurs.",
        price: "{price} par mois",
      },
      move: {
        name: "Passer à Tinbox",
        text: "Votre bibliothèque, vos horloges et votre pub reprises, avec vous.",
        price: "{price} une fois",
      },
    },
    faqTitle: "Questions",
    faq: [
      {
        q: "Ai-je besoin de votre boîtier ?",
        a: "Non. Le boîtier est un PC avec Tinbox. Vous pouvez aussi installer Tinbox sur votre propre PC depuis une clé USB.",
      },
      {
        q: "Que se passe-t-il quand internet tombe ?",
        a: "Le boîtier continue de diffuser ce qui était prévu, des jours à l'avance. Quand la ligne revient, il envoie ce qu'il a diffusé.",
      },
      {
        q: "Puis-je arrêter ?",
        a: "Oui, chaque mois. Votre bibliothèque et votre journal vous appartiennent, et Tinbox est open source : vous pouvez même continuer à l'héberger vous-même.",
      },
      { q: "Où sont mes données ?", a: "Dans l'Union européenne, sur Google Cloud en Belgique." },
    ],
    note: "Ces prix valent pour les radios qui nous rejoignent maintenant. Prix hors TVA.",
  },
  openSource: {
    title: "Open source",
    hero: "Open source, du boîtier au cloud",
    lead: "Chaque ligne de Tinbox est publique sous la GNU Affero General Public License, version 3. C'est une promesse faite à chaque radio : vous voyez ce qui fait tourner votre antenne, et vous n'êtes jamais captif.",
    code: "Voir le code sur GitHub",
    whyTitle: "Pourquoi Tinbox est open source",
    why: [
      {
        title: "Jamais captif",
        text: "Si nous arrêtons un jour, votre radio, elle, continue. Le code est à vous : faites-le tourner, modifiez-le, transmettez-le.",
      },
      {
        title: "Vos données restent à vous",
        text: "Votre bibliothèque, votre programmation et votre journal sont dans des formats ouverts que vous pouvez emporter.",
      },
      {
        title: "Construit au grand jour",
        text: "Chacun peut lire comment Tinbox diffuse, planifie et mesure. Les erreurs sont trouvées plus vite, par plus de monde.",
      },
    ],
    whatTitle: "Ce qu'il contient",
    what: [
      "L'application web et son API",
      "Le planificateur de programmation et celui de la pub",
      "Le boîtier : son lecteur, son agent et tout son disque",
      "L'outil d'import pour Caliope OnAir",
    ],
    licenceTitle: "La licence",
    licence:
      "L'AGPL permet à chacun d'utiliser, de modifier et de partager Tinbox, y compris pour l'héberger pour d'autres, à condition de partager ses modifications sous la même licence. Les contributeurs signent un accord de contribution, pour que le projet reste entier.",
    helpTitle: "Hébergez-le, ou laissez-nous faire",
    help: "Héberger Tinbox vous-même est gratuit. Avec un abonnement, nous faisons tourner le cloud, prenons soin de votre boîtier et répondons quand vous appelez.",
    pricing: "Voir les tarifs",
  },
  waitlist: {
    title: "Rejoindre la liste d'attente",
    hero: "Rejoignez la liste d'attente",
    lead: "Tinbox accueille quelques radios à la fois. Laissez votre adresse et nous vous dirons quand ce sera votre tour.",
    nextTitle: "Et ensuite",
    next: [
      "Nous vous écrivons dès que Tinbox peut accueillir votre radio. Nous accueillons quelques radios à la fois.",
      "Les dix premières radios paient {founding} par mois pendant trois ans, et nous faisons la migration avec elles.",
      "D'ici là, le code est ouvert : lisez-le, ou essayez-le sur votre propre machine.",
    ],
    formTitle: "Vos coordonnées",
    email: "E-mail",
    station: "Votre radio",
    stationHint: "Facultatif",
    country: "Pays",
    countryHint: "Facultatif",
    countryNone: "Choisissez un pays",
    countrySearch: "Commencez à taper un pays",
    countryUnknown: "Choisissez un pays dans la liste, ou laissez le champ vide.",
    send: "Rejoindre la liste d'attente",
    privacy:
      "Nous utilisons votre adresse uniquement pour vous parler de Tinbox. Pas de newsletter, et nous ne la partageons jamais. Demandez-le et nous la supprimons.",
    thanksTitle: "Vous êtes sur la liste",
    thanksHero: "Merci, vous êtes sur la liste",
    thanksLead:
      "Nous vous écrirons quand Tinbox pourra accueillir votre radio. D'ici là, jetez un œil au code ou aux tarifs.",
    checkTitle: "Vérifiez votre adresse",
    checkHero: "Cette adresse ne semble pas correcte",
    checkLead: "Vérifiez l'adresse et renvoyez le formulaire.",
    laterTitle: "Réessayez dans une minute",
    laterHero: "Beaucoup de monde s'inscrit en ce moment",
    laterLead: "Renvoyez le formulaire dans une minute.",
    back: "Retour à Tinbox",
  },
  footer: {
    tagline: "L'automatisation radio pour les radios locales.",
    licence: "Open source sous la GNU AGPL 3.0.",
    code: "Le code sur GitHub",
    made: "Fait en Belgique, avec Radio Beach.",
  },
};
