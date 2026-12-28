/** A film is made to be shared: files and values that look like secrets stay out of it. */
import { basename } from "@/platform/project";

const PRIVATE_FILE =
  /^(?:\.env(?:\..+)?|\.netrc|\.npmrc|\.pypirc|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)|credentials|.*\.(?:pem|key|p12|pfx|jks|keystore|tfvars|tfstate))$/i;
const ENV_TEMPLATE = /^\.env\.(?:example|sample|template|dist)$/i;

/** Tokens with a recognisable shape: OpenAI, Anthropic, GitHub, GitLab, Slack, AWS, Google, Stripe, JWT, PEM. */
const TOKEN =
  /\b(?:sk-[\w-]{16,}|[rsp]k_(?:live|test)_\w{10,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{10,}|A[KS]IA[0-9A-Z]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*)|-----BEGIN [A-Z ]*PRIVATE KEY-----.*/g;
/** `password = "…"`, `apiKey: '…'`: the quoted value of a name that says it is secret. */
const ASSIGNED =
  /((?:api[_-]?key|secret|password|passwd|token|private[_-]?key|access[_-]?key)[\w-]*["']?\s*[:=]\s*)(["'`])([^"'`\s]{6,})\2/gi;
/** The user name in a URL or a home folder. */
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi;
const HOME = /(\/(?:Users|home)\/|\b[A-Za-z]:[\\/]Users[\\/])[^\\/\s"'`:]+/g;

const MASK = "••••••••";

export function isPrivateFile(path: string): boolean {
  const name = basename(path);
  return PRIVATE_FILE.test(name) && !ENV_TEMPLATE.test(name);
}

export function redact(text: string): string {
  return text
    .replace(TOKEN, MASK)
    .replace(ASSIGNED, (_, name: string, quote: string) => `${name}${quote}${MASK}${quote}`)
    .replace(URL_PASSWORD, `$1${MASK}@`)
    .replace(HOME, "$1…");
}
