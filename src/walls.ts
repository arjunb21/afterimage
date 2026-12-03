/**
 * Recognising CAPTCHAs and login walls. Afterimage never tries to get past one: a widget behind a
 * wall is reported as "can't probe automatically", and a website source behind one as unreadable.
 */
import { extractHtml } from "./extract/html.ts";

export const CAPTCHA_TEXT = /\b(?:captcha|i'?m not a robot|ik ben geen robot|verify (?:that )?you(?:'re| are) (?:a )?human|bevestig dat je een mens bent)\b/i;
export const LOGIN_TEXT = /\b(?:log ?in|sign in|inloggen|aanmelden)\b.{0,40}\b(?:to|om|voor)\b.{0,20}\b(?:continue|chat|verder|chatten|gebruiken|use)\b/i;
const CHALLENGE_MARKUP = /class=["'][^"']*\b(?:g-recaptcha|h-captcha|cf-turnstile|cf-challenge)\b|challenges\.cloudflare\.com|\/cdn-cgi\/challenge-platform\//i;
const PASSWORD_INPUT = /<input\b[^>]*\btype\s*=\s*["']?password\b/i;

/**
 * Is this HTML page a wall rather than the content? Only short pages count, so a normal page with a
 * login box in its header, or an invisible CAPTCHA on its contact form, is still read.
 */
export function htmlWall(html: string): "CAPTCHA" | "login" | null {
  const text = extractHtml(html).map((r) => r.text).join(" ");
  if (text.length > 1500) return null;
  if (CHALLENGE_MARKUP.test(html) || CAPTCHA_TEXT.test(text)) return "CAPTCHA";
  if (PASSWORD_INPUT.test(html) || LOGIN_TEXT.test(text)) return "login";
  return null;
}
