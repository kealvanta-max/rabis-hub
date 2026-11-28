/**
 * Every locale says everything, and no locale claims a number that does not exist.
 *
 * The app ships six dictionaries and switches on them at runtime. Nothing was
 * checking that they stayed in step, so the two ways they drifted were both
 * silent in production:
 *
 *   1. a key added to English and forgotten elsewhere renders `undefined`, which
 *      React drops. The section simply gets shorter, in that language only, and
 *      nobody looking at the English site ever sees it.
 *   2. a key that kept an *old* English claim kept shipping it to speakers of
 *      that language after it had been deleted from English. The hero still told
 *      every non-English visitor that the app had "Active Members" and a
 *      "Success Rate", long after both were removed for being untrue.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import en from "@/i18n/en";
import tw from "@/i18n/tw";
import fr from "@/i18n/fr";
import ha from "@/i18n/ha";
import ga from "@/i18n/ga";
import ee from "@/i18n/ee";
import { locales, localeTags } from "@/i18n";

const DICTIONARIES: Record<string, Record<string, string>> = { en, tw, fr, ha, ga, ee };
const ENGLISH_KEYS = Object.keys(en).sort();

describe("every dictionary is complete", () => {
  it("has the same keys in every language", () => {
    for (const [code, dict] of Object.entries(DICTIONARIES)) {
      expect(Object.keys(dict).sort(), `${code}.ts does not match en.ts`).toEqual(ENGLISH_KEYS);
    }
  });

  it("has no empty or placeholder values", () => {
    for (const [code, dict] of Object.entries(DICTIONARIES)) {
      for (const [key, value] of Object.entries(dict)) {
        expect(
          typeof value === "string" && value.trim().length > 0,
          `${code}.${key} is empty`
        ).toBe(true);
      }
    }
  });

  it("declares a document language tag for every locale", () => {
    for (const { code } of locales) {
      expect(localeTags[code], `${code} has no BCP-47 tag`).toMatch(/^[a-z]{2,3}(-[A-Z]{2})?$/);
    }
  });

  it("keeps localeTags consistent with the locale list", () => {
    expect(Object.keys(localeTags).sort()).toEqual(locales.map((entry) => entry.code).sort());
  });
});

describe("no language still claims numbers that were removed for being untrue", () => {
  const BANNED = [
    /2K\+/i,
    /5M\+/i,
    /success rate/i,
    /active members/i,
    /taux de r[ée]ussite/i,
    /adadin nasara/i,
    /rate of success/i,
  ];

  it("does not contain a banned claim in any locale", () => {
    for (const code of Object.keys(DICTIONARIES)) {
      const source = readFileSync(path.join(process.cwd(), "src", "i18n", `${code}.ts`), "utf8");
      for (const pattern of BANNED) {
        expect(source, `${code}.ts still contains ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
