/**
 * A very small Caliope OnAir database for tests: the tables and columns the import reads, typed
 * as Caliope 1.2.5 types them, in a schema of its own. The rows are shaped like Radio Beach's.
 */
export const FIXTURE_SCHEMA = "caliope_fixture";

const s = FIXTURE_SCHEMA;

export const FIXTURE_SQL: readonly string[] = [
  `drop schema if exists ${s} cascade`,
  `create schema ${s}`,
  `create type ${s}.playitem_type as enum ('', 'Commercial', 'Agenda', 'Info', 'Promo', 'Standard', 'Jingle', 'Background')`,
  `create table ${s}.category (
     category_id integer primary key, category_name varchar not null,
     timestamp_update timestamptz not null default now(), category_parent_id integer)`,
  `create table ${s}.day_part (
     day_part_id integer primary key, day_part_name varchar,
     mon varchar, tue varchar, wed varchar, thu varchar, fri varchar, sat varchar, sun varchar,
     timestamp_update timestamptz)`,
  `create table ${s}.grid (grid_id integer primary key, grid_name varchar, timestamp_update timestamptz)`,
  `create table ${s}.grid_column (
     grid_column_id integer primary key, grid_id integer, grid_number integer,
     grid_column_name varchar, timestamp_update timestamptz)`,
  `create table ${s}.sound_file (
     sound_file_id integer primary key, sound_file_name text, path_name text,
     timestamp_update timestamptz not null default now(), bpm float8, sample_rate float8, bitrate float8)`,
  `create table ${s}.artist (
     artist_id integer primary key, artist_name varchar, artist_info text,
     timestamp_update timestamptz not null default now())`,
  `create table ${s}.playitem (
     playitem_id integer primary key, playitem_name varchar, cd_playitem varchar,
     preroll integer not null, intro integer not null, outro integer not null, nextpoint integer not null,
     postroll integer not null, playitem_length integer not null,
     mood integer, playitem_type ${s}.playitem_type, day_part_id integer, sound_file_id integer,
     year integer, hidden boolean not null default false, create_date timestamptz, media_id varchar,
     last_played timestamp)`,
  `create table ${s}.playitem_artist (
     playitem_artist_id integer primary key, artist_id integer not null, playitem_id integer not null,
     ordering integer not null)`,
  `create table ${s}.playitem_category (
     playitem_category_id integer primary key, category_id integer not null, playitem_id integer not null)`,
  `create table ${s}.playitem_grid_column (
     playitem_grid_column_id integer primary key, grid_column_id integer, playitem_id integer)`,

  `insert into ${s}.category (category_id, category_name, category_parent_id) values
     (1, '2000-2009', null), (9, 'Jingles', null), (12, 'Reclame', null),
     (17, 'Anderstalig', 1), (27, 'Tijdsein', 9), (30, 'Reclame', 9)`,
  `insert into ${s}.day_part (day_part_id, day_part_name, mon, tue, wed, thu, fri, sat, sun)
   select id, name, m, m, m, m, m, m, m from (values
     (1, 'Afternoon', '000000000000111111000000'),
     (4, 'All day', '111111111111111111111111'),
     (5, 'Never', '000000000000000000000000')) as d (id, name, m)`,
  `insert into ${s}.grid (grid_id, grid_name) values (1, 'TEMPO'), (15, 'RATING'), (17, 'LANGUAGE')`,
  `insert into ${s}.grid_column (grid_column_id, grid_id, grid_number, grid_column_name) values
     (39, 1, 0, 'Snel'), (40, 1, 1, 'Medium'),
     (64, 15, 0, 'NO STARS'), (62, 15, 4, '4 STARS'), (63, 15, 5, '5 STARS'),
     (65, 17, 0, 'Engels'), (67, 17, 2, 'Nederlands')`,
  `insert into ${s}.sound_file (sound_file_id, sound_file_name, path_name) values
     (1, 'Marco Borsato - Binnen (1999).mp3', 'U:\\muziek1'),
     (2, 'Alanah Myles - Black Velvet.mp3', 'u:\\muziek1'),
     (3, 'tijdsein.mp3', 'U:\\Jingels\\'),
     (4, 'CP00000331.mp3', 'U:\\Reclame\\commercials voor playout\\'),
     (5, 'Katrina - Walking on sunshine.mp3', 'U:\\muziek 9'),
     (6, 'Nobody uses me.mp3', 'U:\\muziek1')`,
  `insert into ${s}.artist (artist_id, artist_name) values
     (1, 'MARCO BORSATO'), (2, 'ALANAH MYLES'), (3, 'KATRINA'), (4, 'THE WAVES')`,
  `insert into ${s}.playitem (playitem_id, playitem_name, cd_playitem, preroll, intro, outro, nextpoint, postroll,
     playitem_length, mood, playitem_type, day_part_id, sound_file_id, year, hidden, create_date, media_id) values
     (1, 'BINNEN', 'Vlaams', 0, 31648, 5730, -5730, 0, 276000, 103, 'Standard', 4, 1, 2002, false, null, 'TI3'),
     (4, 'BLACK VELVET', '', 380, 22861, 6719, -5941, 11721, 291332, 102, 'Standard', 1, 2, 1989, false,
        '2021-03-04 10:00:00+00', ''),
     (155, 'WALKING ON SUNSHINE', null, 0, 0, 0, 0, 0, 0, null, 'Standard', null, 5, 0, true, null, null),
     (25700, 'TIJDSEIN', null, 0, 0, 0, 0, 0, 3000, null, 'Jingle', null, 3, 0, false, null, null),
     (26166, 'Juwelen zeester 031126', null, 0, 0, 0, 0, 0, 86610, null, 'Commercial', null, 4, 0, false, null,
        'CP00000331'),
     (25927, 'De Meeuw - 02042019', null, 0, 0, 0, 0, 0, 20000, null, 'Commercial', null, null, 0, true, null, null)`,
  `insert into ${s}.playitem_artist (playitem_artist_id, artist_id, playitem_id, ordering) values
     (1, 1, 1, 0), (2, 2, 4, 0), (4, 4, 155, 1), (3, 3, 155, 0)`,
  `insert into ${s}.playitem_category (playitem_category_id, category_id, playitem_id) values
     (1, 1, 1), (2, 17, 4), (3, 1, 155), (4, 27, 25700), (5, 12, 26166), (6, 12, 25927)`,
  `insert into ${s}.playitem_grid_column (playitem_grid_column_id, grid_column_id, playitem_id) values
     (1, 67, 1), (2, 62, 1), (3, 65, 4), (4, 63, 4), (5, 65, 155)`,
];

