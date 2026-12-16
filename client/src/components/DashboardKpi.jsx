import { memo, useId } from "react";
import { Link } from "react-router-dom";
import "./DashboardKpi.css";

const metrics = {
  revenue: {
    title: "Today's Revenue",
    description: "Daily gross sales performance",
    accent: "#0052E7", start: "#60B5FF", end: "#0052E7", tint: "#EFF6FF",
    icon: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 5v14 M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9",
  },
  sales: {
    title: "Total Sales",
    description: "All-time gross sales turnover",
    accent: "#008A59", start: "#22E9A0", end: "#00965E", tint: "#ECFDF5",
    icon: "M2 18l7-7 4 4 9-9 M15 6h7v7",
  },
  salesReturns: {
    title: "Sales Returns",
    description: "Customer refunds & return credit",
    accent: "#D60072", start: "#FF80C6", end: "#D60072", tint: "#FDF2F8",
    icon: "M9 4l-6 6 6 6 M3 10h10a8 8 0 0 1 8 8v2",
  },
  receivables: {
    title: "Customer Receivables",
    description: "Outstanding credit due from customers",
    accent: "#C97800", start: "#FFD65A", end: "#F59E0B", tint: "#FFFBEB",
    icon: "M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M2 21a7 7 0 0 1 14 0 M16 3.5a4 4 0 0 1 0 7.5 M18 15a7 7 0 0 1 4 6",
  },
  purchases: {
    title: "Total Purchases",
    description: "All-time inventory procurement",
    accent: "#009FCA", start: "#22DFF3", end: "#009FCA", tint: "#ECFEFF",
    icon: "M3 7l3-5h12l3 5v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h18 M8 11a4 4 0 0 0 8 0",
  },
  purchaseReturns: {
    title: "Purchase Returns",
    description: "Goods returned to suppliers",
    accent: "#7024D9", start: "#BF87FF", end: "#7024D9", tint: "#F5F3FF",
    icon: "M3 11a9 9 0 0 1 15.4-5.4L21 8 M21 3v5h-5 M21 13a9 9 0 0 1-15.4 5.4L3 16 M3 21v-5h5",
  },
  payables: {
    title: "Supplier Payables",
    description: "Outstanding payables due to vendors",
    accent: "#334E78", start: "#91ACCF", end: "#334E78", tint: "#F1F5F9",
    icon: "M2 9l10-6 10 6H2Z M5 12v6 M10 12v6 M14 12v6 M19 12v6 M2 21h20",
  },
  stock: {
    title: "Low Stock Alerts",
    description: "Products at or below reorder level",
    accent: "#E51D26", start: "#FF8078", end: "#E51D26", tint: "#FEF2F2",
    icon: "M10.3 4a2 2 0 0 1 3.4 0l8.1 14a2 2 0 0 1-1.7 3H3.9a2 2 0 0 1-1.7-3Z M12 9v4 M12 17h.01",
  },
};

function KpiWaves() {
  const id = useId();
  return (
    <svg className="dashboard-kpi__waves" viewBox="0 0 200 72" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id}>
          <stop stopColor="var(--start)" stopOpacity="0" />
          <stop offset=".52" stopColor="var(--start)" />
          <stop offset="1" stopColor="var(--end)" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        <path opacity=".25" d="M0 72 C54 71 56 29 112 31 S170 20 200 1 V72Z" />
        <path opacity=".42" d="M0 72 C66 67 83 60 123 39 S176 21 200 28 V72Z" />
      </g>
    </svg>
  );
}

export const DashboardKpi = memo(function DashboardKpi({ metric, value, tooltip, to, loading }) {
  const { title, description, icon, accent, start, end, tint } = metrics[metric];
  if (loading) {
    return (
      <div className="dashboard-kpi flex gap-4 bg-white/90 motion-safe:animate-pulse" aria-hidden="true">
        <div className="h-14 w-14 rounded-2xl bg-slate-200" />
        <div className="flex-1 space-y-3">
          <div className="h-4 w-3/4 rounded bg-slate-200" />
          <div className="h-9 rounded-lg bg-slate-200" />
          <div className="h-3 w-2/3 rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  return (
    <Link
      className="dashboard-kpi dashboard-kpi--link"
      style={{ "--accent": accent, "--start": start, "--end": end, "--tint": tint }}
      title={tooltip ?? String(value)}
      to={to}
    >
      <KpiWaves />
      <div className="dashboard-kpi__body">
        <span className="dashboard-kpi__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icon} />
          </svg>
        </span>
        <div className="dashboard-kpi__text">
          <h2>{title}</h2>
          <p
            className="dashboard-kpi__value"
            style={metric === "stock" ? { "--length": String(value).length } : undefined}
          >
            {value}
          </p>
          <p className="dashboard-kpi__description">{description}</p>
        </div>
      </div>
      <span className="dashboard-kpi__details">
        View details
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 12h16m-7-7 7 7-7 7" />
        </svg>
      </span>
    </Link>
  );
});
