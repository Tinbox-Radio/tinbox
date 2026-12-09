/**
 * A very small OnAir Spots export for tests: the tables and columns the import reads, written the
 * way PowerShell's Export-Csv writes them on a Belgian PC (every field quoted, dates as
 * d/MM/yyyy H:mm:ss, a bit as True or False). The rows are shaped like Radio Beach's; the names
 * are made up.
 */

type Cell = string | number;

const csv = (header: readonly string[], rows: readonly (readonly Cell[])[]): string =>
  `﻿${[header, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
    .join("\r\n")}\r\n`;

/** A day part's seven days: the same hours and plays from Monday to Friday, others at the weekend. */
const dayPart = (
  id: number,
  week: { hours: string; plays: number },
  weekend: { hours: string; plays: number } = week,
): Cell[] => [
  id,
  `day part ${id}`,
  ...[week, week, week, week, week, weekend, weekend].flatMap((day) => [
    day.hours,
    day.plays,
    "000000000000000000000000",
    1,
  ]),
];

const DAY_PART_HEADER = [
  "daypartid",
  "daypartname",
  ...["mon", "tue", "wed", "thu", "fri", "sat", "sun"].flatMap((day) => [
    day,
    `${day}amount`,
    `checked${day}`,
    `comsep${day}`,
  ]),
];

/** 10, 13, 15 and 18 h, inside a clock that runs from 7 to 19 h. */
export const FOUR_HOURS = "XXXXXXX0001001010010XXXX";
/** Every hour of the clock. */
export const CLOCK_HOURS = "XXXXXXX1111111111111XXXX";
const NO_HOURS = "XXXXXXX0000000000000XXXX";

const NEVER = "30/12/1899 0:00:00";

/** The days of the two campaigns that still air, as YYYY-MM-DD: a test that plans moves them. */
export interface SpotsFixtureDays {
  /** "Lente 2027": four named hours a day after the news; its spot is replaced on a day. */
  spring: { startsOn: string; endsOn: string; replacedOn: string };
  /** "Koopjes": six plays a weekday spread over the clock, first in a mid-hour block. */
  sale: { startsOn: string; endsOn: string };
}

const FIXTURE_DAYS: SpotsFixtureDays = {
  spring: { startsOn: "2027-03-01", endsOn: "2027-06-30", replacedOn: "2027-05-01" },
  sale: { startsOn: "2026-12-15", endsOn: "2027-01-31" },
};

/** A day the way the PC writes it: 1/03/2027 0:00:00. */
const written = (day: string): string => `${Number(day.slice(8, 10))}/${day.slice(5, 7)}/${day.slice(0, 4)} 0:00:00`;

