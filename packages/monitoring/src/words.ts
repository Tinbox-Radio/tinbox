import { wallTime } from "@tinbox/scheduler";
import { AlertDetail, type DeviceKind, type Severity, type StreamDownReason } from "./model.ts";

/**
 * An alert in words, for the screen and for a notice. Made from the stored facts every time, so
 * the wording can get better without touching what is stored. Times are the station's own.
 */

export interface AlertFacts {
  code: string;
  subjectName: string;
  severity: Severity;
  /** The stored facts, as read; anything this version does not know gets general words. */
  detail: unknown;
}

/** The languages Tinbox speaks. */
export type Lang = "en" | "nl";

export interface AlertWords {
  /** One line: what is wrong. */
  title: string;
  /** What is known, and what it means for what listeners hear. */
  text: string;
  /** One line for when it is over. */
  resolved: string;
}

const two = (value: number): string => String(value).padStart(2, "0");

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;

/**
 * A name people typed, as one line: a line break in a box's name must never become a line break
 * in a mail's subject, where it would start a header of its own.
 */
export function oneLine(text: string, most = 200): string {
  return text.replaceAll(CONTROL, " ").trim().slice(0, most);
}

/** A moment on the station's clock: "09:55", and with its date unless it is the same day as `now`. */
export function clockTime(at: number, now: number, timeZone: string, lang: Lang = "en"): string {
  const wall = wallTime(at, timeZone);
  const time = `${two(wall.hour)}:${two(wall.minute)}`;
  if (wall.day === wallTime(now, timeZone).day) return time;
  return lang === "nl" ? `${time} op ${wall.day}` : `${time} on ${wall.day}`;
}

const PLAYS: Record<Extract<AlertDetail, { code: "bulletin_late" }>["plays"], string> = {
  bulletin: "The slot plays the bulletin there is.",
  stale_bulletin: "Unless one arrives, the slot plays the last bulletin there is, however old.",
  item: "Unless one arrives, the slot plays the feed's fallback item.",
  nothing: "Unless one arrives, the slot is skipped.",
};

const DOWN: Record<StreamDownReason, string> = {
  not_allowed: "Its address is not on the public internet, so Tinbox does not listen to it.",
  unreachable: "The stream's server cannot be reached.",
  timeout: "The stream's server takes too long to answer.",
  not_found:
    "The stream's server says there is no stream at this address. That is what a server says while no encoder is sending to it.",
  refused: "The stream's server refuses to play it.",
  no_sound: "The stream's server answers, and then sends no sound.",
  not_a_stream: "The address gives something that is not a stream Tinbox can listen to.",
  bad_response: "The stream's server gives an answer Tinbox does not understand.",
};

/** A size for people: "182 GB", "640 MB". In thousands, the way a disk is sold. */
export function amount(bytes: number): string {
  if (bytes >= 999.5e9) return `${(bytes / 1e12).toFixed(bytes < 9.95e12 ? 1 : 0)} TB`;
  if (bytes >= 999.5e6) return `${(bytes / 1e9).toFixed(bytes < 9.95e9 ? 1 : 0)} GB`;
  return `${Math.max(0, Math.round(bytes / 1e6))} MB`;
}

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;

/** A length of time for people, in its biggest unit: "7 seconds", "3 minutes", "2 hours", "5 days". */
export function span(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 1000);
  if (seconds < 120) return counted(seconds, "second");
  if (seconds < 7200) return counted(Math.round(seconds / 60), "minute");
  if (seconds < 172_800) return counted(Math.round(seconds / 3600), "hour");
  return counted(Math.round(seconds / 86_400), "day");
}

const DOWN_NL: Record<StreamDownReason, string> = {
  not_allowed: "Het adres staat niet op het publieke internet, dus Tinbox luistert er niet naar.",
  unreachable: "De server van de stream is niet bereikbaar.",
  timeout: "De server van de stream doet te lang over een antwoord.",
  not_found:
    "De server van de stream zegt dat er op dit adres geen stream is. Dat zegt een server zolang er geen encoder naar stuurt.",
  refused: "De server van de stream weigert ze te spelen.",
  no_sound: "De server van de stream antwoordt, en stuurt dan geen geluid.",
  not_a_stream: "Het adres geeft iets dat geen stream is waar Tinbox naar kan luisteren.",
  bad_response: "De server van de stream geeft een antwoord dat Tinbox niet begrijpt.",
};

