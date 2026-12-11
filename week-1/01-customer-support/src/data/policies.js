/**
 * Company policies supplied to the model as context on every request.
 * Kept separate from prompt code so support staff can update policy text
 * without touching the request handling.
 */
export const companyPolicies = Object.freeze([
  "Returns are accepted within seven days of delivery.",
  "Refunds take five to seven business days after approval.",
  "Damaged products are eligible for replacement after verification.",
  "Orders may be cancelled only before shipment.",
]);

export const SUPPORTED_TONES = Object.freeze(["professional", "friendly", "apologetic"]);

export const toneGuidance = Object.freeze({
  professional: "Courteous, clear and concise. Formal greeting and sign-off.",
  friendly: "Warm and conversational, still respectful and precise. No slang or emojis.",
  apologetic: "Open with a sincere apology for the inconvenience, acknowledge the frustration, then explain clearly.",
});