/** The export, with the two campaigns that still air on the days given. */
export const spotsFixture = ({ spring, sale }: SpotsFixtureDays = FIXTURE_DAYS): Record<string, string> => ({
  branche: csv(
    ["brancheid", "branche"],
    [
      [1, "Optiek"],
      [2, "Fietsenwinkel"],
      [3, "Bakkerij"],
    ],
  ),
  account: csv(
    ["accountid", "motheraccountid", "accounttype", "accountnumber", "accountname", "addressid", "brancheid", "roleid"],
    [
      [1, -1, 0, "AC00000001", "Optiek Zeezicht", 1, 1, ""],
      [2, -1, 0, "AC00000002", "Fietsen De Duin", 2, 2, ""],
      [3, -1, 0, "AC00000003", 'Bakkerij "Het Strand", Koksijde', 3, "", ""],
      [4, -1, 0, "AC00000004", "Brillen Noordzee", 4, 1, ""],
    ],
  ),
  accountcampaign: csv(
    ["accountid", "campaignid"],
    [
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [1, 5],
      [2, 6],
    ],
  ),
  campaign: csv(
    [
      "campaignid",
      "campaignnumber",
      "campaignname",
      "startdate",
      "enddate",
      "branchesep",
      "voicesep",
      "campaignstatusid",
    ],
    [
      [1, "", "Lente 2027", written(spring.startsOn), written(spring.endsOn), 0, 0, 4],
      [2, "", "Koopjes", written(sale.startsOn), written(sale.endsOn), 0, 1, 2],
      [3, "", "Vers brood", "1/09/2025 0:00:00", "30/11/2025 0:00:00", 0, 0, 6],
      [4, "", "Nieuwe collectie", "1/01/2026 0:00:00", "31/12/2026 0:00:00", 0, 0, 5],
      [5, "", "Nooit gepland", "1/02/2027 0:00:00", "28/02/2027 0:00:00", 0, 0, 5],
      [6, "", "Nog niet goedgekeurd", "1/04/2027 0:00:00", "30/04/2027 0:00:00", 0, 0, 1],
    ],
  ),
  rules: csv(
    [
      "ruleid",
      "rulename",
      "campaignid",
      "eventid",
      "blockpositionid",
      "positionid",
      "startdate",
      "enddate",
      "schedulemethodid",
      "scheduleperid",
      "scheduleinid",
    ],
    [
      [1, "Lente 2027, Rule 1", 1, 4, 1, -1, written(spring.startsOn), written(spring.endsOn), 2, 2, 1],
      [2, "Koopjes, Rule 2", 2, 4, 2, 1, written(sale.startsOn), written(sale.endsOn), 2, 1, 1],
      // The rule ran shorter than its campaign.
      [3, "Vers brood, Rule 3", 3, 4, 2, -1, "1/09/2025 0:00:00", "15/10/2025 0:00:00", 2, 2, 1],
      [4, "Nieuwe collectie, Rule 4", 4, 4, 1, -1, "1/01/2026 0:00:00", "31/12/2026 0:00:00", 2, 2, 1],
      [6, "Nog niet goedgekeurd, Rule 6", 6, 4, 2, -1, "1/04/2027 0:00:00", "30/04/2027 0:00:00", 2, 2, 1],
    ],
  ),
  daypartset: csv(
    ["ruleid", "dayparttypeid", "daypartid"],
    [
      [1, 9, 11],
      [2, 9, 12],
      [3, 9, 11],
      [4, 9, 11],
      [6, 9, 11],
    ],
  ),
  daypart: csv(DAY_PART_HEADER, [
    dayPart(11, { hours: FOUR_HOURS, plays: 4 }),
    dayPart(12, { hours: CLOCK_HOURS, plays: 6 }, { hours: NO_HOURS, plays: 0 }),
  ]),
  campaigncommercial: csv(
    ["campaigncommercialid", "ruleid", "commercialid", "percentage", "inactive", "inactivefrom", "replaceid"],
    [
      // The first spot of the spring campaign is replaced on a day (1 May).
      [1, 1, 1, 100, 1, written(spring.replacedOn), 0],
      [2, 1, 3, 100, 0, NEVER, 1],
      [3, 2, 2, 100, 0, NEVER, 0],
      [4, 3, 4, 100, 0, NEVER, 0],
      [5, 4, 5, 100, 0, NEVER, 0],
      [6, 6, 2, 100, 0, NEVER, 0],
    ],
  ),
  commercial: csv(
    ["commercialid", "commercialname", "commercialcode", "length", "type", "locationfile", "isfiller"],
    [
      [1, "Zeezicht lente 30s", "CP00000001", 30120, "False", "CP00000001.mp3", "False"],
      [2, "De Duin koopjes", "CP00000002", 20480, "False", "CP00000002.mp3", "False"],
      [3, "Zeezicht lente 30s V2", "CP00000003", 29870, "False", "CP00000003.mp3", "False"],
      [4, "Het Strand vers brood", "CP00000004", 15200, "False", "CP00000004.mp3", "False"],
      // Its audio left the library long ago.
      [5, "Noordzee collectie", "CP00000005", 25010, "False", "CP00000005.mp3", "False"],
    ],
  ),
  clockblock: csv(
    [
      "clockid",
      "block",
      "blockpositionid",
      "eventid",
      "time",
      "minlength",
      "maxlength",
      "minpositions",
      "maxpositions",
    ],
    [
      [1, "reclame na nieuws", 1, 4, 3, 0, 120, 0, 3],
      [1, "Blok om 14", 2, 4, 14, 0, 300, 0, 10],
      [1, "Reclame 42", 2, 4, 42, 0, 300, 0, 10],
    ],
  ),
  // The tunes the playout plays around every block.
  edition: csv(
    [
      "editionid",
      "editionname",
      "licenseid",
      "asciipath",
      "tunebeforepath",
      "tunebeforefile",
      "tuneafterpath",
      "tuneafterfile",
    ],
    [
      [
        1,
        "Edition 1",
        1,
        "U:\\Reclame\\ASCI\\",
        "U:\\Jingles\\Reclame\\",
        "tune in.mp3",
        "U:\\Jingles\\Reclame\\",
        "tune out.mp3",
      ],
    ],
  ),
});

export const SPOTS_FIXTURE: Readonly<Record<string, string>> = spotsFixture();

/** The fixture with one table's file replaced. */
export const spotsFixtureWith = (table: string, text: string): Record<string, string> => ({
  ...SPOTS_FIXTURE,
  [table]: text,
});

export { csv as spotsCsv };
