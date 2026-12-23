// Synthetic job entry. There is deliberately no network transport here.
// The trusted scheduler supplies the private, worker-role RPC binding.
import { confirmation } from "./template.mjs";

export async function runPreview({ env, rpc, outbox, simulate = "accepted" }) {
  if (env.NOTE_DOTS_FAKE !== "enabled") return "off";
  if (env.RESEND_API_KEY) throw new Error("Unexpected mail provider configuration");
  if (!Array.isArray(outbox)) throw new Error("Synthetic outbox required");
  const ticket = await rpc("note_dots_mail_claim", {});
  if (!ticket) return "idle";
  const {eventId, leaseId, locale, template} = ticket;
  const identity = {event_id: eventId, lease_id: leaseId};
  async function finish(outcome) {
    const recorded = await rpc("note_dots_mail_settle", {
      ...identity, outcome, provider_ref: null,
    });
    return recorded ? outcome : "stale";
  }

  const payload = confirmation(template, locale);
  if (!payload) return finish("quarantine");
  // Recipient binding is stored separately in the private consent record.
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const current = await rpc("note_dots_mail_dispatch", {...identity, payload_hash: hash});
  if (!current) return "suppressed";
  if (current.eventId !== eventId || current.locale !== locale || current.template !== template ||
      typeof current.recipient !== "string" || !/^[^@\s]+@example\.test$/i.test(current.recipient)) {
    return finish("quarantine");
  }

  outbox.push({key: eventId, message: {...payload, to: current.recipient}});
  return finish(simulate);
}
