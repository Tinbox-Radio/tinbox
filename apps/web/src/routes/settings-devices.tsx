import { useMutation, useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, EmptyState, FormField, Mono, Panel, SelectField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import type { Station } from "../api/orgs.ts";
import {
  SnmpVersion,
  changeDevice,
  dropDevice,
  makeDevice,
  type Box,
  type Device,
  type Driver,
} from "../api/system.ts";
import { useApi } from "../app/context.tsx";
import { boxesQuery, devicesQuery, driversQuery } from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import {
  addressWords,
  askedWords,
  blankDevice,
  deviceChange,
  deviceProblems,
  devicesWords,
  hasProblems,
  newDeviceOf,
  readsWords,
  startsOver,
  stopWords,
  typedOf,
  unreadWords,
  type DeviceProblems,
  type TypedDevice,
} from "../lib/device-words.ts";
import { deviceWords } from "../lib/system-words.ts";
import { useNow } from "../lib/use-now.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { Ask, Fact, Facts, MANAGE_MONITORING, SettingsScreen, settingsRoute, useStationChanged } from "./settings.tsx";

/**
 * The studio devices a station's box on air reads over the station's own network (an encoder,
 * a processor, a transmitter, a UPS): add one by its model, its address and its community,
 * change it, end the reading. For who holds `monitoring.manage`.
 *
 * A community is what a device asks before it answers: a secret. It is typed here, sent, and
 * never comes back, so a form to change a device starts without one and an empty one keeps
 * what is stored. The calls that carry one are made without handing it to TanStack Query
 * (`mutate()` with nothing: what is sent is read inside `mutationFn`), so nothing the page
 * keeps of a call ever holds a community; the form forgets it once the device is saved.
 *
 * The API is the judge of an address and of a community and words its refusals for people;
 * the screen says before sending what shows at a glance (`src/lib/device-words.ts`). What a
 * device reads is on the Devices screen.
 */
export const settingsDevicesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "devices",
  component: DevicesScreen,
});

function DevicesScreen() {
  return (
    <SettingsScreen needs={MANAGE_MONITORING} page="Studio devices">
      {(station) => <Devices station={station} />}
    </SettingsScreen>
  );
}

function Devices({ station }: { station: Station }) {
  const api = useApi();
  const home = useOrgHome();
  const now = useNow(30_000);
  const asked = useQuery(devicesQuery(api, home.org.id, station.id));
  const models = useQuery(driversQuery(api, home.org.id, station.id));
  // Who reads the devices: said of a device nothing is known of.
  const boxes = useQuery(boxesQuery(api, home.org.id, station.id)).data ?? [];
  const devices = asked.data;
  const drivers = models.data;
  if (devices === undefined || drivers === undefined) {
    const failed = asked.error ?? models.error;
    return failed === null ? (
      <p className="m-0 text-text-muted">Reading the studio devices…</p>
    ) : (
      <Alert tone="error" title={errorWords(failed)} />
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert tone="warning" title="The studio devices could not be read just now">
          What shows here may have changed since. {errorWords(asked.error)}
        </Alert>
      )}
      <Panel
        title="Studio devices"
        actions={
          devices.length === 0 ? null : <span className="text-label text-text-muted">{devicesWords(devices)}</span>
        }
        padded={false}
        aria-label="Studio devices"
      >
        {devices.length === 0 ? (
          <EmptyState title="No studio device is read">
            The station's box on air can read the devices around it over the station's own network: an encoder, a
            processor, a transmitter, a UPS. Tinbox raises an alert when one stops answering, or reads something that is
            wrong. Add one below.
          </EmptyState>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" aria-label="The station's studio devices">
            {devices.map((device) => (
              <DeviceEntry
                key={device.id}
                station={station}
                device={device}
                drivers={drivers}
                boxes={boxes}
                now={now}
              />
            ))}
          </ul>
        )}
      </Panel>
      <AddDevice station={station} drivers={drivers} />
    </>
  );
}

type Open = "change" | "stop";

