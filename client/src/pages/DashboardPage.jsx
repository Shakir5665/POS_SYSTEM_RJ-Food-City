import { memo, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from "recharts";
import { DashboardLayout } from "../layouts/DashboardLayout";
import { RefreshPageButton } from "../components/RefreshPageButton";
import { reportsService } from "../services/reports";
import { formatCurrency, formatCompactCurrency } from "../utils/formatCurrency";
import { useSettings } from "../hooks/useSettings";
import { subscribeRealtimeEvents } from "../utils/realtime";

const formatDashboardCurrency = (amount) =>
  formatCompactCurrency(amount, undefined, 1);

// Distinct, restrained jewel tones keep neighboring product slices easy to compare.
const PIE_COLORS = [
  "#0E76FD", // Vivid Blue
  "#06D6D6", // Cyan
  "#10E37A", // Mint Green
  "#FACC15", // Sunny Yellow
  "#FB923C", // Bright Orange
  "#F43F9E", // Magenta Pink
  "#8B5CF6", // Violet
  "#0EA5E9", // Sky Blue
  "#EF4444", // Coral Red
  "#14B8A6", // Teal
];

function SkeletonCard() {
  return (
    <div className="bg-white/80 backdrop-blur-md rounded-2xl p-5 sm:p-6 border border-white/90 shadow-glass-sm animate-pulse">
      <div className="flex items-center justify-between gap-4">
        <div className="flex-1">
          <div className="h-3.5 bg-slate-200/70 rounded-md w-1/2 mb-3" />
          <div className="h-8 bg-slate-200/70 rounded-lg w-3/4 mb-2" />
          <div className="h-3 bg-slate-200/50 rounded-md w-1/3" />
        </div>
        <div className="w-12 h-12 bg-slate-200/70 rounded-xl flex-shrink-0" />
      </div>
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon,
  iconBg,
  valueColor = "text-slate-900",
  tooltip,
  to,
}) {
  const displayTooltip =
    tooltip !== undefined
      ? tooltip
      : typeof value === "string" || typeof value === "number"
        ? String(value)
        : undefined;

  const cardContent = (
    <div
      className={`relative overflow-hidden bg-white/85 backdrop-blur-md rounded-2xl p-5 sm:p-6 border border-white/90 shadow-glass-sm transition-all duration-200 ${
        to
          ? "hover:shadow-glass hover:border-indigo-100 hover:-translate-y-0.5 cursor-pointer group"
          : ""
      }`}
      title={displayTooltip}
    >
      {/* Subtle ambient corner gradient */}
      <div className="absolute top-0 right-0 -mr-6 -mt-6 w-24 h-24 rounded-full bg-gradient-to-br from-indigo-100/40 to-primary-100/0 pointer-events-none" />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 group-hover:text-primary-600 transition-colors">
            {title}
          </p>
          <p
            className={`text-2xl sm:text-3xl font-bold tracking-tight ${valueColor} mt-2 break-words`}
            title={displayTooltip}
          >
            {value}
          </p>
          {subtitle && (
            <p className="text-xs text-slate-400 mt-1.5 truncate">{subtitle}</p>
          )}
        </div>

        <div
          className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 shadow-2xs transition-transform duration-200 ${
            to ? "group-hover:scale-105" : ""
          } ${iconBg}`}
        >
          {icon}
        </div>
      </div>

      {to && (
        <div className="mt-3 pt-3 border-t border-slate-100/80 flex items-center justify-between text-xs font-medium text-slate-400 group-hover:text-primary-600 transition-colors">
          <span>View details</span>
          <svg
            className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 5l7 7-7 7"
            />
          </svg>
        </div>
      )}
    </div>
  );

  if (to) {
    return (
      <Link
        to={to}
        className="block focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 rounded-2xl"
      >
        {cardContent}
      </Link>
    );
  }

  return cardContent;
}

function formatYAxisTick(value) {
  const num = Number(value || 0);
  if (num === 0) return "0";
  if (Math.abs(num) >= 1000) {
    const k = num / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(num);
}

function RevenueXAxisTick({ x, y, payload, index, total }) {
  const isLast = index === total - 1;
  return (
    <g transform={`translate(${x},${y})`}>
      {isLast && (
        <rect x={-28} y={2} width={56} height={20} rx={10} fill="#eff6ff" />
      )}
      <text
        x={0}
        y={15}
        textAnchor="middle"
        fill={isLast ? "#1D63ED" : "#64748B"}
        fontSize={11}
        fontWeight={isLast ? 700 : 500}
      >
        {payload?.value}
      </text>
    </g>
  );
}

function RankBadge({ rank }) {
  if (rank <= 3) {
    const palette =
      rank === 1
        ? {
            circle:
              "from-amber-200 via-yellow-300 to-amber-400 text-amber-950 border-amber-300/90",
            leaf: "#d97706",
          }
        : rank === 2
          ? {
              circle:
                "from-slate-100 via-slate-200 to-slate-300 text-slate-700 border-slate-300/90",
              leaf: "#94a3b8",
            }
          : {
              circle:
                "from-orange-200 via-amber-300 to-orange-400 text-orange-950 border-orange-300/90",
              leaf: "#c2410c",
            };

    return (
      <div className="relative inline-flex h-8 w-9 items-center justify-center">
        <svg
          className="h-7 w-9"
          viewBox="0 0 36 28"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8.5 22.5C5.2 20.2 3.8 16.5 4.5 12.5C5.5 13.8 6.4 15.2 6.8 16.8C5.9 14.3 6.2 11.4 7.7 9C8.2 10.6 8.5 12.1 8.4 13.7C8.4 11.1 9.5 8.8 11.5 7.2"
            stroke={palette.leaf}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M27.5 22.5C30.8 20.2 32.2 16.5 31.5 12.5C30.5 13.8 29.6 15.2 29.2 16.8C30.1 14.3 29.8 11.4 28.3 9C27.8 10.6 27.5 12.1 27.6 13.7C27.6 11.1 26.5 8.8 24.5 7.2"
            stroke={palette.leaf}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
        <span
          className={`absolute flex h-6 w-6 items-center justify-center rounded-full border bg-gradient-to-b text-[11px] font-extrabold shadow-xs ${palette.circle}`}
        >
          {rank}
        </span>
      </div>
    );
  }

  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-indigo-50/90 text-xs font-extrabold text-slate-600">
      {rank}
    </span>
  );
}

function CustomTooltip({ active, payload, label, currencySymbol, todayLabel }) {
  if (active && payload && payload.length) {
    const isToday = todayLabel && label === todayLabel;
    return (
      <div className="relative rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-600 px-3.5 py-2 text-xs shadow-[0_10px_25px_-8px_rgba(79,70,229,0.55)]">
        <p className="font-medium text-blue-100">
          {label}
          {isToday ? " · Today" : ""}
        </p>
        <p className="mt-0.5 text-sm font-bold tracking-tight text-white">
          {formatCurrency(payload[0].value, currencySymbol)}
        </p>
        <div className="mx-auto -mb-3 mt-1 h-2 w-2 rotate-45 bg-indigo-600" />
      </div>
    );
  }
  return null;
}

function describeDonutArc(cx, cy, outerR, innerR, startDeg, endDeg) {
  const rad = Math.PI / 180;
  const s = startDeg * rad;
  const e = endDeg * rad;
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  const x1 = cx + outerR * Math.cos(s);
  const y1 = cy + outerR * Math.sin(s);
  const x2 = cx + outerR * Math.cos(e);
  const y2 = cy + outerR * Math.sin(e);
  const x3 = cx + innerR * Math.cos(e);
  const y3 = cy + innerR * Math.sin(e);
  const x4 = cx + innerR * Math.cos(s);
  const y4 = cy + innerR * Math.sin(s);
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    "Z",
  ].join(" ");
}

const ProductSalesPie = memo(function ProductSalesPie({
  productSales,
  loadingCharts,
  currencySymbol,
}) {
  const [hoveredSliceIndex, setHoveredSliceIndex] = useState(null);

  const top10ByQty = useMemo(
    () =>
      [...productSales]
        .sort(
          (a, b) =>
            Number(b.quantity ?? b.quantity_sold ?? 0) -
            Number(a.quantity ?? a.quantity_sold ?? 0),
        )
        .slice(0, 10),
    [productSales],
  );

  const totalRevenue = useMemo(
    () => top10ByQty.reduce((sum, item) => sum + Number(item.value || 0), 0),
    [top10ByQty],
  );

  const slices = useMemo(
    () =>
      top10ByQty.map((item, idx) => {
        const val = Number(item.value || 0);
        const pct =
          totalRevenue > 0 ? Math.round((val / totalRevenue) * 100) : 0;
        return {
          ...item,
          value: val,
          quantity: Number(item.quantity ?? item.quantity_sold ?? 0),
          percent: pct,
          color: PIE_COLORS[idx % PIE_COLORS.length],
        };
      }),
    [top10ByQty, totalRevenue],
  );

  const chartGeometry = useMemo(() => {
    if (slices.length === 0) return { arcs: [], callouts: [] };

    const cx = 290;
    const cy = 150;
    const outerR = 76;
    const innerR = 48;
    const svgTop = 18;
    const svgBottom = 282;

    if (slices.length === 1) {
      const s = slices[0];
      const dotX = cx - (outerR - 4);
      const dotY = cy - 12;
      return {
        arcs: [
          {
            index: 0,
            slice: s,
            path: describeDonutArc(cx, cy, outerR, innerR, -179.9, 179.9),
          },
        ],
        callouts: [
          {
            index: 0,
            slice: s,
            side: "left",
            dotX,
            dotY,
            elbowX: cx - outerR - 22,
            pillX: 8,
            pillW: 174,
            pillH: 52,
            pillCenterY: cy - 12,
          },
        ],
      };
    }

    const totalQty = slices.reduce(
      (sum, s) => sum + Math.max(0, s.quantity),
      0,
    );
    const basisTotal = totalQty > 0 ? totalQty : totalRevenue;
    const rawAngles = slices.map((s) => {
      const basisVal = totalQty > 0 ? s.quantity : s.value;
      return Math.max(
        10,
        basisTotal > 0 ? (basisVal / basisTotal) * 360 : 360 / slices.length,
      );
    });
    const rawSum = rawAngles.reduce((a, b) => a + b, 0);
    const angles = rawAngles.map((a) => (a / rawSum) * 360);

    const arcs = [];
    const leftGroup = [];
    const rightGroup = [];

    // Start #1 slice at 135deg (bottom-left) going clockwise so #1 sits nicely on the left/top
    let cursorDeg = 135;
    slices.forEach((slice, index) => {
      const span = angles[index];
      const sDeg = cursorDeg;
      const eDeg = cursorDeg + span;
      const midDeg = (sDeg + eDeg) / 2;
      const midRad = (midDeg * Math.PI) / 180;
      const cosM = Math.cos(midRad);
      const sinM = Math.sin(midRad);
      const dotX = cx + (outerR - 4) * cosM;
      const dotY = cy + (outerR - 4) * sinM;
      const naturalY = cy + (outerR + 28) * sinM;
      const side = cosM < 0 ? "left" : "right";

      arcs.push({
        index,
        slice,
        path: describeDonutArc(cx, cy, outerR, innerR, sDeg, eDeg),
      });

      const entry = {
        index,
        slice,
        side,
        dotX,
        dotY,
        naturalY,
        pillH: index === 0 ? 44 : 26,
      };
      if (side === "left") leftGroup.push(entry);
      else rightGroup.push(entry);

      cursorDeg = eDeg;
    });

    function layoutSide(group, side) {
      if (group.length === 0) return [];
      const sorted = [...group].sort((a, b) => a.naturalY - b.naturalY);
      const minGap = sorted.length > 6 ? 27 : 31;
      const positioned = sorted.map((item) => ({
        ...item,
        y: Math.max(
          svgTop + item.pillH / 2,
          Math.min(svgBottom - item.pillH / 2, item.naturalY),
        ),
      }));

      // Forward pass: push overlapping pills down
      for (let i = 1; i < positioned.length; i++) {
        const prev = positioned[i - 1];
        const curr = positioned[i];
        const requiredDist = (prev.pillH + curr.pillH) / 2 + (minGap - 26);
        if (curr.y - prev.y < requiredDist) {
          curr.y = prev.y + requiredDist;
        }
      }
      // Backward pass: clamp bottom and push up if needed
      const last = positioned[positioned.length - 1];
      const maxLastY = svgBottom - last.pillH / 2;
      if (last.y > maxLastY) {
        last.y = maxLastY;
        for (let i = positioned.length - 2; i >= 0; i--) {
          const curr = positioned[i];
          const next = positioned[i + 1];
          const requiredDist = (curr.pillH + next.pillH) / 2 + (minGap - 26);
          if (next.y - curr.y < requiredDist) {
            curr.y = Math.max(svgTop + curr.pillH / 2, next.y - requiredDist);
          }
        }
      }

      return positioned.map((item) => ({
        ...item,
        pillW: 174,
        pillX: side === "left" ? 8 : 398,
        elbowX: side === "left" ? 194 : 386,
        pillCenterY: item.y,
      }));
    }

    return {
      arcs,
      callouts: [
        ...layoutSide(leftGroup, "left"),
        ...layoutSide(rightGroup, "right"),
      ],
    };
  }, [slices, totalRevenue]);

  const hoveredSlice =
    hoveredSliceIndex !== null ? slices[hoveredSliceIndex] : null;

  return (
    <div className="xl:col-span-5 bg-white/90 backdrop-blur-md rounded-3xl border border-white/90 shadow-[0_14px_34px_-16px_rgba(37,99,235,0.18),0_2px_8px_-2px_rgba(15,23,42,0.05)] p-6 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 text-white shadow-[0_8px_18px_-6px_rgba(79,70,229,0.55)]">
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z"
              />
            </svg>
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold tracking-tight text-slate-900 leading-tight">
              Sales by Product
            </h2>
            <p className="text-xs font-medium text-slate-500 mt-0.5 truncate">
              Top 10 products by quantity sold
            </p>
          </div>
        </div>
        <span className="inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-indigo-200/80 bg-gradient-to-r from-indigo-50/90 to-purple-50/90 px-3.5 py-1.5 text-xs font-bold text-indigo-700 shadow-2xs">
          <svg
            className="h-3.5 w-3.5 text-indigo-600"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z"
            />
          </svg>
          Revenue Share
        </span>
      </div>

      {loadingCharts ? (
        <div className="h-64 bg-slate-100/60 rounded-2xl animate-pulse" />
      ) : slices.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-slate-400 text-xs font-medium">
          No product sales recorded
        </div>
      ) : (
        <div className="relative my-auto w-full">
          {hoveredSlice && (
            <div className="pointer-events-none absolute left-1/2 top-1 z-20 -translate-x-1/2 rounded-xl bg-[#0f172a] px-3 py-1.5 text-xs shadow-[0_10px_25px_-8px_rgba(15,23,42,0.55)] whitespace-nowrap">
              <span className="font-medium text-slate-300">
                {hoveredSlice.label} ({hoveredSlice.quantity} sold):{" "}
              </span>
              <span className="font-extrabold text-white">
                {formatCurrency(hoveredSlice.value, currencySymbol)}
              </span>
            </div>
          )}

          <svg
            viewBox="0 0 580 300"
            className="w-full h-auto overflow-visible select-none"
          >
            <defs>
              <linearGradient
                id="topProductSliceGrad"
                x1="0"
                y1="0"
                x2="1"
                y2="1"
              >
                <stop offset="0%" stopColor="#26A0FF" />
                <stop offset="100%" stopColor="#0E63EB" />
              </linearGradient>
              <filter
                id="donutRingGlow"
                x="-20%"
                y="-20%"
                width="140%"
                height="140%"
              >
                <feDropShadow
                  dx="0"
                  dy="8"
                  stdDeviation="8"
                  floodColor="#0E76FD"
                  floodOpacity="0.22"
                />
              </filter>
              <filter
                id="pillCardShadow"
                x="-15%"
                y="-25%"
                width="130%"
                height="160%"
              >
                <feDropShadow
                  dx="0"
                  dy="4"
                  stdDeviation="5"
                  floodColor="#0f172a"
                  floodOpacity="0.08"
                />
              </filter>
              <filter
                id="centerCircleShadow"
                x="-25%"
                y="-25%"
                width="150%"
                height="150%"
              >
                <feDropShadow
                  dx="0"
                  dy="6"
                  stdDeviation="6"
                  floodColor="#0f172a"
                  floodOpacity="0.14"
                />
              </filter>
            </defs>

            {/* Donut slices */}
            <g filter="url(#donutRingGlow)">
              {chartGeometry.arcs.map((arc) => {
                const isDimmed =
                  hoveredSliceIndex !== null && hoveredSliceIndex !== arc.index;
                return (
                  <path
                    key={arc.index}
                    d={arc.path}
                    fill={
                      arc.index === 0
                        ? "url(#topProductSliceGrad)"
                        : arc.slice.color
                    }
                    opacity={isDimmed ? 0.42 : 1}
                    className="cursor-pointer transition-opacity duration-150"
                    onMouseEnter={() => setHoveredSliceIndex(arc.index)}
                    onMouseLeave={() => setHoveredSliceIndex(null)}
                  />
                );
              })}
            </g>

            {/* Center elevated white circle */}
            <g filter="url(#centerCircleShadow)">
              <circle
                cx={290}
                cy={150}
                r={47}
                fill="#ffffff"
                stroke="#f1f5f9"
                strokeWidth={1.5}
              />
            </g>
            <g
              transform="translate(279, 118)"
              fill="none"
              stroke="#6d28d9"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M11 1.5l8 4.2v8.6l-8 4.2-8-4.2V5.7l8-4.2z" />
              <path d="M3 5.7l8 4.2 8-4.2" />
              <path d="M11 9.9v8.6" />
            </g>
            <text
              x={290}
              y={152}
              textAnchor="middle"
              fill="#64748b"
              fontSize={11}
              fontWeight={600}
            >
              Products
            </text>
            <text
              x={290}
              y={175}
              textAnchor="middle"
              fill="#0f172a"
              fontSize={20}
              fontWeight={800}
            >
              {slices.length}
            </text>

            {/* 360-degree leader lines + anchor dots + pill cards */}
            {chartGeometry.callouts.map((item) => {
              const {
                index,
                slice,
                side,
                dotX,
                dotY,
                elbowX,
                pillX,
                pillW,
                pillH,
                pillCenterY,
              } = item;
              const pillY = pillCenterY - pillH / 2;
              const rawName = String(slice.label || "");
              const displayName =
                rawName.length > 17 ? `${rawName.slice(0, 16)}…` : rawName;
              const isActive = hoveredSliceIndex === index;
              const lineEdgeX = side === "left" ? pillX + pillW : pillX;

              return (
                <g
                  key={slice.label ?? index}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredSliceIndex(index)}
                  onMouseLeave={() => setHoveredSliceIndex(null)}
                >
                  <polyline
                    points={`${dotX},${dotY} ${elbowX},${pillCenterY} ${lineEdgeX},${pillCenterY}`}
                    fill="none"
                    stroke={isActive ? slice.color : "#94a3b8"}
                    strokeWidth={isActive ? 1.5 : 1.15}
                  />
                  <circle
                    cx={dotX}
                    cy={dotY}
                    r={4.2}
                    fill={slice.color}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <g filter="url(#pillCardShadow)">
                    <rect
                      x={pillX}
                      y={pillY}
                      width={pillW}
                      height={pillH}
                      rx={pillH >= 40 ? 14 : 13}
                      fill="#ffffff"
                      stroke={isActive ? slice.color : "#f1f5f9"}
                      strokeWidth={isActive ? 1.5 : 1}
                    />
                  </g>
                  {pillH >= 40 ? (
                    <>
                      <rect
                        x={pillX + 10}
                        y={pillY + 9}
                        width={10}
                        height={10}
                        rx={3}
                        fill={slice.color}
                      />
                      <text
                        x={pillX + 25}
                        y={pillY + 17.5}
                        fill="#0f172a"
                        fontSize={9.5}
                        fontWeight={800}
                      >
                        {displayName}
                      </text>
                      <text
                        x={pillX + 25}
                        y={pillY + 36}
                        fill={slice.color}
                        fontSize={16}
                        fontWeight={800}
                      >
                        {slice.percent}%
                      </text>
                    </>
                  ) : (
                    <>
                      <rect
                        x={pillX + 9}
                        y={pillCenterY - 4.5}
                        width={9}
                        height={9}
                        rx={2.5}
                        fill={slice.color}
                      />
                      <text
                        x={pillX + 23}
                        y={pillCenterY + 3.5}
                        fill="#0f172a"
                        fontSize={9.5}
                        fontWeight={800}
                      >
                        {displayName}
                      </text>
                      <text
                        x={pillX + pillW - 9}
                        y={pillCenterY + 3.5}
                        textAnchor="end"
                        fill={slice.color}
                        fontSize={10.5}
                        fontWeight={800}
                      >
                        {slice.percent}%
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
});

function getBusinessDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(
    parts.map(({ type, value: part }) => [type, part]),
  );
  return `${value.year}-${value.month}-${value.day}`;
}

function shiftBusinessDate(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

export default function DashboardPage() {
  const { currency_symbol: currencySymbol = "LKR" } = useSettings();
  const today = getBusinessDateString();

  const [summary, setSummary] = useState(null);
  const [allTimeSales, setAllTimeSales] = useState(null);
  const [allTimePurchases, setAllTimePurchases] = useState(null);
  const [dashboardMetrics, setDashboardMetrics] = useState(null);
  const [dailySales, setDailySales] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [productSales, setProductSales] = useState([]);
  const [inventoryStatus, setInventoryStatus] = useState(null);

  const [loadingSummary, setLoadingSummary] = useState(true);
  const [loadingCharts, setLoadingCharts] = useState(true);
  const [isHoveringRevenueChart, setIsHoveringRevenueChart] = useState(false);

  const chartDailySales = useMemo(() => {
    if (!Array.isArray(dailySales) || dailySales.length === 0) return [];
    return dailySales.map((item, idx) => {
      const val = Number(item.value || 0);
      const prev = Number(dailySales[Math.max(0, idx - 1)]?.value || val);
      const next = Number(
        dailySales[Math.min(dailySales.length - 1, idx + 1)]?.value || val,
      );
      const smoothed = (prev * 0.25 + val * 0.5 + next * 0.25) * 0.68;
      return {
        ...item,
        waveValue: Math.max(0, Math.round(smoothed)),
      };
    });
  }, [dailySales]);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [error, setError] = useState(null);

  // Compute last-7-days range using the business calendar (Asia/Colombo).
  const sevenDaysAgoStr = shiftBusinessDate(today, -6);

  const fetchDashboard = useCallback(
    async (sections, isBackground = false) => {
      const requested = new Set(sections);
      try {
        if (!isBackground) {
          if (requested.has("summary")) setLoadingSummary(true);
          if (requested.has("charts")) setLoadingCharts(true);
          if (requested.has("inventory")) setLoadingInventory(true);
        }
        const response = await reportsService.dashboard({
          sections: [...requested].join(","),
          start_date: sevenDaysAgoStr,
          end_date: today,
        });
        const data = response.data?.data ?? response.data ?? {};
        if (requested.has("summary") && data.summary) {
          setError(null);
          setDashboardMetrics(data.summary);
          setSummary(data.summary.today_summary ?? null);
          setAllTimeSales(data.summary.all_time_sales ?? null);
          setAllTimePurchases(data.summary.all_time_purchases ?? null);
        } else if (requested.has("summary") && data.errors?.summary) {
          setError(
            "The latest totals could not be loaded. Check again before using these figures.",
          );
        }
        if (requested.has("charts") && data.charts) {
          const products = data.charts.product_sales ?? [];
          setDailySales(data.charts.daily_sales ?? []);
          setProductSales(products.slice(0, 10));
          setTopProducts(products.slice(0, 5));
        }
        if (requested.has("inventory") && data.inventory) {
          setInventoryStatus(data.inventory);
          setDashboardMetrics((current) =>
            current
              ? {
                  ...current,
                  low_stock_alerts:
                    data.inventory.low_stock_count ?? current.low_stock_alerts,
                }
              : current,
          );
        }
      } catch {
        if (requested.has("summary")) {
          setError(
            "The latest totals could not be loaded. Check again before using these figures.",
          );
        }
      } finally {
        if (!isBackground) {
          if (requested.has("summary")) setLoadingSummary(false);
          if (requested.has("charts")) setLoadingCharts(false);
          if (requested.has("inventory")) setLoadingInventory(false);
        }
      }
    },
    [sevenDaysAgoStr, today],
  );

  const pendingDashboardSectionsRef = useRef(new Set());
  const dashboardRefreshRef = useRef(null);
  const refreshDashboard = useCallback(
    (sections = ["summary", "charts", "inventory"], isBackground = true) => {
      sections.forEach((section) =>
        pendingDashboardSectionsRef.current.add(section),
      );
      if (dashboardRefreshRef.current) return dashboardRefreshRef.current;

      dashboardRefreshRef.current = (async () => {
        let showInitialLoad = !isBackground;
        try {
          while (pendingDashboardSectionsRef.current.size > 0) {
            const nextSections = [...pendingDashboardSectionsRef.current];
            pendingDashboardSectionsRef.current.clear();
            await fetchDashboard(nextSections, !showInitialLoad);
            showInitialLoad = false;
          }
        } finally {
          dashboardRefreshRef.current = null;
        }
      })();
      return dashboardRefreshRef.current;
    },
    [fetchDashboard],
  );

  useEffect(() => {
    refreshDashboard(["summary", "charts", "inventory"], false);
  }, [refreshDashboard]);

  const refreshTimerRef = useRef(null);
  const pendingRealtimeSectionsRef = useRef(new Set());
  useEffect(() => {
    const unsubscribe = subscribeRealtimeEvents(
      [
        "sale:created",
        "sale:updated",
        "sale:cancelled",
        "sale:refunded",
        "inventory:updated",
      ],
      (_payload, eventType) => {
        const sections =
          eventType === "inventory:updated"
            ? ["inventory"]
            : ["summary", "charts", "inventory"];
        sections.forEach((section) =>
          pendingRealtimeSectionsRef.current.add(section),
        );
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = setTimeout(() => {
          const pendingSections = [...pendingRealtimeSectionsRef.current];
          pendingRealtimeSectionsRef.current.clear();
          refreshDashboard(pendingSections);
        }, 150);
      },
    );

    const interval = setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      )
        refreshDashboard();
    }, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshDashboard();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      unsubscribe();
      clearInterval(interval);
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      pendingRealtimeSectionsRef.current.clear();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshDashboard]);
  const lowStockItems = inventoryStatus?.low_stock ?? [];
  const lowStockCount =
    inventoryStatus?.low_stock_count ?? lowStockItems.length;

  const todayRevenue =
    dashboardMetrics?.today_revenue ?? summary?.total_revenue ?? 0;
  const customerReceivables = dashboardMetrics?.total_customer_receivables ?? 0;
  const supplierPayables = dashboardMetrics?.total_supplier_payables ?? 0;

  const totalSalesAllTime =
    allTimeSales?.gross_sales ?? allTimeSales?.total_revenue ?? 0;
  const salesReturnsAllTime = allTimeSales?.sales_returns ?? 0;
  const totalPurchasesAllTime = allTimePurchases?.gross_purchases ?? 0;
  const purchaseReturnsAllTime = allTimePurchases?.purchase_returns ?? 0;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Page header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="bg-gradient-to-r from-[#0F172A] via-[#1E3A8A] to-[#2563EB] bg-clip-text text-2xl font-extrabold leading-[0.96] tracking-[-0.065em] text-transparent sm:text-2xl lg:text-3xl">
                Dashboard
              </h1>
            </div>
            <div className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full border border-slate-200/90 bg-white/95 py-1 pl-1 pr-3 shadow-[0_6px_20px_-10px_rgba(15,23,42,0.16),0_2px_6px_-2px_rgba(37,99,235,0.12)] backdrop-blur-md sm:pr-4">
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-blue-200/70 bg-gradient-to-br from-sky-50 to-blue-100 text-blue-600 sm:h-8 sm:w-8">
                <svg
                  className="h-4 w-4 sm:h-5 sm:w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 10h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"
                  />
                </svg>
              </span>
              <span
                className="h-4 w-px flex-shrink-0 bg-slate-200"
                aria-hidden="true"
              />
              <p className="truncate text-[11px] font-semibold leading-tight text-slate-700 sm:text-xs lg:text-sm">
                {new Date().toLocaleDateString("en-GH", {
                  timeZone: "Asia/Colombo",
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <RefreshPageButton size="sm" />
            <Link
              to="/pos"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-2xs hover:shadow-primary-glow transition-all"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"
                />
              </svg>
              Open Terminal (POS)
            </Link>
          </div>
        </div>

        {error && (
          <div className="bg-rose-50/90 border border-rose-200/80 text-rose-700 rounded-2xl px-4 py-3 text-xs font-medium shadow-2xs">
            {error}{" "}
            <button
              className="underline"
              onClick={() => refreshDashboard(["summary"])}
            >
              Try again
            </button>
          </div>
        )}

        {/* KPI cards - Sales & Operations */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {loadingSummary ? (
            Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
          ) : (
            <>
              <KpiCard
                title="Today's Revenue"
                value={formatDashboardCurrency(todayRevenue)}
                tooltip={formatCurrency(todayRevenue)}
                subtitle="Daily gross sales performance"
                valueColor="text-blue-700"
                iconBg="bg-blue-50 text-blue-600 border border-blue-100"
                to={`/sales?startDate=${today}&endDate=${today}`}
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                }
              />
              <KpiCard
                title="Total Sales"
                value={formatDashboardCurrency(totalSalesAllTime)}
                tooltip={formatCurrency(totalSalesAllTime)}
                subtitle="All-time gross sales turnover"
                valueColor="text-emerald-700"
                iconBg="bg-emerald-50 text-emerald-600 border border-emerald-100"
                to="/sales"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6"
                    />
                  </svg>
                }
              />
              <KpiCard
                title="Sales Returns"
                value={formatDashboardCurrency(salesReturnsAllTime)}
                tooltip={formatCurrency(salesReturnsAllTime)}
                subtitle="Customer refunds & return credits"
                valueColor="text-rose-700"
                iconBg="bg-rose-50 text-rose-600 border border-rose-100"
                to="/sale-return"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
                    />
                  </svg>
                }
              />
              <KpiCard
                title="Customer Receivables"
                value={formatDashboardCurrency(customerReceivables)}
                tooltip={formatCurrency(customerReceivables)}
                subtitle="Outstanding credit due from customers"
                valueColor="text-amber-700"
                iconBg="bg-amber-50 text-amber-600 border border-amber-100"
                to="/customers"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                  </svg>
                }
              />
            </>
          )}
        </div>

        {/* KPI cards - Purchases & Inventory */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {loadingSummary ? (
            Array.from({ length: 3 }).map((_, i) => <SkeletonCard key={i} />)
          ) : (
            <>
              <KpiCard
                title="Total Purchases"
                value={formatDashboardCurrency(totalPurchasesAllTime)}
                tooltip={formatCurrency(totalPurchasesAllTime)}
                subtitle="All-time inventory procurement"
                valueColor="text-teal-700"
                iconBg="bg-teal-50 text-teal-700 border border-teal-100"
                to="/purchases"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"
                    />
                  </svg>
                }
              />
              <KpiCard
                title="Purchase Returns"
                value={formatDashboardCurrency(purchaseReturnsAllTime)}
                tooltip={formatCurrency(purchaseReturnsAllTime)}
                subtitle="Goods returned to suppliers"
                valueColor="text-fuchsia-700"
                iconBg="bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-100"
                to="/purchases?tab=returns"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                    />
                  </svg>
                }
              />
              <KpiCard
                title="Supplier Payables"
                value={formatDashboardCurrency(supplierPayables)}
                tooltip={formatCurrency(supplierPayables)}
                subtitle="Outstanding payables due to vendors"
                valueColor="text-cyan-800"
                iconBg="bg-cyan-50 text-cyan-700 border border-cyan-100"
                to="/suppliers"
                icon={
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M8 14v3m4-3v3m4-3v3M3 21h18M3 10h18M3 7l9-4 9 4M4 10h16v11H4V10z"
                    />
                  </svg>
                }
              />
            </>
          )}
          <KpiCard
            title="Low Stock Alerts"
            value={loadingInventory ? "..." : lowStockCount}
            subtitle="Products at or below reorder threshold"
            valueColor="text-orange-700"
            iconBg="bg-orange-50 text-orange-600 border border-orange-100"
            to="/inventory?tab=low"
            icon={
              <svg
                className="w-6 h-6"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
            }
          />
        </div>

        {/* Charts row */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Revenue line chart */}
          <div className="xl:col-span-7 bg-white/90 backdrop-blur-md rounded-3xl border border-white/90 shadow-[0_14px_34px_-16px_rgba(37,99,235,0.18),0_2px_8px_-2px_rgba(15,23,42,0.05)] p-6">
            <div className="flex max-sm:flex-wrap max-sm:gap-2 items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-500 text-white shadow-[0_8px_18px_-6px_rgba(79,70,229,0.55)]">
                  <svg
                    className="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4 16l5-5 4 3 7-7"
                    />
                    <circle cx="9" cy="11" r="1.25" fill="currentColor" />
                    <circle cx="13" cy="14" r="1.25" fill="currentColor" />
                    <circle cx="20" cy="7" r="1.25" fill="currentColor" />
                  </svg>
                </div>
                <div className="h-7 w-px bg-slate-200/90" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold tracking-tight text-slate-900">
                      Revenue - Last 7 Days
                    </h2>
                  </div>
                  <p className="text-xs font-medium text-slate-500 mt-0.5">
                    Daily revenue performance
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-white text-indigo-700 border border-indigo-200/80 shadow-2xs">
                <svg
                  className="h-3.5 w-3.5 text-indigo-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6 18v-5m6 5V8m6 10v-8"
                  />
                </svg>
                Performance
              </span>
            </div>
            {loadingCharts ? (
              <div className="h-60 bg-slate-100/60 rounded-xl animate-pulse" />
            ) : dailySales.length === 0 ? (
              <div className="h-60 flex items-center justify-center text-slate-400 text-xs font-medium">
                No revenue recorded in the last 7 days
              </div>
            ) : (
              <div className="relative">
                <ResponsiveContainer width="100%" height={260}>
                  <AreaChart
                    data={chartDailySales}
                    margin={{ top: 68, right: 24, left: 0, bottom: 8 }}
                    onMouseMove={() => setIsHoveringRevenueChart(true)}
                    onMouseLeave={() => setIsHoveringRevenueChart(false)}
                  >
                    <defs>
                      <linearGradient
                        id="revenueAreaGradient"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="#0E76FD"
                          stopOpacity={0.34}
                        />
                        <stop
                          offset="55%"
                          stopColor="#3B82F6"
                          stopOpacity={0.14}
                        />
                        <stop
                          offset="100%"
                          stopColor="#93C5FD"
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                      <linearGradient
                        id="todayCalloutGrad"
                        x1="0"
                        y1="0"
                        x2="1"
                        y2="1"
                      >
                        <stop offset="0%" stopColor="#1D63ED" />
                        <stop offset="60%" stopColor="#4F46E5" />
                        <stop offset="100%" stopColor="#6D28D9" />
                      </linearGradient>
                      <filter
                        id="revenueLineGlow"
                        x="-10%"
                        y="-20%"
                        width="120%"
                        height="140%"
                      >
                        <feDropShadow
                          dx="0"
                          dy="4"
                          stdDeviation="4"
                          floodColor="#0066FF"
                          floodOpacity="0.24"
                        />
                      </filter>
                      <filter
                        id="todayCalloutShadow"
                        x="-20%"
                        y="-20%"
                        width="140%"
                        height="150%"
                      >
                        <feDropShadow
                          dx="0"
                          dy="8"
                          stdDeviation="7"
                          floodColor="#4F46E5"
                          floodOpacity="0.34"
                        />
                      </filter>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#e2e8f0"
                      strokeOpacity={0.75}
                    />
                    <XAxis
                      dataKey="label"
                      tick={<RevenueXAxisTick total={chartDailySales.length} />}
                      tickLine={false}
                      axisLine={{ stroke: "#e2e8f0" }}
                    />
                    <YAxis
                      tickFormatter={formatYAxisTick}
                      tick={{ fontSize: 11, fill: "#64748B", fontWeight: 500 }}
                      tickLine={false}
                      axisLine={{ stroke: "#e2e8f0" }}
                      width={46}
                    />
                    {chartDailySales.length > 0 && (
                      <ReferenceLine
                        x={chartDailySales[chartDailySales.length - 1]?.label}
                        stroke="#93c5fd"
                        strokeDasharray="4 4"
                      />
                    )}
                    <Tooltip
                      content={
                        <CustomTooltip
                          currencySymbol={currencySymbol}
                          todayLabel={
                            chartDailySales[chartDailySales.length - 1]?.label
                          }
                        />
                      }
                      cursor={{ stroke: "#93c5fd", strokeDasharray: "4 4" }}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="#0E63EB"
                      strokeWidth={3}
                      fill="url(#revenueAreaGradient)"
                      filter="url(#revenueLineGlow)"
                      isAnimationActive={false}
                      dot={(props) => {
                        const { cx, cy, index, payload } = props;
                        if (cx == null || cy == null) return null;
                        const isLast = index === chartDailySales.length - 1;
                        if (isLast) {
                          const pillWidth = 128;
                          const pillHeight = 46;
                          const pillX = cx - pillWidth + 22;
                          const pillY = cy - pillHeight - 20;
                          const formattedVal = formatCurrency(
                            payload?.value ?? 0,
                            currencySymbol,
                          );
                          return (
                            <g key={`dot-${index}`}>
                              <circle
                                cx={cx}
                                cy={cy}
                                r={14}
                                fill="#0E76FD"
                                fillOpacity={0.14}
                              />
                              <circle
                                cx={cx}
                                cy={cy}
                                r={9}
                                fill="#0E76FD"
                                fillOpacity={0.24}
                              />
                              <circle
                                cx={cx}
                                cy={cy}
                                r={5}
                                fill="#0E63EB"
                                stroke="#ffffff"
                                strokeWidth={2.5}
                              />
                              {!isHoveringRevenueChart && (
                                <g
                                  filter="url(#todayCalloutShadow)"
                                  style={{ pointerEvents: "none" }}
                                >
                                  <rect
                                    x={pillX}
                                    y={pillY}
                                    width={pillWidth}
                                    height={pillHeight}
                                    rx={12}
                                    fill="url(#todayCalloutGrad)"
                                  />
                                  <polygon
                                    points={`${cx - 5},${pillY + pillHeight - 0.5} ${cx + 5},${pillY + pillHeight - 0.5} ${cx},${pillY + pillHeight + 5.5}`}
                                    fill="#4F46E5"
                                  />
                                  <text
                                    x={pillX + 12}
                                    y={pillY + 17}
                                    fill="#dbeafe"
                                    fontSize={10}
                                    fontWeight={500}
                                  >
                                    {`${payload?.label || ""} · Today`}
                                  </text>
                                  <text
                                    x={pillX + 12}
                                    y={pillY + 35}
                                    fill="#ffffff"
                                    fontSize={13}
                                    fontWeight={700}
                                  >
                                    {formattedVal}
                                  </text>
                                </g>
                              )}
                            </g>
                          );
                        }
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={4.5}
                            fill="#0E63EB"
                            stroke="#ffffff"
                            strokeWidth={2.5}
                          />
                        );
                      }}
                      activeDot={{
                        r: 6,
                        fill: "#1D4ED8",
                        stroke: "#ffffff",
                        strokeWidth: 2.5,
                      }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Product pie chart */}
          <ProductSalesPie
            productSales={productSales}
            loadingCharts={loadingCharts}
            currencySymbol={currencySymbol}
          />
        </div>

        {/* Bottom row */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Top 5 products */}
          <div className="bg-white/90 backdrop-blur-md rounded-3xl border border-white/90 shadow-[0_14px_34px_-16px_rgba(37,99,235,0.18),0_2px_8px_-2px_rgba(15,23,42,0.05)] p-6">
            <div className="flex max-sm:flex-wrap max-sm:gap-3 items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-500 text-white shadow-[0_8px_18px_-6px_rgba(79,70,229,0.55)]">
                  <svg
                    className="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"
                    />
                  </svg>
                </div>
                <div>
                  <h2 className="text-base font-extrabold tracking-tight text-slate-900 leading-tight">
                    Top 5 Products
                  </h2>
                  <p className="text-xs font-medium text-slate-500 mt-0.5">
                    Last 7 Days
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-gradient-to-r from-indigo-50/90 to-purple-50/90 px-3.5 py-1.5 text-xs font-bold text-indigo-700 shadow-2xs">
                <svg
                  className="h-3.5 w-3.5 text-violet-600"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M5 16L3 6l5.5 4L12 4l3.5 6L21 6l-2 10H5zm1 2h12v2H6v-2z" />
                </svg>
                Best Sellers
              </span>
            </div>
            {loadingCharts ? (
              <div className="space-y-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-12 bg-slate-100/70 rounded-2xl animate-pulse"
                  />
                ))}
              </div>
            ) : topProducts.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center font-medium">
                No sales recorded yet
              </p>
            ) : (
              <div className="space-y-2.5 overflow-x-auto">
                <div className="min-w-[440px] space-y-2.5">
                  <div className="grid grid-cols-[44px_1fr_64px_136px] items-center gap-2 rounded-xl bg-slate-100/80 px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <span className="text-center">#</span>
                    <span>Product</span>
                    <span className="text-center">Qty</span>
                    <span className="text-right">Revenue</span>
                  </div>
                  <div className="space-y-2">
                    {topProducts.map((p, i) => {
                      const isTop = i === 0;
                      return (
                        <div
                          key={i}
                          className={`grid grid-cols-[44px_1fr_64px_136px] items-center gap-2 rounded-2xl border px-3.5 py-2.5 transition-all ${
                            isTop
                              ? "border-indigo-200/80 bg-gradient-to-r from-blue-50/90 via-indigo-50/75 to-violet-50/90 shadow-[0_6px_18px_-10px_rgba(79,70,229,0.28)]"
                              : "border-slate-100 bg-white/95 shadow-[0_2px_8px_-4px_rgba(15,23,42,0.06)] hover:border-indigo-100 hover:bg-indigo-50/25"
                          }`}
                        >
                          <div className="flex items-center justify-center">
                            <RankBadge rank={i + 1} />
                          </div>
                          <p className="truncate text-[13px] font-extrabold tracking-tight text-slate-900">
                            {p.name || p.label}
                          </p>
                          <div className="flex justify-center">
                            <span className="inline-flex min-w-[34px] items-center justify-center rounded-full border border-blue-100/80 bg-blue-50/90 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-blue-700">
                              {p.quantity_sold ?? p.quantity ?? "—"}
                            </span>
                          </div>
                          <div className="flex justify-end">
                            <span
                              className={`inline-flex min-w-[116px] items-center justify-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-extrabold tabular-nums ${
                                isTop
                                  ? "bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 text-white shadow-[0_6px_14px_-4px_rgba(79,70,229,0.5)]"
                                  : "border border-indigo-100/70 bg-gradient-to-r from-slate-50 to-indigo-50/80 text-slate-900"
                              }`}
                            >
                              {formatCurrency(
                                p.revenue ?? p.value ?? 0,
                                currencySymbol,
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Low stock alerts */}
          <div className="bg-white/90 backdrop-blur-md rounded-3xl border border-white/90 shadow-[0_14px_34px_-16px_rgba(37,99,235,0.18),0_2px_8px_-2px_rgba(15,23,42,0.05)] p-6">
            <div className="flex max-sm:flex-wrap max-sm:gap-3 items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-500 text-white shadow-[0_8px_18px_-6px_rgba(79,70,229,0.55)]">
                  <svg
                    className="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                    />
                  </svg>
                </div>
                <div className="h-7 w-px bg-slate-200/90" />
                <h2 className="text-base font-extrabold tracking-tight text-slate-900">
                  Low Stock Alerts
                </h2>
                {lowStockCount > 0 && (
                  <span className="inline-flex h-7 min-w-[28px] items-center justify-center rounded-full bg-rose-100/90 px-2 text-xs font-extrabold text-rose-600">
                    {lowStockCount}
                  </span>
                )}
              </div>
              <Link
                to="/inventory"
                className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-white px-3.5 py-1.5 text-xs font-bold text-indigo-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60"
              >
                <svg
                  className="h-3.5 w-3.5 text-indigo-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 3l8 4.5-8 4.5-8-4.5L12 3zm0 9l8 4.5-8 4.5-8-4.5L12 12z"
                  />
                </svg>
                View all inventory →
              </Link>
            </div>
            {loadingInventory ? (
              <div className="space-y-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-12 bg-slate-100/70 rounded-2xl animate-pulse"
                  />
                ))}
              </div>
            ) : lowStockItems.length === 0 ? (
              <div className="py-8 text-center">
                <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-2 border border-emerald-100">
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <p className="text-xs font-semibold text-slate-600">
                  All products are well stocked
                </p>
                <p className="text-2xs text-slate-400 mt-0.5">
                  No products currently below their reorder threshold
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 overflow-x-auto">
                <div className="min-w-[440px] space-y-2.5">
                  <div className="grid grid-cols-[44px_1fr_92px_124px] items-center gap-2 rounded-xl bg-slate-100/80 px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <span className="text-center">#</span>
                    <span>Product</span>
                    <span className="text-center">SKU</span>
                    <span className="text-right">Stock</span>
                  </div>
                  <ul className="space-y-2">
                    {lowStockItems.slice(0, 8).map((item, i) => {
                      const isOut = Number(item.quantity) === 0;
                      return (
                        <li
                          key={item.id ?? i}
                          className="grid grid-cols-[44px_1fr_92px_124px] items-center gap-2 rounded-2xl border border-slate-100 bg-white/95 px-3.5 py-2.5 shadow-[0_2px_8px_-4px_rgba(15,23,42,0.06)] transition-all hover:border-indigo-100 hover:bg-indigo-50/25"
                        >
                          <div className="flex items-center justify-center">
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-indigo-50/90 text-xs font-extrabold text-indigo-700">
                              {i + 1}
                            </span>
                          </div>
                          <p className="truncate text-[13px] font-extrabold tracking-tight text-slate-900">
                            {item.name}
                          </p>
                          <div className="flex justify-center">
                            <span className="inline-flex min-w-[58px] max-w-full items-center justify-center truncate rounded-full border border-indigo-100/80 bg-gradient-to-r from-slate-50 to-indigo-50/80 px-3 py-1 font-mono text-xs font-bold text-indigo-700">
                              {item.sku || "—"}
                            </span>
                          </div>
                          <div className="flex justify-end">
                            <span
                              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-extrabold ${
                                isOut
                                  ? "border-rose-200/80 bg-rose-50/90 text-rose-700"
                                  : "border-amber-200/80 bg-amber-100/85 text-amber-800"
                              }`}
                            >
                              <svg
                                className="h-3.5 w-3.5 flex-shrink-0"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth={2.2}
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                                />
                              </svg>
                              {isOut ? "Out of stock" : `${item.quantity} left`}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                    {lowStockCount > 8 && (
                      <li className="pt-2 text-center">
                        <Link
                          to="/inventory"
                          className="text-xs font-semibold text-primary-600 hover:underline"
                        >
                          +{lowStockCount - 8} more items needing attention
                        </Link>
                      </li>
                    )}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
