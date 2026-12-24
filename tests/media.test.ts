// Pure byte handling: no database and no network.
import { describe, expect, it } from "vitest";
import { detectType, stripJpegMetadata, stripMp4Metadata } from "@/lib/media";

/** Pads to 16 bytes, because detectType ignores anything shorter than 12. */
const header = (...parts: (string | number[])[]) => {
  const bytes = Buffer.concat(parts.map((part) => Buffer.from(part as string)));
  return Buffer.concat([bytes, Buffer.alloc(Math.max(0, 16 - bytes.length))]);
};

describe("detectType", () => {
  it.each([
    ["image/jpeg", header([0xff, 0xd8, 0xff, 0xe0])],
    ["image/png", header([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ["image/webp", header("RIFF", [0, 0, 0, 0], "WEBP")],
    ["video/mp4", header([0, 0, 0, 0x18], "ftypisom")],
    ["video/webm", header([0x1a, 0x45, 0xdf, 0xa3])],
  ])("recognises %s", (type, bytes) => {
    expect(detectType(bytes)).toBe(type);
  });

  it("refuses other content, whatever it is called", () => {
    expect(detectType(header("<svg xmlns='x'><script/></svg>"))).toBeNull();
    expect(detectType(header("GIF89a"))).toBeNull();
    expect(detectType(header("RIFF", [0, 0, 0, 0], "WAVE"))).toBeNull();
    expect(detectType(header([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // only half a PNG signature
  });

  it("refuses files too short to judge", () => {
    expect(detectType(Buffer.alloc(0))).toBeNull();
    expect(detectType(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

const soi = Buffer.from([0xff, 0xd8]);

/** A JPEG segment: marker, then a length that counts itself and the payload. */
function segment(marker: number, payload: string) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, Buffer.from(payload)]);
}

const app0 = segment(0xe0, "JFIF");
const exif = segment(0xe1, "Exif GPS 22.57,88.36");
const xmp = segment(0xe1, "http://ns.adobe.com/xap/1.0/ camera");
const table = segment(0xdb, "quantisation");
const scan = Buffer.concat([segment(0xda, "scan"), Buffer.from([0x12, 0x34, 0xff, 0xe1, 0x00, 0x04, 0xff, 0xd9])]);

describe("stripJpegMetadata", () => {
  it("removes every EXIF and XMP block and keeps the rest byte for byte", () => {
    const result = stripJpegMetadata(Buffer.concat([soi, app0, exif, xmp, table, scan]));
    expect(result).toEqual(Buffer.concat([soi, app0, table, scan]));
  });

  it("does not touch image data that happens to look like a marker", () => {
    const clean = Buffer.concat([soi, app0, scan]);
    expect(stripJpegMetadata(clean)).toEqual(clean);
  });

  it("leaves files that are not JPEG alone", () => {
    const png = header([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(stripJpegMetadata(png)).toBe(png);
  });

  it("copes with a cut-off file", () => {
    const cut = Buffer.concat([soi, exif]).subarray(0, 8);
    expect(() => stripJpegMetadata(cut)).not.toThrow();
    expect(stripJpegMetadata(cut)).toEqual(soi);
  });
});

describe("stripMp4Metadata", () => {
  const box = (type: string, payload: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + payload.length, 0);
    header.write(type, 4, "latin1");
    return Buffer.concat([header, payload]);
  };

  it("blanks the location box and keeps the size and the video data", () => {
    const video = Buffer.concat([
      box("ftyp", Buffer.from("isom0000")),
      box("moov", box("udta", Buffer.from("+22.5726+088.3639/"))),
      box("mdat", Buffer.from("FRAMES")),
    ]);
    const clean = stripMp4Metadata(video);
    expect(clean.length).toBe(video.length);
    expect(clean.toString("latin1")).not.toContain("22.5726");
    expect(clean.toString("latin1")).not.toContain("udta");
    expect(clean.toString("latin1")).toContain("FRAMES");
  });

  it("leaves a damaged file alone instead of failing", () => {
    const broken = Buffer.from([0, 0, 0xff, 0xff, 0x6d, 0x6f, 0x6f, 0x76, 1, 2]);
    expect(stripMp4Metadata(broken)).toEqual(broken);
  });
});
