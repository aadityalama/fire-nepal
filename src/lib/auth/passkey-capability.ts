/**
 * Best-effort platform authenticator labeling for passkey CTAs.
 * When the specific biometric cannot be determined, use generic "Passkey" wording.
 */

export type PasskeyCapability = {
  /** WebAuthn create/get available in this browser. */
  webAuthnSupported: boolean;
  /** Platform authenticator likely available (Face ID / Touch ID / Windows Hello / fingerprint). */
  platformAuthenticatorLikely: boolean;
  /** Short button label, e.g. "Sign in with Face ID / Passkey". */
  signInLabel: string;
  /** Short enable label for Security Dashboard. */
  enableLabel: string;
  /** Supporting sentence under the CTA. */
  hint: string;
};

function ua(): string {
  if (typeof navigator === "undefined") return "";
  return navigator.userAgent || "";
}

function detectPlatformKind(): "ios" | "android" | "mac" | "windows" | "unknown" {
  const u = ua();
  // iPadOS 13+ may report Mac; check touch points.
  const iPadOsDesktopUa =
    /Macintosh/i.test(u) && typeof navigator !== "undefined" && Number(navigator.maxTouchPoints) > 1;
  if (/iPhone|iPod/i.test(u) || (/iPad/i.test(u) || iPadOsDesktopUa)) return "ios";
  if (/Android/i.test(u)) return "android";
  if (/Windows/i.test(u)) return "windows";
  if (/Mac OS X|Macintosh/i.test(u)) return "mac";
  return "unknown";
}

function labelsForKind(kind: ReturnType<typeof detectPlatformKind>): Pick<
  PasskeyCapability,
  "signInLabel" | "enableLabel" | "hint"
> {
  switch (kind) {
    case "ios":
      return {
        signInLabel: "Sign in with Face ID / Passkey",
        enableLabel: "Enable Face ID / Passkey",
        hint: "Use Face ID or a saved passkey. No email or password required. If authenticator 2FA is enabled, you will confirm a 6-digit code after Face ID.",
      };
    case "android":
      return {
        signInLabel: "Sign in with Fingerprint / Passkey",
        enableLabel: "Enable Fingerprint / Passkey",
        hint: "Use fingerprint, screen lock, or a saved passkey. No email or password required. If authenticator 2FA is enabled, confirm the 6-digit code after the passkey.",
      };
    case "mac":
      return {
        signInLabel: "Sign in with Touch ID / Passkey",
        enableLabel: "Enable Touch ID / Passkey",
        hint: "Use Touch ID or a saved passkey. No email or password required. If authenticator 2FA is enabled, confirm the 6-digit code after Touch ID.",
      };
    case "windows":
      return {
        signInLabel: "Sign in with Windows Hello / Passkey",
        enableLabel: "Enable Windows Hello / Passkey",
        hint: "Use Windows Hello or a saved passkey. No email or password required. If authenticator 2FA is enabled, confirm the 6-digit code after Windows Hello.",
      };
    default:
      return {
        signInLabel: "Sign in with Passkey",
        enableLabel: "Enable Passkey",
        hint: "Use a passkey on this device or from your password manager. No email or password required. Accounts with authenticator 2FA still need the 6-digit code after the passkey.",
      };
  }
}

export function browserSupportsWebAuthn(): boolean {
  if (typeof window === "undefined") return false;
  return typeof window.PublicKeyCredential !== "undefined" && typeof navigator.credentials?.get === "function";
}

/**
 * Sync snapshot for first paint. Platform authenticator probe is async — call
 * `resolvePasskeyCapability()` when you need the fuller signal.
 */
export function getPasskeyCapabilitySync(): PasskeyCapability {
  const webAuthnSupported = browserSupportsWebAuthn();
  const kind = detectPlatformKind();
  const labels = labelsForKind(kind);
  return {
    webAuthnSupported,
    platformAuthenticatorLikely: webAuthnSupported,
    ...labels,
  };
}

export async function resolvePasskeyCapability(): Promise<PasskeyCapability> {
  const base = getPasskeyCapabilitySync();
  if (!base.webAuthnSupported) {
    return {
      ...base,
      platformAuthenticatorLikely: false,
      signInLabel: "Sign in with Passkey",
      enableLabel: "Enable Passkey",
      hint: "This browser does not support passkeys. Use email and password instead.",
    };
  }

  let platformAuthenticatorLikely = true;
  try {
    const PublicKeyCredentialCtor = window.PublicKeyCredential as typeof PublicKeyCredential & {
      isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
    };
    if (typeof PublicKeyCredentialCtor.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      platformAuthenticatorLikely = await PublicKeyCredentialCtor.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {
    platformAuthenticatorLikely = true;
  }

  // If no platform authenticator, keep generic passkey wording (security keys / synced passkeys may still work).
  if (!platformAuthenticatorLikely) {
    return {
      webAuthnSupported: true,
      platformAuthenticatorLikely: false,
      signInLabel: "Sign in with Passkey",
      enableLabel: "Enable Passkey",
      hint: "Use a security key or a passkey from your password manager. No email or password required.",
    };
  }

  return { ...base, platformAuthenticatorLikely: true };
}
