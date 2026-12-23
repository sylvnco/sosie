import { describe, expect, it } from "vitest";
import { crc32, zipStore } from "./zip";

const enc = new TextEncoder();

/** Reads a store-only zip back through its central directory. */
function readZip(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const files: { name: string; data: Uint8Array; crc: number }[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const crc = v.getUint32(at + 16, true);
    const size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const dataAt = local + 30 + v.getUint16(local + 26, true);
    files.push({ name, crc, data: bytes.subarray(dataAt, dataAt + size) });
    at += 46 + nameLen;
  }
  return files;
}

describe("zip", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("writes entries that read back intact, with UTF-8 names", () => {
    const entries = [
      { name: "01.jpg", data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
      { name: "01.txt", data: enc.encode("photo of sosie_twin man, bald shaved head") },
      { name: "café.txt", data: enc.encode("é") },
    ];
    const files = readZip(zipStore(entries));
    expect(files.map((f) => f.name)).toEqual(["01.jpg", "01.txt", "café.txt"]);
    files.forEach((f, i) => {
      expect(Array.from(f.data)).toEqual(Array.from(entries[i].data));
      expect(f.crc).toBe(crc32(entries[i].data));
    });
  });

  it("writes a valid empty archive", () => {
    expect(zipStore([])).toHaveLength(22);
  });
});
