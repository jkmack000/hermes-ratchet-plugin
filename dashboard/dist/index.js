/**
 * Ratchet Dashboard Plugin
 *
 * Live ratchet-mode monitor with agent telemetry.
 * Uses the Hermes Plugin SDK (React + shadcn components).
 */
(function () {
  "use strict";

  const SDK = window.__HERMES_PLUGIN_SDK__;
  const React = SDK.React;
  const { useState, useEffect, useRef } = SDK.hooks;
  const {
    Card, CardHeader, CardTitle, CardContent,
    Badge, Button, Tabs, TabsList, TabsTrigger, TabsContent,
    Separator, ScrollArea
  } = SDK.components;
  const { cn, timeAgo } = SDK.utils;

  const API = "/api/plugins/ratchet";

  // ── helpers ──
  function fmtNum(n) {
    if (n === Infinity || n === -Infinity || isNaN(n)) return "—";
    if (Math.abs(n) >= 1000) return n.toFixed(1);
    if (Math.abs(n) >= 1) return n.toFixed(3);
    return n.toExponential(3);
  }

  function usePoll(fn, ms) {
    useEffect(() => {
      fn();
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    }, []);
  }

  // ── Sparkline (CSS bars) ──
  function Sparkline({ data, height = 60 }) {
    if (!data || data.length === 0) return React.createElement("div", { className: "text-xs text-muted-foreground" }, "No data");
    const max = Math.max(...data.map(d => d.messages || d), 1);
    return React.createElement("div", {
      className: "flex items-end gap-[2px] w-full",
      style: { height }
    }, data.map((d, i) => {
      const v = d.messages !== undefined ? d.messages : d;
      const pct = (v / max) * 100;
      return React.createElement("div", {
        key: i,
        className: "flex-1 rounded-sm bg-primary/40 hover:bg-primary/70 transition-colors",
        style: { height: pct + "%", minWidth: 2 }
      });
    }));
  }

  // ── Horizontal Bar Chart ──
  function BarChart({ data, colors }) {
    if (!data || data.length === 0) return React.createElement("div", { className: "text-xs text-muted-foreground" }, "No data");
    const max = Math.max(...data.map(d => d.value), 1);
    const palette = colors || ["#00f0ff", "#00ff88", "#ffaa00", "#ff3860", "#9966ff", "#5a6a7a"];
    return React.createElement("div", { className: "flex flex-col gap-2 w-full" },
      data.map((d, i) => {
        const pct = (d.value / max) * 100;
        const color = palette[i % palette.length];
        return React.createElement("div", { key: d.label, className: "flex items-center gap-2 text-xs" },
          React.createElement("span", { className: "w-24 text-right truncate text-muted-foreground font-mono" }, d.label),
          React.createElement("div", { className: "flex-1 h-4 bg-muted/30 rounded-sm overflow-hidden" },
            React.createElement("div", {
              className: "h-full rounded-sm transition-all",
              style: { width: pct + "%", backgroundColor: color }
            })
          ),
          React.createElement("span", { className: "w-8 text-right font-mono tabular-nums" }, d.value)
        );
      })
    );
  }

  // ── Ratchet Tab ──
  function RatchetTab() {
    const [state, setState] = useState(null);
    const [experiments, setExperiments] = useState([]);
    const [latest, setLatest] = useState(null);

    function refresh() {
      SDK.fetchJSON(API + "/info").then(s => setState(s)).catch(() => {});
      SDK.fetchJSON(API + "/experiments").then(list => {
        setExperiments(list);
        if (list.length) setLatest(list[list.length - 1]);
      }).catch(() => {});
    }

    usePoll(refresh, 3000);

    const best = state?.best_score ?? "—";
    const total = state?.total_experiments ?? 0;
    const running = state?.running ?? false;

    return React.createElement("div", { className: "flex flex-col gap-4" },
      // KPI row
      React.createElement("div", { className: "grid grid-cols-4 gap-3" },
        React.createElement(Card, null,
          React.createElement(CardContent, { className: "pt-4" },
            React.createElement("div", { className: "text-[10px] uppercase tracking-wider text-muted-foreground" }, "Best Score"),
            React.createElement("div", { className: "text-2xl font-bold font-mono text-primary mt-1" }, fmtNum(best))
          )
        ),
        React.createElement(Card, null,
          React.createElement(CardContent, { className: "pt-4" },
            React.createElement("div", { className: "text-[10px] uppercase tracking-wider text-muted-foreground" }, "Experiments"),
            React.createElement("div", { className: "text-2xl font-bold font-mono text-green-500 mt-1" }, total)
          )
        ),
        React.createElement(Card, null,
          React.createElement(CardContent, { className: "pt-4" },
            React.createElement("div", { className: "text-[10px] uppercase tracking-wider text-muted-foreground" }, "Workspace"),
            React.createElement("div", { className: "text-sm font-mono truncate mt-1" }, state?.workspace?.replace(/^.*\//, "") || "—")
          )
        ),
        React.createElement(Card, null,
          React.createElement(CardContent, { className: "pt-4" },
            React.createElement("div", { className: "text-[10px] uppercase tracking-wider text-muted-foreground" }, "Status"),
            React.createElement("div", { className: "flex items-center gap-2 mt-1" },
              React.createElement("span", {
                className: cn("inline-block w-2 h-2 rounded-full", running ? "bg-green-500 animate-pulse" : "bg-red-500")
              }),
              React.createElement("span", { className: "text-xs font-mono" }, running ? "RUNNING" : "IDLE")
            )
          )
        )
      ),

      // Latest action + experiment list
      React.createElement("div", { className: "grid grid-cols-3 gap-3" },
        // Experiment list
        React.createElement(Card, { className: "col-span-2" },
          React.createElement(CardHeader, null,
            React.createElement(CardTitle, { className: "text-sm" }, "Experiment History")
          ),
          React.createElement(CardContent, null,
            React.createElement(ScrollArea, { className: "h-64" },
              React.createElement("div", { className: "flex flex-col gap-1" },
                experiments.slice(-40).map(e =>
                  React.createElement("div", {
                    key: e.id,
                    className: cn(
                      "flex items-center gap-3 px-2 py-1 rounded text-xs font-mono",
                      e.status === "improved" ? "bg-green-500/5 text-green-400" :
                      e.status === "reverted" ? "bg-red-500/5 text-red-400" :
                      "bg-muted/20 text-muted-foreground"
                    )
                  },
                    React.createElement("span", { className: "w-12 opacity-60" }, e.id?.slice(0, 6)),
                    React.createElement("span", { className: "w-16 text-right font-semibold" }, fmtNum(e.score)),
                    React.createElement("span", { className: "w-12 text-right opacity-60" },
                      e.score_delta > 0 ? "+" + fmtNum(e.score_delta) : fmtNum(e.score_delta)
                    ),
                    React.createElement("span", { className: "flex-1 truncate" }, e.message)
                  )
                )
              )
            )
          )
        ),

        // Side stats
        React.createElement("div", { className: "flex flex-col gap-3" },
          React.createElement(Card, null,
            React.createElement(CardHeader, null,
              React.createElement(CardTitle, { className: "text-sm" }, "Latest Action")
            ),
            React.createElement(CardContent, null,
              latest
                ? React.createElement("div", { className: "text-xs font-mono" },
                    React.createElement("div", { className: "font-semibold text-primary mb-1" },
                      latest.status === "improved" ? "RATCHET UP" :
                      latest.status === "reverted" ? "RATCHET DOWN" : "BASELINE"
                    ),
                    React.createElement("div", { className: "text-muted-foreground" }, latest.message),
                    React.createElement("div", { className: "mt-1 opacity-50" }, "@ ", latest.id)
                  )
                : React.createElement("span", { className: "text-xs text-muted-foreground" }, "Waiting for data…")
            )
          ),
          React.createElement(Card, null,
            React.createElement(CardHeader, null,
              React.createElement(CardTitle, { className: "text-sm" }, "Git Log")
            ),
            React.createElement(CardContent, null,
              React.createElement(ScrollArea, { className: "h-32" },
                React.createElement("div", { className: "flex flex-col gap-1 text-xs font-mono text-muted-foreground" },
                  (state?.log_tail || []).map((line, i) =>
                    React.createElement("div", { key: i, className: "truncate" }, line)
                  )
                )
              )
            )
          )
        )
      )
    );
  }

  // ── Telemetry Tab ──
  function TelemetryTab() {
    const [metrics, setMetrics] = useState(null);
    const [sessions, setSessions] = useState([]);
    const [activity, setActivity] = useState([]);

    function refresh() {
      SDK.fetchJSON(API + "/telemetry/metrics").then(m => setMetrics(m)).catch(() => {});
      SDK.fetchJSON(API + "/telemetry/sessions?limit=20").then(s => setSessions(s)).catch(() => {});
      SDK.fetchJSON(API + "/telemetry/activity?hours=24").then(a => setActivity(a)).catch(() => {});
    }

    usePoll(refresh, 5000);

    const modelData = metrics?.model_breakdown
      ? Object.entries(metrics.model_breakdown).map(([k, v]) => ({ label: k.split("/").pop(), value: v })).sort((a, b) => b.value - a.value)
      : [];

    return React.createElement("div", { className: "flex flex-col gap-4" },
      // KPI row
      React.createElement("div", { className: "grid grid-cols-4 gap-3" },
        ["Sessions", "Est. Tokens", "Tool Calls", "Errors"].map((label, i) => {
          const vals = [
            metrics?.total_sessions ?? 0,
            metrics?.total_est_tokens ?? 0,
            metrics?.total_tool_calls ?? 0,
            metrics?.total_errors ?? 0
          ];
          return React.createElement(Card, { key: label },
            React.createElement(CardContent, { className: "pt-4" },
              React.createElement("div", { className: "text-[10px] uppercase tracking-wider text-muted-foreground" }, label),
              React.createElement("div", { className: "text-2xl font-bold font-mono text-primary mt-1" }, vals[i])
            )
          );
        })
      ),

      // Charts + lists
      React.createElement("div", { className: "grid grid-cols-3 gap-3" },
        React.createElement(Card, null,
          React.createElement(CardHeader, null,
            React.createElement(CardTitle, { className: "text-sm" }, "Model Breakdown")
          ),
          React.createElement(CardContent, null,
            React.createElement(BarChart, { data: modelData })
          )
        ),
        React.createElement(Card, null,
          React.createElement(CardHeader, null,
            React.createElement(CardTitle, { className: "text-sm" }, "Messages / Hour")
          ),
          React.createElement(CardContent, null,
            React.createElement(Sparkline, { data: activity, height: 120 })
          )
        ),
        React.createElement(Card, null,
          React.createElement(CardHeader, null,
            React.createElement(CardTitle, { className: "text-sm" }, "Recent Sessions")
          ),
          React.createElement(CardContent, null,
            React.createElement(ScrollArea, { className: "h-48" },
              React.createElement("div", { className: "flex flex-col gap-1" },
                sessions.map(s =>
                  React.createElement("div", { key: s.id, className: "flex items-center gap-2 text-xs font-mono px-1 py-1 hover:bg-muted/30 rounded" },
                    React.createElement("span", { className: "w-16 truncate opacity-60" }, s.id?.slice(0, 6)),
                    React.createElement("span", { className: "w-8 text-right text-primary" }, s.messages),
                    React.createElement("span", { className: "w-8 text-right text-green-500" }, s.tool_calls),
                    React.createElement("span", { className: "flex-1 truncate text-muted-foreground" }, s.model?.split("/").pop())
                  )
                )
              )
            )
          )
        )
      )
    );
  }

  // ── Main Page ──
  function RatchetPage() {
    const [activeTab, setActiveTab] = useState("ratchet");

    return React.createElement("div", { className: "flex flex-col gap-4 p-2" },
      React.createElement("div", { className: "flex items-center justify-between" },
        React.createElement("div", null,
          React.createElement("h1", { className: "text-lg font-bold tracking-tight" }, "Ratchet Mode"),
          React.createElement("p", { className: "text-xs text-muted-foreground" }, "Live optimization workspace monitor")
        ),
        React.createElement(Badge, { variant: "outline", className: "font-mono text-[10px]" }, "v1.0.0")
      ),
      React.createElement(Tabs, { value: activeTab, onValueChange: setActiveTab },
        React.createElement(TabsList, null,
          React.createElement(TabsTrigger, { value: "ratchet" }, "Ratchet"),
          React.createElement(TabsTrigger, { value: "telemetry" }, "Agent Telemetry")
        ),
        React.createElement(TabsContent, { value: "ratchet" }, React.createElement(RatchetTab)),
        React.createElement(TabsContent, { value: "telemetry" }, React.createElement(TelemetryTab))
      )
    );
  }

  // Register
  window.__HERMES_PLUGINS__.register("ratchet", RatchetPage);
})();
