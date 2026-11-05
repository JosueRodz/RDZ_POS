/** Map Firebase Auth / bootstrap failures to staff-friendly messages. */
export function describeSignInError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
  if (
    code.includes("invalid-credential") ||
    code.includes("wrong-password") ||
    code.includes("user-not-found") ||
    code.includes("invalid-email")
  ) {
    return "Incorrect email or password";
  }
  if (code.includes("too-many-requests")) {
    return "Too many sign-in attempts. Wait a minute and try again.";
  }
  if (code.includes("network")) {
    return "Cannot reach the backend. Check the network or the connector environment.";
  }
  if (code.includes("configuration-not-found")) {
    return "This build is not configured for the selected backend.";
  }
  if (err instanceof Error && err.name === "NoCompanyError") {
    return "This account has no companyId. POS requires a company-scoped Easy2Bill account.";
  }
  return err instanceof Error ? err.message : String(err);
}