/** One device: where the box finds it and whether it answers, and what may be done to it. One thing is open at a time. */
function DeviceEntry({
  station,
  device,
  drivers,
  boxes,
  now,
}: {
  station: Station;
  device: Device;
  drivers: readonly Driver[];
  boxes: readonly Box[];
  now: Date;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [open, setOpen] = useState<Open | null>(null);
  const stop = useMutation({
    mutationFn: () => dropDevice(api, home.org.id, station.id, device.id),
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const light = deviceWords(device);
  const unread = unreadWords(device, boxes);
  const start = (what: Open | null) => {
    stop.reset();
    setOpen(what);
  };
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={device.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-body font-semibold wrap-anywhere">{device.name}</h3>
            <Badge tone={light.tone}>{light.word}</Badge>
          </div>
          <span className="text-label wrap-anywhere text-text-muted">
            {device.model ?? "A model Tinbox no longer reads"}, at <Mono>{addressWords(device)}</Mono>
          </span>
        </div>
        {open === null && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => start("change")}>
              Change
            </Button>
            <Button size="sm" onClick={() => start("stop")}>
              Stop reading
            </Button>
          </div>
        )}
      </div>
      {unread !== null && <p className="m-0 text-text-secondary">{unread}</p>}
      <Facts>
        <Fact label="Asked">{askedWords(device)}</Fact>
        {device.toldAt !== null && (
          <Fact label="Last heard of">{whenWords(new Date(device.toldAt), station.timezone, now)}</Fact>
        )}
      </Facts>
      {open === "change" && (
        <ChangeDevice station={station} device={device} drivers={drivers} onDone={() => start(null)} />
      )}
      {open === "stop" && (
        <Ask asked={stopWords(device)} busy={stop.isPending} onYes={() => stop.mutate()} onNo={() => start(null)} />
      )}
      {stop.isError && <Alert tone="error" title={errorWords(stop.error)} />}
    </li>
  );
}

/** The API's own words about the two fields it alone can judge; nothing when it said nothing of them. */
const saidOf = (refused: unknown): DeviceProblems => {
  const said: DeviceProblems = {};
  const host = issueWords(refused, "host");
  const community = issueWords(refused, "community");
  if (host !== null) said.host = host;
  if (community !== null) said.community = community;
  return said;
};

/** Another name, model, address, community or pace for a device. */
function ChangeDevice({
  station,
  device,
  drivers,
  onDone,
}: {
  station: Station;
  device: Device;
  drivers: readonly Driver[];
  onDone: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [typed, setTyped] = useState(() => typedOf(device));
  const [tried, setTried] = useState(false);
  const change = deviceChange(device, typed);
  const save = useMutation({
    // Called with nothing: what is sent is read here, so no record of the call holds a community.
    mutationFn: () => changeDevice(api, home.org.id, station.id, device.id, change ?? {}),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problems = deviceProblems(typed, drivers, device);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasProblems(problems)) return;
    if (change === null) onDone();
    else save.mutate();
  };
  const said = saidOf(save.error);
  return (
    <form className="flex flex-col gap-3 rounded-control bg-subtle p-3" onSubmit={submit} noValidate>
      <DeviceFields
        of={device}
        typed={typed}
        drivers={drivers}
        problems={{ ...said, ...(tried ? problems : {}) }}
        onTyped={(next) => {
          // What the API said to the last try is about that try.
          if (save.isError) save.reset();
          setTyped(next);
        }}
      />
      {change !== null && startsOver(change) && (
        <p className="m-0 text-text-secondary">
          The box starts over with this device: what it read of it so far is forgotten.
        </p>
      )}
      {save.isError && !hasProblems(said) && <Alert tone="error" title={errorWords(save.error)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" disabled={save.isPending} onClick={onDone}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}

/** A new device: its name, its model, where the box finds it and what it asks before it answers. */
function AddDevice({ station, drivers }: { station: Station; drivers: readonly Driver[] }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [typed, setTyped] = useState(blankDevice);
  const [tried, setTried] = useState(false);
  const add = useMutation({
    // Called with nothing: what is sent is read here, so no record of the call holds a community.
    mutationFn: () => makeDevice(api, home.org.id, station.id, newDeviceOf(typed)),
    onSuccess: async () => {
      await changed();
      // The community with it: from here on only the box and the device know it.
      setTyped(blankDevice());
      setTried(false);
    },
  });
  const problems = deviceProblems(typed, drivers);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!hasProblems(problems)) add.mutate();
  };
  const said = saidOf(add.error);
  return (
    <Panel title="Add a device" aria-label="Add a device">
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">
          The station's box on air asks the device over the station's own network, so the device needs an address there
          that stays the same, and SNMP switched on.
        </p>
        <DeviceFields
          typed={typed}
          drivers={drivers}
          problems={{ ...said, ...(tried ? problems : {}) }}
          onTyped={(next) => {
            if (add.isError) add.reset();
            setTyped(next);
          }}
        />
        {add.isError && !hasProblems(said) && <Alert tone="error" title={errorWords(add.error)} />}
        <div>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Adding…" : "Add the device"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

const VERSIONS: Readonly<Record<SnmpVersion, string>> = { v2c: "2c", v1: "1" };

/**
 * The fields of a device, for a new one or for the one that is changed (`of`): each field is
 * then named after its device, so that no two fields of a page share a label.
 */
function DeviceFields({
  of,
  typed,
  drivers,
  problems,
  onTyped,
}: {
  of?: Device;
  typed: TypedDevice;
  drivers: readonly Driver[];
  /** What to say under a field: what shows to be wrong, or what the API said of it. */
  problems: DeviceProblems;
  onTyped: (next: TypedDevice) => void;
}) {
  const named = (what: string): string => (of === undefined ? what : `${what} of ${of.name}`);
  const set = (field: Exclude<keyof TypedDevice, "snmpVersion">, value: string) =>
    onTyped({ ...typed, [field]: value });
  const driver = drivers.find((one) => one.id === typed.driver);
  // A device may still name a model Tinbox no longer reads: it keeps it until another is picked.
  const gone = of !== undefined && !drivers.some((one) => one.id === of.driver) ? of.driver : null;
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow basis-56"
          label={named("Name")}
          hint={of === undefined ? "To tell it by, such as UPS in the rack." : undefined}
          value={typed.name}
          onChange={(event) => set("name", event.target.value)}
          error={problems.name}
          autoComplete="off"
        />
        <SelectField
          className="min-w-0 grow basis-56"
          label={named("Model")}
          hint="What the box reads follows the model."
          value={typed.driver}
          onChange={(event) => set("driver", event.target.value)}
          error={problems.driver}
        >
          {of === undefined && (
            <option value="" disabled>
              Pick the model
            </option>
          )}
          {gone !== null && <option value={gone}>A model Tinbox no longer reads</option>}
          {drivers.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </SelectField>
      </div>
      {driver !== undefined && (
        <p className="m-0 text-text-secondary">
          {driver.setup !== "" && `${driver.setup} `}
          {readsWords(driver)}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow basis-56"
          label={named("Address")}
          hint="Its IP address on the station's network, such as 192.168.1.101."
          value={typed.host}
          onChange={(event) => set("host", event.target.value)}
          error={problems.host}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <FormField
          className="min-w-0 grow basis-56"
          label={named("Community")}
          hint={
            of === undefined
              ? "What the device asks before it answers. Tinbox keeps it sealed and never shows it again."
              : "Leave it empty to keep the one that is stored. Tinbox never shows it."
          }
          value={typed.community}
          onChange={(event) => set("community", event.target.value)}
          error={problems.community}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow basis-32"
          label={named("Port")}
          hint="161, unless the device says otherwise."
          value={typed.port}
          onChange={(event) => set("port", event.target.value)}
          error={problems.port}
          inputMode="numeric"
          autoComplete="off"
        />
        <SelectField
          className="min-w-0 grow basis-32"
          label={named("SNMP version")}
          value={typed.snmpVersion}
          onChange={(event) => {
            const version = SnmpVersion.safeParse(event.target.value);
            if (version.success) onTyped({ ...typed, snmpVersion: version.data });
          }}
        >
          {SnmpVersion.options.map((version) => (
            <option key={version} value={version}>
              {VERSIONS[version]}
            </option>
          ))}
        </SelectField>
        <FormField
          className="min-w-0 grow basis-32"
          label={of === undefined ? "Seconds between looks" : `Seconds between looks at ${of.name}`}
          hint="From 5 to 300."
          value={typed.pollEveryS}
          onChange={(event) => set("pollEveryS", event.target.value)}
          error={problems.pollEveryS}
          inputMode="numeric"
          autoComplete="off"
        />
      </div>
    </>
  );
}
