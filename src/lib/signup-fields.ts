/**
 * Strict, server-side validation for the fields a stranger can post.
 *
 * The submit route already bounded these with `boundedText`, so nothing was
 * unbounded and Firestore was never injectable — it is a document store with a
 * typed SDK, and a name is a string no matter what it contains. But "under 80
 * characters" is not the same as "is a name", and accepting anything short
 * enough meant Rabi's queue could be filled with `<script>`, newlines, control
 * characters and emoji soup.
 *
 * These checks run on the server only. The browser may repeat them for a nicer
 * message, but the server does not trust that it did.
 */

/* Control characters, including newlines, tabs and NUL. */
const CONTROL = /[\u0000-\u001F\u007F]/;

/**
 * Letters, marks, spaces, apostrophes and hyphens.
 *
 * `\p{L}` covers Twi/Ewe/Ga orthography and any Latin diacritic; `\p{M}`
 * covers combining marks, which is what a decomposed accented name contains.
 * Digits are allowed because some family names really do contain them, and
 * refusing "Nana 2nd" would be a worse outcome than allowing a digit.
 */
const NAME_CHARS = /^[\p{L}\p{M}\d '’\-.]+$/u;

export interface FieldResult {
  ok: boolean;
  /** The cleaned value, when it is acceptable. */
  value?: string;
  /** What to tell the member. Never echoes their input back. */
  message?: string;
}

/** Collapse runs of whitespace and trim. Applied before measuring. */
function tidy(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

export function checkName(input: unknown, label = "Name", max = 80): FieldResult {
  if (typeof input !== "string") return { ok: false, message: `${label} is required.` };

  const value = tidy(input);
  if (value.length === 0) return { ok: false, message: `${label} is required.` };
  if (value.length > max) {
    return { ok: false, message: `${label} is too long (${max} characters at most).` };
  }
  if (CONTROL.test(input)) {
    return { ok: false, message: `${label} contains characters we cannot accept.` };
  }
  if (!NAME_CHARS.test(value)) {
    return {
      ok: false,
      message: `${label} should contain only letters, spaces, apostrophes and hyphens.`,
    };
  }
  // A name of only digits or punctuation is not a name.
  if (!/\p{L}/u.test(value)) {
    return { ok: false, message: `${label} should contain at least one letter.` };
  }
  return { ok: true, value };
}

/**
 * A deliberately strict email check.
 *
 * Not RFC 5322 — that grammar accepts comments and quoted strings no real
 * signup needs. This is the subset that covers real address shapes and rejects
 * the header-injection and comma-trick inputs that only exist to be abused.
 */
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+$/;

export function checkEmail(input: unknown): FieldResult {
  if (typeof input !== "string") return { ok: false, message: "Email is required." };

  const value = input.trim().toLowerCase();
  if (value.length === 0) return { ok: false, message: "Email is required." };
  if (value.length > 254) return { ok: false, message: "That email address is too long." };
  if (CONTROL.test(input)) return { ok: false, message: "That email address is not valid." };
  if (!EMAIL.test(value)) return { ok: false, message: "That email address is not valid." };

  // Reject consecutive dots and leading/trailing punctuation in the local part.
  const [local, domain] = value.split("@");
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return { ok: false, message: "That email address is not valid." };
  }
  if (!domain.includes(".")) return { ok: false, message: "That email address is not valid." };

  return { ok: true, value };
}

const GHANA_PHONE = /^\+233\d{9}$/;

export function checkPhone(input: unknown): FieldResult {
  if (typeof input !== "string") return { ok: false, message: "Phone number is required." };

  if (input.length > 24) return { ok: false, message: "That phone number is too long." };
  if (CONTROL.test(input)) return { ok: false, message: "That phone number is not valid." };

  const digits = input.replace(/[^\d+]/g, "");
  let normalised = digits;
  if (normalised.startsWith("0") && normalised.length === 10) {
    normalised = `+233${normalised.slice(1)}`;
  } else if (normalised.startsWith("233") && normalised.length === 12) {
    normalised = `+${normalised}`;
  } else if (normalised.startsWith("00233") && normalised.length === 14) {
    normalised = `+233${normalised.slice(5)}`;
  }

  if (!GHANA_PHONE.test(normalised)) {
    return { ok: false, message: "Enter a Ghana mobile number, for example 024 123 4567." };
  }
  return { ok: true, value: normalised };
}

/** Free text that may legitimately contain most characters, but not control codes. */
export function checkText(
  input: unknown,
  label: string,
  max: number,
  required = false
): FieldResult {
  if (input === undefined || input === null) {
    return required ? { ok: false, message: `${label} is required.` } : { ok: true, value: "" };
  }
  if (typeof input !== "string") return { ok: false, message: `${label} is not valid.` };

  if (CONTROL.test(input)) return { ok: false, message: `${label} contains characters we cannot accept.` };

  const value = tidy(input);
  if (value.length > max) {
    return { ok: false, message: `${label} is too long (${max} characters at most).` };
  }
  if (required && value.length === 0) return { ok: false, message: `${label} is required.` };
  return { ok: true, value };
}
