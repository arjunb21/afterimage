import { describe, expect, it } from "vitest";
import { isPrivateIp, readCapped } from "../src/net.ts";

describe("private addresses", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "100.64.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a00:1", "64:ff9b::a9fe:a9fe", "2002:c0a8:0101::1", "::127.0.0.1", "fec0::1"])("%s is private", (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });
  it.each(["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700::1111"])("%s is public", (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

describe("readCapped", () => {
  it("stops reading once the limit is passed", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1024));
        if (pulled > 10_000) c.close();
      },
    });
    await expect(readCapped(new Response(stream), 4096)).rejects.toThrow(/too large/);
    expect(pulled).toBeLessThan(20);
  });
  it("returns small bodies whole", async () => {
    const r = await readCapped(new Response("hello"), 100);
    expect(new TextDecoder().decode(r)).toBe("hello");
  });
});
