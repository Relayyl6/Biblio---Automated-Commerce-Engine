import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, Link, useLocation } from "react-router-dom";
import { BarChart, Bar, XAxis, YAxis, Tooltip as ChartTooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Eye,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Moon,
  PauseCircle,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Tag,
  Users,
  XCircle,
} from "lucide-react";
import { adminApi, setAdminSessionToken, type AdminProfile } from "./adminApi";

function formatUsdMinor(minor: number): string {
  return `$${(Number(minor || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
}

function StatusBadge({ state }: { state: string }) {
  const s = String(state || "unknown").toLowerCase();
  const cfg =
    s === "connected" || s === "active" || s === "approved" || s === "success"
      ? { bg: "var(--success-soft)", color: "var(--success)", icon: CheckCircle2 }
      : s === "degraded" || s === "reconnecting" || s === "pending_approval" || s === "pending"
        ? { bg: "var(--warning-soft)", color: "var(--warning)", icon: AlertTriangle }
        : s === "paused"
          ? { bg: "var(--info-soft)", color: "var(--info)", icon: PauseCircle }
          : { bg: "var(--danger-soft)", color: "var(--danger)", icon: XCircle };
  const Icon = cfg.icon;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "2px 8px",
        borderRadius: "var(--radius-sm)",
        background: cfg.bg,
        color: cfg.color,
        fontWeight: 600,
        fontSize: 12,
      }}
    >
      <Icon size={13} />
      <span>{s}</span>
    </span>
  );
}

export function App() {
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={
            admin ? (
              <Navigate to="/" replace />
            ) : (
              <LoginView onLogin={setAdmin} />
            )
          }
        />
        <Route
          path="/*"
          element={
            !admin ? (
              <Navigate to="/login" replace />
            ) : admin.mustChangePassword ? (
              <ForcePasswordChangeView onDone={(nextAdmin) => setAdmin(nextAdmin)} />
            ) : admin.requiresTwoFactorSetup && !admin.twoFactorEnabled ? (
              <MandatoryTotpSetupView onDone={(nextAdmin) => setAdmin(nextAdmin)} />
            ) : (
              <PortalShell
                admin={admin}
                dark={dark}
                onToggleDark={() => setDark((d) => !d)}
                onLogout={async () => {
                  await adminApi.logout().catch(() => {});
                  setAdminSessionToken(null);
                  setAdmin(null);
                }}
              />
            )
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

function LoginView({ onLogin }: { onLogin: (a: AdminProfile) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await adminApi.login({
        email,
        password,
        totpCode: needsTotp && !useRecovery ? totpCode : undefined,
        recoveryCode: needsTotp && useRecovery ? totpCode : undefined,
      });
      setAdminSessionToken(res.sessionToken);
      onLogin(res.admin);
    } catch (err: any) {
      if (err?.code === "TOTP_REQUIRED") setNeedsTotp(true);
      setError(err?.message || "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <form onSubmit={submit} className="panel" style={{ width: "100%", maxWidth: 420, padding: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
          <ShieldCheck size={24} color="var(--primary)" />
          <h1 style={{ margin: 0, fontSize: 20 }}>Biblo Admin Portal</h1>
        </div>
        <p style={{ color: "var(--text-muted)", marginTop: 0 }}>
          Closed control plane · Seeded super admin + 2FA enforced
        </p>
        {error && (
          <div style={{ background: "var(--danger-soft)", color: "var(--danger)", padding: 10, borderRadius: 8, marginBottom: 12 }}>
            {error}
          </div>
        )}
        <label style={{ display: "block", marginBottom: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Admin Email</div>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label style={{ display: "block", marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Password</div>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {needsTotp && (
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", marginBottom: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                {useRecovery ? "Single-Use Recovery Code" : "6-Digit Authenticator Code"}
              </div>
              <input
                className="input mono"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder={useRecovery ? "A1B2C3D4" : "123456"}
                required
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setUseRecovery((v) => !v);
                setTotpCode("");
              }}
              style={{ background: "none", border: "none", color: "var(--primary)", cursor: "pointer", padding: 0, fontSize: 12 }}
            >
              {useRecovery ? "Use authenticator app code instead" : "Lost authenticator? Use a single-use recovery code"}
            </button>
          </div>
        )}
        <button className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
          <Lock size={14} />
          <span>{busy ? "Signing in..." : "Sign in"}</span>
        </button>
      </form>
    </div>
  );
}

function ForcePasswordChangeView({ onDone }: { onDone: (a: AdminProfile) => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <div className="panel" style={{ maxWidth: 420, width: "100%", padding: 24 }}>
        <h2 style={{ marginTop: 0 }}>Change Initial Password</h2>
        <p style={{ color: "var(--text-muted)" }}>Minimum 12 characters; revokes temporary seed credentials.</p>
        {err && <p style={{ color: "var(--danger)" }}>{err}</p>}
        <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New strong passphrase (12+ chars)" style={{ marginBottom: 12 }} />
        <button
          className="btn btn-primary"
          onClick={async () => {
            try {
              await adminApi.changePassword(pw);
              const { admin } = await adminApi.me();
              onDone(admin);
            } catch (e: any) {
              setErr(e?.message || "Failed to update password");
            }
          }}
        >
          Update Password
        </button>
      </div>
    </div>
  );
}

function MandatoryTotpSetupView({ onDone }: { onDone: (a: AdminProfile) => void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    adminApi.setupTotp().then((r) => setSecret(r.manualSecret)).catch((e) => setErr(e?.message));
  }, []);

  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <div className="panel" style={{ maxWidth: 440, width: "100%", padding: 24 }}>
        <h2 style={{ marginTop: 0 }}>Mandatory 2FA Setup</h2>
        {recoveryCodes ? (
          <div>
            <p style={{ color: "var(--warning)", fontWeight: 600 }}>
              Save these single-use recovery codes somewhere safe now. They will not be shown again:
            </p>
            <div className="mono panel" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, background: "var(--surface-raised)" }}>
              {recoveryCodes.map((rc) => (
                <div key={rc}>{rc}</div>
              ))}
            </div>
            <button
              className="btn btn-primary"
              style={{ marginTop: 12 }}
              onClick={async () => {
                const { admin } = await adminApi.me();
                onDone(admin);
              }}
            >
              I Saved My Recovery Codes
            </button>
          </div>
        ) : (
          <>
            <p style={{ color: "var(--text-muted)" }}>Add this TOTP secret to your authenticator app, then enter the 6-digit code:</p>
            {secret && <div className="mono panel" style={{ background: "var(--surface-raised)" }}>{secret}</div>}
            {err && <p style={{ color: "var(--danger)" }}>{err}</p>}
            <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" style={{ marginBottom: 12 }} />
            <button
              className="btn btn-primary"
              onClick={async () => {
                try {
                  const res = await adminApi.confirmTotp(code);
                  setRecoveryCodes(res.recoveryCodes || []);
                } catch (e: any) {
                  setErr(e?.message || "Verification failed");
                }
              }}
            >
              <KeyRound size={14} /> Enable 2FA & Generate Recovery Codes
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const NAV_GROUPS = [
  {
    label: "Operate",
    items: [
      { to: "/", title: "Overview", icon: Activity },
      { to: "/connections", title: "Connections Health", icon: RefreshCw },
    ],
  },
  {
    label: "Customers",
    items: [
      { to: "/merchants", title: "Merchants 360", icon: Users },
      { to: "/interactions", title: "Interactions", icon: Eye },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/pricing", title: "Pricing & Price Book", icon: Tag },
      { to: "/revenue", title: "Revenue (MRR / ARR)", icon: DollarSign },
      { to: "/costs", title: "Costs & Free-Tier Watch", icon: CreditCard },
    ],
  },
  {
    label: "Grow",
    items: [
      { to: "/campaigns", title: "Mass Email & Promos", icon: Mail },
      { to: "/telemetry", title: "Telemetry", icon: Activity },
    ],
  },
  {
    label: "Control",
    items: [
      { to: "/settings", title: "Platform Settings", icon: Settings },
      { to: "/admins", title: "Staff & Approvals", icon: ShieldCheck },
      { to: "/audit", title: "Audit Log", icon: FileText },
    ],
  },
];

function PortalShell({
  admin,
  dark,
  onToggleDark,
  onLogout,
}: {
  admin: AdminProfile;
  dark: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
}) {
  const loc = useLocation();
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 6px" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Biblo Admin</div>
            <div style={{ color: "var(--text-muted)", fontSize: 12 }}>{admin.email}</div>
          </div>
          <button className="btn" onClick={onToggleDark} aria-label="Toggle color theme" style={{ padding: 6 }}>
            {dark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>

        {NAV_GROUPS.map((g) => (
          <div key={g.label}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", padding: "4px 8px" }}>
              {g.label}
            </div>
            {g.items.map((item) => {
              const active = loc.pathname === item.to;
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 8,
                    textDecoration: "none",
                    color: active ? "var(--primary)" : "var(--text)",
                    background: active ? "var(--primary-soft)" : "transparent",
                    fontWeight: active ? 600 : 500,
                    fontSize: 13,
                  }}
                >
                  <Icon size={15} />
                  <span>{item.title}</span>
                </Link>
              );
            })}
          </div>
        ))}

        <div style={{ marginTop: "auto" }}>
          <button className="btn btn-danger" style={{ width: "100%", justifyContent: "center" }} onClick={onLogout}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>

      <main className="admin-main">
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/connections" element={<ConnectionsPage />} />
          <Route path="/merchants" element={<MerchantsPage />} />
          <Route path="/interactions" element={<InteractionsPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/revenue" element={<RevenuePage />} />
          <Route path="/costs" element={<CostsPage />} />
          <Route path="/campaigns" element={<CampaignsPage />} />
          <Route path="/telemetry" element={<TelemetryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/admins" element={<AdminsAndApprovalsPage />} />
          <Route path="/audit" element={<AuditPage />} />
        </Routes>
      </main>
    </div>
  );
}

function OverviewPage() {
  const [rev, setRev] = useState<any>(null);
  const [conn, setConn] = useState<any>(null);
  const [costs, setCosts] = useState<any>(null);

  useEffect(() => {
    adminApi.revenueSummary().then(setRev).catch(() => {});
    adminApi.connectionsHealth().then(setConn).catch(() => {});
    adminApi.costsSummary().then(setCosts).catch(() => {});
  }, []);

  const m = rev?.metrics;
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Operate Overview</h1>
      <div className="kpi-grid">
        <div className="panel">
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>MRR (Biblo Revenue)</div>
          <div className="tabular" style={{ fontSize: 24, fontWeight: 700 }}>{m ? formatUsdMinor(m.mrrMinor) : "—"}</div>
        </div>
        <div className="panel">
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>ARR</div>
          <div className="tabular" style={{ fontSize: 24, fontWeight: 700 }}>{m ? formatUsdMinor(m.arrMinor) : "—"}</div>
        </div>
        <div className="panel">
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Connected / Degraded / Disconnected</div>
          <div className="tabular" style={{ fontSize: 22, fontWeight: 700 }}>
            {conn ? `${conn.counts.connected} / ${conn.counts.degraded} / ${conn.counts.disconnected}` : "—"}
          </div>
        </div>
        <div className="panel">
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Free-Tier Cost Watch (MTD)</div>
          <div className="tabular" style={{ fontSize: 22, fontWeight: 700 }}>
            ${Number(costs?.freeTierWatch?.free_tier_cost_usd ?? 0).toFixed(4)} USD
          </div>
        </div>
      </div>
    </div>
  );
}

function ConnectionsPage() {
  const [data, setData] = useState<{ counts: Record<string, number>; sessions: any[] } | null>(null);
  const load = () => adminApi.connectionsHealth().then(setData).catch(() => {});
  useEffect(() => { load(); }, []);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Connections Health</h1>
        <button className="btn" onClick={() => adminApi.sendTestAlert().then(() => load())}>Send Test Alert</button>
      </div>
      {data && (
        <div className="kpi-grid">
          {["connected", "degraded", "disconnected", "paused", "reconnecting"].map((k) => (
            <div className="panel" key={k}>
              <StatusBadge state={k} />
              <div className="tabular" style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>{data.counts[k] ?? 0}</div>
            </div>
          ))}
        </div>
      )}
      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Merchant</th>
              <th>Mode</th>
              <th>State</th>
              <th>HB Age</th>
              <th>Reconnects</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {(data?.sessions || []).map((s) => (
              <tr key={s.merchant_id}>
                <td>{s.merchant_name}</td>
                <td>{s.connection_mode}</td>
                <td><StatusBadge state={s.computedState} /></td>
                <td className="tabular">{s.heartbeatAgeSeconds}s</td>
                <td className="tabular">{s.reconnect_count ?? 0}</td>
                <td>
                  <button
                    className="btn"
                    onClick={() => adminApi.controlConnection(s.merchant_id, s.computedState === "paused" ? "resume" : "pause", "Ops review").then(load)}
                  >
                    {s.computedState === "paused" ? "Resume" : "Pause"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MerchantsPage() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { adminApi.merchants().then((r) => setRows(r.merchants)).catch(() => {}); }, []);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ marginTop: 0 }}>Merchants Directory</h1>
        <a className="btn" href={adminApi.exportCsvUrl("merchants")} target="_blank" rel="noreferrer">
          Download CSV
        </a>
      </div>
      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr><th>Business</th><th>Tier</th><th>Session</th><th>City</th><th>Language</th><th>AI Cost MTD</th></tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td><strong>{m.name}</strong><div className="mono">{m.id}</div></td>
                <td>{m.subscription_tier}</td>
                <td><StatusBadge state={m.session_status || "disconnected"} /></td>
                <td>{m.city_area || "—"}</td>
                <td>{m.preferred_language}</td>
                <td className="tabular">${Number(m.ai_cost_month_usd || 0).toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InteractionsPage() {
  const [merchants, setMerchants] = useState<any[]>([]);
  const [merchantId, setMerchantId] = useState("");
  const [reasonCode, setReasonCode] = useState("support");
  const [note, setNote] = useState("");
  const [threads, setThreads] = useState<{ watermark: string; traces: any[]; leadMessages: any[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    adminApi.merchants().then((r) => {
      const list = r.merchants || [];
      setMerchants(list);
      if (list[0]?.id) setMerchantId(list[0].id);
    }).catch(() => {});
  }, []);

  const inspect = async () => {
    setErr(null);
    if (!merchantId.trim()) {
      setErr("Select a merchant account first.");
      return;
    }
    if (note.trim().length < 4) {
      setErr("Enter an inspection reason note (at least 4 characters).");
      return;
    }
    try {
      const { grant } = await adminApi.requestInteractionGrant(merchantId, reasonCode, note);
      const data = await adminApi.fetchRedactedThreads(merchantId, grant.id);
      setThreads(data);
    } catch (e: any) {
      setErr(e?.message || "Failed to acquire grant");
    }
  };

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Controlled Interaction Inspection (§9)</h1>
      <p style={{ color: "var(--text-muted)" }}>Requires 2FA + logged reason for a 30-minute grant. Shopper PII is redacted automatically.</p>
      <div className="panel" style={{ display: "grid", gap: 10, maxWidth: 560 }}>
        {merchants.length > 0 ? (
          <select className="input" value={merchantId} onChange={(e) => setMerchantId(e.target.value)}>
            {merchants.map((m) => (
              <option key={m.id} value={m.id}>{m.name} ({m.id.slice(0, 8)}…)</option>
            ))}
          </select>
        ) : (
          <input className="input mono" value={merchantId} onChange={(e) => setMerchantId(e.target.value)} placeholder="Merchant UUID" />
        )}
        <select className="input" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
          <option value="support">Support</option>
          <option value="abuse">Abuse investigation</option>
          <option value="quality">Quality review</option>
          <option value="dispute">Dispute</option>
          <option value="security">Security</option>
        </select>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Access reason note" />
        <button className="btn btn-primary" onClick={inspect}>Request 30-min Grant & Inspect (Redacted)</button>
        {err && <div style={{ color: "var(--danger)" }}>{err}</div>}
      </div>
      {threads && (
        <div className="panel">
          <div className="mono" style={{ color: "var(--warning)", marginBottom: 8 }}>{threads.watermark}</div>
          <h3>Recent Lead Messages ({threads.leadMessages.length})</h3>
          {threads.leadMessages.map((m) => (
            <div key={m.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
              <strong>{m.channel} · {m.direction}</strong>
              <div>{m.body_text}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PricingPage() {
  const [cat, setCat] = useState<any>(null);
  const [billing, setBilling] = useState<any>(null);
  const [recon, setRecon] = useState<any>(null);
  const [dunningNotice, setDunningNotice] = useState<string | null>(null);
  const load = () => {
    adminApi.pricingCatalogue().then(setCat).catch(() => {});
    adminApi.billingInvoices().then(setBilling).catch(() => {});
    adminApi.reconciliation().then(setRecon).catch(() => {});
  };
  useEffect(() => { load(); }, []);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h1 style={{ marginTop: 0 }}>Pricing, Billing, Invoices & Reconciliation (§6)</h1>
        <button
          className="btn btn-primary"
          onClick={() =>
            adminApi.runDunning().then((r) => {
              setDunningNotice(
                `Checked ${r.result.checked} subs • retried ${r.result.retried} • downgraded ${r.result.downgradedToStarter} • price notices ${r.result.priceChangeNoticesDue}`,
              );
              load();
            })
          }
        >
          Run Dunning Sweep
        </button>
      </div>
      {dunningNotice && <div className="panel" style={{ color: "var(--success)" }}>{dunningNotice}</div>}
      <div className="panel" style={{ overflowX: "auto" }}>
        <h3>Price Book Versions (USD $8.99/mo · $100/yr + Local Currencies)</h3>
        <table className="data-table">
          <thead><tr><th>Plan</th><th>Currency</th><th>Interval</th><th>Amount (minor units)</th><th>Ver</th></tr></thead>
          <tbody>
            {(cat?.priceBook || []).map((row: any) => (
              <tr key={row.id}>
                <td>{row.plan_name}</td>
                <td>{row.currency}</td>
                <td>{row.billing_interval}</td>
                <td className="tabular">{row.amount_minor}</td>
                <td className="tabular">v{row.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel" style={{ overflowX: "auto" }}>
        <h3>Plan Allowances & Cap Behaviors</h3>
        <table className="data-table">
          <thead><tr><th>Plan</th><th>Meter</th><th>Monthly Allowance</th><th>At Limit</th></tr></thead>
          <tbody>
            {(cat?.allowances || []).map((a: any, idx: number) => (
              <tr key={`${a.plan_id}-${a.meter_code}-${idx}`}>
                <td>{a.plan_code}</td>
                <td>{a.meter_name}</td>
                <td className="tabular">{a.amount}</td>
                <td>{a.cap_behavior}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel" style={{ overflowX: "auto" }}>
        <h3>Invoices, Credit Notes & Reconciliation ({recon?.mismatches?.length ?? 0} mismatches)</h3>
        <table className="data-table">
          <thead><tr><th>Invoice</th><th>Merchant</th><th>Currency</th><th>Total (minor)</th><th>Status</th><th>Document</th></tr></thead>
          <tbody>
            {(billing?.invoices || []).map((inv: any) => (
              <tr key={inv.id}>
                <td className="mono">{inv.invoice_number}</td>
                <td>{inv.merchant_name || inv.merchant_id}</td>
                <td>{inv.currency}</td>
                <td className="tabular">{inv.total_minor}</td>
                <td><StatusBadge state={inv.status} /></td>
                <td>
                  <a className="btn" href={adminApi.invoiceDocumentUrl(inv.id)} target="_blank" rel="noreferrer">
                    PNG Invoice
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RevenuePage() {
  const [rev, setRev] = useState<any>(null);
  useEffect(() => { adminApi.revenueSummary().then(setRev).catch(() => {}); }, []);
  const m = rev?.metrics;
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Revenue Analytics & Metric Definitions (§10)</h1>
      {m && (
        <div className="kpi-grid">
          <div className="panel"><div>MRR</div><strong className="tabular" style={{ fontSize: 22 }}>{formatUsdMinor(m.mrrMinor)}</strong></div>
          <div className="panel"><div>ARR</div><strong className="tabular" style={{ fontSize: 22 }}>{formatUsdMinor(m.arrMinor)}</strong></div>
          <div className="panel"><div>ARPA</div><strong className="tabular" style={{ fontSize: 22 }}>{formatUsdMinor(m.arpaMinor)}</strong></div>
          <div className="panel"><div>Paying / Starter</div><strong className="tabular" style={{ fontSize: 22 }}>{m.payingMerchants} / {m.starterMerchants}</strong></div>
        </div>
      )}
      <div className="panel">
        <h3>Metric Definitions (from Backend Authority)</h3>
        <table className="data-table">
          <thead><tr><th>Code</th><th>Formula</th><th>Notes</th></tr></thead>
          <tbody>
            {(rev?.definitions || []).map((d: any) => (
              <tr key={`${d.code}-${d.version}`}>
                <td className="mono">{d.code} v{d.version}</td>
                <td>{d.formula}</td>
                <td style={{ color: "var(--text-muted)" }}>{d.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CostsPage() {
  const [costs, setCosts] = useState<any>(null);
  useEffect(() => { adminApi.costsSummary().then(setCosts).catch(() => {}); }, []);
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>AI Costs & Free-Tier Cost Watch (§12)</h1>
      <div className="panel" style={{ height: 280 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={costs?.byFeature || []}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="feature" />
            <YAxis />
            <ChartTooltip />
            <Bar dataKey="cost_usd" fill="var(--primary)" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="panel" style={{ overflowX: "auto" }}>
        <h3>Spend by Model</h3>
        <table className="data-table">
          <thead><tr><th>Model</th><th>Provider</th><th>Calls</th><th>Input</th><th>Output</th><th>Cost USD</th></tr></thead>
          <tbody>
            {(costs?.byModel || []).map((r: any) => (
              <tr key={`${r.model_id}-${r.provider}`}>
                <td className="mono">{r.model_id}</td>
                <td>{r.provider}</td>
                <td className="tabular">{r.calls}</td>
                <td className="tabular">{r.input_tokens}</td>
                <td className="tabular">{r.output_tokens}</td>
                <td className="tabular">${Number(r.cost_usd || 0).toFixed(6)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [senderHealth, setSenderHealth] = useState<any>(null);
  const [subject, setSubject] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [recipientCount, setRecipientCount] = useState("250");
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const load = () => {
    adminApi.campaigns().then((r) => setCampaigns(r.campaigns)).catch(() => {});
    adminApi.senderHealth().then(setSenderHealth).catch(() => {});
    adminApi.announcements().then((r) => setAnnouncements(r.announcements)).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ marginTop: 0 }}>Mass Email (Brevo/Mailjet) & Announcements (§13–14)</h1>
        <a className="btn" href={adminApi.exportCsvUrl("campaigns")} target="_blank" rel="noreferrer">
          Download Campaigns CSV
        </a>
      </div>
      {senderHealth && (
        <div className="panel" style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
          <strong>Sender Health ({senderHealth.domain}):</strong>
          <StatusBadge state={senderHealth.spfConfigured ? "connected" : "disconnected"} /> <span>SPF</span>
          <StatusBadge state={senderHealth.dkimConfigured ? "connected" : "disconnected"} /> <span>DKIM</span>
          <StatusBadge state={senderHealth.dmarcConfigured ? "connected" : "disconnected"} /> <span>DMARC</span>
        </div>
      )}
      <div className="panel" style={{ display: "grid", gap: 10, maxWidth: 560 }}>
        <h3 style={{ margin: 0 }}>Compose Email Campaign (&gt;200 Requires Approval)</h3>
        <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />
        <textarea className="input" rows={4} value={bodyText} onChange={(e) => setBodyText(e.target.value)} placeholder="Campaign body (service or marketing)" />
        <input className="input tabular" type="number" value={recipientCount} onChange={(e) => setRecipientCount(e.target.value)} />
        <button
          className="btn btn-primary"
          onClick={() =>
            adminApi.createCampaign({ kind: "marketing", subject, bodyText, recipientCount: Number(recipientCount) || 1 }).then(() => {
              setSubject("");
              setBodyText("");
              load();
            })
          }
        >
          Queue Campaign
        </button>
      </div>
      <div className="panel">
        <table className="data-table">
          <thead><tr><th>Subject</th><th>Kind</th><th>Sent / Target</th><th>Status</th><th>Controls</th></tr></thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.id}>
                <td>{c.subject}</td>
                <td>{c.kind}</td>
                <td className="tabular">{c.sent_count || 0} / {c.recipient_count}</td>
                <td><StatusBadge state={c.status} /></td>
                <td style={{ display: "flex", gap: 6 }}>
                  <button className="btn" onClick={() => adminApi.dispatchCampaign(c.id).then(load)}>Send Batch</button>
                  <button className="btn" onClick={() => adminApi.controlCampaign(c.id, c.status === "paused" ? "resume" : "pause").then(load)}>
                    {c.status === "paused" ? "Resume" : "Pause"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel" style={{ display: "grid", gap: 10, maxWidth: 560 }}>
        <h3 style={{ margin: 0 }}>In-App Announcements & Changelog (§13.2)</h3>
        <input className="input" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Announcement title" />
        <textarea className="input" rows={2} value={annBody} onChange={(e) => setAnnBody(e.target.value)} placeholder="Announcement message for merchants" />
        <button
          className="btn btn-primary"
          onClick={() =>
            adminApi.createAnnouncement({ kind: "update", titleEn: annTitle, bodyEn: annBody, dismissible: true }).then(() => {
              setAnnTitle("");
              setAnnBody("");
              load();
            })
          }
        >
          Publish Live Announcement
        </button>
        {announcements.map((a) => (
          <div key={a.id} style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
            <strong>{a.title_by_lang?.en}</strong> <StatusBadge state={a.status} />
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>{a.body_by_lang?.en}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TelemetryPage() {
  const [events, setEvents] = useState<any[]>([]);
  useEffect(() => { adminApi.telemetrySummary().then((r) => setEvents(r.events)).catch(() => {}); }, []);
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>First-Party Telemetry (Zero-PII Allowlisted)</h1>
      <div className="panel">
        <table className="data-table">
          <thead><tr><th>Event</th><th>Count (30d)</th><th>Last Seen</th></tr></thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.event_name}>
                <td className="mono">{e.event_name}</td>
                <td className="tabular">{e.count}</td>
                <td>{new Date(e.last_seen).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SettingsPage() {
  const [data, setData] = useState<{ settings: any[]; history: any[] } | null>(null);
  const load = () => adminApi.settings().then(setData).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Platform Settings (30s Cached + Rollback History)</h1>
      <div className="panel">
        <table className="data-table">
          <thead><tr><th>Key</th><th>Group</th><th>Current Value</th><th>Ver</th></tr></thead>
          <tbody>
            {(data?.settings || []).map((s) => (
              <tr key={s.key}>
                <td className="mono">{s.key}</td>
                <td>{s.group_name}</td>
                <td className="mono">{JSON.stringify(s.value_json)}</td>
                <td className="tabular">v{s.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AdminsAndApprovalsPage() {
  const [staff, setStaff] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [review, setReview] = useState<any[]>([]);
  const load = () => {
    adminApi.staff().then((r) => setStaff(r.staff)).catch(() => {});
    adminApi.approvals().then((r) => setApprovals(r.requests)).catch(() => {});
    adminApi.sessions().then((r) => setSessions(r.sessions)).catch(() => {});
    adminApi.accessReview().then((r) => setReview(r.staff)).catch(() => {});
  };
  useEffect(() => { load(); }, []);
  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Admin Staff, Sessions, 2FA Access Review & Approvals</h1>
      <div className="panel">
        <h3>Pending & Recent Maker-Checker Requests</h3>
        <table className="data-table">
          <thead><tr><th>Type</th><th>Requester</th><th>Reason</th><th>Status</th><th>Decision</th></tr></thead>
          <tbody>
            {approvals.map((r) => (
              <tr key={r.id}>
                <td className="mono">{r.action_type}</td>
                <td>{r.requester_email || "service"}</td>
                <td>{r.reason}</td>
                <td><StatusBadge state={r.status} /></td>
                <td>
                  {r.status === "pending" && (
                    <button className="btn btn-primary" onClick={() => adminApi.decideApproval(r.id, "approved", "Verified").then(load)}>
                      Approve
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h3>Quarterly Access Review & 2FA Compliance (§16)</h3>
        <table className="data-table">
          <thead><tr><th>Email</th><th>Role</th><th>Permissions</th><th>2FA Compliant</th><th>Status</th></tr></thead>
          <tbody>
            {(review.length ? review : staff).map((s) => (
              <tr key={s.id}>
                <td>{s.email}</td>
                <td>{s.role}</td>
                <td className="tabular">{s.permissionCount ?? s.permissions?.length ?? 0}</td>
                <td><StatusBadge state={s.two_factor_enabled ? "approved" : "pending"} /></td>
                <td><StatusBadge state={s.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h3>Active Admin Sessions (Remote Revoke)</h3>
        <table className="data-table">
          <thead><tr><th>Admin</th><th>IP</th><th>Idle Expires</th><th>Revoke</th></tr></thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.session_prefix}>
                <td>{s.email}</td>
                <td className="mono">{s.ip_address || "—"}</td>
                <td>{new Date(s.idle_expires_at).toLocaleString()}</td>
                <td>
                  <button className="btn" onClick={() => adminApi.revokeSession(s.session_prefix).then(load)}>
                    Sign Out Session
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AuditPage() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { adminApi.auditLogs().then((r) => setLogs(r.logs)).catch(() => {}); }, []);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ marginTop: 0 }}>Append-Only Audit Log (§16)</h1>
        <a className="btn" href={adminApi.exportCsvUrl("audit")} target="_blank" rel="noreferrer">
          Export Audit CSV
        </a>
      </div>
      <div className="panel">
        <table className="data-table">
          <thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th><th>Outcome</th></tr></thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td>{new Date(l.created_at).toLocaleString()}</td>
                <td>{l.admin_email || "system"}</td>
                <td className="mono">{l.action}</td>
                <td className="mono">{l.target || "—"}</td>
                <td><StatusBadge state={l.outcome} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
