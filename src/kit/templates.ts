import { NEW_TEMPLATE_PROFILE, OLD_TEMPLATE_PROFILE, type TemplateProfile } from "./template.js";

export const TEMPLATE_CHOICES = ["new", "old"] as const;
export type TemplateChoice = (typeof TEMPLATE_CHOICES)[number];

export function isTemplateChoice(value: unknown): value is TemplateChoice {
  return typeof value === "string" && (TEMPLATE_CHOICES as readonly string[]).includes(value);
}

type TemplateDefinition = {
  label: string;
  /** The Kit broadcast whose content is read as the pristine starting HTML for a new draft. */
  broadcastId: number;
  profile: TemplateProfile;
};

/**
 * Two wireframes (see CLAUDE.md): "new" is the untested draft kept as its own
 * standalone Kit broadcast (id 25943220) since it's never been sent. "old" is
 * the proven layout every real send has used — there's no separate pristine
 * copy of it in Kit, so the most recent completed send is reused as the
 * starting point (same as cloning last issue and editing over it).
 */
export const TEMPLATES: Record<TemplateChoice, TemplateDefinition> = {
  new: {
    label: "New — Dominant CTA",
    broadcastId: 25943220,
    profile: NEW_TEMPLATE_PROFILE,
  },
  old: {
    label: "Classic — Equal-Weight Articles",
    broadcastId: 25872784,
    profile: OLD_TEMPLATE_PROFILE,
  },
};

export const DEFAULT_TEMPLATE: TemplateChoice = "new";
