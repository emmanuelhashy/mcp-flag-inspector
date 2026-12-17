import { store } from "@demo/mcp-server";

export const dynamic = "force-dynamic";

type PageSearchParams = Record<string, string | string[] | undefined>;

const ENVIRONMENTS = ["production", "staging"] as const;
const STATES = ["enabled", "disabled"] as const;
const SEVERITIES = ["sev1", "sev2", "sev3"] as const;

type Environment = (typeof ENVIRONMENTS)[number];
type FlagState = (typeof STATES)[number];
type Severity = (typeof SEVERITIES)[number];

function readParam(params: PageSearchParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

function pick<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T | undefined {
  return allowed.find((item) => item === value);
}

function formatUtc(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function href(params: {
  environment?: string;
  state?: string;
  severity?: string;
  anchor: string;
}): string {
  const search = new URLSearchParams();
  if (params.environment) search.set("environment", params.environment);
  if (params.state) search.set("state", params.state);
  if (params.severity) search.set("severity", params.severity);
  const query = search.toString();
  return `/${query ? `?${query}` : ""}#${params.anchor}`;
}

function classNames(...items: Array<string | false | undefined>): string {
  return items.filter(Boolean).join(" ");
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const params = await searchParams;
  const environment = pick(readParam(params, "environment"), ENVIRONMENTS);
  const state = pick(readParam(params, "state"), STATES);
  const severity = pick(readParam(params, "severity"), SEVERITIES);

  const [allFlags, allRunbooks, audit] = await Promise.all([
    store.listFlags(),
    store.listRunbooks(),
    store.listAudit(),
  ]);

  const flags = allFlags.filter((flag) => {
    if (environment && flag.environment !== environment) return false;
    if (state && flag.enabled !== (state === "enabled")) return false;
    return true;
  });

  const runbooks = allRunbooks.filter(
    (runbook) => !severity || runbook.severity === severity,
  );

  const enabledCount = allFlags.filter((flag) => flag.enabled).length;
  const averageRollout =
    allFlags.length === 0
      ? 0
      : Math.round(
          allFlags.reduce((sum, flag) => sum + flag.rolloutPercentage, 0) /
            allFlags.length,
        );
  const sev1Count = allRunbooks.filter(
    (runbook) => runbook.severity === "sev1",
  ).length;
  const latestChange = audit.at(-1);

  const base = { environment, state, severity };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">R</span>
          <div>
            <strong>Relay</strong>
            <span>Control plane</span>
          </div>
        </div>
        <nav className="nav" aria-label="Sections">
          <a className="nav-item active" href="#overview">
            Overview
          </a>
          <a className="nav-item" href="#flags">
            Feature flags
          </a>
          <a className="nav-item" href="#runbooks">
            Runbooks
          </a>
          <a className="nav-item" href="#audit">
            Audit log
          </a>
        </nav>
        <div className="sidebar-foot">
          <p>MCP endpoint</p>
          <code>/api/mcp</code>
          <div className="status">
            <span className="status-dot" />
            Streamable HTTP
          </div>
        </div>
      </aside>

      <div className="content">
        <header className="topbar" id="overview">
          <div>
            <p className="eyebrow">Engineering control plane</p>
            <h1>Production overview</h1>
            <p className="sub">
              Flags, runbooks and the change audit for the checkout and search
              stack.
            </p>
          </div>
          <div className="topbar-actions">
            <span className="environment-chip">
              {environment ?? "all environments"}
            </span>
            <a className="button" href="/">
              Refresh
            </a>
          </div>
        </header>

        <section className="kpis" aria-label="Key metrics">
          <div className="kpi">
            <p className="kpi-label">Feature flags</p>
            <div className="kpi-value">{allFlags.length}</div>
            <p className="kpi-note">{enabledCount} enabled</p>
          </div>
          <div className="kpi">
            <p className="kpi-label">Average rollout</p>
            <div className="kpi-value">{averageRollout}%</div>
            <p className="kpi-note">across all flags</p>
          </div>
          <div className="kpi">
            <p className="kpi-label">Sev1 runbooks</p>
            <div className="kpi-value">{sev1Count}</div>
            <p className="kpi-note">{allRunbooks.length} runbooks total</p>
          </div>
          <div className="kpi">
            <p className="kpi-label">Recorded changes</p>
            <div className="kpi-value">{audit.length}</div>
            <p className="kpi-note">
              {latestChange
                ? `last change ${formatUtc(latestChange.timestamp)}`
                : "no changes yet"}
            </p>
          </div>
        </section>

        <section className="section" id="flags">
          <div className="section-head">
            <h2>
              Feature flags <span className="count">{flags.length}</span>
            </h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div className="segmented" aria-label="Environment filter">
                <a
                  className={classNames(!environment && "active")}
                  href={href({ ...base, environment: undefined, anchor: "flags" })}
                >
                  All
                </a>
                {ENVIRONMENTS.map((item) => (
                  <a
                    key={item}
                    className={classNames(environment === item && "active")}
                    href={href({ ...base, environment: item, anchor: "flags" })}
                  >
                    {item === "production" ? "Production" : "Staging"}
                  </a>
                ))}
              </div>
              <div className="segmented" aria-label="State filter">
                <a
                  className={classNames(!state && "active")}
                  href={href({ ...base, state: undefined, anchor: "flags" })}
                >
                  All states
                </a>
                {STATES.map((item) => (
                  <a
                    key={item}
                    className={classNames(state === item && "active")}
                    href={href({ ...base, state: item, anchor: "flags" })}
                  >
                    {item === "enabled" ? "Enabled" : "Disabled"}
                  </a>
                ))}
              </div>
            </div>
          </div>

          {flags.length === 0 ? (
            <div className="empty">
              <strong>No flags match these filters</strong>
              Clear a filter to see more flags.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Flag</th>
                    <th>Environment</th>
                    <th>State</th>
                    <th>Rollout</th>
                    <th>Owner</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {flags.map((flag) => (
                    <tr key={flag.key}>
                      <td>
                        <div className="cell-title mono">{flag.key}</div>
                        <div className="cell-sub">{flag.description}</div>
                      </td>
                      <td className="nowrap">{flag.environment}</td>
                      <td>
                        <span
                          className={classNames(
                            "badge",
                            flag.enabled ? "badge-ok" : "badge-off",
                          )}
                        >
                          {flag.enabled ? "Enabled" : "Disabled"}
                        </span>
                      </td>
                      <td>
                        <div className="rollout">
                          <div className="rollout-track">
                            <div
                              className="rollout-fill"
                              style={{ width: `${flag.rolloutPercentage}%` }}
                            />
                          </div>
                          <span className="mono">{flag.rolloutPercentage}%</span>
                        </div>
                      </td>
                      <td className="nowrap">
                        <span className="owner">
                          <span className="avatar" aria-hidden="true">
                            {flag.ownerTeam.slice(0, 2)}
                          </span>
                          {flag.ownerTeam}
                        </span>
                      </td>
                      <td className="nowrap cell-sub">
                        {formatUtc(flag.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="section" id="runbooks">
          <div className="section-head">
            <h2>
              Incident runbooks <span className="count">{runbooks.length}</span>
            </h2>
            <div className="segmented" aria-label="Severity filter">
              <a
                className={classNames(!severity && "active")}
                href={href({ ...base, severity: undefined, anchor: "runbooks" })}
              >
                All
              </a>
              {SEVERITIES.map((item) => (
                <a
                  key={item}
                  className={classNames(severity === item && "active")}
                  href={href({ ...base, severity: item, anchor: "runbooks" })}
                >
                  {item}
                </a>
              ))}
            </div>
          </div>

          {runbooks.length === 0 ? (
            <div className="empty">
              <strong>No runbooks match this severity</strong>
              Pick another severity to see the rest.
            </div>
          ) : (
            <div className="runbook-grid">
              {runbooks.map((runbook) => (
                <article className="runbook" key={runbook.id}>
                  <div className="runbook-top">
                    <span className={`badge badge-${runbook.severity}`}>
                      {runbook.severity}
                    </span>
                    <span className="cell-sub mono">{runbook.id}</span>
                  </div>
                  <h3>{runbook.title}</h3>
                  <p className="meta">
                    {runbook.service}
                    {runbook.relatedFlagKey ? (
                      <>
                        {" · rollback flag "}
                        <span className="flag-link mono">
                          {runbook.relatedFlagKey}
                        </span>
                      </>
                    ) : null}
                  </p>
                  <ol>
                    {runbook.mitigationSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="section" id="audit">
          <div className="section-head">
            <h2>
              Audit log <span className="count">{audit.length}</span>
            </h2>
          </div>
          {audit.length === 0 ? (
            <div className="empty">
              <strong>No changes yet</strong>
              Call <code>set_flag_rollout</code> with a token that carries{" "}
              <code>flags:write</code> to create an entry.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Actor</th>
                    <th>Flag</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {[...audit].reverse().map((entry) => (
                    <tr key={`${entry.timestamp}-${entry.flagKey}`}>
                      <td className="nowrap cell-sub">
                        {formatUtc(entry.timestamp)}
                      </td>
                      <td className="nowrap">{entry.actor}</td>
                      <td className="mono nowrap">{entry.flagKey}</td>
                      <td>
                        <span className="change">
                          <span
                            className={classNames(
                              "badge",
                              entry.previousState.enabled
                                ? "badge-ok"
                                : "badge-off",
                            )}
                          >
                            {entry.previousState.enabled
                              ? "Enabled"
                              : "Disabled"}{" "}
                            {entry.previousState.rolloutPercentage}%
                          </span>
                          <span className="arrow">to</span>
                          <span
                            className={classNames(
                              "badge",
                              entry.newState.enabled
                                ? "badge-ok"
                                : "badge-off",
                            )}
                          >
                            {entry.newState.enabled ? "Enabled" : "Disabled"}{" "}
                            {entry.newState.rolloutPercentage}%
                          </span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
