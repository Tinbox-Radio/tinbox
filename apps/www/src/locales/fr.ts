import type { Messages } from "./en.ts";

/**
 * Le site en français, qui vouvoie. L'espace avant « : », « ? », « ! » et « ; » est insécable,
 * pour qu'une ligne ne commence jamais par ce signe (`site.test.ts` le vérifie).
 */
export const fr: Messages = {
  meta: {
    description:
      "Tinbox choisit la musique, remplit les écrans publicitaires, va chercher l'info et diffuse le tout, pour les radios locales.",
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
    title: "Tinbox : l'automatisation radio qui montre ce qu'elle fait",
    eyebrow: "L'automatisation radio pour les radios locales",
    hero: { you: "Le local, c'est vous.", tinbox: "Le reste, c'est Tinbox." },
    lead: "Tinbox choisit la musique, remplit les écrans publicitaires, va chercher l'info et diffuse le tout, jour et nuit. Et il montre ce qu'il fait : pourquoi il a choisi un titre, quels spots sont passés et ce qui demande votre attention.",
    primary: "Rejoindre la liste d'attente",
    secondary: "Voir les tarifs",
    facts: [
      "Conçu avec une radio à l'antenne depuis 1981",
      "Un prix par radio, tout compris",
      "Open source, donc jamais captif",
    ],
    cornerTitle: "Vous connaissez le PC dans le coin",
    cornerLead:
      "Il diffuse la musique, alors personne n'ose y toucher. Une seule personne sait comment il marche. Les autres font avec.",
    corner: [
      "L'info est un fichier que quelqu'un écrase chaque matin. Le jour où on oublie, c'est l'info d'hier qui passe.",
      "La pub vit dans un autre programme. Quand la boulangerie demande si son spot est passé, quelqu'un doit aller chercher.",
      "Ce titre est encore passé ce matin. Personne ne peut dire pourquoi.",
      "Un dimanche, la radio se tait. C'est un auditeur qui vous appelle pour vous le dire.",
    ],
    dayTitle: "La même radio, une journée avec Tinbox",
    dayLead: "Sept moments, du matin au lendemain matin. Chaque image vient directement de Tinbox.",
    yoursTitle: "Il reste ce que vous seul pouvez faire",
    yoursLead:
      "Le conseil communal, le match du dimanche, le commerce qui veut se faire entendre. Tinbox n'a pas de présentateurs de synthèse et n'écrit pas l'info. Il s'occupe des heures autour de votre voix.",
    nameTitle: "Pourquoi le nom Tinbox",
    nameLead:
      "En 1981, six personnes ont lancé une radio à Nieuport. Leur premier émetteur faisait 1,5 watt et tenait dans une boîte à biscuits en fer-blanc (a tin box, en anglais). La radio s'appelle aujourd'hui Radio Beach, et elle est toujours à l'antenne. Tinbox est construit avec elle, et c'est là qu'il passera d'abord à l'antenne.",
    nameThen: { when: "1981", what: "Un émetteur de 1,5 watt, dans une boîte à biscuits." },
    nameNow: { when: "Aujourd'hui", what: "Un petit PC, avec les prochains jours de radio sur son propre disque." },
    moveTitle: "Changer de système sans une seule nuit blanche",
    moveLead: "Votre radio reste à l'antenne avec ce qu'elle a, jusqu'à ce que vous en décidiez.",
    moveSteps: [
      "Nous reprenons votre bibliothèque, vos horloges, vos annonceurs et vos campagnes. Si vous venez de Caliope, un outil d'import s'en charge. Si vous venez d'un autre système, nous regardons cela avec vous.",
      "Le boîtier tourne à côté de votre système actuel, aussi longtemps qu'il vous faut pour lui faire confiance.",
      "Vous basculez. Si un jour vous voulez partir, votre bibliothèque est à vous et le code est ouvert : vous pouvez continuer à l'héberger vous-même.",
    ],
    priceTitle: "Un seul prix, affiché",
    priceLead:
      "{price} par mois et par radio, tout compris. Les dix premières radios paient {founding} pendant trois ans.",
    endTitle: "Faites partie des premières radios",
    endLead:
      "Tinbox accueille quelques radios à la fois. Laissez votre adresse et nous vous dirons quand ce sera votre tour. Les dix premières radios ont le prix fondateur.",
  },
  features: {
    schedule: {
      label: "Programmation",
      title: "La journée est déjà prête",
      text: "Tinbox planifie une semaine à l'avance, avec vos horloges et vos règles. Demandez pourquoi un titre est là et il vous répond : quand il est passé pour la dernière fois, ce qui a été écarté et ce qui serait passé sinon.",
      points: [
        "Remplacez, déplacez ou verrouillez un élément avant sa diffusion",
        "Des jours spéciaux en plus de la semaine habituelle",
      ],
    },
    bulletins: {
      label: "Info",
      title: "L'info du jour, ou un mail qui dit qu'elle manque",
      text: "Tinbox va chercher chaque bulletin à sa source. Si aucun bulletin frais n'est là à l'échéance, vous recevez un mail tant qu'il est encore temps, et le boîtier fait ce que vous avez prévu dans ce cas.",
      points: ["Par FTP ou sur le web, ou téléversé depuis le navigateur", "Une échéance par rubrique"],
    },
    library: {
      label: "Bibliothèque",
      title: "Un nouveau titre arrive, et il est vérifié",
      text: "Un trou au milieu, un côté muet, un fichier illisible : Tinbox mesure chaque fichier audio à son arrivée, pour que vous le sachiez avant la diffusion.",
      points: ["Le même volume pour chaque titre", "Les points de repère sur la forme d'onde"],
    },
    ads: {
      label: "Pub",
      title: "La boulangerie réserve une campagne",
      text: "Indiquez les spots, les dates et le nombre de passages. Tinbox remplit les écrans publicitaires et ne met pas deux boulangeries dans le même.",
      points: [
        "Remplis par le planificateur, ou placés à la main",
        "Le remplissage de vos écrans, semaine par semaine",
      ],
    },
    onAir: {
      label: "À l'antenne",
      title: "Vous êtes en ville, et votre radio vous suit",
      text: "Ce qui passe, le temps qu'il reste et ce qui suit, sur votre téléphone ou sur un écran au mur. Appuyez sur lecture et écoutez.",
      points: ["En direct, tel que le boîtier le dit", "Chaque élément de l'heure et comment il s'est passé"],
    },
    box: {
      label: "Boîtier et studio",
      title: "Quelque chose se tait, et Tinbox vous écrit",
      text: "Tinbox écoute votre flux public comme le fait un auditeur, et surveille le boîtier et les appareils qui l'entourent. Une coupure de courant ou de ligne ? Le boîtier démarre seul et continue depuis son propre disque.",
      points: [
        "Les silences et les flux coupés, repérés en quelques minutes",
        "Le boîtier, son disque et sa carte son",
        "Encodeurs et onduleurs lus par SNMP",
      ],
    },
    log: {
      label: "Journal",
      title: "La boulangerie demande si son spot est passé. Vous envoyez la preuve.",
      text: "Le journal contient chaque diffusion que le boîtier a signalée, avec les trous marqués. Chaque campagne a sa preuve de diffusion, prête à envoyer en CSV.",
      points: ["Cherchez chaque diffusion par titre ou par artiste", "Un rapport de qualité pour chaque jour"],
    },
  },
  media: {
    onAir: "L'écran À l'antenne d'une radio : le titre qui passe avec son son, le temps qu'il lui reste et l'heure.",
    schedule: "La programmation d'une heure, avec pourquoi le planificateur a choisi un titre.",
    library: "Un élément de la bibliothèque avec sa forme d'onde et ses points de repère.",
    ads: "Les écrans publicitaires d'une journée, avec les spots de chaque écran.",
    bulletins: "Les rubriques info et météo d'une radio, avec la fraîcheur de chacune.",
    box: "Le boîtier, les flux publics et les appareils du studio d'une radio, avec ce que chacun mesure.",
    log: "Le journal d'une heure, diffusion par diffusion.",
    wall: "L'écran mural : l'horloge de la radio, ce qui passe et le temps qu'il reste.",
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
        q: "Ai-je besoin de votre boîtier ?",
        a: "Non. Le boîtier est un PC avec Tinbox. Vous pouvez aussi installer Tinbox sur votre propre PC depuis une clé USB.",
      },
      {
        q: "Que se passe-t-il quand internet tombe ?",
        a: "Le boîtier continue de diffuser ce qui était prévu, des jours à l'avance. Quand la ligne revient, il envoie ce qu'il a diffusé.",
      },
      {
        q: "Peut-on faire du direct ?",
        a: "Pas encore. Tinbox diffuse ce qui est planifié, et une émission enregistrée se planifie comme le reste.",
      },
      {
        q: "Puis-je arrêter ?",
        a: "Oui, chaque mois. Votre bibliothèque et votre journal vous appartiennent, et Tinbox est open source : vous pouvez même continuer à l'héberger vous-même.",
      },
      { q: "Où sont mes données ?", a: "Dans l'Union européenne, sur Google Cloud en Belgique." },
    ],
    note: "Ces prix valent pour les radios qui nous rejoignent maintenant. Prix hors TVA.",
  },
  openSource: {
    title: "Open source",
    hero: "Open source, du boîtier au cloud",
    lead: "Chaque ligne de Tinbox est publique sous la GNU Affero General Public License, version 3. C'est une promesse faite à chaque radio : vous voyez ce qui fait tourner votre antenne, et vous n'êtes jamais captif.",
    code: "Voir le code sur GitHub",
    whyTitle: "Pourquoi Tinbox est open source",
    why: [
      {
        title: "Jamais captif",
        text: "Si nous arrêtons un jour, votre radio, elle, continue. Le code est à vous : faites-le tourner, modifiez-le, transmettez-le.",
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
      "Le boîtier : son lecteur, son agent et tout son disque",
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
      "D'ici là, le code est ouvert : lisez-le, ou essayez-le sur votre propre machine.",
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