/** Why a stream cannot be listened to, in words for whoever looks after it. */
export const downWords = (reason: StreamDownReason | null, lang: Lang = "en"): string =>
  (lang === "nl" ? DOWN_NL : DOWN)[reason ?? "bad_response"];

/** A device's number as people read it, with its unit: "47.5 W", "98 %", "61 °C". */
export function shown(value: number, unit: string, decimals: number): string {
  const number = value.toFixed(decimals);
  return unit === "" ? number : `${number} ${unit}`;
}

/** A device in a sentence: what it does at the station, then its name. */
const KIND_WORDS: Record<DeviceKind, string> = {
  encoder: "Encoder",
  processor: "Processor",
  transmitter: "Transmitter",
  receiver: "Receiver",
  ups: "UPS",
  link: "Link",
  other: "Device",
};

export function describe(alert: AlertFacts, now: number, timeZone: string, lang: Lang = "en"): AlertWords {
  if (lang === "nl") return describeNl(alert, now, timeZone);
  const name = oneLine(alert.subjectName);
  const parsed = AlertDetail.safeParse(alert.detail);
  const detail = parsed.success && parsed.data.code === alert.code ? parsed.data : null;
  if (detail === null) {
    return {
      title: `Something is wrong with "${name}"`,
      text: "Tinbox has no more to say about it than that. Look at it in Tinbox.",
      resolved: `"${name}" is in order again`,
    };
  }
  if (detail.code === "box_silent") {
    const which = detail.role === "on_air" ? "the box on air" : "the standby box";
    const heard =
      detail.lastSeenAt === null
        ? "It has not been heard from since it enrolled."
        : `It was last heard from at ${clockTime(detail.lastSeenAt, now, timeZone)}.`;
    return {
      title: `Tinbox does not hear from ${which} "${name}"`,
      text:
        `${heard} A box plays on from its own disk without the internet, so this does not say the ` +
        `station is off the air: it says Tinbox cannot see the box, and that nothing changed in Tinbox since then has reached it.`,
      resolved: `Tinbox hears from ${which} "${name}" again`,
    };
  }
  if (detail.code === "bulletin_late") {
    return {
      title: `No fresh bulletin for "${name}"`,
      text:
        `The bulletin that airs at ${clockTime(detail.airsAt, now, timeZone)} was due by ` +
        `${clockTime(detail.deadline, now, timeZone)} and is not in. ${PLAYS[detail.plays]}`,
      resolved: `A fresh bulletin for "${name}" is in`,
    };
  }
  if (detail.code === "stream_off") {
    // Listened to from outside, the way a listener does: this is what they hear.
    const resolved = `The stream "${name}" can be heard again`;
    if (detail.state === "silent") {
      const level =
        detail.levelDbfs === null ? "there is no signal at all" : `its level is ${Math.round(detail.levelDbfs)} dBFS`;
      return {
        title: `The stream "${name}" is silent`,
        text: `The stream plays, but without sound: ${level}. Whoever listens to it hears nothing.`,
        resolved,
      };
    }
    return {
      title: `The stream "${name}" cannot be heard`,
      text: `${downWords(detail.reason)} Whoever tries to listen to it gets nothing.`,
      resolved,
    };
  }
  if (detail.code === "box_disk_low" && detail.daysFit !== undefined) {
    return {
      title: `The disk of box "${name}" is too small`,
      text:
        detail.daysFit < 1
          ? `Not one whole day of audio fits on its ${amount(detail.totalBytes)}, so it plays only its emergency list. ` +
            `It needs a larger disk.`
          : `Only today's audio fits on its ${amount(detail.totalBytes)}. If its internet line is down at midnight, ` +
            `it plays its emergency list from then on. A larger disk holds more days.`,
      resolved: `The disk of box "${name}" has room for the days ahead again`,
    };
  }
  if (detail.code === "box_disk_low") {
    return {
      title: `The disk of box "${name}" is nearly full`,
      text:
        `${amount(detail.freeBytes)} of ${amount(detail.totalBytes)} is free. A box that runs out of room ` +
        `fetches no more audio: days ahead arrive with files missing, and those items are passed over on air.`,
      resolved: `The disk of box "${name}" has room again`,
    };
  }
  if (detail.code === "box_memory_low") {
    return {
      title: `Box "${name}" is running out of memory`,
      text:
        `${amount(detail.availableBytes)} of ${amount(detail.totalBytes)} is still to be had. A machine without ` +
        `memory stops programs to get some, and the one that plays may be among them.`,
      resolved: `Box "${name}" has memory to spare again`,
    };
  }
  if (detail.code === "box_hot") {
    return {
      title: `Box "${name}" is running hot`,
      text:
        `Its hottest sensor reads ${Math.round(detail.celsius)} °C. A processor slows itself down near 100 °C ` +
        `and switches off above it. Look at where the box stands: air around it, dust, the room's own heat.`,
      resolved: `Box "${name}" has cooled down`,
    };
  }
  if (detail.code === "box_restarted") {
    return {
      title: `Box "${name}" restarted`,
      text:
        `The machine started at ${clockTime(detail.upSince, now, timeZone)}: the power went, someone restarted ` +
        `it, or it stopped by itself. While it was off, nothing played.`,
      resolved: `Box "${name}" has kept running since it restarted`,
    };
  }
  if (detail.code === "box_sound_card_gone") {
    const which = detail.role === "on_air" ? "The box on air" : "The standby box";
    return {
      title: `${which} "${name}" has no sound card any more`,
      text:
        `It last told of one at ${clockTime(detail.lastHadAt, now, timeZone)}. A box plays out of a sound card ` +
        `on USB and out of nothing else: it keeps time and plays on, and nobody hears it until a card is back. ` +
        `Look at the card's cable and at whether the card has power; the box takes a card up again by itself.`,
      resolved: `${which} "${name}" has a sound card again`,
    };
  }
  if (detail.code === "device_silent") {
    const device = `${KIND_WORDS[detail.kind]} "${name}"`;
    return {
      title: `${device} does not answer the box`,
      text:
        `The box asks it over the station's network and gets no answer. It may be switched off or unplugged, ` +
        `or its address or its SNMP setting changed. This does not say the device stopped working: it says ` +
        `Tinbox cannot see how it is doing.`,
      resolved: `${device} answers the box again`,
    };
  }
  if (detail.code === "device_reading") {
    const device = `${KIND_WORDS[detail.kind]} "${name}"`;
    const label = oneLine(detail.label);
    const reads =
      detail.state === null ? shown(detail.value, oneLine(detail.unit), detail.decimals) : oneLine(detail.state);
    return {
      title: `${device}: ${label} is ${reads}`,
      text:
        `The device reports this about itself; the box reads it every half minute or so. ` +
        `Tinbox says so because this model's driver calls the value a problem.`,
      resolved: `${device}: ${label} is right again`,
    };
  }
  if (detail.code === "box_clock_off") {
    const way = detail.offsetMs < 0 ? "behind" : "ahead";
    const heard = detail.offsetMs < 0 ? "late" : "early";
    return {
      title: `The clock of box "${name}" is off`,
      text:
        `It runs ${span(detail.offsetMs)} ${way}. Everything the box starts by the clock (the news at the top of ` +
        `the hour, a break at its time) is heard that much ${heard}. A box sets its clock over the internet; ` +
        `look at whether it can reach a time server.`,
      resolved: `The clock of box "${name}" is right again`,
    };
  }
  return {
    title: `Tinbox cannot read the source of "${name}"`,
    text:
      `The last ${detail.failures} looks at where this feed's bulletin comes from failed.` +
      (detail.error === null ? "" : ` The last one said: ${detail.error}`),
    resolved: `Tinbox reads the source of "${name}" again`,
  };
}

