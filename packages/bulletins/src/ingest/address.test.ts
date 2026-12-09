import { describe, expect, test } from "bun:test";
import { isPublicAddress } from "./address.ts";

describe("which addresses a feed may be read from", () => {
  test("addresses on the public internet", () => {
    for (const address of [
      "8.8.8.8",
      "1.1.1.1",
      "193.191.136.1",
      "172.15.255.255",
      "172.32.0.1",
      "100.63.255.255",
      "100.128.0.1",
      "198.17.255.255",
      "198.20.0.1",
      "223.255.255.255",
      "2a00:1450:4007:80e::200e",
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
      "::ffff:8.8.8.8",
    ]) {
      expect([address, isPublicAddress(address)]).toEqual([address, true]);
    }
  });

  test("this machine, its network and a cloud's metadata service are refused", () => {
    for (const address of [
      "127.0.0.1",
      "127.255.255.254",
      "0.0.0.0",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.101",
      "169.254.169.254",
      "100.64.0.1",
      "100.127.255.255",
      "198.18.0.1",
      "192.0.2.10",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fe80::1%eth0",
      "fc00::1",
      "fd12:3456:789a::1",
      "fec0::1",
      "ff02::1",
      "2001:db8::1",
      "2001::1",
      "2002:7f00:1::1",
      "64:ff9b::7f00:1",
      "3fff:f00::1",
    ]) {
      expect([address, isPublicAddress(address)]).toEqual([address, false]);
    }
  });

  test("an IPv4 address dressed up as IPv6 is judged as the IPv4 address it is", () => {
    for (const address of [
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "::127.0.0.1",
    ]) {
      expect([address, isPublicAddress(address)]).toEqual([address, false]);
    }
  });

  test("anything that is not an address is refused", () => {
    for (const address of [
      "",
      "localhost",
      "example.test",
      "8.8.8",
      "8.8.8.8.8",
      "256.1.1.1",
      "0x7f.1",
      "1:2:3",
      "gggg::1",
    ]) {
      expect([address, isPublicAddress(address)]).toEqual([address, false]);
    }
  });
});
