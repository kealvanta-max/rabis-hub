import { describe, expect, it } from "vitest";

import { probeWebm, probeMp4, probeVideo } from "@/lib/video-evidence";

/**
 * Build a small but structurally valid WebM header.
 *
 * Not a playable clip — a real EBML tree with the elements the parser reads:
 * TimecodeScale, Duration and a Tracks entry declaring a video track. That is
 * exactly what the server is asked to verify, so a synthetic tree is a fair test
 * of the parser, and it means the suite needs no binary fixtures.
 */
function ebmlElement(id: number[], body: number[]): number[] {
  // Sizes here are all small enough to encode in one vint byte.
  if (body.length >= 0x7f) throw new Error("test helper only supports short bodies");
  return [...id, 0x80 | body.length, ...body];
}

function uintBytes(value: number, width = 2): number[] {
  const out: number[] = [];
  for (let i = width - 1; i >= 0; i -= 1) out.push((value >> (8 * i)) & 0xff);
  return out;
}

function floatBytes(value: number): number[] {
  const buffer = new DataView(new ArrayBuffer(8));
  buffer.setFloat64(0, value);
  return Array.from(new Uint8Array(buffer.buffer));
}

function webm(options: { duration?: number; hasVideo?: boolean; width?: number; height?: number } = {}) {
  const { duration = 3200, hasVideo = true, width = 480, height = 640 } = options;

  /*
   * Every size is computed from the body it describes. Hand-counting them in a
   * test fixture is how the first version of this helper produced a header the
   * parser correctly refused, which proved nothing about the parser.
   */
  const sizeVint = (length: number): number[] => {
    if (length < 0x7f) return [0x80 | length];
    if (length < 0x3fff) return [0x40 | (length >> 8), length & 0xff];
    throw new Error("test helper only supports bodies under 16KB");
  };
  const element = (id: number[], body: number[]): number[] => [...id, ...sizeVint(body.length), ...body];
  const uint = (value: number, width = 2): number[] => {
    const out: number[] = [];
    for (let i = width - 1; i >= 0; i -= 1) out.push((value >> (8 * i)) & 0xff);
    return out;
  };
  const float64 = (value: number): number[] => {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    return Array.from(new Uint8Array(view.buffer));
  };

  const ebmlHeader = element([0x1a, 0x45, 0xdf, 0xa3], [
    ...element([0x42, 0x86], [0x01]), // DocType: 1 = webm
    ...element([0x42, 0xf7], [0x01]), // DocTypeVersion
    ...element([0x42, 0xf2], [0x04]), // DocTypeReadVersion
    ...element([0x42, 0x82], Array.from("webm").map((c) => c.charCodeAt(0))),
  ]);

  const info = element([0x15, 0x49, 0xa9, 0x66], [
    ...element([0x2a, 0xd7, 0xb1], uint(1_000_000, 4)), // TimecodeScale: 1ms
    ...element([0x44, 0x89], float64(duration)),
  ]);

  const segmentBody: number[] = [...info];
  if (hasVideo) {
    segmentBody.push(
      ...element([0x16, 0x54, 0xae, 0x6b], [
        ...element([0x83], [0x01]), // TrackType = 1 (video)
        ...element([0xe0], [
          ...element([0xb0], uint(width)),
          ...element([0xba], uint(height)),
        ]),
      ])
    );
  }

  const segment = element([0x18, 0x53, 0x80, 0x67], segmentBody);
  return new Uint8Array([...ebmlHeader, ...segment]);
}

/** A minimal ISO-BMFF file with moov/mvhd and one video trak. */
function mp4(options: { durationMs?: number; hasVideo?: boolean } = {}) {
  const { durationMs = 3000, hasVideo = true } = options;

  const box = (type: string, body: number[]): number[] => {
    const size = body.length + 8;
    return [
      (size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff,
      ...Array.from(type).map((character) => character.charCodeAt(0)),
      ...body,
    ];
  };
  const uint32 = (value: number): number[] => [
    (value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff,
  ];

  /*
   * mvhd layout the parser expects from the box start:
   *   size(4) type(4) version(1) flags(3) creation(4) modification(4)
   *   timescale(4) duration(4) ...
   * The parser reads version at +8, then base = +8 + 4 + 8 = +20 for v0, which
   * is exactly where timescale sits in a 108-byte mvhd.
   */
  const mvhdBody = [
    0, 0, 0, 0, // version + flags
    ...uint32(0), ...uint32(0), // creation, modification
    ...uint32(1000), // timescale
    ...uint32(durationMs), // duration
    ...new Array(80).fill(0), // rate, volume, reserved, matrix, etc.
  ];
  const mvhd = box("mvhd", mvhdBody);

  const hdlr = box("hdlr", [
    0, 0, 0, 0,
    ...uint32(0), // pre_defined
    ...Array.from("vide").map((character) => character.charCodeAt(0)),
    ...new Array(13).fill(0),
  ]);

  const trak = hasVideo ? box("trak", box("mdia", hdlr)) : box("trak", []);
  const moov = box("moov", [...mvhd, ...trak]);
  const ftyp = box("ftyp", [...Array.from("isom").map((c) => c.charCodeAt(0)), ...uint32(0)]);
  return new Uint8Array([...ftyp, ...moov]);
}

describe("video container parsing", () => {
  it("reads a real duration and a video track out of a WebM header", () => {
    const result = probeWebm(webm({ duration: 3200 }));
    expect(result.ok).toBe(true);
    expect(result.container).toBe("webm");
    expect(result.durationMs).toBe(3200);
  });

  it("refuses an EBML file that declares no video track", () => {
    // A still image wrapped in a Matroska container: structurally valid, useless
    // as a liveness clip.
    const result = probeWebm(webm({ hasVideo: false }));
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-video-track");
  });

  it("refuses bytes that are not EBML at all", () => {
    const text = new Uint8Array(Buffer.from("this is definitely not a video file, at all."));
    expect(probeWebm(text).ok).toBe(false);
    expect(probeVideo(text)).toBeNull();
  });

  it("refuses a WebM whose bytes are cut off mid-header", () => {
    const full = webm({ duration: 3000 });
    const truncated = full.slice(0, 20);
    const result = probeWebm(truncated);
    // Whatever it reports, it must not claim a usable video track.
    expect(result.ok).toBe(false);
  });

  it("reads duration from an MP4 moov/mvhd", () => {
    const result = probeMp4(mp4({ durationMs: 3000 }));
    expect(result.container).toBe("mp4");
    expect(result.durationMs).toBe(3000);
    expect(result.ok).toBe(true);
  });

  it("refuses an MP4 with no video track", () => {
    const result = probeMp4(mp4({ hasVideo: false }));
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-video-track");
  });

  it("dispatches on magic bytes, not on a file extension", () => {
    expect(probeVideo(webm())?.container).toBe("webm");
    expect(probeVideo(mp4())?.container).toBe("mp4");
    // A PNG is not a video however it is named.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(probeVideo(png)).toBeNull();
  });
});