const PLAYS_NL: Record<Extract<AlertDetail, { code: "bulletin_late" }>["plays"], string> = {
  bulletin: "De plaats speelt het bulletin dat er is.",
  stale_bulletin: "Tenzij er een binnenkomt, speelt de plaats het laatste bulletin dat er is, hoe oud ook.",
  item: "Tenzij er een binnenkomt, speelt de plaats het vervangitem van de rubriek.",
  nothing: "Tenzij er een binnenkomt, wordt de plaats overgeslagen.",
};

const KIND_NL: Record<DeviceKind, string> = {
  encoder: "Encoder",
  processor: "Processor",
  transmitter: "Zendinstallatie",
  receiver: "Ontvanger",
  ups: "UPS",
  link: "Verbinding",
  other: "Studiotoestel",
};

const countedNl = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** A length of time in Dutch, in its biggest unit: "7 seconden", "3 minuten", "2 uur", "5 dagen". */
export function spanNl(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 1000);
  if (seconds < 120) return countedNl(seconds, "seconde", "seconden");
  if (seconds < 7200) return countedNl(Math.round(seconds / 60), "minuut", "minuten");
  if (seconds < 172_800) return countedNl(Math.round(seconds / 3600), "uur", "uur");
  return countedNl(Math.round(seconds / 86_400), "dag", "dagen");
}

