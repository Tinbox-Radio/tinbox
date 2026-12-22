import type { Messages } from "./en.ts";

/** La web en español, que tutea. */
export const es: Messages = {
  meta: {
    description:
      "Tinbox elige la música, llena las tandas publicitarias, recoge las noticias y lo emite todo, para emisoras locales.",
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
    title: "Tinbox: automatización de radio que enseña lo que hace",
    eyebrow: "Automatización de radio para emisoras locales",
    hero: { you: "Lo local lo pones tú.", tinbox: "Lo demás, Tinbox." },
    lead: "Tinbox elige la música, llena las tandas publicitarias, recoge las noticias y lo emite todo, día y noche. Y enseña lo que hace: por qué eligió una canción, qué anuncios salieron y qué necesita tu atención.",
    primary: "Únete a la lista de espera",
    secondary: "Ver precios",
    facts: [
      "Hecho con una emisora en antena desde 1981",
      "Un precio por emisora, todo incluido",
      "Código abierto, para que nunca quedes atrapado",
    ],
    cornerTitle: "Ya conoces el PC del rincón",
    cornerLead:
      "Pone la música, así que nadie se atreve a tocarlo. Una sola persona sabe cómo funciona. Los demás se apañan como pueden.",
    corner: [
      "Las noticias son un archivo que alguien sobrescribe cada mañana. El día que se olvida, salen las noticias de ayer.",
      "La publicidad está en otro programa. Cuando la panadería pregunta si salió su anuncio, alguien tiene que ir a buscarlo.",
      "Esa canción ha vuelto a sonar esta mañana. Nadie sabe decir por qué.",
      "Un domingo la emisora se queda en silencio. Te enteras porque llama un oyente.",
    ],
    dayTitle: "La misma emisora, un día con Tinbox",
    dayLead: "Siete momentos, de la mañana a la mañana siguiente. Cada imagen sale directamente de Tinbox.",
    yoursTitle: "Lo que queda es lo que solo tú puedes hacer",
    yoursLead:
      "El pleno del ayuntamiento, el partido del domingo, la tienda que quiere hacerse oír. Tinbox no tiene locutores sintéticos ni escribe noticias. Se ocupa de las horas que rodean tu propia voz.",
    nameTitle: "Por qué se llama Tinbox",
    nameLead:
      "En 1981 seis personas montaron una radio en Nieuwpoort, en la costa belga. Su primer transmisor daba 1,5 vatios y cabía en una lata de galletas: a tin box, en inglés. La emisora se llama hoy Radio Beach y sigue en antena. Tinbox se construye con ellos, y allí saldrá en antena por primera vez.",
    nameThen: { when: "1981", what: "Un transmisor de 1,5 vatios, en una lata de galletas." },
    nameNow: { when: "Hoy", what: "Un PC pequeño, con los próximos días de radio en su propio disco." },
    moveTitle: "Cámbiate sin una sola noche en vela",
    moveLead: "Tu emisora sigue en antena con lo que tiene hasta que tú lo digas.",
    moveSteps: [
      "Trasladamos tu biblioteca, tus relojes, tus anunciantes y tus campañas. Si vienes de Caliope, lo hace un importador. Si vienes de otro sistema, lo miramos contigo.",
      "La caja funciona junto al sistema que tienes ahora, todo el tiempo que necesites para confiar en ella.",
      "Tú haces el cambio. Si algún día quieres irte, tu biblioteca es tuya y el código es abierto: puedes seguir ejecutándolo tú.",
    ],
    priceTitle: "Un solo precio, a la vista",
    priceLead:
      "{price} al mes por emisora, con todo incluido. Las diez primeras emisoras pagan {founding} durante tres años.",
    endTitle: "Sé de las primeras emisoras",
    endLead:
      "Tinbox acepta unas pocas emisoras cada vez. Déjanos tu correo y te avisaremos cuando sea tu turno. Las diez primeras emisoras tienen el precio fundador.",
  },
  features: {
    schedule: {
      label: "Programación",
      title: "El día ya está planificado",
      text: "Tinbox planifica con una semana de antelación, a partir de tus relojes y tus reglas. Pregunta por qué está una canción y te lo dice: cuándo sonó por última vez, qué se descartó y qué habría sonado si no.",
      points: [
        "Sustituye, mueve o fija cualquier elemento antes de que salga",
        "Días especiales además de la semana habitual",
      ],
    },
    bulletins: {
      label: "Noticias",
      title: "Las noticias de hoy, o un correo que avisa de que faltan",
      text: "Tinbox recoge cada boletín de su fuente. Si a la hora límite no hay uno al día, recibes un correo cuando aún hay tiempo, y la caja hace lo que tú elegiste para ese caso.",
      points: ["Por FTP o en la web, o subidas desde el navegador", "Una hora límite por sección"],
    },
    library: {
      label: "Biblioteca",
      title: "Llega una canción nueva y se revisa",
      text: "Un hueco en medio, un lado que no suena, un archivo que no se puede reproducir: Tinbox mide cada archivo de audio al llegar, para que lo sepas antes de que salga.",
      points: ["Todas las canciones al mismo volumen", "Puntos de entrada y salida sobre la forma de onda"],
    },
    ads: {
      label: "Publicidad",
      title: "La panadería contrata una campaña",
      text: "Pon los anuncios, las fechas y cuántas veces. Tinbox llena las tandas y no junta a dos panaderías en la misma.",
      points: ["Llenadas por el planificador, o a mano", "La ocupación de tus tandas, semana a semana"],
    },
    onAir: {
      label: "En antena",
      title: "Estás en la calle, y tu emisora va contigo",
      text: "Lo que suena ahora, cuánto le queda y lo que viene después, en tu teléfono o en una pantalla en la pared. Dale a reproducir y escucha.",
      points: ["En directo, tal como lo cuenta la caja", "Cada elemento de la hora y cómo fue"],
    },
    box: {
      label: "Caja y estudio",
      title: "Algo se queda en silencio, y Tinbox te escribe",
      text: "Tinbox escucha tu emisión pública como lo hace un oyente, y vigila la caja y los equipos que la rodean. ¿Se va la luz o se cae la línea? La caja arranca sola y sigue desde su propio disco.",
      points: [
        "Silencios y emisiones caídas, detectados en minutos",
        "La caja, su disco y su tarjeta de sonido",
        "Codificadores y SAI leídos por SNMP",
      ],
    },
    log: {
      label: "Registro",
      title: "La panadería pregunta si salió. Tú envías la prueba.",
      text: "El registro tiene cada emisión que la caja comunicó, con los huecos marcados. Cada campaña tiene su certificado de emisión, listo para enviar en CSV.",
      points: ["Busca cada emisión por título o artista", "Un informe de calidad para cada día"],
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
        q: "¿Podemos emitir en directo?",
        a: "Todavía no. Tinbox emite lo planificado, y un programa grabado se planifica como todo lo demás.",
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
