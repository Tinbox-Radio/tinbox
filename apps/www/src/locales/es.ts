import type { Messages } from "./en.ts";

/** La web en español, que tutea. */
export const es: Messages = {
  meta: {
    title: "Tinbox: automatización de radio para emisoras locales",
    description:
      "Automatización de radio que lleva tu emisora local por ti: música, noticias y publicidad planificadas con días de antelación, cada archivo revisado antes de emitirse, y un correo para ti antes de que tus oyentes noten un fallo. Código abierto.",
  },
  nav: {
    home: "Tinbox, inicio",
    features: "Funciones",
    pricing: "Precios",
    openSource: "Código abierto",
    waitlist: "Únete a la lista de espera",
    language: "Idioma",
    menu: "Menú",
  },
  home: {
    title: "Tinbox: automatización de radio para emisoras locales",
    eyebrow: "Automatización de radio para emisoras locales",
    hero: "La emisora que funciona sola.",
    lead: "Tinbox planifica tu música, tus noticias y tu publicidad con días de antelación, revisa cada archivo antes de emitirlo, y te avisa cuando algo te necesita, antes de que tus oyentes lo noten. Gestiónalo desde cualquier navegador; una pequeña caja en el estudio se encarga de emitir.",
    primary: "Únete a la lista de espera",
    secondary: "Ver precios",
    facts: [
      "Nadie tiene que quedarse en el estudio",
      "Código abierto bajo la AGPL, para que nunca quedes atrapado",
      "Un precio por emisora, todo incluido",
    ],
    featuresTitle: "Todo lo que necesita una emisora local",
    featuresLead:
      "Un solo lugar para la música, las noticias, la publicidad y la caja que lo emite. Estas imágenes salen directamente de Tinbox.",
    boxTitle: "Sigue adelante cuando algo falla",
    boxLead:
      "Una línea caída, un corte de luz, un programa que se cuelga a las tres de la mañana. La caja guarda los próximos días y cada archivo que necesita, para que nada de eso te saque del aire.",
    boxPoints: [
      "Sigue emitiendo durante días sin internet, y cuenta lo que emitió en cuanto vuelve la conexión.",
      "Arranca sola tras un corte de luz, y un vigilante reinicia lo que se cuelga.",
      "Solo instala un sistema nuevo cuando tú lo dices, y vuelve al anterior si el nuevo falla.",
    ],
    openTitle: "Código abierto, para que tu emisora nunca quede atrapada",
    openLead:
      "Todo Tinbox, la nube y la caja, es código abierto bajo la GNU AGPL. Léelo, ejecútalo tú mismo o deja que lo hagamos por ti.",
    openMore: "Por qué código abierto",
    stationTitle: "Hecho en antena",
    stationLead:
      "Tinbox se construye con Radio Beach, una emisora local de Nieuwpoort en antena desde 1981. Cada pantalla se prueba en el día de una emisora real antes de llegar a la tuya.",
    endTitle: "Sé de las primeras emisoras",
    endLead:
      "Tinbox acepta unas pocas emisoras cada vez. Déjanos tu correo y te avisaremos cuando sea tu turno. Las diez primeras emisoras tienen el precio fundador.",
  },
  features: {
    onAir: {
      label: "En antena",
      title: "Mira lo que suena, al segundo",
      text: "Lo que está en antena, cuánto le queda y lo que viene después, tal como lo cuenta la caja. Una pantalla de pared muestra lo mismo en todo el estudio.",
      points: [
        "El sonido de la canción mientras suena",
        "Cada elemento de la hora y cómo fue",
        "Escucha en directo desde cualquier pantalla",
      ],
    },
    schedule: {
      label: "Programación",
      title: "Una programación que se explica sola",
      text: "Relojes para cada hora de la semana y reglas para la rotación. Tinbox planifica con días de antelación y te dice por qué eligió cada canción.",
      points: [
        "Por qué esta canción, y cuál habría sonado si no",
        "Sustituye, mueve o fija cualquier elemento antes de que salga",
        "Días especiales además de la semana habitual",
      ],
    },
    library: {
      label: "Biblioteca",
      title: "Una biblioteca que revisa cada archivo",
      text: "Cada archivo de audio se mide al llegar: su volumen, sus silencios, dónde empieza y dónde acaba. Lo que no va a sonar se avisa antes de emitirse.",
      points: [
        "Puntos de entrada y salida sobre la forma de onda",
        "El mismo volumen de canción a canción",
        "Trae tu biblioteca desde Caliope",
      ],
    },
    ads: {
      label: "Publicidad",
      title: "Publicidad planificada, emitida y demostrada",
      text: "Anunciantes, campañas y sus planes de emisión. Tinbox llena las tandas, separa a la competencia y entrega el certificado de emisión.",
      points: [
        "Tandas llenadas por el planificador o a mano",
        "Certificado de emisión por campaña, en CSV",
        "La ocupación de las tandas semana a semana",
      ],
    },
    bulletins: {
      label: "Noticias",
      title: "Noticias y tiempo que nunca están pasados",
      text: "Tinbox recoge cada boletín de su fuente, por FTP o en la web, o lo subes tú. Si un boletín no está al día a tiempo, la caja emite un sustituto.",
      points: [
        "Una hora límite por sección",
        "Un aviso antes de que salga un boletín pasado",
        "Subida desde el navegador",
      ],
    },
    box: {
      label: "Caja y estudio",
      title: "Avisos antes de que tus oyentes lo noten",
      text: "Tinbox escucha tus emisiones públicas y vigila la caja y los equipos del estudio que la rodean. Cuando algo va mal, las personas adecuadas reciben un correo.",
      points: [
        "Silencios y emisiones caídas",
        "La caja, su disco y su tarjeta de sonido",
        "Codificadores y SAI leídos por SNMP",
      ],
    },
    log: {
      label: "Registro",
      title: "Sabe lo que se emitió, y cómo",
      text: "El registro tiene cada emisión que la caja comunicó, con los huecos y sustituciones marcados. Un informe de calidad resume cada día.",
      points: [
        "Busca cada emisión por título o artista",
        "Los huecos del registro, a la vista",
        "Los días que revisar, de un vistazo",
      ],
    },
  },
  media: {
    onAir:
      "La pantalla En antena de una emisora: la canción que suena con su sonido, el tiempo que le queda y la hora.",
    schedule: "La programación de una hora, con el motivo por el que el planificador eligió una canción.",
    library: "Un elemento de la biblioteca con su forma de onda y sus puntos de entrada y salida.",
    ads: "Las tandas publicitarias de un día, con los anuncios de cada tanda.",
    bulletins: "Las secciones de noticias y tiempo de una emisora, con lo al día que está cada una.",
    box: "La caja, las emisiones públicas y los equipos del estudio de una emisora, con lo que mide cada uno.",
    log: "El registro de una hora, emisión a emisión.",
    wall: "La pantalla de pared: el reloj de la emisora, lo que suena y cuánto le queda.",
    play: "Reproducir",
    pause: "Pausa",
  },
  pricing: {
    title: "Precios",
    hero: "Un precio por emisora, todo incluido",
    lead: "Sin precio por persona, por pantalla ni por función. Precios mensuales, IVA no incluido.",
    perMonth: "al mes",
    perStation: "por emisora",
    plans: {
      founding: {
        name: "Emisora fundadora",
        note: "Para las diez primeras emisoras, durante tres años",
        cta: "Únete a la lista de espera",
        points: ["Todo Tinbox", "El cambio desde tu sistema actual, contigo", "Voz en lo que construimos después"],
      },
      station: {
        name: "Tinbox",
        note: "O {yearly} al año",
        cta: "Únete a la lista de espera",
        points: [
          "Programación, biblioteca, publicidad, noticias y registro",
          "Vigilancia y avisos por correo",
          "El sistema de la caja y sus actualizaciones",
          "Ayuda de gente que hace radio",
        ],
      },
      self: {
        name: "Instálalo tú",
        price: "Gratis",
        note: "Código abierto bajo la AGPL",
        cta: "Lee el código",
        points: ["Todo Tinbox, en tus propios servidores", "Ayuda de la comunidad", "Sin soporte por nuestra parte"],
      },
    },
    extrasTitle: "La caja y más",
    extras: {
      box: {
        name: "La caja",
        text: "Un PC pequeño y silencioso con Tinbox instalado, listo para enchufar.",
        price: "{price} una vez",
      },
      boxMonthly: { name: "Tinbox con la caja", text: "La caja incluida, en 36 meses.", price: "{price} al mes" },
      extraStation: {
        name: "Otra emisora",
        text: "Una segunda emisora que comparte tu biblioteca y tus anunciantes.",
        price: "{price} al mes",
      },
      move: {
        name: "Pasarte a Tinbox",
        text: "Tu biblioteca, tus relojes y tu publicidad trasladados, contigo.",
        price: "{price} una vez",
      },
    },
    faqTitle: "Preguntas",
    faq: [
      {
        q: "¿Necesito vuestra caja?",
        a: "No. La caja es un PC con Tinbox. También puedes instalar Tinbox en un PC tuyo desde una memoria USB.",
      },
      {
        q: "¿Qué pasa si se cae internet?",
        a: "La caja sigue emitiendo lo planificado, con días de antelación. Cuando vuelve la línea, envía lo que emitió.",
      },
      {
        q: "¿Puedo darme de baja?",
        a: "Sí, cada mes. Tu biblioteca y tu registro son tuyos, y Tinbox es de código abierto: incluso puedes seguir ejecutándolo tú.",
      },
      { q: "¿Dónde están mis datos?", a: "En la Unión Europea, en Google Cloud en Bélgica." },
    ],
    note: "Estos precios valen para las emisoras que se unan ahora. IVA no incluido.",
  },
  openSource: {
    title: "Código abierto",
    hero: "Código abierto, de la caja a la nube",
    lead: "Cada línea de Tinbox es pública bajo la GNU Affero General Public License, versión 3. Es una promesa a cada emisora: ves lo que hace funcionar tu emisora, y nunca quedas atrapado.",
    code: "Ver el código en GitHub",
    whyTitle: "Por qué Tinbox es de código abierto",
    why: [
      {
        title: "Sin ataduras",
        text: "Si algún día paramos, tu emisora no para. El código es tuyo para ejecutarlo, cambiarlo y compartirlo.",
      },
      {
        title: "Tus datos siguen siendo tuyos",
        text: "Tu biblioteca, tu programación y tu registro están en formatos abiertos que puedes llevarte.",
      },
      {
        title: "Construido a la vista",
        text: "Cualquiera puede leer cómo Tinbox emite, planifica y mide. Los errores se encuentran antes, y entre más personas.",
      },
    ],
    whatTitle: "Qué incluye",
    what: [
      "La aplicación web y su API",
      "El planificador de la programación y el de la publicidad",
      "La caja: su reproductor, su agente y todo su disco",
      "El importador para Caliope OnAir",
    ],
    licenceTitle: "La licencia",
    licence:
      "La AGPL permite a cualquiera usar, cambiar y compartir Tinbox, también para ofrecerlo a otros, siempre que comparta sus cambios bajo la misma licencia. Quien contribuye firma un acuerdo de contribución, para que el proyecto siga siendo uno.",
    helpTitle: "Ejecútalo tú, o déjalo en nuestras manos",
    help: "Ejecutar Tinbox tú mismo es gratis. Con una suscripción, nosotros llevamos la nube, cuidamos tu caja y respondemos cuando llamas.",
    pricing: "Ver precios",
  },
  waitlist: {
    title: "Únete a la lista de espera",
    hero: "Únete a la lista de espera",
    lead: "Tinbox acepta unas pocas emisoras cada vez. Déjanos tu correo y te avisaremos cuando sea tu turno.",
    nextTitle: "Y después",
    next: [
      "Te escribimos cuando Tinbox pueda acoger tu emisora. Acogemos unas pocas emisoras a la vez.",
      "Las diez primeras emisoras pagan {founding} al mes durante tres años, y hacemos la migración con ellas.",
      "Mientras tanto, el código es abierto: léelo, o pruébalo en tu propio ordenador.",
    ],
    formTitle: "Tus datos",
    email: "Correo electrónico",
    station: "Tu emisora",
    stationHint: "Opcional",
    country: "País",
    countryHint: "Opcional",
    countryNone: "Elige un país",
    countrySearch: "Empieza a escribir un país",
    countryUnknown: "Elige un país de la lista, o déjalo vacío.",
    send: "Únete a la lista de espera",
    privacy:
      "Solo usamos tu correo para hablarte de Tinbox. Sin boletines, y nunca lo compartimos. Pídenoslo y lo borramos.",
    thanksTitle: "Estás en la lista",
    thanksHero: "Gracias, estás en la lista",
    thanksLead:
      "Te escribiremos cuando Tinbox pueda acoger tu emisora. Mientras tanto, echa un vistazo al código o a los precios.",
    checkTitle: "Revisa tu correo",
    checkHero: "Ese correo no parece correcto",
    checkLead: "Revisa la dirección y vuelve a enviar el formulario.",
    laterTitle: "Vuelve a intentarlo en un minuto",
    laterHero: "Mucha gente se está apuntando ahora mismo",
    laterLead: "Vuelve a enviar el formulario dentro de un minuto.",
    back: "Volver a Tinbox",
  },
  footer: {
    tagline: "Automatización de radio para emisoras locales.",
    licence: "Código abierto bajo la GNU AGPL 3.0.",
    code: "Código en GitHub",
    made: "Hecho en Bélgica, con Radio Beach.",
  },
};