/** An alert in Dutch: the same facts, the same order, as `describe` says them in English. */
function describeNl(alert: AlertFacts, now: number, timeZone: string): AlertWords {
  const name = oneLine(alert.subjectName);
  const at = (moment: number): string => clockTime(moment, now, timeZone, "nl");
  const parsed = AlertDetail.safeParse(alert.detail);
  const detail = parsed.success && parsed.data.code === alert.code ? parsed.data : null;
  if (detail === null) {
    return {
      title: `Er is iets mis met "${name}"`,
      text: "Tinbox kan er niet meer over zeggen. Bekijk het in Tinbox.",
      resolved: `"${name}" is weer in orde`,
    };
  }
  if (detail.code === "box_silent") {
    const which = detail.role === "on_air" ? "de box op antenne" : "de stand-bybox";
    const heard =
      detail.lastSeenAt === null
        ? "Er is niets meer van gehoord sinds hij aangemeld werd."
        : `Hij werd het laatst gehoord om ${at(detail.lastSeenAt)}.`;
    return {
      title: `Tinbox hoort niets van ${which} "${name}"`,
      text:
        `${heard} Een box speelt verder van zijn eigen schijf zonder internet, dus dit zegt niet dat de ` +
        `zender uit de lucht is: het zegt dat Tinbox de box niet ziet, en dat niets wat sindsdien in Tinbox veranderde hem bereikt heeft.`,
      resolved: `Tinbox hoort weer van ${which} "${name}"`,
    };
  }
  if (detail.code === "bulletin_late") {
    return {
      title: `Geen actueel bulletin voor "${name}"`,
      text:
        `Het bulletin dat om ${at(detail.airsAt)} uitgezonden wordt, moest binnen zijn om ` +
        `${at(detail.deadline)} en is er niet. ${PLAYS_NL[detail.plays]}`,
      resolved: `Er is een actueel bulletin voor "${name}"`,
    };
  }
  if (detail.code === "stream_off") {
    const resolved = `De stream "${name}" is weer te horen`;
    if (detail.state === "silent") {
      const level =
        detail.levelDbfs === null
          ? "er is helemaal geen signaal"
          : `het niveau is ${Math.round(detail.levelDbfs)} dBFS`;
      return {
        title: `De stream "${name}" is stil`,
        text: `De stream speelt, maar zonder geluid: ${level}. Wie ernaar luistert, hoort niets.`,
        resolved,
      };
    }
    return {
      title: `De stream "${name}" is niet te horen`,
      text: `${downWords(detail.reason, "nl")} Wie ernaar probeert te luisteren, krijgt niets.`,
      resolved,
    };
  }
  if (detail.code === "box_disk_low" && detail.daysFit !== undefined) {
    return {
      title: `De schijf van box "${name}" is te klein`,
      text:
        detail.daysFit < 1
          ? `Er past geen hele dag audio op zijn ${amount(detail.totalBytes)}, dus speelt hij alleen zijn noodlijst. ` +
            `Hij heeft een grotere schijf nodig.`
          : `Alleen de audio van vandaag past op zijn ${amount(detail.totalBytes)}. Ligt zijn internetlijn er om middernacht uit, ` +
            `dan speelt hij vanaf dan zijn noodlijst. Op een grotere schijf passen meer dagen.`,
      resolved: `De schijf van box "${name}" heeft weer ruimte voor de komende dagen`,
    };
  }
  if (detail.code === "box_disk_low") {
    return {
      title: `De schijf van box "${name}" is bijna vol`,
      text:
        `${amount(detail.freeBytes)} van ${amount(detail.totalBytes)} is vrij. Een box zonder ruimte ` +
        `haalt geen audio meer op: komende dagen komen aan met ontbrekende bestanden, en die items worden op antenne overgeslagen.`,
      resolved: `De schijf van box "${name}" heeft weer ruimte`,
    };
  }
  if (detail.code === "box_memory_low") {
    return {
      title: `Box "${name}" heeft bijna geen geheugen meer`,
      text:
        `Er is nog ${amount(detail.availableBytes)} van ${amount(detail.totalBytes)} beschikbaar. Een machine zonder ` +
        `geheugen stopt programma's om er te krijgen, en het programma dat speelt kan erbij zijn.`,
      resolved: `Box "${name}" heeft weer geheugen genoeg`,
    };
  }
  if (detail.code === "box_hot") {
    return {
      title: `Box "${name}" wordt te warm`,
      text:
        `De warmste sensor meet ${Math.round(detail.celsius)} °C. Een processor vertraagt zichzelf bij 100 °C ` +
        `en schakelt daarboven uit. Kijk waar de box staat: lucht eromheen, stof, de warmte van de ruimte zelf.`,
      resolved: `Box "${name}" is afgekoeld`,
    };
  }
  if (detail.code === "box_restarted") {
    return {
      title: `Box "${name}" is opnieuw gestart`,
      text:
        `De machine startte om ${at(detail.upSince)}: de stroom viel weg, iemand herstartte ` +
        `ze, of ze stopte vanzelf. Zolang ze uit stond, speelde er niets.`,
      resolved: `Box "${name}" draait door sinds hij opnieuw startte`,
    };
  }
  if (detail.code === "box_sound_card_gone") {
    const which = detail.role === "on_air" ? "De box op antenne" : "De stand-bybox";
    return {
      title: `${which} "${name}" heeft geen geluidskaart meer`,
      text:
        `Hij meldde er het laatst een om ${at(detail.lastHadAt)}. Een box speelt via een geluidskaart ` +
        `op USB en via niets anders: hij houdt de tijd bij en speelt verder, en niemand hoort hem tot er weer een kaart is. ` +
        `Kijk naar de kabel van de kaart en of de kaart stroom heeft; de box neemt een kaart vanzelf weer op.`,
      resolved: `${which} "${name}" heeft weer een geluidskaart`,
    };
  }
  if (detail.code === "device_silent") {
    const device = `${KIND_NL[detail.kind]} "${name}"`;
    return {
      title: `${device} antwoordt de box niet`,
      text:
        `De box vraagt het uit via het netwerk van de zender en krijgt geen antwoord. Het kan uitgeschakeld of losgekoppeld zijn, ` +
        `of het adres of de SNMP-instelling is veranderd. Dit zegt niet dat het studiotoestel niet meer werkt: het zegt dat ` +
        `Tinbox niet kan zien hoe het ervoor staat.`,
      resolved: `${device} antwoordt de box weer`,
    };
  }
  if (detail.code === "device_reading") {
    const device = `${KIND_NL[detail.kind]} "${name}"`;
    const label = oneLine(detail.label);
    const reads =
      detail.state === null ? shown(detail.value, oneLine(detail.unit), detail.decimals) : oneLine(detail.state);
    return {
      title: `${device}: ${label} is ${reads}`,
      text:
        `Het studiotoestel meldt dit over zichzelf; de box leest het ongeveer elke halve minuut uit. ` +
        `Tinbox meldt het omdat de driver van dit model de waarde een probleem noemt.`,
      resolved: `${device}: ${label} is weer in orde`,
    };
  }
  if (detail.code === "box_clock_off") {
    const way = detail.offsetMs < 0 ? "achter" : "voor";
    const heard = detail.offsetMs < 0 ? "later" : "vroeger";
    return {
      title: `De klok van box "${name}" loopt niet juist`,
      text:
        `Ze loopt ${spanNl(detail.offsetMs)} ${way}. Alles wat de box op de klok start (het nieuws aan het begin van ` +
        `het uur, een reclameblok op zijn tijd) is zoveel ${heard} te horen. Een box zet zijn klok gelijk via het internet; ` +
        `kijk of hij een tijdserver kan bereiken.`,
      resolved: `De klok van box "${name}" loopt weer juist`,
    };
  }
  return {
    title: `Tinbox kan de bron van "${name}" niet ophalen`,
    text:
      `De laatste ${detail.failures} keer dat Tinbox keek waar het bulletin van deze rubriek vandaan komt, mislukte het.` +
      (detail.error === null ? "" : ` De laatste keer zei: ${detail.error}`),
    resolved: `Tinbox haalt de bron van "${name}" weer op`,
  };
}
