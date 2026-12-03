import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Camera,
  Mail,
  Lock,
  Trash2,
  Eye,
  EyeOff,
  Check,
  Smartphone,
  Laptop,
  Monitor,
  MapPin,
  Clock,
  X,
  AlertTriangle,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { historyBackLink } from "@/lib/navigation";
import { useAuth } from "@/lib/auth-store";
import { supabase } from "@/integrations/supabase/client";
import { deleteMyAccount } from "@/lib/account.functions";
import { emailConfirmationRedirect } from "@/lib/email-confirmation";
import { emailSecurityRequest } from "@/lib/email-security";
import { YwAvatar } from "@/components/yw/Avatar";
import { ProfilePhotoCropper } from "@/components/yw/ProfilePhotoCropper";
import { PasswordSecurityModal } from "@/components/yw/PasswordSecurityModal";
import { TwoFactorSetupModal } from "@/components/yw/TwoFactorSetupModal";
import {
  listActiveUserSessions,
  revokeOtherUserSessions,
  revokeUserSession,
  type ActiveUserSession,
} from "@/lib/session-security";
import { useMyProfile } from "@/lib/profile-data";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [{ title: "Account — YourWorld" }],
  }),
  component: AccountPage,
});

/* ══════════════════ SESSION DATA ══════════════════ */

type Session = {
  id: string;
  label: string;
  browser: string;
  os: string;
  location: string;
  ip: string;
  lastActive: string;
  isCurrent: boolean;
  kind: "phone" | "laptop" | "desktop";
};

type SessionGroup = {
  session: Session;
  sessionIds: string[];
  duplicateCount: number;
};

function sessionFromRow(row: ActiveUserSession): Session {
  const label = row.device_name || "Unknown device";
  const isPhone = /iphone|ipad|android/i.test(label);
  const isLaptop = /mac|windows|linux|chrome|edge|firefox|safari/i.test(label) && !isPhone;
  const lastActive = row.is_current
    ? "Active now"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(row.last_active_at));
  return {
    id: row.id,
    label,
    browser: "",
    os: "",
    location: row.location_city || "Location unavailable",
    ip: row.ip_address || "IP unavailable",
    lastActive,
    isCurrent: row.is_current,
    kind: isPhone ? "phone" : isLaptop ? "laptop" : "desktop",
  };
}

function groupSessions(sessions: Session[]): SessionGroup[] {
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    const key =
      session.ip === "IP unavailable"
        ? `session:${session.id}`
        : `${session.label.trim().toLowerCase()}|${session.ip.trim().toLowerCase()}`;
    const group = groups.get(key);
    if (group) group.push(session);
    else groups.set(key, [session]);
  }

  return Array.from(groups.values(), (group) => ({
    session:
      group.length > 1
        ? {
            ...(group.find((session) => session.isCurrent) ?? group[0]),
            label: `${(group.find((session) => session.isCurrent) ?? group[0]).label} (${group.length} sessions)`,
          }
        : group[0],
    sessionIds: group.filter((session) => !session.isCurrent).map((session) => session.id),
    duplicateCount: group.length - 1,
  }));
}

function normalizePhoneNumber(value: string) {
  return value.trim().replace(/[().\s-]/g, "");
}

/* ══════════════════ SMALL HELPERS ══════════════════ */

function DeviceIcon({ kind, className }: { kind: Session["kind"]; className?: string }) {
  const props = { className: cn("shrink-0", className), strokeWidth: 1.6 };
  if (kind === "phone") return <Smartphone {...props} />;
  if (kind === "laptop") return <Laptop {...props} />;
  return <Monitor {...props} />;
}

