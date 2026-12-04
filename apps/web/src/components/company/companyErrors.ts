import { BffHttpError } from "@/lib/bffClient";
import { errorCodeOf } from "@/lib/companies";

/** The text for a failed company request: the message for its backend code when there is one, else a generic line. */
export function companyErrorText(err: unknown, t: (key: string) => string): string {
  if (err instanceof BffHttpError) {
    const code = errorCodeOf(err.detail);
    if (code) {
      const key = `company.error.${code}`;
      const text = t(key);
      if (text !== key) return text;
    }
  }
  return t("company.error.generic");
}