/**
 * The same station's programming, on top of FIXTURE_SQL: commands, three clocks, two day
 * templates, the week, a category rule and a few lines of the play log. The clocks are built like
 * Radio Beach's: a fixed break and the time signal, the news between its two jingles, the ad
 * player, then slots.
 */
export const PROGRAMMING_FIXTURE_SQL: readonly string[] = [
  `create table ${s}.command_type (command_type_id integer primary key, command_type_name varchar(50))`,
  `create table ${s}.command (
     command_id integer primary key, command_type_id integer not null, command_value integer not null,
     remark varchar(255), avg_length integer, file varchar(255), news_file varchar(255))`,
  `create table ${s}.clock (clock_id integer primary key, clock_name varchar(100) not null, length integer not null default 60)`,
  `create table ${s}.clock_item (
     clock_item_id integer primary key, clock_id integer not null, playitem_id integer, category_id integer,
     command_id integer, start_time bigint, counter integer)`,
  `create table ${s}.template (template_id integer primary key, template_name varchar(100) not null)`,
  `create table ${s}.template_clock (
     template_clock_id serial primary key, hour smallint not null default 0, minute smallint not null default 0,
     template_id integer not null, clock_id integer)`,
  `create table ${s}.default_day_template (
     default_day_template_id serial primary key, license_id integer not null, day smallint not null,
     template_id integer not null)`,
  `create table ${s}.category_rule (
     category_rule_id serial primary key, license_id integer, category_id integer,
     default_artist_separation integer not null default 0, default_title_separation integer not null default 0)`,
  `create table ${s}.buma (
     buma_id integer primary key, playitem_id integer not null, start_date timestamp, end_date timestamp,
     license_id integer not null default 1)`,

  // The news jingles, and an item the library import skips: it has no name and no file.
  `insert into ${s}.playitem (playitem_id, playitem_name, preroll, intro, outro, nextpoint, postroll,
     playitem_length, playitem_type, hidden) values
     (20467, 'belga start', 0, 0, 0, 0, 0, 4000, 'Jingle', false),
     (20468, 'belga einde', 0, 0, 0, 0, 0, 3000, 'Jingle', false),
     (30000, null, 0, 0, 0, 0, 0, 1000, 'Standard', false)`,
  `insert into ${s}.playitem_category (playitem_category_id, category_id, playitem_id) values
     (7, 9, 20467), (8, 9, 20468)`,

  `insert into ${s}.command_type (command_type_id, command_type_name) values
     (1, 'Voice track'), (5, 'News track'), (8, 'News track  (remove both items when not exist)'),
     (11, 'Fixed break'), (30, 'Start edition player')`,
  `insert into ${s}.command (command_id, command_type_id, command_value, remark, avg_length, file, news_file) values
     (31, 1, 0, 'Default Voice track', 30000, '', ''),
     (32, 11, 0, 'Fixed break tijdsein', 0, '', ''),
     (33, 30, 14, 'Start reclame 14', 60000, '', ''),
     (35, 8, 1, 'Belga Nieuws', 180000, '', 'U:\\Nieuws\\Belga\\nieuws.mp3'),
     (36, 30, 3, 'Start reclame na nieuws of tijdsein', 60000, '', ''),
     (37, 11, 30, 'Fixed break 30 min', 0, '', ''),
     (38, 5, 0, 'Weerbericht 1', 45000, '', 'C:\\Users\\Horizon\\Dropbox\\Weerbericht\\Weer 1.mp3')`,
  `insert into ${s}.clock (clock_id, clock_name) values (1, 'Week 09 Belga'), (2, 'Nacht 01-06'), (3, 'Leeg')`,
  `insert into ${s}.clock_item (clock_item_id, clock_id, counter, playitem_id, category_id, command_id) values
     (101, 1, 1, null, null, 32),
     (102, 1, 2, 25700, null, null),
     (103, 1, 3, 20467, null, null),
     (104, 1, 4, null, null, 35),
     (105, 1, 5, 20468, null, null),
     (106, 1, 6, null, null, 36),
     (107, 1, 7, null, 1, null),
     (108, 1, 8, null, 17, null),
     (109, 1, 9, null, null, 33),
     (110, 1, 10, null, null, 38),
     (111, 1, 11, null, null, 31),
     (112, 1, 12, null, 9, null),
     (204, 2, 4, null, null, 37),
     (201, 2, 1, null, null, 32),
     (202, 2, 2, 25700, null, null),
     (203, 2, 3, null, 17, null),
     (205, 2, 5, 30000, null, null),
     (206, 2, 6, null, 17, null),
     (207, 2, 7, 155, null, null)`,
  `insert into ${s}.template (template_id, template_name) values (1, 'Maandag'), (2, 'Zondag')`,
  `insert into ${s}.template_clock (template_id, hour, minute, clock_id)
   select 1, h, 0, case when h < 6 then 2 else 1 end from generate_series(0, 23) as h`,
  `insert into ${s}.template_clock (template_id, hour, minute, clock_id)
   select 2, h, 0, case when h = 12 then null else 2 end from generate_series(0, 23) as h`,
  `insert into ${s}.template_clock (template_id, hour, minute, clock_id) values (2, 12, 30, 1)`,
  `insert into ${s}.default_day_template (license_id, day, template_id)
   select 1, d, case when d < 7 then 1 else 2 end from generate_series(1, 7) as d`,
  `insert into ${s}.category_rule (license_id, category_id, default_artist_separation, default_title_separation) values
     (1, 17, 3, 0), (1, 9, 0, 0)`,
  // Wall-clock times of a station in Brussels. 3 and 4: the same song either side of the window
  // of days. 5: the hour the clocks go back. 6: an item the library does not have.
  `insert into ${s}.buma (buma_id, playitem_id, start_date, end_date) values
     (1, 25700, '2026-06-01 12:00:00', '2026-06-01 12:00:03'),
     (2, 1, '2026-07-01 10:00:00', '2026-07-01 10:04:36'),
     (3, 4, '2026-07-01 10:04:30', '2026-07-01 10:09:20'),
     (4, 4, '2026-12-08 08:00:00.5', '2026-12-08 08:04:51'),
     (5, 26166, '2026-10-25 02:58:33', '2026-10-25 02:01:20'),
     (6, 30000, '2026-12-08 08:04:50', '2026-12-08 08:04:51'),
     (7, 26166, '2026-12-08 09:12:18', '2026-12-08 09:13:44')`,
];
