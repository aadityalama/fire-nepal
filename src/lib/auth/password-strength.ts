export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hints: string[];
};

/** Aligns with existing FIRE Nepal minimum (6+) and encourages stronger passwords. */
export function scorePassword(password: string): PasswordStrength {
  const hints: string[] = [];
  if (password.length < 6) hints.push("At least 6 characters");
  if (password.length < 10) hints.push("12+ characters is stronger");
  if (!/[a-z]/.test(password)) hints.push("Add a lowercase letter");
  if (!/[A-Z]/.test(password)) hints.push("Add an uppercase letter");
  if (!/[0-9]/.test(password)) hints.push("Add a number");
  if (!/[^A-Za-z0-9]/.test(password)) hints.push("Add a symbol");

  let score = 0 as PasswordStrength["score"];
  if (password.length >= 6) score = 1;
  if (password.length >= 8 && /[a-z]/.test(password) && /[A-Z0-9]/.test(password)) score = 2;
  if (password.length >= 10 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password)) score = 3;
  if (
    password.length >= 12 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  ) {
    score = 4;
  }

  const label =
    score === 0 ? "Too short" : score === 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Strong";

  return { score, label, hints: hints.slice(0, 2) };
}
