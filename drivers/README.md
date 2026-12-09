# drivers

One YAML file per model of studio device: an encoder, a processor, a transmitter, a receiver, a
UPS. A driver says which numbers a model has to read over SNMP and what they mean. A new model
is a new file here and no new code, on the box or in the cloud.

The cloud reads every file when it starts (`apps/api/src/drivers.ts`) and refuses to start on
one that is not a driver, naming the file and what is wrong. People pick a driver when they add
a device to a station. The box on air is then sent only what to read (`Manifest.devices` of
`@tinbox/contract`: address, community, object identifiers, scaling) and sends numbers back; the
limits and the words below stay in the cloud, so changing one needs no box update.

## A file

```yaml
id: example-tx # the file's name without .yaml: small letters, digits, dashes
name: Example TX 300 # the model, as people know it
kind: transmitter # encoder | processor | transmitter | receiver | ups | link | other
setup: Switch on SNMP on the transmitter's network page. # optional: what to do at the device first
readings:
  - metric: forward_power_w # small letters, digits, underscores; once per driver
    label: forward power # reads inside a sentence: "forward power is 87.5 W"
    oid: 1.3.6.1.4.1.99999.1.1.0 # numbers only, with the instance (.0 for a scalar)
    unit: W # optional, after the number
    scale: 0.1 # optional (1): the reading is the device's number times scale, plus offset
    offset: 0 # optional (0)
    step: 5 # optional (0): how far it must move before the box sends it ahead of its turn
    decimals: 1 # optional (0): digits after the point when shown
    warning: { below: 250 } # optional: above and/or below
    error: { below: 100 }
  - metric: audio_input
    label: audio input
    oid: 1.3.6.1.4.1.99999.2.1.0
    states: # a reading that is one of a few values: what each means
      "1": { label: main }
      "2": { label: backup, level: warning }
      "3": { label: none, level: error }
```

## Rules

- A reading is a number with limits or a state with meanings, never both. Without either it is
  only shown and never raises an alert.
- `above: 5` is wrong from anything more than 5; `below: 5` from anything less. An error counts
  before a warning.
- A state's value the driver gives no meaning is not judged: it is not taken for good or bad.
- `answers` is not a metric a driver may use: it is the box's own word for whether the device
  answers at all.
- Up to 100 readings. Every metric and every object identifier once.
- Write object identifiers as numbers. A MIB's names are not read; say them in a comment. No
  number in one is larger than 4294967295.
- Leave out what nobody acts on. Every reading is asked every half minute (a station chooses
  between five seconds and five minutes per device) and kept for weeks.
- The box sends a reading when it moved by its `step` and every five minutes while it has not,
  so a `step` only saves traffic: what the cloud holds is about five minutes old at most.

## Trying a file

`bun test apps/api/src/drivers.test.ts` reads every file in this folder the way the service does.

## What is here

- `snmp-generic.yaml`: any device with an SNMP agent. Is it there, and since when does it run.
- `ups-rfc1628.yaml`: a UPS that follows the standard UPS-MIB (RFC 1628).

DEVA DB91-TX, DEVA DB6400 and BW Broadcast TX300 come when their MIB files are in.
