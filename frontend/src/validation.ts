/** Shared frontend validation helpers so every form validates consistently. */

export const isValidEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());

export const normalizeDigits = (value: string): string =>
  value.replace(/\D/g, "");

export const isValidPhone = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (!/^[+\d\s\-()]+$/.test(trimmed)) return false;
  const digits = normalizeDigits(trimmed);
  return digits.length >= 10 && digits.length <= 15;
};

export const isValidPinCode = (value: string): boolean =>
  !value.trim() || /^[1-9][0-9]{5}$/.test(value.trim());

export const isValidIfsc = (value: string): boolean =>
  !value.trim() || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.trim().toUpperCase());

export const isValidIdProofNumber = (type: string, num: string): string | null => {
  const clean = num.trim().toUpperCase();
  if (!clean) return null;
  if (type === "PAN Card" && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(clean)) {
    return "PAN must be 10 characters (e.g. ABCDE1234F).";
  }
  if (type === "Aadhaar Card" && !/^\d{12}$/.test(clean.replace(/\s+/g, ""))) {
    return "Aadhaar number must be 12 digits.";
  }
  return null;
};
