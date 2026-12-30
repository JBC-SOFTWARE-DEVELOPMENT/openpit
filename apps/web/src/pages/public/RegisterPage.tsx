/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle2, ExternalLink, Flag, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { QrCodeSvg } from "../../lib/qr.js";
import type {
  PublicFormSubmitResponse,
  PublicSignupForm,
  SignupFormFieldSpec,
} from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { ErrorBanner, LoadingState } from "../../components/ui.js";

function normalizeFields(raw: unknown): SignupFormFieldSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: SignupFormFieldSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== "string" || !obj.name.trim()) continue;
    out.push({
      name: obj.name.trim(),
      label: typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : obj.name.trim(),
      type:
        obj.type === "select" ||
        obj.type === "number" ||
        obj.type === "checkbox" ||
        obj.type === "textarea"
          ? obj.type
          : "text",
      required: Boolean(obj.required),
      placeholder: typeof obj.placeholder === "string" ? obj.placeholder : undefined,
      options: Array.isArray(obj.options)
        ? obj.options.filter((o): o is string => typeof o === "string")
        : undefined,
    });
  }
  return out;
}

export function RegisterPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { venue } = useVenue();

  const [form, setForm] = useState<PublicSignupForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<PublicFormSubmitResponse | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [organizationSlug, setOrganizationSlug] = useState("");
  const [passportId, setPassportId] = useState("");
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [sponsorOptIn, setSponsorOptIn] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void api.public
      .form(slug)
      .then((res) => {
        if (!active) return;
        setForm({
          ...res.form,
          fields: normalizeFields(res.form.fields),
        });
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Registration form not found");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";
  const safeVenueLogo = safeAssetUrl(venue.logoUrl);
  const safeFormImage = safeAssetUrl(form?.imageUrl);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSubmitError(null);

    if (!displayName.trim()) {
      setSubmitError("Please enter your display name.");
      return;
    }
    if (!waiverAccepted) {
      setSubmitError("You must read and accept the waiver before completing check-in.");
      return;
    }

    for (const field of form.fields) {
      if (!field.required) continue;
      const val = answers[field.name];
      if (field.type === "checkbox") {
        if (val !== true) {
          setSubmitError(`Please check the required field "${field.label}".`);
          return;
        }
      } else if (String(val ?? "").trim().length === 0) {
        setSubmitError(`Please complete the required field "${field.label}".`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await api.public.submitForm(form.slug, {
        displayName: displayName.trim(),
        ...(handle.trim() ? { handle: handle.trim() } : {}),
        email: email.trim() || null,
        phone: phone.trim() || null,
        passportId: passportId.trim() || null,
        ...(organizationSlug.trim() ? { organizationSlug: organizationSlug.trim() } : {}),
        waiverAccepted: true,
        waiverVersion: form.waiverVersion,
        answers,
        sponsorOptIn,
      });
      setConfirmation(res);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit check-in form.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10]">
        <LoadingState label="Loading check-in form..." />
      </div>
    );
  }

  if (error || !form) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10] p-6">
        <div className="op-panel w-full max-w-md space-y-4 p-6 text-center">
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Form Unavailable
          </h1>
          <ErrorBanner message={error ?? "This registration form is closed or does not exist."} />
          <Link
            to="/leaderboards"
            className="op-btn-secondary inline-flex rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
          >
            Browse Leaderboards
          </Link>
        </div>
      </div>
    );
  }

  // Zero-PII confirmation screen (never echo email, phone, or waiver text)
  if (confirmation) {
    const profilePath = `/drivers/${encodeURIComponent(confirmation.driver.publicId)}`;
    const profileUrl =
      typeof window !== "undefined" ? `${window.location.origin}${profilePath}` : profilePath;

    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10] p-4 sm:p-6">
        <div
          className="op-panel w-full max-w-md space-y-6 p-7 text-center"
          style={{ borderTop: `4px solid ${accentColor}` }}
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div>
            <div className="font-mono-num text-xs uppercase tracking-[0.2em] text-slate-400">
              {venue.name}
            </div>
            <h1 className="mt-1 font-display text-4xl font-bold uppercase tracking-wide text-white">
              You&apos;re Checked In
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Waiver v{confirmation.waiverVersion} recorded. Show this driver card at the desk or
              head to your rig.
            </p>
          </div>

          <div className="rounded-xl border border-[#273041] bg-[#0e1218] p-4 text-left">
            <div className="text-lg font-semibold text-white">
              {confirmation.driver.displayName}
            </div>
            <div className="font-mono-num text-xs text-slate-400">
              @{confirmation.driver.handle} • ID {confirmation.driver.publicId}
            </div>
            {confirmation.driver.passportId && (
              <div className="mt-2 inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono-num text-[11px] text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Passport: {confirmation.driver.passportId}
              </div>
            )}
          </div>

          <div className="flex justify-center">
            <QrCodeSvg value={profileUrl} size={148} />
          </div>

          <Link
            to={profilePath}
            className="op-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm uppercase tracking-wider"
          >
            <span>View Driver Card</span>
            <ExternalLink className="h-4 w-4" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="op-grid-bg min-h-screen bg-[#0a0c10] px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-lg space-y-5">
        <header className="flex items-center gap-3">
          {safeVenueLogo ? (
            <img
              src={safeVenueLogo}
              alt={venue.name}
              className="h-11 w-11 rounded-xl border border-[#273041] bg-[#12161e] object-contain p-1"
            />
          ) : (
            <div
              className="flex h-11 w-11 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: primaryColor }}
            >
              <Flag className="h-5 w-5" />
            </div>
          )}
          <div>
            <div className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-slate-400">
              {venue.name} • Driver Check-In
            </div>
            <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white leading-none">
              {form.title}
            </h1>
          </div>
        </header>

        <form
          noValidate
          onSubmit={(e) => void handleSubmit(e)}
          className="op-panel space-y-5 overflow-hidden"
          style={{ borderTop: `4px solid ${primaryColor}` }}
        >
          {safeFormImage && (
            <img
              src={safeFormImage}
              alt={form.title}
              className="h-40 w-full object-cover border-b border-[#273041]"
            />
          )}

          <div className="space-y-4 p-5">
            {form.intro && <p className="text-sm text-slate-300">{form.intro}</p>}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Display Name *
                </span>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="op-input"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Handle (Optional)
                </span>
                <input
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="arivera"
                  className="op-input"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Organization (Optional)
                </span>
                <input
                  type="text"
                  value={organizationSlug}
                  onChange={(e) => setOrganizationSlug(e.target.value)}
                  placeholder="miami-drift"
                  className="op-input"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Email (Private)
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="op-input"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Phone (Private)
                </span>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 305 555 0100"
                  className="op-input"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  OpenLaps Driver Passport ID (Optional)
                </span>
                <input
                  type="text"
                  value={passportId}
                  onChange={(e) => setPassportId(e.target.value)}
                  placeholder="ol_passport_..."
                  className="op-input"
                />
              </label>
            </div>

            {form.fields.length > 0 && (
              <div className="space-y-3 border-t border-[#273041] pt-4">
                {form.fields.map((field) => {
                  const val = answers[field.name];
                  if (field.type === "select" && field.options && field.options.length > 0) {
                    return (
                      <label key={field.name} className="block">
                        <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                          {field.label}
                          {field.required ? " *" : ""}
                        </span>
                        <select
                          required={field.required}
                          value={typeof val === "string" ? val : ""}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          className="op-input"
                        >
                          <option value="">Select...</option>
                          {field.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  if (field.type === "checkbox") {
                    return (
                      <label key={field.name} className="flex items-start gap-2.5 text-sm text-slate-200">
                        <input
                          type="checkbox"
                          checked={Boolean(val)}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.checked }))
                          }
                          className="mt-1 h-4 w-4 accent-[var(--op-primary)]"
                        />
                        <span>
                          {field.label}
                          {field.required ? " *" : ""}
                        </span>
                      </label>
                    );
                  }
                  if (field.type === "textarea") {
                    return (
                      <label key={field.name} className="block">
                        <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                          {field.label}
                          {field.required ? " *" : ""}
                        </span>
                        <textarea
                          rows={2}
                          required={field.required}
                          value={typeof val === "string" ? val : ""}
                          placeholder={field.placeholder}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          className="op-input"
                        />
                      </label>
                    );
                  }
                  return (
                    <label key={field.name} className="block">
                      <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                        {field.label}
                        {field.required ? " *" : ""}
                      </span>
                      <input
                        type={field.type === "number" ? "number" : "text"}
                        required={field.required}
                        placeholder={field.placeholder}
                        value={typeof val === "string" || typeof val === "number" ? String(val) : ""}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                        }
                        className="op-input"
                      />
                    </label>
                  );
                })}
              </div>
            )}

            {/* Exact Waiver Text */}
            <div className="space-y-3 border-t border-[#273041] pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Liability Waiver
                </span>
                <span className="font-mono-num text-[11px] text-slate-500">
                  Version {form.waiverVersion}
                </span>
              </div>
              <div className="max-h-36 overflow-y-auto rounded-lg border border-[#273041] bg-[#0b0e14] p-3 text-xs leading-relaxed text-slate-300">
                {form.waiverText}
              </div>

              <label className="flex items-start gap-2.5 text-sm text-slate-100">
                <input
                  type="checkbox"
                  checked={waiverAccepted}
                  onChange={(e) => setWaiverAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--op-primary)]"
                />
                <span>
                  I have read and accept waiver version {form.waiverVersion}.
                </span>
              </label>

              {form.sponsorName && (
                <label className="flex items-start gap-2.5 rounded-lg border border-[#273041] bg-[#0e1218] p-3 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={sponsorOptIn}
                    onChange={(e) => setSponsorOptIn(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--op-accent)]"
                  />
                  <span>
                    Optional: Share my check-in contact opt-in with event partner{" "}
                    <strong className="text-white">{form.sponsorName}</strong>.
                  </span>
                </label>
              )}
            </div>

            <ErrorBanner message={submitError} />

            <button
              type="submit"
              disabled={submitting}
              className="op-btn-primary w-full rounded-xl px-5 py-3.5 font-display text-2xl uppercase tracking-wider"
            >
              {submitting ? "Submitting..." : "Complete Check-In"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
