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
     year integer, hidden boolean not null default false, create_date timestamptz, media_id varchar)`,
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
     (26166, 'Seaglass Jewels 031126', null, 0, 0, 0, 0, 0, 86610, null, 'Commercial', null, 4, 0, false, null,
        'CP00000331'),
     (25927, 'Dune Bakery - 02042019', null, 0, 0, 0, 0, 0, 20000, null, 'Commercial', null, null, 0, true, null, null)`,
  `insert into ${s}.playitem_artist (playitem_artist_id, artist_id, playitem_id, ordering) values
     (1, 1, 1, 0), (2, 2, 4, 0), (4, 4, 155, 1), (3, 3, 155, 0)`,
  `insert into ${s}.playitem_category (playitem_category_id, category_id, playitem_id) values
     (1, 1, 1), (2, 17, 4), (3, 1, 155), (4, 27, 25700), (5, 12, 26166), (6, 12, 25927)`,
  `insert into ${s}.playitem_grid_column (playitem_grid_column_id, grid_column_id, playitem_id) values
     (1, 67, 1), (2, 62, 1), (3, 65, 4), (4, 63, 4), (5, 65, 155)`,
];