function Toggle({
  checked,
  onChange,
  accent,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  accent?: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-[28px] w-[48px] shrink-0 rounded-full transition-all duration-300 active:scale-95",
        checked
          ? (accent ?? "bg-primary")
          : "bg-[color-mix(in_oklab,var(--foreground)_15%,transparent)]",
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_4px_oklch(0_0_0/0.35)] transition-all duration-300",
          checked ? "left-[calc(100%-25px)]" : "left-[3px]",
        )}
      />
    </button>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block font-ui text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
      {children}
    </span>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  multiline,
  rows = 3,
  hint,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  multiline?: boolean;
  rows?: number;
  hint?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const [showPwd, setShowPwd] = useState(false);
  const resolvedType = type === "password" ? (showPwd ? "text" : "password") : type;
  const inputCls =
    "w-full rounded-[13px] bg-[color-mix(in_oklab,var(--foreground)_6%,transparent)] px-3.5 py-2.5 font-ui text-[14px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 focus:ring-[color-mix(in_oklab,var(--foreground)_22%,transparent)] transition-all duration-200 resize-none";

  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="relative">
        {multiline ? (
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            rows={rows}
            className={inputCls}
          />
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type={resolvedType}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={cn(inputCls, type === "password" && "pr-10")}
          />
        )}
        {type === "password" && (
          <button
            type="button"
            onClick={() => setShowPwd((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/50 transition-colors hover:text-muted-foreground"
          >
            {showPwd ? (
              <EyeOff className="h-4 w-4" strokeWidth={1.7} />
            ) : (
              <Eye className="h-4 w-4" strokeWidth={1.7} />
            )}
          </button>
        )}
      </div>
      {hint && (
        <p className="mt-1 font-ui text-[11px] text-muted-foreground/50">{hint}</p>
      )}
    </div>
  );
}

function Section({
  icon: Icon,
  title,
  children,
  danger,
}: {
  icon: React.ElementType;
  title: string;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <section className="animate-rise">
      <div className="mb-2.5 flex items-center gap-2 px-1">
        <span
          className={cn(
            "grid h-6 w-6 place-items-center rounded-[7px]",
            danger
              ? "bg-destructive/15 text-destructive"
              : "bg-[color-mix(in_oklab,var(--foreground)_9%,transparent)] text-foreground/70",
          )}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
        <span
          className={cn(
            "font-ui text-[12px] font-semibold uppercase tracking-[0.07em]",
            danger ? "text-destructive/80" : "text-muted-foreground/60",
          )}
        >
          {title}
        </span>
      </div>
      <div className="surface-card overflow-hidden rounded-[22px] px-4 py-4">
        {children}
      </div>
    </section>
  );
}

function Divider() {
  return <div className="hairline -mx-4 my-3.5 border-t" />;
}

function ActionRow({
  label,
  hint,
  onClick,
  danger,
}: {
  label: string;
  hint?: string;
  onClick?: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-between gap-3 text-left transition-colors duration-150 active:opacity-70",
        danger ? "text-destructive" : "text-foreground",
      )}
    >
      <span className="min-w-0">
        <span className="block font-ui text-[14px] font-medium">{label}</span>
        {hint && (
          <span className="block font-ui text-[12px] text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <ChevronRight
        className={cn(
          "h-4 w-4 shrink-0",
          danger ? "text-destructive/60" : "text-muted-foreground/40",
        )}
        strokeWidth={1.8}
      />
    </button>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  accent,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  accent?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block font-ui text-[14px] font-medium text-foreground">
          {label}
        </span>
        {hint && (
          <span className="block font-ui text-[12px] text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <Toggle checked={checked} onChange={onChange} accent={accent} />
    </div>
  );
}

/* function SocialIcon({ brand }: { brand: "facebook" | "instagram" | "snapchat" }) {
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
      <path d="M12.065.001c1.587.01 6.682.464 8.913 5.213.698 1.46.527 3.821.387 5.596-.035.458-.068.891-.085 1.291.264.13.697.27 1.404.27.498 0 1.035-.146 1.594-.439l.031-.016a.746.746 0 01.323-.085c.304 0 .612.206.612.549 0 .655-.991.996-1.272 1.073-.072.019-.162.039-.267.063-.71.162-1.993.462-2.381 1.722-.038.124-.049.24-.03.318.226.935 1.66 2.68 4.026 4.578.176.143.387.388.389.742.003.509-.38.96-.93 1.132-.354.112-.69.126-.909.126-.18 0-.302-.012-.322-.014-.52-.062-1.021-.325-1.612-.627-.824-.419-1.756-.895-3.018-.895-.18 0-.362.01-.543.03-.746.082-1.39.418-2.083.782-.966.507-2.057 1.08-3.784 1.08h-.001c-1.726 0-2.813-.573-3.778-1.08-.694-.363-1.339-.7-2.086-.782a5.647 5.647 0 00-.543-.03c-1.266 0-2.202.477-3.028.896-.588.302-1.089.563-1.613.625-.018.002-.14.015-.32.015-.218 0-.556-.015-.91-.127-.553-.173-.934-.624-.93-1.134.002-.352.213-.598.389-.74 2.37-1.898 3.803-3.643 4.028-4.579.019-.076.009-.192-.03-.316-.389-1.261-1.672-1.56-2.382-1.723-.105-.024-.194-.043-.267-.063-.388-.105-1.272-.473-1.272-1.074 0-.343.308-.549.612-.549.098 0 .201.028.302.083l.052.019c.56.293 1.097.439 1.595.439.747 0 1.195-.26 1.412-.277-.018-.4-.05-.832-.084-1.29-.142-1.775-.312-4.136.385-5.597C5.264.463 10.378.01 11.966 0l.1-.001z" />
    </svg>
  );
}*/

/* ══════════════════ PASSWORD GATE DIALOG ══════════════════ */

type PendingAction =
  | { kind: "remove-one"; sessionIds: string[]; keepCurrent: boolean }
  | { kind: "remove-all" };

function PasswordGateDialog({
  open,
  pending,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  pending: PendingAction | null;
  onConfirm: (password: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [pwd, setPwd] = useState("");
  const [error, setError] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const isRemoveAll = pending?.kind === "remove-all";
  const duplicateSessionCount =
    pending?.kind === "remove-one" ? pending.sessionIds.length : 1;
  const isRemoveDuplicates =
    !isRemoveAll &&
    pending?.kind === "remove-one" &&
    (pending.keepCurrent || duplicateSessionCount > 1);

  async function handleConfirm() {
    if (submitting) return;
    if (pwd.length < 1) {
      setError("Please enter your password.");
      inputRef.current?.focus();
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      await onConfirm(pwd);
      setPwd("");
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Could not update sessions.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleCancel() {
    if (submitting) return;
    setPwd("");
    setError("");
    onCancel();
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleCancel()}>
      <DialogContent className="mx-auto max-w-sm rounded-[24px] border-0 bg-[color-mix(in_oklab,var(--card)_80%,transparent)] p-0 shadow-2xl backdrop-blur-3xl [&>button]:hidden">
        <DialogTitle className="sr-only">Confirm password</DialogTitle>
        <div className="px-6 pb-6 pt-6">
          <div className="mb-4 flex justify-center">
            <span className="grid h-14 w-14 place-items-center rounded-[18px] bg-amber-500/15">
              <ShieldCheck className="h-7 w-7 text-amber-400" strokeWidth={1.6} />
            </span>
          </div>

          <h2 className="text-center font-ui text-[17px] font-semibold text-foreground">
            {isRemoveAll
              ? "Log Out All Other Devices"
              : isRemoveDuplicates
                ? "Remove Duplicate Sessions"
                : "Remove Device"}
          </h2>
          <p className="mt-1.5 text-center font-ui text-[13px] leading-relaxed text-muted-foreground">
            {isRemoveAll
              ? "Enter your password to sign out of all other active sessions."
              : isRemoveDuplicates
                ? pending?.kind === "remove-one" && pending.keepCurrent
                  ? `Enter your password to sign out of ${duplicateSessionCount} duplicate session${duplicateSessionCount === 1 ? "" : "s"} and keep this device signed in.`
                  : `Enter your password to sign out of all ${duplicateSessionCount} sessions matching this device and IP.`
                : "Enter your password to remove this device from your account."}
          </p>

          <div className="mt-5">
            <div className="relative">
              <input
                ref={inputRef}
                type={showPwd ? "text" : "password"}
                value={pwd}
                onChange={(e) => { setPwd(e.target.value); setError(""); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleConfirm();
                }}
                placeholder="Enter your password"
                autoFocus
                className={cn(
                  "w-full rounded-[13px] bg-[color-mix(in_oklab,var(--foreground)_7%,transparent)] px-3.5 py-2.5 pr-10 font-ui text-[14px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 transition-all duration-200",
                  error
                    ? "ring-1 ring-destructive/60 focus:ring-destructive/60"
                    : "focus:ring-[color-mix(in_oklab,var(--foreground)_22%,transparent)]",
                )}
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/50"
              >
                {showPwd ? <EyeOff className="h-4 w-4" strokeWidth={1.7} /> : <Eye className="h-4 w-4" strokeWidth={1.7} />}
              </button>
            </div>
            {error && (
              <p className="mt-1.5 flex items-center gap-1.5 font-ui text-[12px] text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                {error}
              </p>
            )}
          </div>

          <div className="mt-5 flex gap-2.5">
            <button
                onClick={handleCancel}
                disabled={submitting}
              className="flex-1 rounded-[13px] bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)] py-2.5 font-ui text-[14px] font-medium text-foreground transition-all duration-150 active:scale-95"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleConfirm()}
              disabled={submitting}
              className={cn(
                "flex-1 rounded-[13px] py-2.5 font-ui text-[14px] font-semibold transition-all duration-150 active:scale-95",
                isRemoveAll
                  ? "bg-destructive text-destructive-foreground"
                  : "bg-primary text-primary-foreground",
              )}
              >
                {submitting ? "Working…" : isRemoveAll ? "Log Out All" : "Remove"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ══════════════════ ACTIVE SESSIONS SHEET ══════════════════ */

function ActiveSessionsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [removedId, setRemovedId] = useState<string | null>(null);

  const sessionGroups = groupSessions(sessions);
  const currentGroups = sessionGroups.filter((group) => group.session.isCurrent);
  const otherGroups = sessionGroups.filter((group) => !group.session.isCurrent);
  const displayedDeviceCount = sessionGroups.length;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    void listActiveUserSessions()
      .then((rows) => {
        if (alive) setSessions(rows.map(sessionFromRow));
      })
      .catch((error) => {
        if (alive) toast.error(error instanceof Error ? error.message : "Could not load active sessions");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  function requestRemoveOne(sessionIds: string[], keepCurrent = false) {
    setPending({ kind: "remove-one", sessionIds, keepCurrent });
    setPwdOpen(true);
  }

  function requestRemoveAll() {
    setPending({ kind: "remove-all" });
    setPwdOpen(true);
  }

  async function handleConfirm(password: string) {
    if (!pending) return;
    if (!user?.email) throw new Error("Your account email is unavailable.");

    const { error: passwordError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password,
    });
    if (passwordError) throw new Error("Current password is incorrect");

    if (pending.kind === "remove-one") {
      try {
        await Promise.all(pending.sessionIds.map((id) => revokeUserSession(id)));
      } catch (error) {
        const freshRows = await listActiveUserSessions().catch(() => null);
        if (freshRows) setSessions(freshRows.map(sessionFromRow));
        throw error;
      }
      setRemovedId(pending.sessionIds[0] ?? null);
      setSessions((prev) => prev.filter((session) => !pending.sessionIds.includes(session.id)));
      setTimeout(() => setRemovedId(null), 350);
      toast.success(
        pending.keepCurrent || pending.sessionIds.length > 1
          ? "Duplicate sessions removed"
          : "Device session removed",
      );
    } else {
      await revokeOtherUserSessions();
      setSessions((prev) => prev.filter((session) => session.isCurrent));
      toast.success("All other sessions were logged out");
    }
    setPwdOpen(false);
    setPending(null);
  }

  function handlePwdCancel() {
    if (loading) return;
    setPwdOpen(false);
    setPending(null);
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="rounded-t-[28px] border-0 bg-[color-mix(in_oklab,var(--card)_75%,transparent)] p-0 backdrop-blur-3xl [&>button]:hidden"
        >
          <SheetTitle className="sr-only">Active Sessions</SheetTitle>

          <div className="flex justify-center pt-3">
            <div className="h-1 w-10 rounded-full bg-[color-mix(in_oklab,var(--foreground)_18%,transparent)]" />
          </div>

          <div className="flex items-center justify-between px-5 pb-2 pt-3">
            <div>
              <h2 className="font-ui text-[17px] font-semibold text-foreground">
                Active Sessions
              </h2>
              <p className="font-ui text-[12px] text-muted-foreground">
                {loading
                  ? "Checking signed-in devices…"
                  : `${displayedDeviceCount} device${displayedDeviceCount !== 1 ? "s" : ""} signed in`}
              </p>
            </div>
            <button
              onClick={() => onOpenChange(false)}
              className="grid h-8 w-8 place-items-center rounded-full bg-[color-mix(in_oklab,var(--foreground)_9%,transparent)] transition-all active:scale-90"
            >
              <X className="h-4 w-4 text-muted-foreground" strokeWidth={2} />
            </button>
          </div>

          <div className="max-h-[60vh] overflow-y-auto pb-8">
            {otherGroups.length > 0 && (
              <div className="px-5 pb-3">
                <button
                  type="button"
                  onClick={requestRemoveAll}
                  className="flex w-full items-center justify-center gap-2 rounded-[13px] border border-destructive/30 bg-destructive/10 py-2.5 font-ui text-[13px] font-semibold text-destructive transition-colors hover:bg-destructive/15 active:scale-[0.98]"
                >
                  <X className="h-4 w-4" strokeWidth={2.2} />
                  Log Out All Other Devices
                </button>
              </div>
            )}

            {currentGroups.map(({ session, sessionIds, duplicateCount }) => (
              <div key={session.id} className="px-5 py-1">
                <p className="mb-2 font-ui text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/50">
                  This device
                </p>
                <SessionCard
                  session={session}
                  onRemove={sessionIds.length > 0 ? () => requestRemoveOne(sessionIds, true) : null}
                  isRemoving={sessionIds.includes(removedId ?? "")}
                  removeLabel={duplicateCount > 0 ? "Remove duplicates" : undefined}
                />
              </div>
            ))}

            {otherGroups.length > 0 && (
              <div className="px-5 pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-ui text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/50">
                    Other devices ({otherGroups.length})
                  </p>
                </div>
                <div className="space-y-2.5">
                  {otherGroups.map(({ session, sessionIds, duplicateCount }) => (
                    <SessionCard
                      key={sessionIds.join(":")}
                      session={session}
                      onRemove={() => requestRemoveOne(sessionIds)}
                      isRemoving={sessionIds.includes(removedId ?? "")}
                      removeLabel={duplicateCount > 0 ? "Remove group" : undefined}
                    />
                  ))}
                </div>
              </div>
            )}

            {otherGroups.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <ShieldCheck className="h-8 w-8 text-green-400/60" strokeWidth={1.4} />
                <p className="font-ui text-[13px] text-muted-foreground">
                  No other active sessions
                </p>
              </div>
            )}

          </div>
        </SheetContent>
      </Sheet>

      <PasswordGateDialog
        open={pwdOpen}
        pending={pending}
        onConfirm={handleConfirm}
        onCancel={handlePwdCancel}
      />
    </>
  );
}

function SessionCard({
  session,
  onRemove,
  isRemoving,
  removeLabel = "Remove",
}: {
  session: Session;
  onRemove: (() => void) | null;
  isRemoving: boolean;
  removeLabel?: string;
}) {
  return (
    <div
      className={cn(
        "surface-card flex items-start gap-3.5 rounded-[18px] px-4 py-3.5 transition-all duration-300",
        isRemoving && "scale-95 opacity-0",
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-[13px]",
          session.isCurrent
            ? "bg-primary/15 text-primary"
            : "bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)] text-foreground/60",
        )}
      >
        <DeviceIcon kind={session.kind} className="h-5 w-5" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-ui text-[14px] font-semibold text-foreground">
            {session.label}
          </p>
          {session.isCurrent && (
            <span className="shrink-0 rounded-full bg-green-500/20 px-2 py-0.5 font-ui text-[10px] font-semibold text-green-400">
              This device
            </span>
          )}
        </div>
        {(session.browser || session.os) && (
          <p className="font-ui text-[12px] text-muted-foreground">
            {[session.browser, session.os].filter(Boolean).join(" · ")}
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="flex items-center gap-1 font-ui text-[11px] text-muted-foreground/70">
            <MapPin className="h-3 w-3" strokeWidth={1.8} />
            {session.location} · {session.ip}
          </span>
          <span className="flex items-center gap-1 font-ui text-[11px] text-muted-foreground/70">
            <Clock className="h-3 w-3" strokeWidth={1.8} />
            {session.lastActive}
          </span>
        </div>
      </div>

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${removeLabel} ${session.label}`}
          className="mt-0.5 shrink-0 rounded-[10px] bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)] px-2.5 py-1.5 font-ui text-[11px] font-semibold text-muted-foreground/80 transition-all duration-150 hover:bg-destructive/15 hover:text-destructive active:scale-95"
        >
          {removeLabel}
        </button>
      )}
    </div>
  );
}

/* ══════════════════ MAIN PAGE ══════════════════ */

function AccountPage() {
  const { signOut, user } = useAuth();
  const { profile, avatarSrc, save } = useMyProfile();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const runDeleteAccount = useServerFn(deleteMyAccount);

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [phoneVerification, setPhoneVerification] = useState<string | null>(null);
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneOtpBusy, setPhoneOtpBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [twoFa, setTwoFa] = useState(false);
  const [saved, setSaved] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [twoFactorSetupOpen, setTwoFactorSetupOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const avatarPreviewRef = useRef<string | null>(null);

  useEffect(() => {
    setName(profile.display_name);
    setUsername(profile.username);
    setBio(profile.bio);
    setEmail(user?.email ?? "");
    setPhone(user?.phone ?? "");
  }, [profile, user]);

  useEffect(
    () => () => {
      if (avatarPreviewRef.current) URL.revokeObjectURL(avatarPreviewRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!user?.id) {
      setTwoFa(false);
      return;
    }
    let alive = true;
    void supabase
      .from("profiles")
      .select("two_factor_enabled")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          console.error("[account] Could not load 2FA setting", error);
          return;
        }
        setTwoFa(data?.two_factor_enabled === true);
      });
    return () => {
      alive = false;
    };
  }, [user?.id]);

  const handleTwoFactorToggle = async (nextValue: boolean) => {
    if (nextValue) {
      setTwoFactorSetupOpen(true);
      return;
    }
    if (!user?.id) return;
    try {
      await emailSecurityRequest({ op: "disable" }, true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not disable 2FA");
      return;
    }
    setTwoFa(false);
    toast.success("Two-factor authentication disabled");
  };

  const avatarUser = {
    id: profile.id,
    username: profile.username || "user",
    name: profile.display_name || profile.username || "YourWorld user",
    hue: 280,
  };

  const handleSave = async () => {
    if (saving) return;
    const nextEmail = email.trim().toLowerCase();
    const currentEmail = user?.email?.trim().toLowerCase() ?? "";
    const nextPhone = normalizePhoneNumber(phone);
    const currentPhone = normalizePhoneNumber(user?.phone ?? "");
    const emailChanged = nextEmail !== currentEmail;
    const phoneChanged = nextPhone !== currentPhone;

    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      toast.error("Enter a valid email address");
      return;
    }
    if (phoneChanged && !/^\+[1-9]\d{7,14}$/.test(nextPhone)) {
      toast.error("Enter a phone number with country code, such as +919876543210.");
      return;
    }

    setSaving(true);
    try {
      await save({
        name,
        username,
        bio,
        category: profile.category,
        normalCategories: profile.normal_categories,
        location: profile.location,
        website: profile.website,
        avatarFile: avatarFile ?? undefined,
      });

      if (emailChanged || phoneChanged) {
        const { error } = await supabase.auth.updateUser({
          ...(emailChanged ? { email: nextEmail } : {}),
          ...(phoneChanged ? { phone: nextPhone } : {}),
        }, emailChanged ? { emailRedirectTo: emailConfirmationRedirect() } : undefined);
        if (error) throw new Error(error.message);
        if (emailChanged) setEmail(nextEmail);
        if (phoneChanged) {
          setPhone(nextPhone);
          setPhoneOtp("");
          setPhoneVerification(nextPhone);
        }
        toast.success(
          emailChanged && phoneChanged
            ? "Confirm the email link and enter the SMS code to finish updating your contact details."
            : emailChanged
              ? "Check your new email and confirm the change."
              : "A verification code was sent to your new phone number.",
        );
      } else {
        toast.success("Account details saved");
      }

      setAvatarFile(null);
      setAvatarPreviewUrl(null);
      if (avatarPreviewRef.current) {
        URL.revokeObjectURL(avatarPreviewRef.current);
        avatarPreviewRef.current = null;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save account details");
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPhone = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!phoneVerification || phoneOtpBusy) return;
    const token = phoneOtp.replace(/\D/g, "");
    if (token.length !== 6) {
      toast.error("Enter the 6-digit verification code");
      return;
    }

    setPhoneOtpBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      phone: phoneVerification,
      token,
      type: "phone_change",
    });
    if (error) {
      setPhoneOtpBusy(false);
      toast.error("That verification code is invalid or expired");
      return;
    }
    const { data: userData, error: userError } = await supabase.auth.getUser();
    setPhoneOtpBusy(false);
    if (userError || !userData.user?.phone) {
      toast.error("The verified phone number could not be confirmed");
      return;
    }
    setPhone(userData.user.phone);
    setPhoneVerification(null);
    setPhoneOtp("");
    toast.success("Phone number updated");
  };

  const resendPhoneOtp = async () => {
    if (!phoneVerification || phoneOtpBusy) return;
    setPhoneOtpBusy(true);
    const { error } = await supabase.auth.updateUser({ phone: phoneVerification });
    setPhoneOtpBusy(false);
    if (error) {
      toast.error(error.message || "Could not resend the phone verification code");
      return;
    }
    toast.success("A new verification code was sent");
  };

  const handleDeleteAccount = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const session = sessionData.session;
      const hasAppleIdentity =
        session?.user.app_metadata.provider === "apple" ||
        session?.user.identities?.some((identity) => identity.provider === "apple") === true;
      const appleAuthorizationToken = hasAppleIdentity
        ? session?.provider_refresh_token || session?.provider_token || undefined
        : undefined;
      const result = await runDeleteAccount({
        data: {
          appleAuthorizationToken,
          appleTokenTypeHint: session?.provider_refresh_token
            ? "refresh_token"
            : "access_token",
        },
      });
      await queryClient.cancelQueries();
      queryClient.clear();
      await signOut("local");
      if (result.appleManualActionRequired) {
        toast.success("Your account has been deleted", {
          description:
            "To revoke Sign in with Apple access, remove YourWorld from your Apple ID sign-in settings.",
        });
      } else {
        toast.success("Your account has been deleted");
      }
      navigate({ to: "/auth", search: { redirect: undefined }, replace: true });
    } catch (error) {
      console.error("[account] delete request failed", error);
      setDeleting(false);
      toast.error(error instanceof Error ? error.message : "Could not delete your account");
    }
  };

  return (
    <main className="grain relative min-h-screen pb-28">
      <div aria-hidden className="ambient-canvas" />

      {/* ── header ── */}
      <header className="header-lux sticky top-0 z-40 flex h-14 items-center gap-3 px-4">
        <Link
          to="/settings"
          onClick={historyBackLink}
          aria-label="Back"
          className="icon-pill -ml-1 grid h-9 w-9 place-items-center rounded-full transition-all duration-200 active:scale-90"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2} />
        </Link>
        <h1 className="flex-1 font-ui text-[17px] font-semibold leading-none tracking-[-0.02em] text-foreground">
          Account Settings
        </h1>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-[10px] px-3.5 font-ui text-[13px] font-semibold transition-all duration-300 active:scale-95",
            saving
              ? "bg-primary/60 text-primary-foreground"
              : saved
              ? "bg-green-500/20 text-green-400"
              : "bg-primary text-primary-foreground",
          )}
        >
          {saving ? (
            <><Loader2 className="h-3.5 w-3.5 animate-spin" />Saving</>
          ) : saved ? (
            <><Check className="h-3.5 w-3.5" strokeWidth={2.5} />Saved</>
          ) : (
            "Save"
          )}
        </button>
      </header>

      <div className="space-y-5 px-4 pt-5">

        {/* ── avatar hero ── */}
        <div className="flex flex-col items-center pb-1 pt-2">
          <div className="relative">
            {avatarPreviewUrl || avatarSrc ? (
              <img src={avatarPreviewUrl || avatarSrc || ""} alt="" className="h-20 w-20 rounded-full object-cover" />
            ) : (
              <YwAvatar user={avatarUser} size={80} />
            )}
            <button
              type="button"
              aria-label="Change photo"
              onClick={() => avatarInputRef.current?.click()}
              disabled={saving}
              className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full bg-primary shadow-[0_2px_8px_oklch(0_0_0/0.5)] ring-2 ring-background transition-transform duration-200 active:scale-90"
            >
              <Camera className="h-3.5 w-3.5 text-primary-foreground" strokeWidth={2} />
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                if (!file.type.startsWith("image/")) {
                  toast.error("Choose an image for your profile photo");
                  return;
                }
                setAvatarCropFile(file);
              }}
            />
          </div>
          <p className="mt-3 font-ui text-[15px] font-semibold text-foreground">{name}</p>
          <p className="font-ui text-[13px] text-muted-foreground">@{username}</p>
        </div>

        {/* ── contact details ── */}
        <Section icon={Mail} title="Contact Details">
          <div className="space-y-3.5">
            <Field label="Email address" value={email} onChange={setEmail} type="email" placeholder="you@example.com" />
            <Field label="Phone number" value={phone} onChange={setPhone} type="tel" placeholder="+1 (000) 000-0000" />
          </div>
        </Section>

        {/* ── security ── */}
        <Section icon={Lock} title="Security">
          <ActionRow
            label="Change Password"
            hint="Verify with your current password or email"
            onClick={() => setPasswordOpen(true)}
          />
          <Divider />
          <ToggleRow
            label="Two-Factor Authentication"
            hint={twoFa ? "Enabled via email OTP" : "Add an extra layer of security"}
            checked={twoFa}
            onChange={(value) => void handleTwoFactorToggle(value)}
          />
          {twoFa && (
            <>
              <Divider />
              <ActionRow label="Manage 2FA Devices" hint="View paired authenticators" />
            </>
          )}
          <Divider />
          <ActionRow
            label="Active Sessions"
            hint="Review where you're signed in"
            onClick={() => setSessionsOpen(true)}
          />
        </Section>

        {/* ── danger zone ── */}
        <Section icon={Trash2} title="Danger Zone" danger>
          <div className="space-y-3">
            <p className="font-ui text-[13px] leading-relaxed text-muted-foreground">
              Once you delete your account, all your moments, posts, and data will be permanently removed. This action cannot be undone.
            </p>
            <button
              type="button"
              onClick={() => setDeleteOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-[13px] border border-destructive/30 bg-destructive/10 py-2.5 font-ui text-[14px] font-semibold text-destructive transition-all duration-200 hover:bg-destructive/15 active:scale-[0.98]"
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.8} />
              Delete My Account
            </button>
          </div>
        </Section>

      </div>

      {/* ── active sessions sheet ── */}
      <ActiveSessionsSheet open={sessionsOpen} onOpenChange={setSessionsOpen} />

      <PasswordSecurityModal
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        initialEmail={user?.email ?? email}
      />

      <TwoFactorSetupModal
        open={twoFactorSetupOpen}
        email={user?.email ?? email}
        onOpenChange={setTwoFactorSetupOpen}
        onEnabled={() => setTwoFa(true)}
      />

      <ProfilePhotoCropper
        open={Boolean(avatarCropFile)}
        file={avatarCropFile}
        onOpenChange={(open) => {
          if (!open) setAvatarCropFile(null);
        }}
        onComplete={({ file, previewUrl }) => {
          if (avatarPreviewRef.current) URL.revokeObjectURL(avatarPreviewRef.current);
          avatarPreviewRef.current = previewUrl;
          setAvatarPreviewUrl(previewUrl);
          setAvatarFile(file);
          setAvatarCropFile(null);
        }}
      />

      <Dialog
        open={Boolean(phoneVerification)}
        onOpenChange={(open) => {
          if (!phoneOtpBusy && !open) setPhoneVerification(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-none rounded-[22px] border-border bg-card sm:max-w-md">
          <DialogTitle className="font-ui text-[18px]">Verify phone number</DialogTitle>
          <p className="break-words font-ui text-[14px] leading-relaxed text-muted-foreground">
            Enter the 6-digit code sent to <span className="break-all text-foreground">{phoneVerification}</span>.
          </p>
          <form onSubmit={(event) => void handleVerifyPhone(event)} className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={phoneOtp}
              onChange={(event) => setPhoneOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              aria-label="6-digit phone verification code"
              required
              className="h-12 w-full rounded-[13px] border border-border bg-background px-3 text-center font-mono text-xl tracking-[0.4em] text-foreground"
            />
            <button
              type="submit"
              disabled={phoneOtpBusy || phoneOtp.length !== 6}
              className="w-full rounded-[13px] bg-primary py-3 font-ui text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {phoneOtpBusy ? "Verifying…" : "Verify phone"}
            </button>
          </form>
          <button
            type="button"
            onClick={() => void resendPhoneOtp()}
            disabled={phoneOtpBusy}
            className="w-full font-ui text-[13px] font-semibold text-primary disabled:opacity-50"
          >
            Resend code
          </button>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!deleting) setDeleteOpen(open);
        }}
      >
        <DialogContent className="max-w-[calc(100%-2rem)] rounded-[22px] border-destructive/20">
          <DialogTitle className="font-ui text-[18px]">Delete your account?</DialogTitle>
          <p className="font-ui text-[14px] leading-relaxed text-muted-foreground">
            Are you sure you want to delete your account? This action is permanent and will delete all your data.
          </p>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
              className="rounded-[12px] border border-border px-4 py-2.5 font-ui text-[14px] font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteAccount()}
              className="inline-flex items-center justify-center gap-2 rounded-[12px] bg-destructive px-4 py-2.5 font-ui text-[14px] font-semibold text-destructive-foreground transition-colors hover:bg-destructive/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              {deleting ? "Deleting…" : "Confirm Delete"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
